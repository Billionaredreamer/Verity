/**
 * Live-session analytics for the trading buddy.
 *
 * Deterministic and pure, like the other engines: the buddy (model or not)
 * reads these results and says them out loud; it never produces them. That
 * is working-agreement rule 2 applied to the buddy — "you have 3 of 5 rules"
 * is a count, and counts are computed here, not by a language model.
 *
 * Client-safe on purpose: the session screen recomputes the rules score as
 * the trader ticks boxes, and that must match what the server told the buddy.
 */

import type { EconomicEvent, GexSnapshot } from "@/lib/schema/core";

// ---------------------------------------------------------------------------
// Levels at the open
// ---------------------------------------------------------------------------

/**
 * The trader's vocabulary, mapped onto the gamma engine's output:
 *   ceiling — call wall: the strike with the largest positive call gamma.
 *   floor   — put wall: the strike with the largest negative put gamma.
 *   flip    — where dealer gamma changes sign; behaviour changes across it.
 *   magnet  — a strike with an unusually large net gamma concentration that
 *             is not already a wall. Price tends to be pulled toward and pin
 *             near heavy gamma; that tendency is a model, not a guarantee.
 */
export type LevelRole = "ceiling" | "floor" | "flip" | "magnet";

export interface SessionLevel {
  role: LevelRole;
  price: number;
  /** Ready to read aloud: "Ceiling at 600". */
  label: string;
}

/**
 * How many magnets to surface. Two, because a trader holds a handful of
 * lines in their head during a session; a third and fourth add clutter
 * faster than they add information.
 */
const MAX_MAGNETS = 2;

/**
 * A strike only counts as a magnet when its absolute net gamma is at least
 * this share of the largest strike's. Judgment call: below ~40% the strike is
 * not meaningfully heavier than its neighbours, and calling it a magnet would
 * dress noise up as a level.
 */
const MAGNET_MIN_SHARE = 0.4;

/**
 * Levels further than this from spot are left out of a session. Judgment
 * call: an index ETF rarely travels 5% in a day, so a "flip" 14% away is not
 * a line anyone trades against today, and reading it out loud next to the
 * real levels makes it sound like one.
 */
const MAX_DISTANCE = 0.05;

export function buildLevels(g: GexSnapshot): SessionLevel[] {
  const near = (p: number | null): p is number =>
    p !== null && (g.spot <= 0 || Math.abs(p - g.spot) / g.spot <= MAX_DISTANCE);
  const levels: SessionLevel[] = [];
  if (near(g.callWall)) levels.push({ role: "ceiling", price: g.callWall, label: `Ceiling at ${fmt(g.callWall)}` });
  if (near(g.putWall)) levels.push({ role: "floor", price: g.putWall, label: `Floor at ${fmt(g.putWall)}` });
  const flip = near(g.gammaFlip) ? g.gammaFlip : near(g.zeroGamma) ? g.zeroGamma : null;
  if (flip !== null) levels.push({ role: "flip", price: flip, label: `Gamma flip at ${fmt(flip)}` });

  const taken = new Set(levels.map((l) => l.price));
  const max = Math.max(0, ...g.byStrike.map((s) => Math.abs(s.netGamma)));
  if (max > 0) {
    const magnets = g.byStrike
      .filter((s) => !taken.has(s.strike) && near(s.strike) && Math.abs(s.netGamma) >= max * MAGNET_MIN_SHARE)
      .sort((a, b) => Math.abs(b.netGamma) - Math.abs(a.netGamma))
      .slice(0, MAX_MAGNETS);
    for (const m of magnets) levels.push({ role: "magnet", price: m.strike, label: `Magnet at ${fmt(m.strike)}` });
  }

  return levels.sort((a, b) => b.price - a.price);
}

/** Where price sits among the levels, in words. `null` if there is nothing to place it against. */
export function describePlacement(price: number, levels: SessionLevel[]): string | null {
  if (levels.length === 0) return null;
  const above = levels.filter((l) => l.price > price).sort((a, b) => a.price - b.price)[0];
  const below = levels.filter((l) => l.price <= price).sort((a, b) => b.price - a.price)[0];
  if (above && below) return `between the ${below.role} at ${fmt(below.price)} and the ${above.role} at ${fmt(above.price)}`;
  if (above) return `below every level, under the ${above.role} at ${fmt(above.price)}`;
  if (below) return `above every level, over the ${below.role} at ${fmt(below.price)}`;
  return null;
}

// ---------------------------------------------------------------------------
// Rules check
// ---------------------------------------------------------------------------

export interface RuleCheck {
  met: number;
  total: number;
  missing: string[];
  /** True only when there are rules and all of them are met. */
  allMet: boolean;
}

/**
 * Count the trader's own entry rules that they say are present.
 *
 * The buddy cannot see an order block on a chart; the trader ticks what they
 * see. The score is therefore a record of the trader's own read, and the UI
 * and the buddy say so rather than implying the app verified the setup.
 */
export function checkRules(confluences: string[], ticked: string[]): RuleCheck {
  const on = new Set(ticked);
  const missing = confluences.filter((c) => !on.has(c));
  const met = confluences.length - missing.length;
  return { met, total: confluences.length, missing, allMet: confluences.length > 0 && missing.length === 0 };
}

// ---------------------------------------------------------------------------
// News guard ("red folder")
// ---------------------------------------------------------------------------

export interface NewsGuard {
  /** The trader's own no-trade rule this guard enforces, word for word. `null` if they have none about news. */
  rule: string | null;
  /** Minutes before a high-importance event that the rule keeps them out. */
  windowMinutes: number;
  /** True when now is inside the window before, or within the settle time after, a high-importance event. */
  active: boolean;
  /** The next high-importance event at or after the start of its window. */
  event: EconomicEvent | null;
  /** Whole minutes from now to the event; negative once it has passed. `null` with no event. */
  minutesUntil: number | null;
}

const NEWS_RULE = /\b(news|red.?folder|cpi|ppi|fomc|fed|nfp|payrolls?|jobs|data|release|announcement|powell|headline)/i;

/**
 * Used when a trader's news rule names no number ("no trades around news").
 * Ten minutes matches what Sandra described in setup; it is a default, and
 * any number the trader states replaces it.
 */
const DEFAULT_WINDOW_MIN = 10;

/**
 * Stay flagged for this long after the release. Judgment call: the first
 * minutes after a high-impact print are when spreads widen and both sides
 * get swept, which is the situation the rule exists to avoid.
 */
const SETTLE_MIN = 5;

export function newsGuard(noTrade: string[], events: EconomicEvent[], now: Date): NewsGuard {
  const rule = noTrade.find((r) => NEWS_RULE.test(r)) ?? null;
  const stated = rule?.match(/(\d{1,3})\s*(?:min|minutes?|m)\b/i)?.[1];
  const windowMinutes = stated ? Number(stated) : DEFAULT_WINDOW_MIN;

  const t = now.getTime();
  const next =
    events
      .filter((e) => e.importance === "high")
      .map((e) => ({ e, at: new Date(e.scheduledFor).getTime() }))
      .filter((x) => Number.isFinite(x.at) && x.at + SETTLE_MIN * 60_000 >= t)
      .sort((a, b) => a.at - b.at)[0] ?? null;

  if (!next) return { rule, windowMinutes, active: false, event: null, minutesUntil: null };

  const minutesUntil = Math.round((next.at - t) / 60_000);
  const active = rule !== null && minutesUntil <= windowMinutes && minutesUntil >= -SETTLE_MIN;
  return { rule, windowMinutes, active, event: next.e, minutesUntil };
}

// ---------------------------------------------------------------------------
// Journal
// ---------------------------------------------------------------------------

export interface TradeEntry {
  id: string;
  /** ISO 8601. */
  at: string;
  instrument: string;
  side: "long" | "short";
  entry: number;
  stop: number | null;
  /** `null` while the trade is open. */
  exit: number | null;
  /** The trader's rules they said were present at entry. */
  rulesMet: string[];
  rulesTotal: number;
  /** True when the news guard was active at entry. */
  enteredDuringNews: boolean;
  note: string;
}

export interface TradeResult {
  /** Points in the trade's favour; negative is a loss. `null` while open. */
  points: number | null;
  /** Points divided by the planned risk. `null` when open or no stop was given. */
  r: number | null;
}

export function tradeResult(t: TradeEntry): TradeResult {
  if (t.exit === null) return { points: null, r: null };
  const dir = t.side === "long" ? 1 : -1;
  const points = round2((t.exit - t.entry) * dir);
  const risk = t.stop === null ? null : Math.abs(t.entry - t.stop);
  return { points, r: risk && risk > 0 ? round2(points / risk) : null };
}

export interface SessionRecap {
  trades: number;
  closed: number;
  wins: number;
  losses: number;
  /** Sum of R over closed trades that had a stop. `null` if none did. */
  totalR: number | null;
  /** Trades entered with every rule met. */
  followedRules: number;
  /** Trades entered while the news guard was active. */
  newsEntries: number;
  /** Plain sentences, each traceable to the counts above. */
  notes: string[];
}

export function recap(trades: TradeEntry[]): SessionRecap {
  const results = trades.map(tradeResult);
  const closed = results.filter((r) => r.points !== null);
  const wins = closed.filter((r) => (r.points ?? 0) > 0).length;
  const losses = closed.filter((r) => (r.points ?? 0) < 0).length;
  const rs = results.map((r) => r.r).filter((r): r is number => r !== null);
  const totalR = rs.length > 0 ? round2(rs.reduce((a, b) => a + b, 0)) : null;
  const followedRules = trades.filter((t) => t.rulesTotal > 0 && t.rulesMet.length === t.rulesTotal).length;
  const newsEntries = trades.filter((t) => t.enteredDuringNews).length;

  const notes: string[] = [];
  if (trades.length === 0) notes.push("No trades logged this session.");
  else {
    notes.push(`${followedRules} of ${trades.length} trades were taken with every rule met.`);
    const brokenLosses = trades.filter((t, i) => (results[i]?.points ?? 0) < 0 && t.rulesMet.length < t.rulesTotal).length;
    if (brokenLosses > 0) notes.push(`${brokenLosses} losing trade${brokenLosses === 1 ? " was" : "s were"} taken with rules missing.`);
    if (newsEntries > 0) notes.push(`${newsEntries} trade${newsEntries === 1 ? " was" : "s were"} entered inside your news window.`);
    if (closed.length < trades.length) notes.push(`${trades.length - closed.length} still open.`);
  }

  return { trades: trades.length, closed: closed.length, wins, losses, totalR, followedRules, newsEntries, notes };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Strikes print without trailing zeros; fractional levels keep two decimals. */
export function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}
