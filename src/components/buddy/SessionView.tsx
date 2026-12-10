"use client";

/**
 * Live session — the trader is "on a call" with their buddy.
 *
 * Three columns: the levels and news the buddy is watching, the call itself,
 * and the trader's own rules plus their journal. Every panel is filled from
 * the same /api/buddy response the buddy's words came from, so the screen and
 * the voice can never disagree about a number.
 *
 * Hands-free mode keeps the mic open between turns, like a phone call: the
 * trader talks, the buddy answers out loud, and listening resumes when the
 * buddy finishes. It only exists where the browser has speech recognition;
 * elsewhere the control is disabled with the reason shown.
 */

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Card, cn } from "@/components/ui/primitives";
import { DataStateBadge } from "@/components/ui/DataStateBadge";
import type { BuddyProfile } from "@/lib/buddy/profile";
import {
  checkRules,
  fmt,
  recap,
  tradeResult,
  type NewsGuard,
  type RuleCheck,
  type SessionLevel,
  type TradeEntry,
} from "@/lib/buddy/session";
import type { Provenance, Sourced, TickerSnapshot } from "@/lib/schema/core";
import { isEcho, shouldInterrupt } from "@/lib/buddy/voice";
import {
  canSpeak,
  getRecognitionCtor,
  loadJournal,
  loadProfile,
  loadVoice,
  micErrorMessage,
  saveJournal,
  speak,
  type Recognition,
} from "./browser";

const TICKERS = ["QQQ", "SPY", "IWM", "DIA", "NVDA", "TSLA", "AAPL"] as const;

/** Panel refresh between turns. A minute keeps the news countdown and price honest without hammering the API. */
const REFRESH_MS = 60_000;

interface BuddyReplyJson {
  text: string;
  engine: "model" | "deterministic";
  engineLabel: string;
  caveats: string[];
}

interface SessionResponse {
  reply: BuddyReplyJson | null;
  ticker: string;
  snapshot: Sourced<TickerSnapshot> | null;
  levels: { data: SessionLevel[]; provenance: Provenance } | null;
  placement: string | null;
  rules: RuleCheck;
  news: NewsGuard;
  eventsProvenance: Provenance | null;
  error?: string;
}

type Line = { who: "buddy" | "you"; text: string; label?: string; caveats?: string[] };

const ROLE_STYLE: Record<SessionLevel["role"], string> = {
  ceiling: "text-up border-up/40",
  floor: "text-accent border-accent/40",
  flip: "text-warn border-warn/40",
  magnet: "text-mock border-mock/40",
};

export function SessionView() {
  const [hydrated, setHydrated] = useState(false);
  const [profile, setProfile] = useState<BuddyProfile | null>(null);
  const [voiceName, setVoiceName] = useState<string | null>(null);
  const [ticker, setTicker] = useState<string>("QQQ");
  const [state, setState] = useState<SessionResponse | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [speakAloud, setSpeakAloud] = useState(true);
  const [listening, setListening] = useState(false);
  const [handsFree, setHandsFree] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [ticked, setTicked] = useState<string[]>([]);
  const [journal, setJournal] = useState<TradeEntry[]>([]);
  const [started, setStarted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  const recRef = useRef<Recognition | null>(null);
  // The mic callback outlives renders; it calls the latest `send` through this
  // ref so it never talks to the API with a stale profile or ticker.
  const sendRef = useRef<(text: string) => Promise<void>>(async () => {});
  // What the buddy is saying right now, so the mic can tell her echo from the trader.
  const speakingRef = useRef("");
  const busyRef = useRef(false);
  const handsFreeRef = useRef(false);
  const transcriptRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setHydrated(true);
    setProfile(loadProfile());
    setVoiceName(loadVoice());
    setJournal(loadJournal());
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    transcriptRef.current?.scrollTo({ top: transcriptRef.current.scrollHeight, behavior: "smooth" });
  }, [lines]);

  const canListen = hydrated && getRecognitionCtor() !== null;
  const voiceOut = hydrated && canSpeak();
  // Client-side recompute for instant feedback as boxes are ticked; the same
  // pure function the server ran, so the numbers match.
  const rules = useMemo(() => checkRules(profile?.confluences ?? [], ticked), [profile, ticked]);

  const call = useCallback(
    async (body: { message?: string; opening?: boolean; refresh?: boolean }): Promise<SessionResponse | null> => {
      if (!profile) return null;
      try {
        const res = await fetch("/api/buddy", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ ...body, profile, ticker, ticked }),
        });
        const json = (await res.json()) as SessionResponse;
        if (!res.ok) {
          setError(json.error ?? "Your buddy couldn't load the session.");
          return null;
        }
        setError(null);
        setState(json);
        return json;
      } catch {
        setError("Couldn't reach Verity. Check your connection.");
        return null;
      }
    },
    [profile, ticker, ticked],
  );

  // Keep panels fresh between turns once the session has started.
  useEffect(() => {
    if (!started) return;
    const id = window.setInterval(() => void call({ refresh: true }), REFRESH_MS);
    return () => window.clearInterval(id);
  }, [started, call]);

  const listen = useCallback(() => {
    const Ctor = getRecognitionCtor();
    if (!Ctor || recRef.current) return;
    setMicError(null);
    const rec = new Ctor();
    rec.lang = "en-US";
    rec.interimResults = true;
    rec.continuous = false;
    let finalText = "";
    rec.onresult = (e) => {
      let text = "";
      finalText = "";
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i];
        if (!r) continue;
        text += r[0].transcript;
        if (r.isFinal) finalText += r[0].transcript;
      }
      if (speakingRef.current && isEcho(text, speakingRef.current)) {
        finalText = "";
        return;
      }
      // The trader is talking over her: she stops, like a person would.
      if (shouldInterrupt(text, speakingRef.current)) window.speechSynthesis?.cancel();
      setInput(text);
    };
    rec.onerror = (e) => {
      const msg = micErrorMessage(e.error);
      if (msg) {
        setMicError(msg);
        handsFreeRef.current = false;
        setHandsFree(false);
      }
    };
    rec.onend = () => {
      recRef.current = null;
      setListening(false);
      const said = finalText.trim();
      if (said && !isEcho(said, speakingRef.current) && !busyRef.current) void sendRef.current(said);
      else if (handsFreeRef.current) window.setTimeout(listen, 250);
    };
    recRef.current = rec;
    setListening(true);
    rec.start();
  }, []);

  function stopListening() {
    recRef.current?.stop();
  }

  async function say(text: string) {
    if (!speakAloud || !voiceOut) return;
    setSpeaking(true);
    speakingRef.current = text;
    // Mic open while she talks, so the trader can cut in.
    if (handsFreeRef.current) listen();
    await speak(text, voiceName);
    speakingRef.current = "";
    setSpeaking(false);
  }

  function interrupt() {
    if (typeof window !== "undefined" && window.speechSynthesis?.speaking) window.speechSynthesis.cancel();
  }

  async function send(text: string, opening = false) {
    const message = text.trim();
    if (!opening && !message) return;
    setInput("");
    if (!opening) setLines((l) => [...l, { who: "you", text: message }]);
    setBusy(true);
    busyRef.current = true;
    const res = await call(opening ? { opening: true } : { message });
    busyRef.current = false;
    setBusy(false);
    const reply = res?.reply;
    if (reply) {
      setLines((l) => [...l, { who: "buddy", text: reply.text, label: reply.engineLabel, caveats: reply.caveats }]);
      await say(reply.text);
    }
    if (handsFreeRef.current) listen();
  }

  sendRef.current = (text: string) => send(text);

  async function start() {
    setStarted(true);
    await send("", true);
  }

  function toggleHandsFree() {
    const next = !handsFree;
    setHandsFree(next);
    handsFreeRef.current = next;
    if (next) listen();
    else stopListening();
  }

  function toggleRule(r: string) {
    setTicked((t) => (t.includes(r) ? t.filter((x) => x !== r) : [...t, r]));
  }

  function updateJournal(next: TradeEntry[]) {
    setJournal(next);
    saveJournal(next);
  }

  // Changing ticker mid-session reloads the levels the buddy is watching.
  useEffect(() => {
    if (started) void call({ refresh: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ticker]);

  if (!hydrated) return <div className="text-sm text-faint">Loading your buddy…</div>;

  if (!profile) {
    return (
      <Card title="No buddy yet" className="mx-auto max-w-lg">
        <p className="text-sm text-muted">Teach your buddy how you trade first. It takes about two minutes.</p>
        <Link href="/buddy" className="mt-4 inline-block rounded-card bg-accent px-4 py-2.5 text-sm font-medium text-base">
          Set up your buddy
        </Link>
      </Card>
    );
  }

  const price = state?.snapshot?.data.price ?? null;
  const levels = state?.levels?.data ?? [];
  const news = state?.news ?? null;
  const eventAt = news?.event ? new Date(news.event.scheduledFor).getTime() : null;
  const secsToEvent = eventAt !== null ? Math.round((eventAt - now) / 1000) : null;
  const sessionRecap = recap(journal);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-semibold">Live session with {profile.name}</h1>
        <label className="flex items-center gap-2 text-xs text-muted">
          Watching
          <select value={ticker} onChange={(e) => setTicker(e.target.value)} className="rounded border border-line bg-base px-2 py-1 text-sm text-ink">
            {TICKERS.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
        </label>
        {state?.levels && <DataStateBadge provenance={state.levels.provenance} showAge />}
        <span className="text-2xs text-faint">
          Futures (MNQ/NQ) need a futures data provider, which isn't connected yet. {ticker} options gamma stands in.
        </span>
      </div>

      {error && <p className="rounded-card border border-unavailable/40 bg-unavailable/10 px-3 py-2 text-sm text-unavailable">{error}</p>}

      <div className="flex flex-wrap gap-4">
        {/* Levels + news */}
        <div className="flex min-w-0 flex-[1_1_280px] flex-col gap-4">
          <Card title="Levels">
            {levels.length === 0 ? (
              <p className="text-sm text-faint">{started ? "No gamma levels for this ticker right now." : "Start the session to load levels."}</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {ladder(levels, price).map((row, i) =>
                  row.kind === "price" ? (
                    <li key={`p-${i}`} className="tnum flex items-center gap-2 rounded bg-raised px-2 py-1.5 text-sm font-semibold">
                      <span className="h-2 w-2 rounded-full bg-ink" />
                      {ticker} {row.price.toFixed(2)}
                    </li>
                  ) : (
                    <li key={`${row.level.role}-${row.level.price}`} className={cn("tnum flex items-center justify-between rounded border px-2 py-1.5 text-sm", ROLE_STYLE[row.level.role])}>
                      <span className="text-2xs font-semibold uppercase tracking-wider">{row.level.role}</span>
                      <span>{fmt(row.level.price)}</span>
                    </li>
                  ),
                )}
              </ul>
            )}
            {state?.placement && <p className="mt-3 text-xs text-muted">Price is {state.placement}.</p>}
            <p className="mt-2 text-2xs text-faint">From options gamma. Assumes dealers are long calls and short puts, which is a model, not a measurement.</p>
          </Card>

          <Card title="News watch" action={state?.eventsProvenance ? <DataStateBadge provenance={state.eventsProvenance} /> : undefined}>
            {!news || !news.event ? (
              <p className="text-sm text-faint">{started ? "No high-impact news coming up." : "Start the session to load the calendar."}</p>
            ) : (
              <div className={cn("rounded-card border px-3 py-2.5", news.active ? "border-unavailable/50 bg-unavailable/10" : "border-line")}>
                <div className="flex items-center justify-between gap-2">
                  <span className={cn("text-2xs font-semibold uppercase tracking-wider", news.active ? "text-unavailable" : "text-warn")}>
                    {news.active ? "Inside your news window" : "Red folder"}
                  </span>
                  {secsToEvent !== null && <span className="tnum font-mono text-sm">{countdown(secsToEvent)}</span>}
                </div>
                <div className="mt-1 text-sm">{news.event.title}</div>
                <div className="text-2xs text-faint">
                  {new Date(news.event.scheduledFor).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit", timeZoneName: "short" })}
                </div>
                {news.rule ? (
                  <p className="mt-2 text-xs text-muted">Your rule: {news.rule}</p>
                ) : (
                  <p className="mt-2 text-xs text-faint">You have no news rule, so this is a heads-up only. Add one on the Buddy page.</p>
                )}
              </div>
            )}
          </Card>
        </div>

        {/* The call */}
        <div className="min-w-0 flex-[2_1_420px]">
          <Card
            title={
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={interrupt}
                  aria-label={speaking ? `Interrupt ${profile.name}` : profile.name}
                  title={speaking ? "Tap to interrupt" : undefined}
                  className={cn(
                    "flex h-9 w-9 items-center justify-center rounded-full border-2 border-accent bg-accent/15 text-sm font-semibold text-accent",
                    (speaking || busy) && "animate-pulse",
                  )}
                >
                  {profile.name.charAt(0)}
                </button>
                <div>
                  <div className="text-sm font-medium">{profile.name}</div>
                  <div className="text-2xs text-faint">
                    {!started ? "Not on a call" : speaking ? "Speaking…" : busy ? "Thinking…" : listening ? "Listening…" : "On call"}
                  </div>
                </div>
              </div>
            }
            action={
              <label className="flex items-center gap-2 text-xs text-muted">
                <input type="checkbox" checked={speakAloud && voiceOut} disabled={!voiceOut} onChange={(e) => setSpeakAloud(e.target.checked)} />
                {voiceOut ? "Voice" : "No voice in this browser"}
              </label>
            }
          >
            {!started ? (
              <div className="flex flex-col items-center gap-3 py-10 text-center">
                <p className="max-w-sm text-sm text-muted">
                  {profile.name} will brief you on today&apos;s levels and news, then stay on the call while you trade.
                </p>
                <button type="button" onClick={start} className="min-h-[44px] rounded-card bg-accent px-6 text-sm font-medium text-base">
                  Start session
                </button>
              </div>
            ) : (
              <>
                <div ref={transcriptRef} className="flex h-[380px] flex-col gap-3 overflow-y-auto pr-1" aria-live="polite">
                  {lines.map((l, i) => (
                    <div
                      key={i}
                      className={cn(
                        "max-w-[88%] rounded-card px-3 py-2 text-sm leading-relaxed",
                        l.who === "buddy" ? "self-start border border-accent/30 bg-accent/10" : "self-end bg-raised",
                      )}
                    >
                      <div className={cn("mb-0.5 text-2xs font-medium uppercase tracking-wider", l.who === "buddy" ? "text-accent" : "text-faint")}>
                        {l.who === "buddy" ? profile.name : "You"}
                      </div>
                      {l.text}
                      {l.who === "buddy" && (l.label || (l.caveats && l.caveats.length > 0)) && (
                        <details className="mt-1.5 text-2xs text-faint">
                          <summary className="cursor-pointer">{l.label}</summary>
                          <ul className="mt-1 list-disc pl-4">
                            {l.caveats?.map((c) => (
                              <li key={c}>{c}</li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </div>
                  ))}
                  {busy && <div className="self-start text-xs text-faint">{profile.name} is thinking…</div>}
                </div>

                <div className="mt-3 flex flex-wrap gap-1.5">
                  {["Brief me", "Levels?", "Check my setup", "Any news?", "I'm nervous"].map((q) => (
                    <button key={q} type="button" disabled={busy} onClick={() => void send(q)} className="rounded-full border border-line px-3 py-1.5 text-xs text-muted hover:text-ink disabled:opacity-40">
                      {q}
                    </button>
                  ))}
                </div>

                <form
                  className="mt-3 flex flex-wrap gap-2 border-t border-line pt-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send(input);
                  }}
                >
                  <label htmlFor="buddy-say" className="sr-only">
                    Say something to {profile.name}
                  </label>
                  <input
                    id="buddy-say"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder={`Talk to ${profile.name}…`}
                    className="min-h-[44px] min-w-0 flex-1 rounded-card border border-line bg-base px-3 text-sm placeholder:text-faint focus:border-accent focus:outline-none"
                  />
                  <button type="submit" disabled={busy || !input.trim()} className="min-h-[44px] rounded-card border border-line px-4 text-sm disabled:opacity-40">
                    Send
                  </button>
                  <button
                    type="button"
                    onClick={toggleHandsFree}
                    disabled={!canListen}
                    title={canListen ? undefined : "This browser has no speech recognition. Try Chrome or Edge."}
                    className={cn(
                      "min-h-[44px] rounded-card px-4 text-sm font-medium",
                      handsFree ? "bg-down text-base" : "bg-accent text-base",
                      !canListen && "cursor-not-allowed opacity-40",
                    )}
                  >
                    {handsFree ? "End hands-free" : "Hands-free call"}
                  </button>
                </form>
                <p className="mt-2 text-2xs text-faint">
                  {canListen
                    ? handsFree
                      ? "Just talk, even over her: she stops when you cut in. Or tap her icon."
                      : "Type, or start a hands-free call and just talk."
                    : "Voice input isn't available in this browser. Typing works."}
                </p>
                {micError && <p className="mt-1 text-xs text-warn">{micError}</p>}
              </>
            )}
          </Card>
        </div>

        {/* Rules + journal */}
        <div className="flex min-w-0 flex-[1_1_300px] flex-col gap-4">
          <Card title="Your rules" action={<span className="tnum text-sm font-semibold">{rules.met} / {rules.total}</span>}>
            {profile.confluences.length === 0 ? (
              <p className="text-sm text-faint">No entry rules yet. Add them on the Buddy page.</p>
            ) : (
              <ul className="flex flex-col gap-1.5">
                {profile.confluences.map((c) => (
                  <li key={c}>
                    <label className={cn("flex min-h-[40px] cursor-pointer items-center gap-2.5 rounded-card border px-3 text-sm", ticked.includes(c) ? "border-up/50 bg-up/10 text-up" : "border-line")}>
                      <input type="checkbox" checked={ticked.includes(c)} onChange={() => toggleRule(c)} />
                      {c}
                    </label>
                  </li>
                ))}
              </ul>
            )}
            <div className="mt-3 flex gap-2">
              <button type="button" disabled={!started || busy} onClick={() => void send("Check my setup")} className="min-h-[40px] flex-1 rounded-card bg-accent text-sm font-medium text-base disabled:opacity-40">
                Ask {profile.name} to check
              </button>
              <button type="button" onClick={() => setTicked([])} className="min-h-[40px] rounded-card border border-line px-3 text-xs">
                Clear
              </button>
            </div>
            <p className="mt-2 text-2xs text-faint">Tick what you see on your chart. Verity doesn&apos;t read your chart, so the score is your own read.</p>
          </Card>

          <JournalCard
            ticker={ticker}
            price={price}
            rules={rules}
            ticked={ticked}
            newsActive={news?.active ?? false}
            journal={journal}
            onChange={updateJournal}
          />

          <Card title="Session recap">
            <div className="grid grid-cols-3 gap-2 text-center">
              <div>
                <div className="tnum text-lg font-semibold">{sessionRecap.trades}</div>
                <div className="text-2xs text-faint">Trades</div>
              </div>
              <div>
                <div className="tnum text-lg font-semibold">
                  {sessionRecap.wins}–{sessionRecap.losses}
                </div>
                <div className="text-2xs text-faint">Won–lost</div>
              </div>
              <div>
                <div className={cn("tnum text-lg font-semibold", (sessionRecap.totalR ?? 0) > 0 ? "text-up" : (sessionRecap.totalR ?? 0) < 0 ? "text-down" : "")}>
                  {sessionRecap.totalR === null ? "—" : `${sessionRecap.totalR > 0 ? "+" : ""}${sessionRecap.totalR}R`}
                </div>
                <div className="text-2xs text-faint">Total</div>
              </div>
            </div>
            <ul className="mt-3 flex flex-col gap-1 text-xs text-muted">
              {sessionRecap.notes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}

function JournalCard({
  ticker,
  price,
  rules,
  ticked,
  newsActive,
  journal,
  onChange,
}: {
  ticker: string;
  price: number | null;
  rules: RuleCheck;
  ticked: string[];
  newsActive: boolean;
  journal: TradeEntry[];
  onChange: (next: TradeEntry[]) => void;
}) {
  const [side, setSide] = useState<"long" | "short">("long");
  const [entry, setEntry] = useState("");
  const [stop, setStop] = useState("");
  const [note, setNote] = useState("");
  const [closing, setClosing] = useState<Record<string, string>>({});

  function log() {
    const e = Number(entry);
    if (!Number.isFinite(e) || entry.trim() === "") return;
    const s = stop.trim() === "" ? null : Number(stop);
    const t: TradeEntry = {
      id: `t-${Date.now()}`,
      at: new Date().toISOString(),
      instrument: ticker,
      side,
      entry: e,
      stop: s !== null && Number.isFinite(s) ? s : null,
      exit: null,
      rulesMet: ticked.filter((x) => rules.total > 0 && !rules.missing.includes(x)),
      rulesTotal: rules.total,
      enteredDuringNews: newsActive,
      note: note.trim(),
    };
    onChange([t, ...journal]);
    setEntry("");
    setStop("");
    setNote("");
  }

  function close(id: string) {
    const x = Number(closing[id]);
    if (!Number.isFinite(x) || (closing[id] ?? "").trim() === "") return;
    onChange(journal.map((t) => (t.id === id ? { ...t, exit: x } : t)));
  }

  return (
    <Card title="Journal">
      <div className="flex flex-col gap-2">
        <div className="flex gap-1.5" role="group" aria-label="Side">
          {(["long", "short"] as const).map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSide(s)}
              aria-pressed={side === s}
              className={cn("min-h-[36px] flex-1 rounded-card border text-xs font-semibold uppercase", side === s ? (s === "long" ? "border-up bg-up/15 text-up" : "border-down bg-down/15 text-down") : "border-line text-muted")}
            >
              {s}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <label className="flex-1 text-2xs text-faint">
            Entry
            <input inputMode="decimal" value={entry} onChange={(e) => setEntry(e.target.value)} placeholder={price !== null ? price.toFixed(2) : ""} className="mt-0.5 w-full rounded border border-line bg-base px-2 py-1.5 text-sm text-ink" />
          </label>
          <label className="flex-1 text-2xs text-faint">
            Stop
            <input inputMode="decimal" value={stop} onChange={(e) => setStop(e.target.value)} className="mt-0.5 w-full rounded border border-line bg-base px-2 py-1.5 text-sm text-ink" />
          </label>
        </div>
        <label className="text-2xs text-faint">
          Note
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Why you took it" className="mt-0.5 w-full rounded border border-line bg-base px-2 py-1.5 text-sm text-ink" />
        </label>
        <button type="button" onClick={log} disabled={entry.trim() === ""} className="min-h-[40px] rounded-card border border-line text-sm disabled:opacity-40">
          Log trade · rules {rules.met}/{rules.total}
          {newsActive ? " · inside news window" : ""}
        </button>
        <p className="text-2xs text-faint">Saved in this browser only. Verity doesn&apos;t place trades; this is your record.</p>
      </div>

      {journal.length > 0 && (
        <ul className="mt-3 flex max-h-64 flex-col gap-2 overflow-y-auto border-t border-line pt-3">
          {journal.map((t) => {
            const r = tradeResult(t);
            return (
              <li key={t.id} className="rounded-card border border-line px-2.5 py-2 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className={cn("font-semibold uppercase", t.side === "long" ? "text-up" : "text-down")}>
                    {t.side} {t.instrument}
                  </span>
                  <span className="tnum text-faint">{new Date(t.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}</span>
                </div>
                <div className="tnum mt-0.5 text-muted">
                  {fmt(t.entry)}
                  {t.exit !== null ? ` → ${fmt(t.exit)}` : ""}
                  {t.stop !== null ? ` · stop ${fmt(t.stop)}` : ""} · rules {t.rulesMet.length}/{t.rulesTotal}
                </div>
                {r.points !== null ? (
                  <div className={cn("tnum mt-0.5 font-semibold", r.points > 0 ? "text-up" : r.points < 0 ? "text-down" : "")}>
                    {r.points > 0 ? "+" : ""}
                    {r.points} pts{r.r !== null ? ` · ${r.r > 0 ? "+" : ""}${r.r}R` : ""}
                  </div>
                ) : (
                  <div className="mt-1.5 flex gap-1.5">
                    <label className="sr-only" htmlFor={`exit-${t.id}`}>
                      Exit price
                    </label>
                    <input
                      id={`exit-${t.id}`}
                      inputMode="decimal"
                      placeholder="Exit"
                      value={closing[t.id] ?? ""}
                      onChange={(e) => setClosing((c) => ({ ...c, [t.id]: e.target.value }))}
                      className="w-24 rounded border border-line bg-base px-2 py-1 text-xs"
                    />
                    <button type="button" onClick={() => close(t.id)} className="rounded border border-line px-2 text-xs">
                      Close
                    </button>
                  </div>
                )}
                {t.enteredDuringNews && <div className="mt-0.5 text-2xs text-unavailable">Entered inside your news window</div>}
                {t.note && <div className="mt-0.5 text-2xs text-faint">{t.note}</div>}
              </li>
            );
          })}
        </ul>
      )}
      {journal.length > 0 && (
        <button
          type="button"
          onClick={() => {
            if (window.confirm("Clear every trade in this journal? This can't be undone.")) onChange([]);
          }}
          className="mt-2 text-2xs text-faint hover:text-ink"
        >
          Clear journal
        </button>
      )}
    </Card>
  );
}

type LadderRow = { kind: "level"; level: SessionLevel } | { kind: "price"; price: number };

/** Levels high to low with the current price slotted in where it sits. */
function ladder(levels: SessionLevel[], price: number | null): LadderRow[] {
  const rows: LadderRow[] = [];
  let placed = price === null;
  for (const l of levels) {
    if (!placed && price !== null && price >= l.price) {
      rows.push({ kind: "price", price });
      placed = true;
    }
    rows.push({ kind: "level", level: l });
  }
  if (!placed && price !== null) rows.push({ kind: "price", price });
  return rows;
}

function countdown(secs: number): string {
  if (secs < 0) return "released";
  const d = Math.floor(secs / 86_400);
  const h = Math.floor((secs % 86_400) / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${m}:${String(s).padStart(2, "0")}`;
}
