/**
 * Talking over the buddy, like a real call.
 *
 * The microphone stays open while the buddy speaks so the trader can cut in.
 * The catch: laptop speakers feed the microphone, so the recogniser also
 * hears the buddy herself. These helpers decide whether what was heard is the
 * trader or just her echo. Pure, so the rule is tested once and used by both
 * the website and the extension (which keeps a copy: it can't import this).
 */

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * Share of heard words that the buddy is saying right now, above which the
 * sound counts as her own echo. 0.6 is a judgment call: recognisers mangle
 * a word or two of an echo, so requiring a perfect match lets echoes through,
 * while a trader cutting in ("wait, it's breaking") rarely reuses more than a
 * couple of her words.
 */
const ECHO_SHARE = 0.6;

export function isEcho(heard: string, speaking: string): boolean {
  if (!speaking) return false;
  const h = words(heard);
  if (h.length === 0) return true;
  const said = new Set(words(speaking));
  return h.filter((w) => said.has(w)).length / h.length >= ECHO_SHARE;
}

/**
 * Two real words is enough to stop her. One word is too often a cough, an
 * "uh", or the recogniser guessing at noise.
 */
export function shouldInterrupt(heard: string, speaking: string): boolean {
  return speaking.length > 0 && words(heard).length >= 2 && !isEcho(heard, speaking);
}
