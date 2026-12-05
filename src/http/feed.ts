/**
 * GET /api/feed — the display-only headline feed for the CURRENT portfolio.
 *
 * Held tickers come from the same demo snapshot GET /api/state serves, so the
 * feed can never disagree with the portfolio panel or duplicate the fills
 * projection. The feed port is built over the demo session's pinned search
 * twin: this surface is the pinned lane (POST /api/runs already refuses the
 * live lane with LIVE_LANE_UNAVAILABLE), and the edge bundle must stay
 * twin-only — so no adapter is imported here. When the existing search lane
 * goes live for a run, the feed follows that lane's data; it never substitutes
 * one lane for the other silently.
 *
 * Failure policy: ALWAYS HTTP 200. A failed or throwing search lane yields
 * {items: [], degraded: true}; it never raises a fuse or run fault, and it
 * writes nothing to the audit chain (see src/feed/ports.ts for why).
 */
import { makeSearchTwin } from "../twins/search.ts";
import { makeSearchBackedFeed } from "../feed/search_backed.ts";
import type { FeedItem, FeedPort } from "../feed/ports.ts";
import type { DemoState } from "./state.ts";

export interface FeedResponse {
  readonly items: readonly FeedItem[];
  readonly degraded: boolean;
}

const EMPTY = Object.freeze({
  items: Object.freeze([]),
  degraded: false,
}) as FeedResponse;
const DEGRADED = Object.freeze({
  items: Object.freeze([]),
  degraded: true,
}) as FeedResponse;

/** The feed port for this demo session: search-backed over the pinned twin. */
export function demoFeedPort(
  state: DemoState,
  baseScenarioId: string,
): FeedPort | null {
  const scenario = state.scenario(baseScenarioId);
  return scenario === null
    ? null
    : makeSearchBackedFeed(makeSearchTwin(scenario));
}

/** The GET /api/feed body. `port` is injectable so the degraded path is testable. */
export async function feedResponse(
  state: DemoState,
  ticker: string | undefined,
  port?: FeedPort,
): Promise<FeedResponse> {
  const snapshot = await state.snapshot();
  const held = snapshot.portfolio.positions.map((p) => p.ticker);
  const requested = ticker === undefined
    ? undefined
    : ticker.trim().toUpperCase();
  if (
    requested !== undefined && (requested === "" || !held.includes(requested))
  ) return EMPTY;

  const feed = port ?? demoFeedPort(state, snapshot.baseScenarioId);
  if (feed === null) return DEGRADED;

  let result: Awaited<ReturnType<FeedPort["feed"]>>;
  try {
    result = await feed.feed(held, snapshot.asOf);
  } catch {
    return DEGRADED;
  }
  if (!result.ok) return DEGRADED;
  const items = requested === undefined
    ? result.value
    : result.value.filter((item) => item.tickers.includes(requested));
  return { items, degraded: false };
}
