/**
 * The buddy's safety story, tested end to end:
 *  - the rules-based buddy only ever says numbers that are in its package;
 *  - the news guard outranks a setup check;
 *  - a model reply with an invented figure never reaches the trader.
 */

import { afterEach, describe, expect, it, vi } from "vitest";
import type { EconomicEvent, VerityContextPackage } from "@/lib/schema/core";
import { provenance, sourced } from "@/lib/providers/provenance";
import { checkGrounding } from "@/lib/ai/grounding";
import { DeterministicBuddy, detectIntent, groundingPackage, ModelBuddy, type BuddyContext } from "../buddyReasoner";
import { applyAnswer, emptyProfile } from "../profile";
import { buildLevels, checkRules, newsGuard } from "../session";
import { parseChart } from "../chart";

const prov = provenance("MOCK", "test");
const cpi: EconomicEvent = { id: "e1", kind: "cpi", title: "Consumer Price Index", scheduledFor: "2026-12-09T13:30:00Z", importance: "high", tickers: [] };

function ctx(over: Partial<BuddyContext> = {}, now = new Date("2026-12-09T13:00:00Z")): BuddyContext {
  let profile = emptyProfile();
  profile = applyAnswer(profile, "confluences", "order block, OTE zone and fair value gap");
  profile = applyAnswer(profile, "noTrade", "no trades 10 minutes before red folder news");
  profile = applyAnswer(profile, "risk", "stop just past the level");
  const gex = {
    ticker: "QQQ", spot: 592.1, totalGamma: 1, positiveGamma: 1, negativeGamma: 0, zeroGamma: null, gammaFlip: 588.5,
    callWall: 600, putWall: 580, byStrike: [], byExpiration: [], regime: "long_gamma", expirationsIncluded: [], asOf: "2026-12-09T13:00:00Z",
  } as unknown as NonNullable<VerityContextPackage["gex"]>["data"];
  const pkg: VerityContextPackage = {
    question: "x", ticker: "QQQ",
    snapshot: sourced({ ticker: "QQQ", price: 592.1, change: 1, changePercent: 0.17, volume: 1, relativeVolume: null, bid: null, ask: null, iv: null, timestamp: "2026-12-09T13:00:00Z", open: null, high: null, low: null, previousClose: null, vwap: null } as unknown as NonNullable<VerityContextPackage["snapshot"]>["data"], prov),
    indexes: null, flow: null, gex: sourced(gex, prov), news: null, events: sourced([cpi], prov), regime: null, portfolio: null, position: null, risk: null,
    assembledAt: "2026-12-09T13:00:00Z",
    retrievalLog: [{ key: "gex", state: "MOCK", ms: 1 }],
  };
  return {
    message: "", profile, ticker: "QQQ", pkg,
    levels: buildLevels(gex), rules: checkRules(profile.confluences, []),
    news: newsGuard(profile.noTrade, [cpi], now), opening: false,
    ...over,
  };
}

const grounded = (c: BuddyContext, text: string) =>
  checkGrounding({ text, facts: [], analysis: [], uncertainty: [] }, groundingPackage(c)).ok;

describe("detectIntent", () => {
  it("treats 'can I take this before CPI' as a setup check, not a news question", () => {
    expect(detectIntent("can I take this before CPI?", false)).toBe("check");
  });
  it("always briefs on the opening turn", () => {
    expect(detectIntent("anything", true)).toBe("brief");
  });
});

describe("DeterministicBuddy", () => {
  const buddy = new DeterministicBuddy();

  it("opens with levels, news and the trader's own rules, all grounded", async () => {
    const c = ctx({ opening: true });
    const r = await buddy.reply(c);
    expect(r.text).toContain("ceiling at 600");
    expect(r.text).toContain("Consumer Price Index in 30 minutes");
    expect(r.text).toContain("practice data");
    expect(r.text).toContain("OTE zone");
    expect(grounded(c, r.text)).toBe(true);
  });

  it("counts missing rules instead of approving the trade", async () => {
    const c = ctx({ message: "should I go long?", rules: checkRules(["Order block", "OTE zone", "Fair value gap"], ["Order block"]) });
    const r = await buddy.reply(c);
    expect(r.text).toContain("1 of 3");
    expect(r.text).toContain("wait");
    expect(grounded(c, r.text)).toBe(true);
  });

  it("puts the news rule first when the guard is active", async () => {
    const now = new Date("2026-12-09T13:25:00Z");
    const base = ctx({}, now);
    const c = { ...base, message: "can I enter?", rules: checkRules(base.profile.confluences, base.profile.confluences) };
    const r = await buddy.reply(c);
    expect(r.text).toMatch(/^Hold on/);
    expect(r.text).toMatch(/no trades 10 minutes before red folder news/i);
  });

  it("never claims the app checked the chart", async () => {
    const r = await buddy.reply(ctx({ message: "check my setup" }));
    expect(r.caveats.join(" ")).toContain("counts what you ticked");
  });
});

describe("ModelBuddy", () => {
  afterEach(() => vi.unstubAllGlobals());

  function stubModel(text: string) {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ content: [{ type: "text", text: JSON.stringify({ text, facts: [], analysis: [], uncertainty: [] }) }] }), { status: 200 })));
  }

  it("passes a grounded reply through", async () => {
    stubModel("Ceiling at 600, floor at 580. Practice data.");
    const r = await new ModelBuddy("k").reply(ctx({ message: "levels?" }));
    expect(r.engine).toBe("model");
  });

  it("discards a reply with an invented level and says so", async () => {
    stubModel("Big magnet at 611, you should buy it.");
    const r = await new ModelBuddy("k").reply(ctx({ message: "levels?" }));
    expect(r.engine).toBe("deterministic");
    expect(r.text).not.toContain("611");
    expect(r.caveats[0]).toContain("rejected");
  });
});

describe("reading the trader's chart", () => {
  const buddy = new DeterministicBuddy();
  const chart = parseChart({
    title: "MNQ1! 26,876.50 ▼ −0.03% Unnamed",
    site: "www.tradingview.com",
    legend: ["M | Micro E-mini Nasdaq-100 Index Futures | C | 26,874.50", "TFB Lite | 4 | 1", "RSI | 14 close | 54.21"],
  });

  function withChart(message: string, opening = false): BuddyContext {
    const c = ctx({ message, opening });
    return { ...c, profile: { ...c.profile, indicators: ["TFB Lite"] }, chart };
  }

  it("quotes the chart's price and the trader's own indicator, grounded", async () => {
    const c = withChart("what do you see?");
    const r = await buddy.reply(c);
    expect(r.text).toContain("MNQ1! at 26,876.50");
    expect(r.text).toContain("Your TFB Lite reads 4, 1");
    expect(grounded(c, r.text)).toBe(true);
  });

  it("says the gamma levels are a stand-in when the chart is a different symbol", async () => {
    const c = withChart("", true);
    const r = await buddy.reply(c);
    expect(r.text).toContain("standing in for MNQ1!");
    expect(grounded(c, r.text)).toBe(true);
  });

  it("does not place an MNQ price against QQQ levels", async () => {
    const c = withChart("check my setup");
    const r = await buddy.reply(c);
    expect(r.text).not.toMatch(/Price is \d/);
  });
});
