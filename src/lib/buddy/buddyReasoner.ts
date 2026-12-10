/**
 * The buddy's voice during a live session.
 *
 * Same architecture as `lib/ai/reasoner.ts`, applied to a conversation:
 *
 *   - The buddy is given a package (market context from the context engine
 *     plus the session engine's levels, rules score and news guard) and
 *     nothing else. No market endpoints, no arithmetic of its own.
 *   - The deterministic buddy builds every sentence from a value in that
 *     package. It is a real, useful fallback, labelled as such in the UI.
 *   - The model buddy talks more naturally, but its reply goes through the
 *     same grounding check as the terminal. A figure it cannot trace to the
 *     package discards the reply and the deterministic buddy answers instead.
 *
 * The buddy reminds the trader of their OWN rules. It does not tell them to
 * buy or sell; Verity analyses and explains, the decision stays with them.
 */

import "server-only";

import type { VerityContextPackage } from "@/lib/schema/core";
import { GEX_ASSUMPTION } from "@/lib/engines/gammaEngine";
import { checkGrounding, validateShape } from "@/lib/ai/grounding";
import type { BuddyProfile } from "./profile";
import { findIndicator, type ChartRead } from "./chart";
import { describePlacement, fmt, type NewsGuard, type RuleCheck, type SessionLevel } from "./session";

export interface BuddyContext {
  message: string;
  profile: BuddyProfile;
  ticker: string;
  /** Market context from the context engine: snapshot, gamma, events. */
  pkg: VerityContextPackage;
  levels: SessionLevel[];
  rules: RuleCheck;
  news: NewsGuard;
  /** True on the first message of a session: the buddy gives its opening brief. */
  opening: boolean;
  /** What the trader's own chart shows, read as text by the extension. `null` on the website. */
  chart?: ChartRead | null;
  /**
   * A picture of the trader's chart (base64 JPEG), when the extension sent one.
   * Only the model buddy looks at it, and only for shapes: any figure it reads
   * off the picture would fail grounding, which is the point.
   */
  image?: string | null;
}

export interface BuddyReply {
  text: string;
  engine: "model" | "deterministic";
  engineLabel: string;
  /** Reasons the reply is weaker than it looks — shown under it, never spoken. */
  caveats: string[];
}

export interface BuddyReasoner {
  reply(ctx: BuddyContext): Promise<BuddyReply>;
}

type Intent = "brief" | "see" | "levels" | "news" | "check" | "rules" | "price" | "risk" | "feelings" | "help";

/**
 * Keyword intents, checked in order: "can I take this before CPI?" is a
 * setup check that must consult the news guard, so `check` outranks `news`.
 */
const INTENTS: Array<[Intent, RegExp]> = [
  ["brief", /\b(brief|morning|start|ready|let'?s go|what'?s the plan|game ?plan|session)\b/i],
  ["check", /\b(should i|can i|take (it|this)|enter|entry|go (long|short)|buy|sell|long|short|setup|check)\b/i],
  ["see", /\b(what do you see|see (my|the) chart|look at|my chart|indicators?|tfb|rsi|macd|reading)\b/i],
  ["feelings", /\b(nervous|scared|anxious|stress|tilt|frustrat|angry|revenge|panic|lost again|i keep losing)\b/i],
  ["news", /\b(news|red ?folder|cpi|ppi|fomc|fed|payrolls|nfp|event|calendar|data)\b/i],
  ["levels", /\b(level|levels|wall|walls|ceiling|floor|magnet|flip|gex|gamma)\b/i],
  ["rules", /\b(rule|rules|confluence|confluences|plan)\b/i],
  ["risk", /\b(stop|risk|size|target|take profit|tp|sl)\b/i],
  ["price", /\b(price|where|doing|now|trading at)\b/i],
];

export function detectIntent(message: string, opening: boolean): Intent {
  if (opening) return "brief";
  for (const [intent, re] of INTENTS) if (re.test(message)) return intent;
  return "help";
}

// ---------------------------------------------------------------------------
// Deterministic buddy
// ---------------------------------------------------------------------------

export class DeterministicBuddy implements BuddyReasoner {
  readonly label = "Rules-based buddy (no AI key configured)";

  async reply(ctx: BuddyContext): Promise<BuddyReply> {
    const caveats = baseCaveats(ctx);
    const intent = detectIntent(ctx.message, ctx.opening);
    const lines: string[] = [];

    switch (intent) {
      case "brief": {
        lines.push(`Hey, it's ${ctx.profile.name}. I'm on.`);
        if (ctx.chart) lines.push(...chartSentences(ctx).slice(0, 2));
        lines.push(levelsSentence(ctx));
        lines.push(newsSentence(ctx));
        if (ctx.profile.confluences.length > 0) {
          lines.push(`Your entry rules today: ${listJoin(ctx.profile.confluences)}.`);
        }
        if (ctx.pkg.gex?.provenance.state === "MOCK") lines.push("Heads up, this is practice data, not the live market.");
        break;
      }
      case "see":
        lines.push(...(ctx.chart ? chartSentences(ctx) : ["I can't see your chart from here. Open me with the Verity extension on your chart and I'll read it."]));
        if (ctx.chart && ctx.image) lines.push("With an AI key I could describe the candles too; for now I read the numbers.");
        break;
      case "levels":
        lines.push(levelsSentence(ctx));
        break;
      case "news":
        lines.push(newsSentence(ctx));
        break;
      case "check":
        lines.push(...checkSentences(ctx));
        break;
      case "rules":
        lines.push(
          ctx.profile.confluences.length > 0
            ? `You need ${listJoin(ctx.profile.confluences)}.`
            : "You haven't taught me any entry rules yet. Set them up on the Buddy page.",
        );
        if (ctx.profile.noTrade.length > 0) lines.push(`And you stay out when: ${listJoin(ctx.profile.noTrade)}.`);
        break;
      case "risk":
        lines.push(
          ctx.profile.risk.length > 0
            ? `Your risk rules: ${listJoin(ctx.profile.risk)}.`
            : "You haven't told me your risk rules yet. Add them on the Buddy page.",
        );
        break;
      case "price":
        lines.push(priceSentence(ctx));
        break;
      case "feelings":
        lines.push("Okay. Breathe. Nothing has to happen right now.");
        if (ctx.profile.noTrade.length > 0) lines.push(`Remember your own rule: ${ctx.profile.noTrade[0]}.`);
        lines.push("Step back for a minute if you need it. The market will still be here.");
        break;
      case "help":
        lines.push(
          `I can brief you, read your levels, watch the news, and check a setup against your rules. Try "brief me" or "can I take this?"`,
        );
        break;
    }

    return { text: lines.join(" "), engine: "deterministic", engineLabel: this.label, caveats };
  }
}

function levelsSentence(ctx: BuddyContext): string {
  if (ctx.levels.length === 0) return `I couldn't get gamma levels for ${ctx.ticker} right now.`;
  const proxy = ctx.chart && ctx.chart.symbol.toUpperCase() !== ctx.ticker ? ` (standing in for ${ctx.chart.symbol} until futures data is connected)` : "";
  return `${ctx.ticker} levels from options gamma${proxy}: ${listJoin(ctx.levels.map((l) => l.label.toLowerCase()))}.`;
}

/** What the trader's chart shows, in the buddy's words. Every number is from the chart read. */
function chartSentences(ctx: BuddyContext): string[] {
  const c = ctx.chart;
  if (!c) return [];
  const out: string[] = [];
  out.push(
    c.price !== null
      ? `Your chart: ${c.symbol} at ${c.price.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${c.changePercent !== null ? `, ${c.changePercent >= 0 ? "up" : "down"} ${Math.abs(c.changePercent)}%` : ""}.`
      : `Your chart is on ${c.symbol}.`,
  );
  const mine = findIndicator(c, ctx.profile.indicators);
  if (mine) out.push(`Your ${mine.name} reads ${mine.values.length > 0 ? mine.values.join(", ") : "nothing yet"}.`);
  const others = c.indicators.filter((i) => i !== mine).slice(0, 3);
  if (others.length > 0) out.push(`Also on your chart: ${others.map((i) => `${i.name}${i.values[0] ? ` ${i.values[0]}` : ""}`).join("; ")}.`);
  if (!mine && ctx.profile.indicators.length > 0) out.push(`I don't see your ${ctx.profile.indicators[0]} on this chart.`);
  return out;
}

function newsSentence(ctx: BuddyContext): string {
  const n = ctx.news;
  if (!n.event || n.minutesUntil === null) return "No high-impact news coming up that I can see.";
  const when =
    n.minutesUntil > 90
      ? `at ${timeOf(n.event.scheduledFor)}`
      : n.minutesUntil >= 0
        ? `in ${n.minutesUntil} minute${n.minutesUntil === 1 ? "" : "s"}`
        : "just came out";
  const base = `${n.event.title} ${when}.`;
  if (n.active) return `${base} You're inside your news window. Your rule: ${n.rule}.`;
  if (n.rule) return `${base} Your rule keeps you out ${n.windowMinutes} minutes before.`;
  return base;
}

function checkSentences(ctx: BuddyContext): string[] {
  const out: string[] = [];
  if (ctx.news.active && ctx.news.event) {
    out.push(`Hold on. ${ctx.news.event.title} is too close, and your rule says: ${ctx.news.rule}.`);
    return out;
  }
  const r = ctx.rules;
  if (r.total === 0) {
    out.push("I don't know your entry rules yet, so I can't check this. Teach me on the Buddy page.");
    return out;
  }
  if (r.allMet) {
    out.push(`You've ticked all ${r.total} of your rules.`);
    if (ctx.profile.risk[0]) out.push(`Your risk rule: ${ctx.profile.risk[0]}.`);
    out.push("Your call.");
  } else {
    out.push(`You've got ${r.met} of ${r.total}. Still missing: ${listJoin(r.missing)}.`);
    out.push("Your rules say wait for all of them.");
  }
  // Place price among the levels only when the levels and the price are the
  // same instrument; QQQ levels against an MNQ price would be nonsense.
  if (!ctx.chart || ctx.chart.symbol.toUpperCase() === ctx.ticker) {
    const price = ctx.pkg.snapshot?.data.price;
    const where = price !== undefined ? describePlacement(price, ctx.levels) : null;
    if (where && price !== undefined) out.push(`Price is ${fmt(price)}, ${where}.`);
  }
  return out;
}

function priceSentence(ctx: BuddyContext): string {
  if (ctx.chart && ctx.chart.price !== null) return chartSentences(ctx)[0] ?? "";
  const s = ctx.pkg.snapshot?.data;
  if (!s) return `I couldn't get a price for ${ctx.ticker} right now.`;
  const where = describePlacement(s.price, ctx.levels);
  return `${s.ticker} is at ${s.price.toFixed(2)}${where ? `, ${where}` : ""}.`;
}

function baseCaveats(ctx: BuddyContext): string[] {
  const c: string[] = [];
  const states = ctx.pkg.retrievalLog.filter((r) => r.state !== "LIVE").map((r) => `${r.key} is ${r.state}`);
  if (states.length > 0) c.push(`Not live market data: ${states.join(", ")}.`);
  if (ctx.levels.length > 0) c.push(GEX_ASSUMPTION);
  if (ctx.chart) c.push(`Chart figures were read from your chart on ${ctx.chart.site}, as current as its own feed (shown as DELAYED).`);
  if (ctx.rules.total > 0) c.push("The rules score counts what you ticked. Verity reads your chart's numbers, not its drawings.");
  return c;
}

function listJoin(items: string[]): string {
  // Lower-case only a capitalised word ("Order block" -> "order block"), never
  // an acronym ("OTE" stays "OTE", not "oTE").
  const xs = items.map((x) => (/^[A-Z][a-z]/.test(x) ? x.charAt(0).toLowerCase() + x.slice(1) : x));
  if (xs.length <= 1) return xs.join("");
  return `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
}

/** Event time in New York, where the session clock lives. */
function timeOf(iso: string): string {
  return new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }) + " New York time";
}

// ---------------------------------------------------------------------------
// Model buddy
// ---------------------------------------------------------------------------

export const BUDDY_SYSTEM_PROMPT = `You are {name}, a trading buddy on a live voice call with a trader during their session. You talk like a calm friend who knows exactly how they trade.

You are given a JSON package: the trader's own profile (their rules), the session levels, their rules score, a news guard, and market context. It is your ONLY source of facts.

How you talk:
- Spoken, short: one to three sentences. No lists, no markdown. This is read out loud.
- {style}
- Hold the trader to THEIR rules, quoting them. Never invent a rule they did not give you.
- You never tell them to buy or sell. You say what their own rules say and what the data shows. The decision is theirs.
- If the news guard is active, say so first.
- If data is MOCK, say it is practice data when you cite it.
- Gamma levels rest on a modeled assumption about dealer positioning. Do not present them as certain.
- buddy.chart is what the trader's own chart shows (symbol, price, their indicators). Prefer it when they ask about price or their indicator. If its symbol differs from buddy.ticker, the gamma levels are a stand-in from buddy.ticker; say so and do not place the chart price against them.
- If a picture of the chart is attached, you may describe what you see in words (trend, taps on a level, wicks, a pattern). Never read a number off the picture: only numbers in the package count.

NUMBERS — checked automatically, a violation discards your reply:
- Only use numbers and dates that appear in the package, verbatim. Do not calculate anything.

Respond in JSON: {"text": string, "facts": string[], "analysis": string[], "uncertainty": string[]} where "text" is what you say out loud and the arrays may be empty.`;

export class ModelBuddy implements BuddyReasoner {
  readonly label = "Buddy AI";

  constructor(
    private readonly apiKey: string,
    private readonly model = "claude-sonnet-4-5",
    private readonly fallback: BuddyReasoner = new DeterministicBuddy(),
  ) {}

  async reply(ctx: BuddyContext): Promise<BuddyReply> {
    const pkg = groundingPackage(ctx);
    try {
      const system = BUDDY_SYSTEM_PROMPT.replace("{name}", ctx.profile.name).replace(
        "{style}",
        ctx.profile.style.length > 0 ? `The trader asked you to talk like this: ${ctx.profile.style.join("; ")}.` : "Warm and direct.",
      );
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: { "content-type": "application/json", "x-api-key": this.apiKey, "anthropic-version": "2023-06-01" },
        body: JSON.stringify({
          model: this.model,
          max_tokens: 400,
          system,
          messages: [
            {
              role: "user",
              content: [
                ...(ctx.image ? [{ type: "image", source: { type: "base64", media_type: "image/jpeg", data: ctx.image } }] : []),
                {
                  type: "text",
                  text: `${ctx.opening ? "The session is starting. Give your opening brief." : `The trader says: ${ctx.message}`}\n\nPackage:\n${JSON.stringify(pkg, null, 2)}`,
                },
              ],
            },
          ],
        }),
        signal: AbortSignal.timeout(15_000),
      });
      if (!res.ok) throw new Error(`model returned ${res.status}`);
      const body = (await res.json()) as { content?: Array<{ type: string; text?: string }> };
      const raw = body.content?.find((c) => c.type === "text")?.text ?? "";
      const start = raw.indexOf("{");
      const end = raw.lastIndexOf("}");
      if (start === -1 || end <= start) throw new Error("reply was not JSON");
      const shape = validateShape(JSON.parse(raw.slice(start, end + 1)));
      if ("error" in shape) throw new Rejected(shape.error);
      const grounding = checkGrounding(shape, pkg);
      if (!grounding.ok) {
        console.warn("[buddy] rejected ungrounded reply", grounding.violations);
        throw new Rejected("a figure could not be traced to the session data");
      }
      return { text: shape.text, engine: "model", engineLabel: this.label, caveats: baseCaveats(ctx) };
    } catch (err) {
      const fallback = await this.fallback.reply(ctx);
      fallback.engineLabel = err instanceof Rejected ? "Rules-based buddy (AI reply rejected)" : "Rules-based buddy (AI unavailable)";
      fallback.caveats.unshift(
        err instanceof Rejected
          ? `The AI's reply was rejected (${err.message}), so this one was built straight from the data.`
          : "The AI was unavailable, so this reply was built straight from the data.",
      );
      return fallback;
    }
  }
}

class Rejected extends Error {}

/**
 * What the model sees and what its numbers are checked against: the market
 * package plus the buddy slice. One object for both, so the check can never
 * drift from what the model was actually given.
 */
export function groundingPackage(ctx: BuddyContext): VerityContextPackage & { buddy: object } {
  return {
    ...ctx.pkg,
    buddy: {
      profile: ctx.profile,
      ticker: ctx.ticker,
      levels: ctx.levels,
      placement:
        ctx.pkg.snapshot && (!ctx.chart || ctx.chart.symbol.toUpperCase() === ctx.ticker)
          ? describePlacement(ctx.pkg.snapshot.data.price, ctx.levels)
          : null,
      rules: ctx.rules,
      news: ctx.news,
      chart: ctx.chart ?? null,
    },
  };
}

let cached: BuddyReasoner | null = null;

export function buddyReasoner(): BuddyReasoner {
  if (cached) return cached;
  const key = process.env.ANTHROPIC_API_KEY;
  cached = key ? new ModelBuddy(key) : new DeterministicBuddy();
  return cached;
}
