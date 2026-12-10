import { describe, expect, it } from "vitest";
import {
  applyAnswer,
  emptyProfile,
  missingSteps,
  parseName,
  parseStoredProfile,
  questionFor,
  SETUP_STEPS,
  splitAnswer,
} from "../profile";

describe("splitAnswer", () => {
  it("splits a spoken list on commas and 'and'", () => {
    expect(splitAnswer("an order block, the OTE zone and a fair value gap")).toEqual([
      "An order block",
      "The OTE zone",
      "A fair value gap",
    ]);
  });

  it("keeps a combined trigger like 'UT plus STC' as one rule", () => {
    expect(splitAnswer("an order block and my UT plus STC trigger")).toEqual([
      "An order block",
      "My UT plus STC trigger",
    ]);
  });

  it("does not split inside words that contain 'and'", () => {
    expect(splitAnswer("a clean candle close")).toEqual(["A clean candle close"]);
  });

  it("drops leading and trailing filler but keeps meaning in the middle", () => {
    expect(splitAnswer("um, uh no trades before news, feels like a trap uh")).toEqual([
      "No trades before news",
      "Feels like a trap",
    ]);
  });

  it("removes duplicates regardless of case", () => {
    expect(splitAnswer("FVG, fvg, OTE")).toEqual(["FVG", "OTE"]);
  });

  it("returns nothing for an empty or filler-only answer", () => {
    expect(splitAnswer("")).toEqual([]);
    expect(splitAnswer("um uh")).toEqual([]);
  });
});

describe("parseName", () => {
  it("takes the name from a natural sentence", () => {
    expect(parseName("I'll call you nova")).toBe("Nova");
    expect(parseName("Atlas")).toBe("Atlas");
  });

  it("falls back to the default instead of an empty name", () => {
    expect(parseName("um")).toBe("Nova");
  });
});

describe("profile", () => {
  it("applies answers per step and replaces, not appends", () => {
    let p = emptyProfile();
    p = applyAnswer(p, "confluences", "OB and FVG");
    p = applyAnswer(p, "confluences", "OTE");
    expect(p.confluences).toEqual(["OTE"]);
  });

  it("puts the buddy's name into later questions", () => {
    const p = applyAnswer(emptyProfile(), "name", "Atlas");
    const market = SETUP_STEPS.find((s) => s.id === "market");
    expect(market && questionFor(market, p)).toContain("I'm Atlas");
  });

  it("lists required steps still missing; style is optional", () => {
    let p = emptyProfile();
    expect(missingSteps(p)).toEqual(["market", "confluences", "noTrade", "risk"]);
    p = applyAnswer(p, "market", "MNQ");
    p = applyAnswer(p, "confluences", "FVG");
    p = applyAnswer(p, "noTrade", "news");
    p = applyAnswer(p, "risk", "stop past the level");
    expect(missingSteps(p)).toEqual([]);
  });

  it("treats 'none' as no indicators, and names as a list", () => {
    expect(applyAnswer(emptyProfile(), "indicators", "none really").indicators).toEqual([]);
    expect(applyAnswer(emptyProfile(), "indicators", "TFB Lite and RSI").indicators).toEqual(["TFB Lite", "RSI"]);
  });

  it("loads a profile saved before the indicator step existed", () => {
    const { indicators: _omit, ...old } = { ...emptyProfile(), market: ["MNQ"] };
    expect(parseStoredProfile(old)?.indicators).toEqual([]);
  });

  it("rejects a malformed stored profile instead of half-loading it", () => {
    expect(parseStoredProfile(null)).toBeNull();
    expect(parseStoredProfile({ name: "Nova", market: "MNQ" })).toBeNull();
    const ok = { ...emptyProfile(), market: ["MNQ"] };
    expect(parseStoredProfile(ok)).toEqual(ok);
  });
});
