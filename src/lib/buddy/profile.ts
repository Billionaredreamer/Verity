/**
 * The trading buddy's profile: what the trader has taught it.
 *
 * This is the buddy's long-term memory of how one trader works — the rules it
 * will hold them to during a session. It holds no market data and computes
 * nothing; later phases hand it to the context engine alongside the engines'
 * output so the buddy can say "your rule says wait for the 5-minute close".
 *
 * Pure functions only, so the setup conversation is testable without a
 * browser, a microphone or a speaker.
 */

export type SetupStepId = "name" | "market" | "confluences" | "indicators" | "noTrade" | "risk" | "style";

export interface BuddyProfile {
  /** What the trader calls their buddy. */
  name: string;
  /** Instruments and timeframes, as the trader put them. */
  market: string[];
  /** What must be true before a trade is taken. */
  confluences: string[];
  /**
   * Indicators the trader already uses, by name. The buddy listens to these on
   * the chart and says out loud when they change. Optional: empty is "none".
   */
  indicators: string[];
  /** When the trader stays out. */
  noTrade: string[];
  /** Stops, targets, size. */
  risk: string[];
  /** How the buddy should talk during a trade. */
  style: string[];
}

export interface SetupStep {
  id: SetupStepId;
  /** What the buddy says out loud. `{name}` is replaced with the buddy's name. */
  question: string;
  /** Shown under the answer box so a typed answer has the same shape as a spoken one. */
  example: string;
  /** Heading on the "what I've learned" panel. */
  label: string;
}

export const DEFAULT_BUDDY_NAME = "Nova";

/**
 * The setup conversation, in order. Name first because every later question
 * is asked in the buddy's own voice; risk before style because the buddy
 * needs the rules before it needs a personality.
 */
export const SETUP_STEPS: readonly SetupStep[] = [
  {
    id: "name",
    question: "Hi! I'm your new trading buddy. What do you want to call me?",
    example: "Nova",
    label: "Name",
  },
  {
    id: "market",
    question: "Nice to meet you. I'm {name}. What do you trade, and on which timeframes?",
    example: "MNQ and NQ futures, 1-minute and 5-minute charts",
    label: "Market",
  },
  {
    id: "confluences",
    question: "What do you need to see before you take a trade?",
    example: "Order block, OTE zone, fair value gap, and my UT plus STC trigger",
    label: "Entry confluences",
  },
  {
    id: "indicators",
    question: "Do you use an indicator I should listen to? Tell me its name, or say none.",
    example: "TFB Lite and RSI",
    label: "Indicators I listen to",
  },
  {
    id: "noTrade",
    question: "And when do you not trade? Tell me the times or situations you stay out.",
    example: "No trades 10 minutes before red folder news, no trades in the first 5 minutes",
    label: "No-trade rules",
  },
  {
    id: "risk",
    question: "How do you manage risk? Where does your stop go, and when do you take profit?",
    example: "Stop just past the level, take profit at the next wall, max 2 losses a day",
    label: "Risk",
  },
  {
    id: "style",
    question: "Last one. How should I talk to you while you're in a trade?",
    example: "Calm and short, remind me to breathe, tell me straight when I break a rule",
    label: "How I talk to you",
  },
];

/** Hesitation words that speech recognition faithfully transcribes and nobody wants as a rule. */
const FILLERS = new Set(["um", "uh", "erm", "er", "hmm", "like", "so", "okay", "ok", "yeah"]);

/**
 * Turn one spoken or typed answer into a list of separate rules.
 *
 * People list things as "A, B and C" when talking, so those are the split
 * points. "plus" is deliberately not one: traders name combined triggers that
 * way ("UT plus STC"), and splitting it turned one rule into two. "and" is only a split point between words, never inside
 * one ("candle" stays whole). Leading and trailing filler words are dropped;
 * filler in the middle of a phrase is left alone because it may carry meaning
 * ("feels like a trap").
 */
export function splitAnswer(answer: string): string[] {
  const parts = answer
    .split(/[,;\n]|\s+(?:and|also)\s+|\s*&\s*/i)
    .map(cleanPhrase)
    .filter((p) => p.length > 0);

  const seen = new Set<string>();
  const out: string[] = [];
  for (const p of parts) {
    const key = p.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(p);
  }
  return out;
}

function cleanPhrase(raw: string): string {
  const words = raw.trim().replace(/[.!?]+$/, "").split(/\s+/).filter(Boolean);
  while (words.length > 0 && FILLERS.has(stripPunct(words[0] ?? "").toLowerCase())) words.shift();
  while (words.length > 0 && FILLERS.has(stripPunct(words[words.length - 1] ?? "").toLowerCase())) words.pop();
  const phrase = words.join(" ");
  return phrase.length > 0 ? phrase.charAt(0).toUpperCase() + phrase.slice(1) : "";
}

function stripPunct(w: string): string {
  return w.replace(/[^\p{L}\p{N}]/gu, "");
}

/** A buddy's name is one short phrase: the first item of the answer, capped, never empty. */
export function parseName(answer: string): string {
  const first = splitAnswer(answer)[0] ?? "";
  // "Call me Nova" / "I'll call you Nova" -> "Nova".
  const m = first.match(/(?:call (?:you|me)|name (?:you|is)|you're|you are)\s+(.+)$/i);
  const name = (m?.[1] ?? first).trim().slice(0, 24);
  return name.length > 0 ? name.charAt(0).toUpperCase() + name.slice(1) : DEFAULT_BUDDY_NAME;
}

export function emptyProfile(): BuddyProfile {
  return { name: DEFAULT_BUDDY_NAME, market: [], confluences: [], indicators: [], noTrade: [], risk: [], style: [] };
}

/** Apply one answer to the profile, replacing what that step held before. */
export function applyAnswer(profile: BuddyProfile, step: SetupStepId, answer: string): BuddyProfile {
  if (step === "name") return { ...profile, name: parseName(answer) };
  if (step === "indicators" && /^\s*(none|no|nope|nothing|not really|i don'?t)\b/i.test(answer)) return { ...profile, indicators: [] };
  return { ...profile, [step]: splitAnswer(answer) };
}

export function questionFor(step: SetupStep, profile: BuddyProfile): string {
  return step.question.replaceAll("{name}", profile.name);
}

/** Setup is complete when every rule step has at least one item. Style is optional. */
export function missingSteps(profile: BuddyProfile): SetupStepId[] {
  const required: SetupStepId[] = ["market", "confluences", "noTrade", "risk"];
  return required.filter((id) => (profile[id] as string[]).length === 0);
}

/**
 * Read a stored profile back. Anything malformed yields `null` rather than a
 * half-filled profile: a buddy that silently forgot one of your no-trade
 * rules is worse than one that asks again.
 */
export function parseStoredProfile(raw: unknown): BuddyProfile | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.name !== "string" || r.name.trim() === "") return null;
  const lists = ["market", "confluences", "indicators", "noTrade", "risk", "style"] as const;
  const out = emptyProfile();
  out.name = r.name;
  // Profiles saved before the indicator step existed have no `indicators`;
  // that means "none yet", not a corrupt profile.
  if (r.indicators === undefined) r.indicators = [];
  for (const k of lists) {
    const v = r[k];
    if (!Array.isArray(v) || !v.every((x) => typeof x === "string")) return null;
    out[k] = v as string[];
  }
  return out;
}
