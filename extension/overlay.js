/**
 * The floating buddy. Injected into the current tab only when the trader
 * clicks "Show my buddy on this tab"; nothing runs on a page they didn't ask
 * for.
 *
 * Built in a closed shadow root so the charting site's CSS can't break it and
 * it can't break the charting site. Every piece of text is set with
 * textContent, never innerHTML: this runs inside someone else's page, and a
 * buddy reply or an event title must never become markup there.
 *
 * Same promises as the website: levels, news and the rules score come from
 * the Verity app; the buddy reminds the trader of their own rules and never
 * tells them to buy or sell; voice controls that the browser can't support
 * are disabled with the reason shown.
 */

(function verityBuddyOverlay() {
  if (window.__verityBuddy) {
    window.__verityBuddy.show();
    return;
  }

  const host = document.createElement("div");
  host.style.cssText = "position:fixed;z-index:2147483646;right:20px;bottom:20px;";
  const root = host.attachShadow({ mode: "closed" });
  document.documentElement.appendChild(host);

  const style = document.createElement("style");
  style.textContent = `
    :host { all: initial; }
    * { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; }
    .panel { width: 340px; max-height: 78vh; display: flex; flex-direction: column; background: #0f1115; color: #e8ecf3; border: 1px solid #262a33; border-radius: 14px; box-shadow: 0 18px 50px rgba(0,0,0,.55); overflow: hidden; font-size: 13px; }
    .head { display: flex; align-items: center; gap: 10px; padding: 10px 12px; border-bottom: 1px solid #262a33; cursor: move; user-select: none; }
    .orb { width: 34px; height: 34px; border-radius: 50%; border: 2px solid #7aa2f7; background: rgba(122,162,247,.15); color: #7aa2f7; display: flex; align-items: center; justify-content: center; font-weight: 700; flex: none; }
    .orb.live { animation: pulse 1s ease-in-out infinite; }
    @keyframes pulse { 50% { box-shadow: 0 0 0 6px rgba(122,162,247,.18); } }
    .who { flex: 1; min-width: 0; }
    .name { font-weight: 600; }
    .state { font-size: 11px; color: #949dad; }
    .icon { background: none; border: 0; color: #949dad; font-size: 18px; width: 32px; height: 32px; cursor: pointer; border-radius: 6px; }
    .icon:hover { color: #e8ecf3; background: #16191f; }
    .strip { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px 12px; border-bottom: 1px solid #262a33; }
    .chip { border: 1px solid #262a33; border-radius: 999px; padding: 3px 8px; font-size: 11px; font-variant-numeric: tabular-nums; }
    .chip.ceiling { color: #2dc4a8; border-color: rgba(45,196,168,.4); }
    .chip.floor { color: #7aa2f7; border-color: rgba(122,162,247,.4); }
    .chip.flip { color: #e9c46a; border-color: rgba(233,196,106,.4); }
    .chip.magnet { color: #a084e8; border-color: rgba(160,132,232,.4); }
    .chip.price { background: #16191f; font-weight: 700; }
    .chip.mock { color: #a084e8; border-color: rgba(160,132,232,.4); font-weight: 700; }
    .news { padding: 8px 12px; border-bottom: 1px solid #262a33; font-size: 12px; color: #949dad; }
    .news.active { color: #d67070; background: rgba(214,112,112,.08); }
    .log { flex: 1; overflow-y: auto; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; min-height: 140px; }
    .msg { max-width: 90%; padding: 7px 10px; border-radius: 10px; line-height: 1.45; }
    .msg.buddy { align-self: flex-start; background: rgba(122,162,247,.1); border: 1px solid rgba(122,162,247,.3); }
    .msg.you { align-self: flex-end; background: #16191f; }
    .msg.ind { align-self: flex-start; background: rgba(74,222,128,.08); border: 1px solid rgba(74,222,128,.35); font-family: ui-monospace, monospace; font-size: 12px; }
    .msg small { display: block; margin-top: 4px; color: #636b7a; font-size: 10px; }
    .rules { padding: 8px 12px; border-top: 1px solid #262a33; display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    .rules .score { font-weight: 700; font-variant-numeric: tabular-nums; margin-right: 4px; }
    .rule { border: 1px solid #262a33; background: transparent; color: #949dad; border-radius: 999px; padding: 5px 9px; font-size: 11px; cursor: pointer; }
    .rule.on { color: #2dc4a8; border-color: rgba(45,196,168,.5); background: rgba(45,196,168,.1); }
    .quick { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 12px 8px; }
    .quick button { border: 1px solid #262a33; background: transparent; color: #949dad; border-radius: 999px; padding: 5px 9px; font-size: 11px; cursor: pointer; }
    form { display: flex; gap: 6px; padding: 8px 12px 12px; border-top: 1px solid #262a33; }
    input { flex: 1; min-width: 0; min-height: 38px; border: 1px solid #262a33; border-radius: 8px; background: #090a0d; color: #e8ecf3; padding: 0 10px; font-size: 13px; }
    .btn { min-height: 38px; border: 0; border-radius: 8px; padding: 0 12px; font-weight: 600; font-size: 13px; cursor: pointer; background: #7aa2f7; color: #090a0d; }
    .btn.on { background: #f0984a; }
    .btn:disabled { opacity: .4; cursor: not-allowed; }
    .foot { padding: 0 12px 10px; font-size: 10px; color: #636b7a; display: flex; justify-content: space-between; gap: 8px; }
    .foot a { color: #7aa2f7; text-decoration: none; }
    .start { padding: 22px 16px; text-align: center; color: #949dad; display: flex; flex-direction: column; gap: 12px; align-items: center; }
    .bubble { width: 56px; height: 56px; border-radius: 50%; border: 2px solid #7aa2f7; background: #0f1115; color: #7aa2f7; font-weight: 700; font-size: 20px; cursor: pointer; box-shadow: 0 10px 30px rgba(0,0,0,.5); }
  `;
  root.appendChild(style);

  // ---- tiny DOM helper: text only, never HTML ------------------------------
  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  // ---- state ----------------------------------------------------------------
  const state = {
    profile: null,
    voice: null,
    appUrl: "",
    ticked: [],
    started: false,
    busy: false,
    speaking: false,
    listening: false,
    handsFree: false,
    session: null,
    indicatorVoice: true,
  };
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  const canSpeak = "speechSynthesis" in window;
  let rec = null;

  // ---- layout ---------------------------------------------------------------
  const panel = el("div", "panel");
  const head = el("div", "head");
  const orb = el("div", "orb", "V");
  const who = el("div", "who");
  const nameEl = el("div", "name", "Verity Buddy");
  const stateEl = el("div", "state", "Loading…");
  who.append(nameEl, stateEl);
  const minBtn = el("button", "icon", "–");
  minBtn.title = "Minimise";
  const closeBtn = el("button", "icon", "×");
  closeBtn.title = "Close";
  head.append(orb, who, minBtn, closeBtn);

  const strip = el("div", "strip");
  const news = el("div", "news");
  const log = el("div", "log");
  log.setAttribute("aria-live", "polite");
  const quick = el("div", "quick");
  const rules = el("div", "rules");
  const form = el("form");
  const input = el("input");
  input.placeholder = "Talk to your buddy…";
  const sendBtn = el("button", "btn", "Send");
  sendBtn.type = "submit";
  const micBtn = el("button", "btn", "Hands-free");
  micBtn.type = "button";
  form.append(input, sendBtn, micBtn);
  const foot = el("div", "foot");

  const bubble = el("button", "bubble", "V");
  bubble.style.display = "none";
  bubble.title = "Open your buddy";

  root.append(panel, bubble);

  // ---- helpers --------------------------------------------------------------
  function setState(text) {
    stateEl.textContent = text;
    orb.classList.toggle("live", state.speaking || state.busy || state.listening);
  }
  function statusText() {
    if (!state.started) return "Not on a call";
    if (state.speaking) return "Speaking…";
    if (state.busy) return "Thinking…";
    if (state.listening) return "Listening…";
    return "On call · Verity extension";
  }
  function addMsg(who, text, label) {
    const m = el("div", `msg ${who}`, text);
    if (label) m.append(el("small", "", label));
    log.append(m);
    log.scrollTop = log.scrollHeight;
  }
  function fmt(n) {
    return Number.isInteger(n) ? String(n) : n.toFixed(2);
  }
  let speakingText = "";
  function speak(text, opts) {
    return new Promise((resolve) => {
      if (!canSpeak) return resolve();
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      const v = window.speechSynthesis.getVoices().find((x) => x.name === state.voice);
      if (v) u.voice = v;
      if (opts && opts.indicator) {
        // The indicator gets its own sound: lower and quicker than the buddy.
        u.pitch = 0.6;
        u.rate = 1.15;
      }
      speakingText = text;
      const done = () => {
        speakingText = "";
        resolve();
      };
      u.onend = done;
      u.onerror = done;
      window.speechSynthesis.speak(u);
    });
  }
  function interrupt() {
    if (canSpeak && window.speechSynthesis.speaking) window.speechSynthesis.cancel();
  }

  /**
   * Was this "speech" just the buddy's own voice coming back through the mic?
   * Laptop speakers feed the microphone, so while the buddy talks the
   * recogniser hears her. Treat it as an echo when most of what was heard is
   * words she is saying right now. Mirrors isEcho() in lib/buddy/voice.ts.
   */
  function isEcho(heard) {
    if (!speakingText) return false;
    const words = (t) => t.toLowerCase().replace(/[^a-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
    const h = words(heard);
    if (h.length === 0) return true;
    const said = new Set(words(speakingText));
    const hits = h.filter((w) => said.has(w)).length;
    return hits / h.length >= 0.6;
  }

  // ---- the chart ------------------------------------------------------------
  /**
   * Read what the charting page shows as text: the tab title (symbol, price,
   * change) and the legend rows (instrument and indicators with values).
   * Tuned on TradingView's layout; on other sites only the title is used.
   */
  function readChart() {
    const root = document.querySelector('[class*="legend-"]');
    let rows = [];
    if (root) {
      rows = [...root.querySelectorAll('[class*="item-"]')]
        .filter((r) => /(^|\s)(series|study)-/.test(r.className))
        .map((r) => r.innerText.split("\n").map((t) => t.trim()).filter(Boolean).join(" | "))
        .filter(Boolean);
    }
    return { title: document.title.slice(0, 200), site: location.hostname, legend: [...new Set(rows)].slice(0, 20) };
  }

  async function capture() {
    // Hide the buddy for the shot so it reads the chart, not itself.
    host.style.visibility = "hidden";
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    let image = null;
    try {
      const res = await chrome.runtime.sendMessage({ type: "capture" });
      image = res && res.image;
    } catch {
      image = null;
    }
    host.style.visibility = "";
    return image;
  }

  // ---- your indicator, out loud ----------------------------------------------
  const norm = (t) => t.toLowerCase().replace(/[^a-z0-9]/g, "");
  let lastIndicator = null;
  let lastSpokeAt = 0;
  function myIndicatorRow() {
    const wanted = (state.profile && state.profile.indicators) || [];
    if (wanted.length === 0) return null;
    for (const row of readChart().legend) {
      const parts = row.split(" | ");
      const name = norm(parts.slice(0, 2).join(" "));
      if (wanted.some((w) => norm(w) && (name.includes(norm(w)) || norm(w).includes(norm(parts[0] || ""))))) return parts;
    }
    return null;
  }
  /**
   * Speak when the trader's indicator changes state: a value appears or
   * disappears (a signal plot goes from ∅ to a number), or any word in its
   * row changes (LONG to SHORT). Ticking numbers alone stay quiet, or it would
   * never stop talking. At most once every 8 seconds.
   */
  function watchIndicator() {
    if (!state.started || !state.indicatorVoice) return;
    const parts = myIndicatorRow();
    if (!parts) return;
    const shape = parts.map((p) => (p === "∅" ? "∅" : /^[+\-−]?[\d,.]+%?$/.test(p) ? "#" : p)).join("|");
    if (lastIndicator !== null && shape !== lastIndicator && Date.now() - lastSpokeAt > 8000 && !state.speaking && !state.busy) {
      const name = parts[0];
      const values = parts.slice(1).filter((p) => p !== "∅").join(", ");
      const line = values ? `${name}: ${values}` : `${name} cleared`;
      lastSpokeAt = Date.now();
      addMsg("ind", line, "Your indicator");
      state.speaking = true;
      setState(statusText());
      speak(line, { indicator: true }).then(() => {
        state.speaking = false;
        setState(statusText());
      });
    }
    lastIndicator = shape;
  }
  setInterval(watchIndicator, 1500);

  function renderPanels() {
    const s = state.session;
    strip.replaceChildren();
    const c = s && s.chart ? s.chart.data : null;
    if (c) {
      strip.append(el("span", "chip price", `${c.symbol} ${c.price !== null ? c.price.toLocaleString("en-US", { minimumFractionDigits: 2 }) : ""}`));
      strip.append(el("span", "chip mock", "FROM YOUR CHART · " + s.chart.provenance.state));
    }
    const sameSymbol = !c || c.symbol.toUpperCase() === (s && s.ticker);
    if (s && s.levels) {
      if (!sameSymbol) strip.append(el("span", "chip", `${s.ticker} gamma (stand-in):`));
      if (s.levels.provenance.state !== "LIVE") strip.append(el("span", "chip mock", s.levels.provenance.state));
      const price = s.snapshot && sameSymbol ? s.snapshot.data.price : null;
      let placed = price === null;
      for (const l of s.levels.data) {
        if (!placed && price >= l.price) {
          strip.append(el("span", "chip price", `${s.ticker} ${price.toFixed(2)}`));
          placed = true;
        }
        strip.append(el("span", `chip ${l.role}`, `${l.role} ${fmt(l.price)}`));
      }
      if (!placed) strip.append(el("span", "chip price", `${s.ticker} ${price.toFixed(2)}`));
    } else {
      strip.append(el("span", "chip", state.started ? "No levels right now" : "Levels load when you start"));
    }

    news.classList.toggle("active", !!(s && s.news && s.news.active));
    if (s && s.news && s.news.event) {
      const mins = s.news.minutesUntil;
      const when = mins === null ? "" : mins > 90 ? new Date(s.news.event.scheduledFor).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit", timeZoneName: "short" }) : mins >= 0 ? `in ${mins} min` : "just released";
      news.textContent = `${s.news.active ? "Inside your news window · " : "Red folder · "}${s.news.event.title} ${when}`;
    } else {
      news.textContent = state.started ? "No high-impact news coming up." : "News loads when you start.";
    }

    rules.replaceChildren();
    const conf = state.profile ? state.profile.confluences : [];
    const met = conf.filter((c) => state.ticked.includes(c)).length;
    rules.append(el("span", "score", `${met}/${conf.length}`));
    for (const c of conf) {
      const b = el("button", `rule${state.ticked.includes(c) ? " on" : ""}`, c);
      b.type = "button";
      b.addEventListener("click", () => {
        state.ticked = state.ticked.includes(c) ? state.ticked.filter((x) => x !== c) : [...state.ticked, c];
        renderPanels();
      });
      rules.append(b);
    }
  }

  async function call(body) {
    const chart = readChart();
    const image = body.refresh ? null : await capture();
    const res = await chrome.runtime.sendMessage({ type: "buddy", body: { ...body, ticker: "QQQ", ticked: state.ticked, chart, image } });
    if (!res || res.error) {
      addMsg("buddy", res && res.error ? res.error : "Couldn't reach Verity.");
      return null;
    }
    state.session = res;
    renderPanels();
    return res;
  }

  async function send(text, opening) {
    const message = (text || "").trim();
    if (!opening && !message) return;
    input.value = "";
    if (!opening) addMsg("you", message);
    state.busy = true;
    setState(statusText());
    const res = await call(opening ? { opening: true } : { message });
    state.busy = false;
    if (res && res.reply) {
      addMsg("buddy", res.reply.text, res.reply.engineLabel);
      state.speaking = true;
      setState(statusText());
      // The mic stays open while she talks, so the trader can cut in.
      if (state.handsFree) listen();
      await speak(res.reply.text);
      state.speaking = false;
    }
    setState(statusText());
    if (state.handsFree) listen();
  }

  function listen() {
    if (!Recognition || rec) return;
    rec = new Recognition();
    rec.lang = "en-US";
    rec.interimResults = true;
    rec.continuous = false;
    let finalText = "";
    rec.onresult = (e) => {
      let text = "";
      finalText = "";
      for (let i = 0; i < e.results.length; i++) {
        text += e.results[i][0].transcript;
        if (e.results[i].isFinal) finalText += e.results[i][0].transcript;
      }
      if (state.speaking && isEcho(text)) {
        finalText = "";
        return;
      }
      // Two real words while she's talking: she stops, like a person would.
      if (state.speaking && text.trim().split(/\s+/).length >= 2) interrupt();
      input.value = text;
    };
    rec.onerror = (e) => {
      if (e.error === "not-allowed" || e.error === "service-not-allowed") {
        addMsg("buddy", "This site blocked the microphone. Allow it for this site, or type.");
        stopHandsFree();
      }
    };
    rec.onend = () => {
      rec = null;
      state.listening = false;
      setState(statusText());
      const said = finalText.trim();
      if (said && !isEcho(said) && !state.busy) send(said);
      else if (state.handsFree) setTimeout(listen, 250);
    };
    state.listening = true;
    setState(statusText());
    rec.start();
  }
  function stopHandsFree() {
    state.handsFree = false;
    micBtn.classList.remove("on");
    micBtn.textContent = "Hands-free";
    if (rec) rec.stop();
  }

  function showStart() {
    const box = el("div", "start");
    box.append(el("div", "", `${state.profile.name} will brief you on levels and news, then stay on the call while you trade.`));
    const go = el("button", "btn", "Start session");
    go.type = "button";
    go.addEventListener("click", async () => {
      state.started = true;
      box.remove();
      panel.insertBefore(log, quick);
      await send("", true);
    });
    box.append(go);
    panel.insertBefore(box, quick);
  }

  // ---- wiring ---------------------------------------------------------------
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (!state.started) return;
    send(input.value);
  });
  if (!Recognition) {
    micBtn.disabled = true;
    micBtn.title = "This browser has no speech recognition. Typing works.";
  }
  micBtn.addEventListener("click", () => {
    if (!state.started) return;
    if (state.handsFree) return stopHandsFree();
    state.handsFree = true;
    micBtn.classList.add("on");
    micBtn.textContent = "End";
    listen();
  });
  for (const q of ["Brief me", "Levels?", "Check my setup", "Any news?"]) {
    const b = el("button", "", q);
    b.type = "button";
    b.addEventListener("click", () => state.started && !state.busy && send(q));
    quick.append(b);
  }
  // Tap her face to stop her mid-sentence.
  orb.style.cursor = "pointer";
  orb.title = "Tap to interrupt";
  orb.addEventListener("click", interrupt);
  const indBtn = el("button", "", "Indicator voice: on");
  indBtn.type = "button";
  indBtn.addEventListener("click", () => {
    state.indicatorVoice = !state.indicatorVoice;
    indBtn.textContent = `Listening to ${state.profile.indicators[0]}: ${state.indicatorVoice ? "on" : "off"}`;
  });
  quick.append(indBtn);
  closeBtn.addEventListener("click", () => {
    stopHandsFree();
    if (canSpeak) window.speechSynthesis.cancel();
    host.remove();
    delete window.__verityBuddy;
  });
  minBtn.addEventListener("click", () => {
    panel.style.display = "none";
    bubble.style.display = "block";
  });
  bubble.addEventListener("click", () => {
    panel.style.display = "flex";
    bubble.style.display = "none";
  });

  // Drag by the header.
  let drag = null;
  head.addEventListener("pointerdown", (e) => {
    if (e.target instanceof HTMLButtonElement) return;
    const r = host.getBoundingClientRect();
    drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
    head.setPointerCapture(e.pointerId);
  });
  head.addEventListener("pointermove", (e) => {
    if (!drag) return;
    host.style.left = `${Math.max(0, Math.min(window.innerWidth - 60, e.clientX - drag.dx))}px`;
    host.style.top = `${Math.max(0, Math.min(window.innerHeight - 60, e.clientY - drag.dy))}px`;
    host.style.right = "auto";
    host.style.bottom = "auto";
  });
  head.addEventListener("pointerup", () => (drag = null));

  // Refresh levels and news between turns, like the website does.
  setInterval(() => state.started && call({ refresh: true }), 60000);

  // ---- boot -----------------------------------------------------------------
  panel.append(head, strip, news, quick, rules, form, foot);
  chrome.runtime.sendMessage({ type: "settings" }).then((s) => {
    state.appUrl = s.appUrl;
    state.profile = s.profile;
    state.voice = s.voice;
    const link = el("a", "", "Open full session ↗");
    link.href = `${s.appUrl}/session`;
    link.target = "_blank";
    link.rel = "noopener";
    foot.append(el("span", "", "Your call. Verity never places trades."), link);
    if (!s.profile) {
      nameEl.textContent = "No buddy yet";
      setState("Set one up in your Verity app first");
      addMsg("buddy", "Open your Verity app, set up your buddy on the Buddy page, then click Show my buddy again.");
      panel.insertBefore(log, quick);
      form.style.display = "none";
      return;
    }
    nameEl.textContent = state.profile.name;
    if (!state.profile.indicators || state.profile.indicators.length === 0) {
      state.indicatorVoice = false;
      indBtn.textContent = "No indicator set: add one on the Buddy page";
      indBtn.disabled = true;
    } else {
      indBtn.textContent = `Listening to ${state.profile.indicators[0]}: on`;
    }
    orb.textContent = state.profile.name.charAt(0).toUpperCase();
    bubble.textContent = orb.textContent;
    setState(statusText());
    renderPanels();
    showStart();
  });

  window.__verityBuddy = {
    show() {
      panel.style.display = "flex";
      bubble.style.display = "none";
    },
  };
})();
