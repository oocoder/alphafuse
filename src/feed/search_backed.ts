/**
 * SearchBackedFeed — the one FeedPort implementation, built on the EXISTING
 * SearchPort lane (twin by default; live only when that lane is already live).
 * No new provider, no new env var, no new dependency (Q-1 in the README).
 *
 * Derivation rules, all deterministic for a given set of hits:
 *   attribution  a hit is kept only if its title or any snippet MENTIONS a
 *                held ticker, using the same `mentions()` word-boundary rule
 *                the L1 "ticker mentioned" check uses; the item lists every
 *                held ticker it mentions. Unattributed hits are dropped.
 *   dedupe       by canonicalUrl (the same canonicalisation collect() uses);
 *                merged items union their tickers.
 *   ordering     newest publishedAt first, undated items last, ties broken by
 *                canonical url then source id so the order is total.
 *   cap          FEED_MAX_ITEMS, applied after ordering (newest survive).
 *
 * Nothing is fabricated: titles, snippets, publishers and dates are verbatim,
 * and `publishedAt` stays null when the source has none.
 */
import { canonicalUrl, mentions } from "../core/canonical.ts";
import type { PortResult, SearchHit, SearchPort } from "../services/ports.ts";
import { FEED_MAX_ITEMS, type FeedItem, type FeedPort } from "./ports.ts";

/** Ask the search lane for more than the cap: attribution and dedupe shrink it. */
const SEARCH_MAX_RESULTS = 100;

function attributedTickers(
  hit: SearchHit,
  tickers: readonly string[],
): string[] {
  const haystack = [hit.title, ...hit.snippets].join("\n");
  return tickers.filter((t) => mentions(haystack, t));
}

/** Newest first, undated last, total order via canonical url then id. */
function byRecency(a: FeedItem, b: FeedItem): number {
  const left = a.publishedAt === null ? null : Date.parse(a.publishedAt);
  const right = b.publishedAt === null ? null : Date.parse(b.publishedAt);
  if (left !== right) {
    if (left === null) return 1;
    if (right === null) return -1;
    return right - left;
  }
  const url = canonicalUrl(a.url).localeCompare(canonicalUrl(b.url));
  return url !== 0 ? url : a.id.localeCompare(b.id);
}

export function makeSearchBackedFeed(search: SearchPort): FeedPort {
  return Object.freeze({
    provenance: search.provenance,
    label: `feed: search-backed (${search.label})`,
    async feed(
      tickers: readonly string[],
      asOf: string,
    ): Promise<PortResult<readonly FeedItem[]>> {
      const held = [...new Set(tickers)].filter((t) => t !== "");
      if (held.length === 0) return { ok: true, value: Object.freeze([]) };

      // The news lane may be a live adapter: a throw degrades like a failure.
      let result: PortResult<readonly SearchHit[]>;
      try {
        result = await search.search({
          query: `${held.join(" ")} company news`,
          tickers: held,
          maxResults: SEARCH_MAX_RESULTS,
          asOf,
        });
      } catch {
        return {
          ok: false,
          error: {
            service: "search",
            kind: "transport",
            detail: "feed lane threw",
          },
        };
      }
      if (!result.ok) return result;

      const attributed: FeedItem[] = [];
      for (const hit of result.value) {
        const mentioned = attributedTickers(hit, held);
        if (mentioned.length === 0) continue;
        attributed.push({
          id: hit.id,
          tickers: mentioned,
          title: hit.title,
          url: hit.url,
          publisher: hit.publisher,
          publishedAt: hit.publishedAt,
          snippet: hit.snippets.join(" "),
        });
      }

      const byUrl = new Map<string, FeedItem>();
      for (const item of attributed.sort(byRecency)) {
        const url = canonicalUrl(item.url);
        const previous = byUrl.get(url);
        byUrl.set(
          url,
          previous === undefined ? item : {
            ...previous,
            tickers: held.filter((t) =>
              previous.tickers.includes(t) || item.tickers.includes(t)
            ),
          },
        );
      }
      return {
        ok: true,
        value: Object.freeze([...byUrl.values()].slice(0, FEED_MAX_ITEMS)),
      };
    },
  });
}
