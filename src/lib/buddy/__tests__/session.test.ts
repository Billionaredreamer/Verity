import { describe, expect, it } from "vitest";
import type { EconomicEvent, GexSnapshot } from "@/lib/schema/core";
import { buildLevels, checkRules, describePlacement, newsGuard, recap, tradeResult, type TradeEntry } from "../session";

function gex(partial: Partial<GexSnapshot>): GexSnapshot {
  return {
    ticker: "QQQ",
    spot: 592,
    totalGamma: 1,
    positiveGamma: 1,
    negativeGamma: 0,
    zeroGamma: null,
    gammaFlip: null,
    callWall: null,
    putWall: null,
    byStrike: [],
    byExpiration: [],
    regime: "long_gamma",
    expirationsIncluded: [],
    asOf: "2026-12-09T14:30:00Z",
    ...partial,
  } as GexSnapshot;
}

const strike = (s: number, net: number) => ({ strike: s, callGamma: 0, putGamma: 0, netGamma: net, callOpenInterest: 0, putOpenInterest: 0 });

describe("buildLevels", () => {
  it("maps walls and flip to the trader's words, highest first", () => {
    const levels = buildLevels(gex({ callWall: 600, putWall: 580, gammaFlip: 588.5 }));
    expect(levels.map((l) => l.label)).toEqual(["Ceiling at 600", "Gamma flip at 588.50", "Floor at 580"]);
  });

  it("adds at most two magnets, skips walls, and ignores light strikes", () => {
    const levels = buildLevels(
      gex({
        callWall: 600,
        byStrike: [strike(600, 100), strike(595, 90), strike(590, -70), strike(585, 50), strike(575, 10)],
      }),
    );
    expect(levels.filter((l) => l.role === "magnet").map((l) => l.price)).toEqual([595, 590]);
  });

  it("leaves out levels too far from price to matter today", () => {
    const levels = buildLevels(gex({ spot: 593, callWall: 594, gammaFlip: 509.3, zeroGamma: 590 }));
    expect(levels.map((l) => l.label)).toEqual(["Ceiling at 594", "Gamma flip at 590"]);
  });

  it("returns nothing rather than inventing levels from an empty snapshot", () => {
    expect(buildLevels(gex({}))).toEqual([]);
  });
});

describe("describePlacement", () => {
  const levels = buildLevels(gex({ callWall: 600, putWall: 580 }));
  it("places price between the nearest levels", () => {
    expect(describePlacement(590, levels)).toBe("between the floor at 580 and the ceiling at 600");
  });
  it("handles price outside every level", () => {
    expect(describePlacement(610, levels)).toBe("above every level, over the ceiling at 600");
  });
  it("is null with no levels", () => {
    expect(describePlacement(590, [])).toBeNull();
  });
});

describe("checkRules", () => {
  it("counts ticked rules and lists the missing ones", () => {
    expect(checkRules(["OB", "OTE", "FVG"], ["OB", "FVG", "not a rule"])).toEqual({ met: 2, total: 3, missing: ["OTE"], allMet: false });
  });
  it("never reports all-met when there are no rules", () => {
    expect(checkRules([], []).allMet).toBe(false);
  });
});

describe("newsGuard", () => {
  const cpi: EconomicEvent = { id: "e1", kind: "cpi", title: "Consumer Price Index", scheduledFor: "2026-12-09T13:30:00Z", importance: "high", tickers: [] };
  const low: EconomicEvent = { ...cpi, id: "e2", importance: "low", scheduledFor: "2026-12-09T13:20:00Z" };

  it("uses the number in the trader's own rule", () => {
    const g = newsGuard(["No trades 15 minutes before red folder news"], [cpi], new Date("2026-12-09T13:16:00Z"));
    expect(g.windowMinutes).toBe(15);
    expect(g.active).toBe(true);
    expect(g.minutesUntil).toBe(14);
  });

  it("is not active outside the window, and ignores low-importance events", () => {
    const g = newsGuard(["no trades around news"], [low, cpi], new Date("2026-12-09T13:00:00Z"));
    expect(g.windowMinutes).toBe(10);
    expect(g.active).toBe(false);
    expect(g.event?.id).toBe("e1");
  });

  it("stays active just after the release, then clears", () => {
    expect(newsGuard(["no trades near news"], [cpi], new Date("2026-12-09T13:33:00Z")).active).toBe(true);
    expect(newsGuard(["no trades near news"], [cpi], new Date("2026-12-09T13:40:00Z")).event).toBeNull();
  });

  it("reports the event but never blocks when the trader has no news rule", () => {
    const g = newsGuard(["no trades after 2 losses"], [cpi], new Date("2026-12-09T13:25:00Z"));
    expect(g.rule).toBeNull();
    expect(g.active).toBe(false);
    expect(g.event).not.toBeNull();
  });
});

describe("journal", () => {
  const base: TradeEntry = { id: "t", at: "2026-12-09T14:35:00Z", instrument: "QQQ", side: "long", entry: 590, stop: 588, exit: null, rulesMet: ["OB", "FVG"], rulesTotal: 2, enteredDuringNews: false, note: "" };

  it("scores R from the planned stop, for shorts too", () => {
    expect(tradeResult({ ...base, exit: 594 })).toEqual({ points: 4, r: 2 });
    expect(tradeResult({ ...base, side: "short", stop: 592, exit: 591 })).toEqual({ points: -1, r: -0.5 });
    expect(tradeResult({ ...base, stop: null, exit: 591 })).toEqual({ points: 1, r: null });
    expect(tradeResult(base)).toEqual({ points: null, r: null });
  });

  it("recaps rule discipline, not just profit", () => {
    const r = recap([
      { ...base, exit: 594 },
      { ...base, id: "t2", rulesMet: ["OB"], exit: 588 },
      { ...base, id: "t3", enteredDuringNews: true },
    ]);
    expect(r).toMatchObject({ trades: 3, closed: 2, wins: 1, losses: 1, totalR: 1, followedRules: 2, newsEntries: 1 });
    expect(r.notes).toContain("1 losing trade was taken with rules missing.");
  });
});
