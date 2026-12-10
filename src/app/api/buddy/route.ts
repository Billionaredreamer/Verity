/**
 * Buddy endpoint: one turn of the live-session conversation.
 *
 * The §8 data path, with the buddy in place of the terminal: assemble market
 * context → run the session engine (levels, rules score, news guard) → the
 * buddy explains → respond. The session panels are filled from the same
 * response, so what the trader sees on screen is exactly what the buddy was
 * told, and the two can never disagree.
 */

import { NextResponse } from "next/server";
import { assembleContext } from "@/lib/context/contextEngine";
import { buddyReasoner } from "@/lib/buddy/buddyReasoner";
import { parseStoredProfile } from "@/lib/buddy/profile";
import { buildLevels, checkRules, describePlacement, newsGuard } from "@/lib/buddy/session";
import { chartProvenance, parseChart, parseRawChart } from "@/lib/buddy/chart";
import { UNIVERSE } from "@/lib/providers/mock/universe";

export const dynamic = "force-dynamic";

const MAX_MESSAGE_LENGTH = 500;
/** A chart screenshot as a JPEG data URL. ~1.5 MB of base64 is a 1280-wide frame at moderate quality. */
const MAX_IMAGE_CHARS = 1_500_000;
const JPEG_PREFIX = "data:image/jpeg;base64,";

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Request body must be JSON." }, { status: 400 });
  }
  const b = (body ?? {}) as Record<string, unknown>;

  const profile = parseStoredProfile(b.profile);
  if (!profile) return NextResponse.json({ error: "Set up your buddy first." }, { status: 400 });

  const opening = b.opening === true;
  // A refresh updates the panels (price, levels, news countdown) without a
  // buddy turn, so the session stays current between things the trader says.
  const refresh = b.refresh === true;
  const message = typeof b.message === "string" ? b.message.trim() : "";
  if (!opening && !refresh && message.length === 0) {
    return NextResponse.json({ error: "Say something to your buddy." }, { status: 400 });
  }
  if (message.length > MAX_MESSAGE_LENGTH) {
    return NextResponse.json({ error: `Messages are limited to ${MAX_MESSAGE_LENGTH} characters.` }, { status: 400 });
  }

  const raw = parseRawChart(b.chart);
  const chart = raw ? parseChart(raw) : null;
  // Follow the trader's chart when Verity has data for that symbol; otherwise
  // (futures, for now) keep the requested stand-in and say so in the reply.
  const chartSym = chart?.symbol.toUpperCase() ?? "";
  const requested = typeof b.ticker === "string" ? b.ticker.trim().toUpperCase() : "QQQ";
  const ticker = UNIVERSE.some((u) => u.ticker === chartSym) ? chartSym : UNIVERSE.some((u) => u.ticker === requested) ? requested : "QQQ";
  const image =
    typeof b.image === "string" && b.image.startsWith(JPEG_PREFIX) && b.image.length <= MAX_IMAGE_CHARS ? b.image.slice(JPEG_PREFIX.length) : null;
  const ticked = Array.isArray(b.ticked) ? b.ticked.filter((x): x is string => typeof x === "string") : [];

  try {
    // TODO(auth): replace with the authenticated user once auth lands.
    const pkg = await assembleContext({
      question: message || "opening brief",
      ticker,
      userId: "local-user",
      // A session needs price, gamma and the calendar every turn, whatever
      // was said; the rest of the terminal's retrieval is noise here.
      plan: { snapshot: true, gex: true, events: true, news: false, flow: false, indexes: false, regime: false, position: false, risk: false },
    });

    const levels = pkg.gex ? buildLevels(pkg.gex.data) : [];
    const rules = checkRules(profile.confluences, ticked);
    const news = newsGuard(profile.noTrade, pkg.events?.data ?? [], new Date());

    const reply = refresh ? null : await buddyReasoner().reply({ message, profile, ticker, pkg, levels, rules, news, opening, chart, image });

    return NextResponse.json({
      reply,
      ticker,
      snapshot: pkg.snapshot,
      levels: pkg.gex ? { data: levels, provenance: pkg.gex.provenance } : null,
      placement: pkg.snapshot && (!chart || chartSym === ticker) ? describePlacement(pkg.snapshot.data.price, levels) : null,
      chart: chart ? { data: chart, provenance: chartProvenance(chart, new Date()) } : null,
      rules,
      news,
      eventsProvenance: pkg.events?.provenance ?? null,
      retrievalLog: pkg.retrievalLog,
    });
  } catch (err) {
    console.error("[buddy] request failed", err);
    return NextResponse.json({ error: "Your buddy couldn't load the session data." }, { status: 500 });
  }
}
