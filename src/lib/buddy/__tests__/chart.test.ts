import { describe, expect, it } from "vitest";
import { chartProvenance, findIndicator, parseChart, parseLegendRow, parseRawChart, parseTitle } from "../chart";

describe("parseTitle", () => {
  it("reads symbol, price and change from a real charting tab title", () => {
    expect(parseTitle("MNQ1! 26,876.50 ▼ −0.03% Unnamed")).toEqual({ symbol: "MNQ1!", price: 26876.5, changePercent: -0.03 });
    expect(parseTitle("QQQ 597.73 ▲ +0.97% My layout")).toEqual({ symbol: "QQQ", price: 597.73, changePercent: 0.97 });
  });

  it("returns null for a page that isn't a chart", () => {
    expect(parseTitle("Inbox (3) — Mail")).toBeNull();
  });
});

describe("parseLegendRow", () => {
  it("splits an indicator row into name and values, keeping ∅", () => {
    expect(parseLegendRow("RSI | 14 close | 54.21", "MNQ1!")).toEqual({ name: "RSI 14 close", values: ["54.21"] });
    expect(parseLegendRow("TFB Lite | ∅ | 4 | 1", "MNQ1!")).toEqual({ name: "TFB Lite", values: ["∅", "4", "1"] });
  });

  it("skips the instrument's own row", () => {
    expect(parseLegendRow("M | Micro E-mini Nasdaq-100 Index Futures | C | 26,874.50 | −1.50 (−0.01%)", "MNQ1!")).toBeNull();
  });
});

describe("parseChart", () => {
  const raw = {
    title: "MNQ1! 26,876.50 ▼ −0.03% Unnamed",
    site: "www.tradingview.com",
    legend: ["M | Micro E-mini Nasdaq-100 Index Futures | C | 26,874.50", "RSI | 14 close | 54.21", "TFB Lite | 4 | 1"],
  };

  it("builds a read with only the indicators", () => {
    const r = parseChart(raw);
    expect(r?.symbol).toBe("MNQ1!");
    expect(r?.indicators.map((i) => i.name)).toEqual(["RSI 14 close", "TFB Lite"]);
  });

  it("finds the trader's own indicator by a loose name", () => {
    const r = parseChart(raw);
    expect(r && findIndicator(r, ["tfb lite box"])?.name).toBe("TFB Lite");
    expect(r && findIndicator(r, ["MACD"])).toBeNull();
  });

  it("labels chart reads DELAYED, never LIVE", () => {
    const r = parseChart(raw);
    expect(r && chartProvenance(r, new Date()).state).toBe("DELAYED");
  });

  it("rejects malformed input", () => {
    expect(parseRawChart({ title: 3 })).toBeNull();
    expect(parseRawChart({ title: "x", site: "y", legend: [1, "ok"] })).toEqual({ title: "x", site: "y", legend: ["ok"] });
  });
});
