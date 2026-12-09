"use client";

/**
 * Browser-side helpers shared by the buddy screens: speech in, speech out,
 * and this-browser-only storage. Kept apart from the components so both
 * screens make identical promises about what works where.
 */

import { parseStoredProfile, type BuddyProfile } from "@/lib/buddy/profile";
import type { TradeEntry } from "@/lib/buddy/session";

export const PROFILE_KEY = "verity.buddy.profile.v1";
export const VOICE_KEY = "verity.buddy.voice.v1";
export const JOURNAL_KEY = "verity.buddy.journal.v1";

/* Minimal shape of the Web Speech recognition API. It is not in TypeScript's
   DOM lib, so we model only what we use rather than reach for `any`. */
export interface RecognitionResultEvent {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
}
export interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: RecognitionResultEvent) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  stop(): void;
}
export type RecognitionCtor = new () => Recognition;

export function getRecognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function canSpeak(): boolean {
  return typeof window !== "undefined" && "speechSynthesis" in window;
}

export function micErrorMessage(code: string): string | null {
  // "no-speech" and "aborted" are normal in a hands-free call: silence, or we stopped it.
  if (code === "no-speech" || code === "aborted") return null;
  if (code === "not-allowed" || code === "service-not-allowed") {
    return "Microphone permission was denied. Allow it in your browser, or type.";
  }
  return `The microphone stopped (${code}). You can try again or type.`;
}

/** Speak a line in the chosen voice. Resolves when speech ends, errors, or is unavailable. */
export function speak(text: string, voiceName: string | null): Promise<void> {
  return new Promise((resolve) => {
    if (!canSpeak()) return resolve();
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const v = window.speechSynthesis.getVoices().find((x) => x.name === voiceName);
    if (v) u.voice = v;
    u.onend = () => resolve();
    u.onerror = () => resolve();
    window.speechSynthesis.speak(u);
  });
}

function read(key: string): unknown {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

function write(key: string, value: unknown): boolean {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadProfile(): BuddyProfile | null {
  return parseStoredProfile(read(PROFILE_KEY));
}
export function saveProfile(p: BuddyProfile): boolean {
  return write(PROFILE_KEY, p);
}
export function clearProfile(): void {
  try {
    window.localStorage.removeItem(PROFILE_KEY);
  } catch {
    /* storage blocked: nothing to clear */
  }
}

export function loadVoice(): string | null {
  const v = read(VOICE_KEY);
  return typeof v === "string" ? v : null;
}
export function saveVoice(name: string | null): void {
  write(VOICE_KEY, name);
}

/** Journal entries that fail validation are dropped one by one, not the whole journal. */
export function loadJournal(): TradeEntry[] {
  const raw = read(JOURNAL_KEY);
  if (!Array.isArray(raw)) return [];
  return raw.filter(isTradeEntry);
}
export function saveJournal(entries: TradeEntry[]): boolean {
  return write(JOURNAL_KEY, entries);
}

function isTradeEntry(x: unknown): x is TradeEntry {
  if (typeof x !== "object" || x === null) return false;
  const t = x as Record<string, unknown>;
  const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
  const numOrNull = (v: unknown) => v === null || num(v);
  return (
    typeof t.id === "string" &&
    typeof t.at === "string" &&
    typeof t.instrument === "string" &&
    (t.side === "long" || t.side === "short") &&
    num(t.entry) &&
    numOrNull(t.stop) &&
    numOrNull(t.exit) &&
    Array.isArray(t.rulesMet) &&
    t.rulesMet.every((r) => typeof r === "string") &&
    num(t.rulesTotal) &&
    typeof t.enteredDuringNews === "boolean" &&
    typeof t.note === "string"
  );
}
