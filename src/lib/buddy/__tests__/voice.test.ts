import { describe, expect, it } from "vitest";
import { isEcho, shouldInterrupt } from "../voice";

const speaking = "Wall at twenty-six seven twenty. Magnet at twenty-six six eighty.";

describe("isEcho", () => {
  it("recognises the buddy's own words coming back through the mic", () => {
    expect(isEcho("magnet at twenty six six", speaking)).toBe(true);
    expect(isEcho("wall at twenty-six", speaking)).toBe(true);
  });

  it("does not mistake the trader cutting in for an echo", () => {
    expect(isEcho("wait it's breaking out", speaking)).toBe(false);
  });

  it("is never an echo when she isn't speaking", () => {
    expect(isEcho("magnet", "")).toBe(false);
  });
});

describe("shouldInterrupt", () => {
  it("stops her for two real words, not one or an echo", () => {
    expect(shouldInterrupt("wait stop", speaking)).toBe(true);
    expect(shouldInterrupt("uh", speaking)).toBe(false);
    expect(shouldInterrupt("magnet at twenty six", speaking)).toBe(false);
    expect(shouldInterrupt("wait stop", "")).toBe(false);
  });
});
