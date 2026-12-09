"use client";

/**
 * Buddy setup — the trader teaches their buddy how they trade.
 *
 * Voice first, typing always available. Speech uses the browser's own
 * speech recognition and speech synthesis, so nothing leaves the device for
 * this step and no key is needed. Where the browser has no recognition
 * (Firefox, most embedded webviews) the mic is disabled with the reason
 * shown, per working agreement rule 8: no control that pretends to work.
 *
 * Persistence: there is no account or database yet, so the profile is kept
 * in this browser's localStorage and the UI says exactly that.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Card, cn } from "@/components/ui/primitives";
import {
  applyAnswer,
  emptyProfile,
  missingSteps,
  parseStoredProfile,
  questionFor,
  SETUP_STEPS,
  type BuddyProfile,
  type SetupStepId,
} from "@/lib/buddy/profile";

const STORAGE_KEY = "verity.buddy.profile.v1";

/* Minimal shape of the Web Speech recognition API. It is not in TypeScript's
   DOM lib, so we model only what we use rather than reach for `any`. */
interface RecognitionResultEvent {
  resultIndex: number;
  results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }>;
}
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: RecognitionResultEvent) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  start(): void;
  stop(): void;
}
type RecognitionCtor = new () => Recognition;

function getRecognitionCtor(): RecognitionCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function loadProfile(): BuddyProfile | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? parseStoredProfile(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

function saveProfile(p: BuddyProfile): boolean {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(p));
    return true;
  } catch {
    return false;
  }
}

type Line = { who: "buddy" | "you"; text: string };

export function BuddySetup() {
  const [profile, setProfile] = useState<BuddyProfile>(emptyProfile);
  const [stepIndex, setStepIndex] = useState(0);
  const [answer, setAnswer] = useState("");
  const [lines, setLines] = useState<Line[]>([]);
  const [listening, setListening] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [speakAloud, setSpeakAloud] = useState(true);
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [voiceName, setVoiceName] = useState<string | null>(null);
  const [saved, setSaved] = useState<"idle" | "saved" | "failed">("idle");
  const [hydrated, setHydrated] = useState(false);
  const recRef = useRef<Recognition | null>(null);

  const canListen = useMemo(() => (hydrated ? getRecognitionCtor() !== null : false), [hydrated]);
  const canSpeak = hydrated && typeof window !== "undefined" && "speechSynthesis" in window;
  const done = stepIndex >= SETUP_STEPS.length;
  const step = SETUP_STEPS[Math.min(stepIndex, SETUP_STEPS.length - 1)];

  const say = useCallback(
    (text: string) => {
      if (!speakAloud || typeof window === "undefined" || !("speechSynthesis" in window)) return;
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      const v = voices.find((x) => x.name === voiceName);
      if (v) u.voice = v;
      window.speechSynthesis.speak(u);
    },
    [speakAloud, voices, voiceName],
  );

  // Restore a saved buddy, or open the conversation.
  useEffect(() => {
    setHydrated(true);
    const stored = loadProfile();
    if (stored) {
      setProfile(stored);
      setStepIndex(SETUP_STEPS.length);
      setLines([{ who: "buddy", text: `Welcome back. I'm ${stored.name}, and I remember how you trade.` }]);
    } else {
      const first = SETUP_STEPS[0];
      if (first) setLines([{ who: "buddy", text: questionFor(first, emptyProfile()) }]);
    }
  }, []);

  // Voices load asynchronously in most browsers.
  useEffect(() => {
    if (!canSpeak) return;
    const load = () => setVoices(window.speechSynthesis.getVoices().filter((v) => v.lang.startsWith("en")));
    load();
    window.speechSynthesis.addEventListener("voiceschanged", load);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", load);
  }, [canSpeak]);

  function startListening() {
    const Ctor = getRecognitionCtor();
    if (!Ctor) return;
    setMicError(null);
    window.speechSynthesis?.cancel();
    const rec = new Ctor();
    rec.lang = "en-US";
    rec.interimResults = true;
    rec.continuous = false;
    const base = answer.trim() ? `${answer.trim()} ` : "";
    rec.onresult = (e) => {
      let text = "";
      for (let i = 0; i < e.results.length; i++) text += e.results[i]?.[0].transcript ?? "";
      setAnswer(base + text);
    };
    rec.onerror = (e) =>
      setMicError(
        e.error === "not-allowed"
          ? "Microphone permission was denied. Allow it in your browser, or type your answer."
          : `The microphone stopped (${e.error}). You can try again or type.`,
      );
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  }

  function stopListening() {
    recRef.current?.stop();
    setListening(false);
  }

  function submit() {
    if (!step || !answer.trim()) return;
    stopListening();
    const next = applyAnswer(profile, step.id, answer);
    const newLines: Line[] = [...lines, { who: "you", text: answer.trim() }];
    const nextStep = SETUP_STEPS[stepIndex + 1];
    if (nextStep) {
      const q = questionFor(nextStep, next);
      newLines.push({ who: "buddy", text: q });
      say(q);
    } else {
      const missing = missingSteps(next);
      const outro =
        missing.length === 0
          ? `Got it. I know how you trade now. I'll hold you to these rules.`
          : `Thanks. I still need: ${missing.join(", ")}. You can fill those in on the right.`;
      newLines.push({ who: "buddy", text: outro });
      say(outro);
      setSaved(saveProfile(next) ? "saved" : "failed");
    }
    setProfile(next);
    setLines(newLines);
    setAnswer("");
    setStepIndex(stepIndex + 1);
  }

  function removeItem(id: Exclude<SetupStepId, "name">, idx: number) {
    const next = { ...profile, [id]: profile[id].filter((_, i) => i !== idx) };
    setProfile(next);
    if (done) setSaved(saveProfile(next) ? "saved" : "failed");
  }

  function redo(id: SetupStepId) {
    const i = SETUP_STEPS.findIndex((s) => s.id === id);
    const s = SETUP_STEPS[i];
    if (!s) return;
    setStepIndex(i);
    setAnswer("");
    const q = questionFor(s, profile);
    setLines((l) => [...l, { who: "buddy", text: q }]);
    say(q);
  }

  function startOver() {
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* storage blocked: nothing to clear */
    }
    const fresh = emptyProfile();
    setProfile(fresh);
    setStepIndex(0);
    setSaved("idle");
    const first = SETUP_STEPS[0];
    if (first) {
      const q = questionFor(first, fresh);
      setLines([{ who: "buddy", text: q }]);
      say(q);
    }
  }

  return (
    <div className="mx-auto flex max-w-6xl flex-wrap gap-4">
      <div className="min-w-0 flex-[999_1_520px]">
        <Card
          title={done ? `${profile.name} · ready` : `Meet your buddy · step ${stepIndex + 1} of ${SETUP_STEPS.length}`}
          action={
            <label className="flex items-center gap-2 text-xs text-muted">
              <input
                type="checkbox"
                checked={speakAloud && canSpeak}
                disabled={!canSpeak}
                onChange={(e) => setSpeakAloud(e.target.checked)}
              />
              {canSpeak ? "Speak out loud" : "This browser can't speak"}
            </label>
          }
        >
          <ol className="mb-4 flex flex-wrap gap-1.5" aria-label="Setup steps">
            {SETUP_STEPS.map((s, i) => (
              <li
                key={s.id}
                className={cn(
                  "rounded-full px-2.5 py-1 text-2xs",
                  i < stepIndex ? "bg-up/15 text-up" : i === stepIndex ? "bg-accent/15 text-accent" : "bg-raised text-faint",
                )}
              >
                {i + 1} · {s.label}
              </li>
            ))}
          </ol>

          <div className="flex max-h-[420px] flex-col gap-3 overflow-y-auto pr-1" aria-live="polite">
            {lines.map((l, i) => (
              <div
                key={i}
                className={cn(
                  "max-w-[85%] rounded-card px-3 py-2 text-sm leading-relaxed",
                  l.who === "buddy" ? "self-start border border-accent/30 bg-accent/10" : "self-end bg-raised",
                )}
              >
                <div className={cn("mb-0.5 text-2xs font-medium uppercase tracking-wider", l.who === "buddy" ? "text-accent" : "text-faint")}>
                  {l.who === "buddy" ? profile.name : "You"}
                </div>
                {l.text}
              </div>
            ))}
          </div>

          {!done && step && (
            <div className="mt-4 border-t border-line pt-4">
              <label htmlFor="buddy-answer" className="sr-only">
                Your answer
              </label>
              <textarea
                id="buddy-answer"
                value={answer}
                onChange={(e) => setAnswer(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    submit();
                  }
                }}
                rows={2}
                placeholder={`e.g. ${step.example}`}
                className="w-full resize-none rounded-card border border-line bg-base px-3 py-2 text-sm placeholder:text-faint focus:border-accent focus:outline-none"
              />
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={listening ? stopListening : startListening}
                  disabled={!canListen}
                  title={canListen ? undefined : "This browser has no speech recognition. Try Chrome or Edge, or type."}
                  className={cn(
                    "min-h-[44px] rounded-card px-4 text-sm font-medium",
                    listening ? "bg-down text-base" : "bg-accent text-base",
                    !canListen && "cursor-not-allowed opacity-40",
                  )}
                >
                  {listening ? "Stop listening" : "Talk"}
                </button>
                <button
                  type="button"
                  onClick={submit}
                  disabled={!answer.trim()}
                  className="min-h-[44px] rounded-card border border-line px-4 text-sm disabled:opacity-40"
                >
                  {stepIndex === SETUP_STEPS.length - 1 ? "Finish" : "Next"}
                </button>
                <span className="text-xs text-faint">
                  {listening
                    ? "Listening… press Next when you're done."
                    : canListen
                      ? "Talk or type. Separate rules with commas or “and”."
                      : "Voice input isn't available in this browser. Typing works."}
                </span>
              </div>
              {micError && <p className="mt-2 text-xs text-warn">{micError}</p>}
            </div>
          )}
        </Card>
      </div>

      <div className="min-w-0 flex-[1_1_320px]">
        <Card title={`What ${profile.name} has learned`}>
          <div className="flex flex-col gap-4">
            {SETUP_STEPS.filter((s) => s.id !== "name").map((s) => {
              const id = s.id as Exclude<SetupStepId, "name">;
              const items = profile[id];
              return (
                <div key={s.id}>
                  <div className="mb-1.5 flex items-center justify-between">
                    <h3 className="text-2xs font-medium uppercase tracking-wider text-muted">{s.label}</h3>
                    {done && (
                      <button type="button" onClick={() => redo(s.id)} className="text-2xs text-accent hover:underline">
                        Redo
                      </button>
                    )}
                  </div>
                  {items.length === 0 ? (
                    <p className="text-xs text-faint">Not taught yet.</p>
                  ) : (
                    <ul className="flex flex-wrap gap-1.5">
                      {items.map((it, i) => (
                        <li key={`${it}-${i}`} className="flex items-center gap-1 rounded-full bg-raised py-1 pl-2.5 pr-1 text-xs">
                          {it}
                          <button
                            type="button"
                            aria-label={`Remove ${it}`}
                            onClick={() => removeItem(id, i)}
                            className="rounded-full px-1.5 text-faint hover:text-ink"
                          >
                            ×
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}

            {canSpeak && voices.length > 0 && (
              <div>
                <label htmlFor="buddy-voice" className="mb-1.5 block text-2xs font-medium uppercase tracking-wider text-muted">
                  Voice
                </label>
                <div className="flex gap-2">
                  <select
                    id="buddy-voice"
                    value={voiceName ?? ""}
                    onChange={(e) => setVoiceName(e.target.value || null)}
                    className="min-w-0 flex-1 rounded-card border border-line bg-base px-2 py-1.5 text-xs"
                  >
                    <option value="">Browser default</option>
                    {voices.map((v) => (
                      <option key={v.name} value={v.name}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => say(`Hi, I'm ${profile.name}. Ready when you are.`)}
                    className="rounded-card border border-line px-3 text-xs"
                  >
                    Test
                  </button>
                </div>
                <p className="mt-1 text-2xs text-faint">Uses the voices built into your browser. Custom voices come later.</p>
              </div>
            )}

            <div className="border-t border-line pt-3 text-2xs text-faint">
              {saved === "saved" && "Saved in this browser only. Accounts and syncing aren't built yet."}
              {saved === "failed" && <span className="text-warn">Couldn't save: this browser is blocking storage.</span>}
              {saved === "idle" && "Your buddy is saved in this browser when you finish."}
              {done && (
                <button type="button" onClick={startOver} className="ml-2 text-accent hover:underline">
                  Start over
                </button>
              )}
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
