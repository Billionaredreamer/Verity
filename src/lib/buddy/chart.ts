/**
 * Reading the trader's own chart.
 *
 * The extension sends what the charting page already shows as text: the page
 * title (symbol, last price, change) and the legend rows (the instrument and
 * every indicator with its current values). This module turns that text into
 * a structured read the buddy can quote, with provenance that says exactly
 * where it came from.
 *
 * Why text and not pixels: a number read from text can be put in the buddy's
 * package and checked by `checkGrounding`. A number a vision model reads off
 * a picture cannot be checked, so the picture is only ever used for shapes
 * ("two taps on the level"), never for figures. See buddyReasoner.ts.
 *
 * Pure functions. The extension does the DOM reading; this file never trusts
 * that text further than parsing it, and caps every size.
 */

import type { Provenance } from "@/lib/schema/core";
import { provenance } from "@/lib/providers/provenance";

export interface ChartIndicator {
  /** The indicator's name as the legend shows it, e.g. "RSI 14 close" or "TFB Lite". */
  name: string;
  /** Its values as shown, in legend order. "∅" (no value this bar) is kept: it is a real state. */
  values: string[];
}

export interface ChartRead {
  /** Ticker as the chart shows it, e.g. "MNQ1!" or "QQQ". */
  symbol: string;
  /** Last price from the page title. `null` if the title had none. */
  price: number | null;
  /** Percent change as shown. `null` if absent. */
  changePercent: number | null;
  /** Indicators on the chart, from the legend. */
  indicators: ChartIndicator[];
  /** Host the chart was read from, e.g. "www.tradingview.com". */
  site: string;
}

/** What the extension sends. Everything is untrusted page text. */
export interface RawChart {
  title: string;
  site: string;
  /** Legend rows, each the row's text with its parts separated by " | ". */
  legend: string[];
}

const MAX_TITLE = 200;
const MAX_ROWS = 20;
const MAX_ROW = 300;
const MAX_VALUES = 12;

/**
 * Charting pages title the tab with the symbol first, then the last price and
 * the change: "MNQ1! 26,876.50 ▼ −0.03% Unnamed". The symbol is the first
 * token; the price is the first number after it.
 */
const TITLE = /^\s*([A-Z0-9][A-Z0-9!._:\-/]{0,24})\s+([\d,]+(?:\.\d+)?)(?:\s*[▲▼]?\s*([+\-−]?[\d.]+)%)?/u;

export function parseTitle(title: string): Pick<ChartRead, "symbol" | "price" | "changePercent"> | null {
  const m = title.slice(0, MAX_TITLE).match(TITLE);
  if (!m || !m[1]) return null;
  const price = m[2] ? Number(m[2].replaceAll(",", "")) : NaN;
  const chg = m[3] ? Number(m[3].replace("−", "-")) : NaN;
  return {
    symbol: m[1],
    price: Number.isFinite(price) ? price : null,
    changePercent: Number.isFinite(chg) ? chg : null,
  };
}

/**
 * A legend row's parts, as the extension joined them: "RSI | 14 | close | 54.21".
 * The name is the leading words; values are the parts that look like numbers
 * (or "∅"). The main-series row (the instrument itself) is skipped: its
 * numbers are the price, which the title already gives.
 */
export function parseLegendRow(row: string, symbol: string | null): ChartIndicator | null {
  const parts = row
    .slice(0, MAX_ROW)
    .split("|")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return null;
  const isValue = (p: string) => p === "∅" || /^[+\-−]?[\d,]*\.?\d+(?:[KMB%])?$/u.test(p) || /^[+\-−]?[\d,.]+\s*\([+\-−]?[\d.]+%\)$/u.test(p);
  const nameParts: string[] = [];
  const values: string[] = [];
  for (const p of parts) (isValue(p) && nameParts.length > 0 ? values : nameParts).push(p);
  const name = nameParts.join(" ").slice(0, 80);
  if (!name) return null;
  // The instrument's own row reads like "M | Micro E-mini Nasdaq-100 Index Futures | C | 26,874.50".
  if (/\b(futures|index|inc\.?|corp|etf|trust)\b/i.test(name) || (symbol && name.toUpperCase().startsWith(symbol.toUpperCase()))) return null;
  return { name, values: values.slice(0, MAX_VALUES) };
}

export function parseChart(raw: RawChart): ChartRead | null {
  const head = parseTitle(raw.title);
  if (!head) return null;
  const indicators = raw.legend
    .slice(0, MAX_ROWS)
    .map((r) => parseLegendRow(r, head.symbol))
    .filter((x): x is ChartIndicator => x !== null);
  return { ...head, indicators, site: raw.site.slice(0, 100) };
}

/**
 * Chart reads are labelled DELAYED, not LIVE. The value is as current as the
 * trader's charting platform, and free plans commonly show futures 10 minutes
 * late. Verity cannot tell which, so it claims the weaker state (rule 5).
 */
export function chartProvenance(read: ChartRead, at: Date): Provenance {
  return provenance("DELAYED", "trader-chart", {
    observedAt: at.toISOString(),
    note: `Read from your chart on ${read.site}. As current as that chart's own feed.`,
  });
}

/** Find the indicator the trader named in setup, by loose name match. */
export function findIndicator(read: ChartRead, wanted: string[]): ChartIndicator | null {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  for (const w of wanted) {
    const n = norm(w);
    if (!n) continue;
    const hit = read.indicators.find((i) => norm(i.name).includes(n) || n.includes(norm(i.name)));
    if (hit) return hit;
  }
  return null;
}

/** The validated shape of a raw chart from a request body, or `null`. */
export function parseRawChart(x: unknown): RawChart | null {
  if (typeof x !== "object" || x === null) return null;
  const r = x as Record<string, unknown>;
  if (typeof r.title !== "string" || typeof r.site !== "string") return null;
  const legend = Array.isArray(r.legend) ? r.legend.filter((l): l is string => typeof l === "string") : [];
  return { title: r.title, site: r.site, legend };
}
