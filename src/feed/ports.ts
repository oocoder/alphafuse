/**
 * The feed port — a DISPLAY-ONLY view of headlines for the held tickers.
 *
 * Mirrors the port conventions in src/services/ports.ts (provenance + label,
 * PortResult, never a thrown adapter error) so a dedicated news source can be
 * dropped in later without touching GET /api/feed or the UI.
 *
 * The feed carries NO authority. It is not a signal, not evidence, not an
 * input to the fuse, the LLM prompt, the citation gate or memory, and it is
 * never written to the audit chain — the same treatment GET /api/state (the
 * other display-only read) gets. tests/boundaries.test.ts enforces this.
 *
 * OPEN QUESTION Q-1 (recorded, NOT decided — see README): is the existing
 * SearchPort (twin fixtures + You.com live) the intended data source for the
 * feed, or is a dedicated news/feed provider wanted? This interface exists so
 * that answer can change without a rewrite.
 */
import type { CallOpts, PortResult, Provenance } from "../services/ports.ts";

/** Hard cap on the items a feed implementation may return (AC-4). */
export const FEED_MAX_ITEMS = 50;

export interface FeedItem {
  /** Stable across runs on the twin lane (derived from the source hit id). */
  readonly id: string;
  /** Every HELD ticker the item actually mentions; never empty. */
  readonly tickers: readonly string[];
  readonly title: string;
  readonly url: string;
  readonly publisher: string;
  /** Verbatim from the source; null when the source has no date (never fabricated). */
  readonly publishedAt: string | null;
  readonly snippet: string;
}

export interface FeedPort {
  readonly provenance: Provenance;
  readonly label: string;
  /**
   * Headlines attributable to `tickers` as of `asOf` (ISO-8601), newest first
   * with undated items last, deduped and capped at FEED_MAX_ITEMS.
   * Resolves to `{ok:false}` on any underlying failure — it never throws, so a
   * dead news lane can never raise a fuse or run fault.
   */
  feed(
    tickers: readonly string[],
    asOf: string,
    o?: CallOpts,
  ): Promise<PortResult<readonly FeedItem[]>>;
}
