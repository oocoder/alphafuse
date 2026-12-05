/**
 * Feed tests — W-1 (AC-1..AC-10).
 *
 * The feed is display-only: a derived view over the EXISTING SearchPort lane.
 * These tests pin the derivation rules (attribution, dedupe, ordering, null
 * dates, cap), the degraded path (never throws, never faults) and the
 * GET /api/feed contract on the twin lane.
 */

import { assert, assertEquals } from "jsr:@std/assert@1";

import { FEED_MAX_ITEMS } from "../src/feed/ports.ts";
import { makeSearchBackedFeed } from "../src/feed/search_backed.ts";
import { createApp } from "../src/http/app.ts";
import { DemoState } from "../src/http/state.ts";
import { configFromEnv } from "../src/config.ts";
import type {
  PortResult,
  SearchHit,
  SearchPort,
  SearchRequest,
} from "../src/services/ports.ts";

const ASOF = "2026-12-04T21:05:00.000Z";

function hit(partial: Partial<SearchHit> & { id: string }): SearchHit {
  return {
    id: partial.id,
    url: partial.url ?? `https://news.example.com/${partial.id}`,
    title: partial.title ?? "untitled",
    snippets: partial.snippets ?? [],
    publisher: partial.publisher ?? "Example Wire",
    publishedAt: "publishedAt" in partial
      ? partial.publishedAt!
      : "2026-12-01T00:00:00.000Z",
  };
}

function stubSearch(hits: readonly SearchHit[]): SearchPort {
  return {
    provenance: "twin",
    label: "search: stub",
    search(_req: SearchRequest): Promise<PortResult<readonly SearchHit[]>> {
      return Promise.resolve({ ok: true, value: hits });
    },
  };
}

function failingSearch(mode: "throw" | "result"): SearchPort {
  return {
    provenance: "twin",
    label: "search: failing stub",
    search(_req: SearchRequest): Promise<PortResult<readonly SearchHit[]>> {
      if (mode === "throw") throw new Error("boom");
      return Promise.resolve({
        ok: false,
        error: { service: "search", kind: "transport", detail: "injected" },
      });
    },
  };
}

function unwrapItems<T>(result: PortResult<readonly T[]>): readonly T[] {
  assert(result.ok, "expected an ok feed result");
  return result.value;
}

/* ---- AC-1 attribution --------------------------------------------------- */

Deno.test("feed: keeps only hits mentioning a held ticker, listing every one it mentions", async () => {
  const feed = makeSearchBackedFeed(stubSearch([
    hit({ id: "a", title: "MEGA lifts guidance", snippets: ["MEGA said"] }),
    hit({
      id: "b",
      title: "Supply chain roundup",
      snippets: ["both MEGA and STU appear"],
    }),
    hit({
      id: "c",
      title: "Unrelated widget maker files",
      snippets: ["no ticker here"],
    }),
    hit({
      id: "d",
      title: "OMEGA the gadget",
      snippets: ["OMEGANOT a held name"],
    }),
  ]));
  const items = unwrapItems(await feed.feed(["MEGA", "STU"], ASOF));
  assertEquals(items.map((i) => i.id).sort(), ["a", "b"]);
  assertEquals(items.find((i) => i.id === "a")!.tickers, ["MEGA"]);
  assertEquals(items.find((i) => i.id === "b")!.tickers, ["MEGA", "STU"]);
  for (const item of items) {
    for (const ticker of item.tickers) {
      assert(
        `${item.title}\n${item.snippet}`.toUpperCase().includes(ticker),
        `${item.id} tagged ${ticker} without mentioning it`,
      );
    }
    assert(item.tickers.length > 0, "no item carries an empty ticker list");
  }
});

Deno.test("feed: no held tickers means no query and no items", async () => {
  let calls = 0;
  const search: SearchPort = {
    provenance: "twin",
    label: "search: counting stub",
    search(_req) {
      calls++;
      return Promise.resolve({ ok: true, value: [] });
    },
  };
  const items = unwrapItems(await makeSearchBackedFeed(search).feed([], ASOF));
  assertEquals(items, []);
  assertEquals(calls, 0);
});

/* ---- AC-2 dedupe -------------------------------------------------------- */

Deno.test("feed: dedupes by canonical url and unions the tickers", async () => {
  const feed = makeSearchBackedFeed(stubSearch([
    hit({
      id: "a",
      url: "https://news.example.com/x?utm_source=mail",
      title: "MEGA moves",
      snippets: ["MEGA"],
    }),
    hit({
      id: "b",
      url: "https://NEWS.example.com/x/#frag",
      title: "MEGA moves",
      snippets: ["STU too"],
    }),
  ]));
  const items = unwrapItems(await feed.feed(["MEGA", "STU"], ASOF));
  assertEquals(items.length, 1);
  assertEquals(items[0].tickers, ["MEGA", "STU"]);
});

/* ---- AC-3 ordering + null dates ----------------------------------------- */

Deno.test("feed: newest first with null dates last, never fabricating a date", async () => {
  const feed = makeSearchBackedFeed(stubSearch([
    hit({
      id: "old",
      title: "MEGA old",
      publishedAt: "2026-01-01T00:00:00.000Z",
    }),
    hit({ id: "undated", title: "MEGA undated", publishedAt: null }),
    hit({
      id: "new",
      title: "MEGA new",
      publishedAt: "2026-01-03T00:00:00.000Z",
    }),
  ]));
  const items = unwrapItems(await feed.feed(["MEGA"], ASOF));
  assertEquals(items.map((i) => i.id), ["new", "old", "undated"]);
  assertEquals(items[2].publishedAt, null);
});

/* ---- AC-4 cap ----------------------------------------------------------- */

Deno.test("feed: caps at FEED_MAX_ITEMS keeping the newest", async () => {
  const hits = Array.from({ length: FEED_MAX_ITEMS + 7 }, (_, n) =>
    hit({
      id: `h${n}`,
      url: `https://news.example.com/h${n}`,
      title: `MEGA story ${n}`,
      publishedAt: new Date(Date.UTC(2026, 0, 1) + n * 3_600_000).toISOString(),
    }));
  const items = unwrapItems(
    await makeSearchBackedFeed(stubSearch(hits)).feed(["MEGA"], ASOF),
  );
  assertEquals(items.length, FEED_MAX_ITEMS);
  assertEquals(items[0].id, `h${hits.length - 1}`);
  assert(
    !items.some((i) => i.id === "h0"),
    "oldest items are the ones dropped",
  );
});

/* ---- AC-5 degraded ------------------------------------------------------ */

Deno.test("feed: a throwing or failing search port degrades, never throws", async () => {
  for (const mode of ["throw", "result"] as const) {
    const result = await makeSearchBackedFeed(failingSearch(mode)).feed([
      "MEGA",
    ], ASOF);
    assertEquals(result.ok, false);
    assert(
      !result.ok && result.error.service === "search",
      "the error names the search service",
    );
  }
});

/* ---- AC-6..AC-9 the HTTP surface ---------------------------------------- */

const state = await DemoState.load(configFromEnv({}));
const app = createApp(state);

/** The response as the route claims it; the assertions below verify the claim. */
interface FeedJson {
  items: {
    id: string;
    tickers: string[];
    title: string;
    url: string;
    publisher: string;
    publishedAt: string | null;
    snippet: string;
  }[];
  degraded: boolean;
}

async function getFeed(
  query = "",
): Promise<{ status: number; body: string; json: FeedJson }> {
  const res = await app.request(`/api/feed${query}`);
  const body = await res.text();
  return { status: res.status, body, json: JSON.parse(body) };
}

Deno.test("GET /api/feed returns the documented shape on the twin lane", async () => {
  const { status, json } = await getFeed();
  assertEquals(status, 200);
  assertEquals(json.degraded, false);
  assert(Array.isArray(json.items), "items is an array");
  assert(
    json.items.length > 0,
    "the twin corpus attributes at least one headline",
  );
  for (const item of json.items) {
    assertEquals(Object.keys(item).sort(), [
      "id",
      "publishedAt",
      "publisher",
      "snippet",
      "tickers",
      "title",
      "url",
    ]);
    assert(typeof item.id === "string" && item.id.length > 0);
    assert(Array.isArray(item.tickers) && item.tickers.length > 0);
    assert(typeof item.title === "string" && typeof item.url === "string");
    assert(
      typeof item.publisher === "string" && typeof item.snippet === "string",
    );
    assert(item.publishedAt === null || typeof item.publishedAt === "string");
  }
});

Deno.test("GET /api/feed?ticker= filters to that held ticker", async () => {
  const all = await getFeed();
  const attributed = [
    ...new Set(all.json.items.flatMap((i) => i.tickers)),
  ];
  assert(
    attributed.length > 0,
    "the twin corpus attributes at least one ticker",
  );
  const target = attributed[0];
  const { status, json } = await getFeed(`?ticker=${target}`);
  assertEquals(status, 200);
  assertEquals(json.degraded, false);
  assert(json.items.length > 0, "the filtered ticker has items");
  for (const item of json.items) assert(item.tickers.includes(target));
  assertEquals(
    json.items.length,
    all.json.items.filter((i) => i.tickers.includes(target)).length,
  );

  // A ticker that IS held but has no attributed headline: empty, not degraded,
  // and items belonging to other held tickers are absent.
  const state2 = await getFeed();
  const heldWithout = (JSON.parse(
    await (await app.request("/api/state")).text(),
  ) as { portfolio: { positions: { ticker: string }[] } }).portfolio.positions
    .map((p) => p.ticker)
    .find((t) => !attributed.includes(t));
  assert(
    heldWithout !== undefined,
    "the demo portfolio holds an unattributed ticker",
  );
  const filtered = await getFeed(`?ticker=${heldWithout}`);
  assertEquals(filtered.status, 200);
  assertEquals(filtered.json.degraded, false);
  assertEquals(filtered.json.items, []);
  assert(
    state2.json.items.length > filtered.json.items.length,
    "the filter narrowed the list",
  );
});

Deno.test("GET /api/feed is deterministic on the twin lane", async () => {
  const first = await getFeed();
  const second = await getFeed();
  assertEquals(first.body, second.body);
});

Deno.test("GET /api/feed?ticker=ZZZZ is an empty, non-degraded 200", async () => {
  const { status, json } = await getFeed("?ticker=ZZZZ");
  assertEquals(status, 200);
  assertEquals(json.items, []);
  assertEquals(json.degraded, false);
});

Deno.test("GET /api/feed degrades to an empty list when the lane fails", async () => {
  const { feedResponse } = await import("../src/http/feed.ts");
  for (const mode of ["throw", "result"] as const) {
    const response = await feedResponse(
      state,
      undefined,
      makeSearchBackedFeed(failingSearch(mode)),
    );
    assertEquals(response.items, []);
    assertEquals(response.degraded, true);
  }
});

Deno.test("GET /api/feed writes nothing to the audit chain", async () => {
  const before = await state.auditEvents();
  await getFeed();
  await getFeed("?ticker=MEGA");
  const after = await state.auditEvents();
  assertEquals(after.length, before.length);
});
