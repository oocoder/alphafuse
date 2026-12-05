/**
 * Feed renderer tests — W-2 (AC-11).
 *
 * The feed renders PROVIDER text (title, snippet, publisher) that on the live
 * search lane is fully untrusted. These tests pin the two safety properties of
 * the markup builders in ui/feed.js: every provider string is HTML-escaped
 * (no script element, no attribute injection) and every outbound link carries
 * target=_blank with rel including noopener.
 */

import { assert, assertEquals, assertStringIncludes } from "jsr:@std/assert@1";

import {
  feedChipsHtml,
  feedItemHtml,
  feedListHtml,
  feedPanelBodyHtml,
  relativeTime,
} from "../ui/feed.js";

const XSS = "<script>alert(1)</script>";
const QUOTE_BREAK = '" onmouseover="alert(1)';

function item(over = {}) {
  return {
    id: "h1",
    tickers: ["MEGA"],
    title: "MegaCorp guidance raised",
    url: "https://example.test/a",
    publisher: "Wire Service Daily",
    publishedAt: "2026-01-03T10:00:00.000Z",
    snippet: "MegaCorp lifted its full-year outlook.",
    ...over,
  };
}

Deno.test("feed item escapes a script payload in title and snippet", () => {
  const html = feedItemHtml(
    item({ title: XSS, snippet: `tail ${XSS}`, publisher: XSS }),
  );
  assert(!html.includes("<script"), "raw <script was emitted into the markup");
  assertStringIncludes(html, "&lt;script&gt;alert(1)&lt;/script&gt;");
  // three escaped copies: title, snippet, publisher
  assertEquals(html.split("&lt;script&gt;").length - 1, 3);
});

Deno.test("feed item escapes attribute-breaking quotes in url and title", () => {
  const html = feedItemHtml(
    item({ url: `https://example.test/a${QUOTE_BREAK}`, title: QUOTE_BREAK }),
  );
  assert(!html.includes('onmouseover="'), "attribute injection escaped out");
  assertStringIncludes(html, "&quot; onmouseover=&quot;alert(1)");
});

Deno.test("feed item link opens in a new tab with rel=noopener", () => {
  const html = feedItemHtml(item());
  assertStringIncludes(html, 'target="_blank"');
  const rel = /rel="([^"]*)"/.exec(html);
  assert(rel !== null, "no rel attribute on the item link");
  assert(rel[1].split(/\s+/).includes("noopener"), `rel was ${rel[1]}`);
});

Deno.test("feed item shows publisher and relative time, no fabricated date", () => {
  const now = Date.parse("2026-01-03T12:00:00.000Z");
  assertEquals(relativeTime("2026-01-03T10:00:00.000Z", now), "2h ago");
  assertEquals(relativeTime("2026-01-02T10:00:00.000Z", now), "1d ago");
  assertEquals(relativeTime("2026-01-03T11:59:30.000Z", now), "just now");
  assertEquals(relativeTime(null, now), "no timestamp");
  assertEquals(relativeTime("not-a-date", now), "no timestamp");
  assertStringIncludes(
    feedItemHtml(item({ publishedAt: null }), now),
    "no timestamp",
  );
});

Deno.test("feed item lists every attributed ticker and marks the active one", () => {
  const html = feedItemHtml(
    item({ tickers: ["MEGA", "NVDA"] }),
    undefined,
    "NVDA",
  );
  assertEquals(html.split("feed-tag").length - 1, 3); // bar + 2 tags
  assertStringIncludes(html, '<span class="feed-tag on">NVDA</span>');
  assertStringIncludes(html, '<span class="feed-tag">MEGA</span>');
});

Deno.test("feed list is a list landmark of items", () => {
  const html = feedListHtml([item(), item({ id: "h2" })]);
  assertStringIncludes(html, '<ul class="feed-list"');
  assertEquals(html.split('<li class="feed-item"').length - 1, 2);
});

Deno.test("ticker chips are buttons with a pressed state and escaped names", () => {
  const html = feedChipsHtml(["MEGA", XSS], "MEGA");
  assertEquals(html.split("<button").length - 1, 3); // all + 2 tickers
  assertStringIncludes(html, 'aria-pressed="true"');
  assertStringIncludes(html, 'aria-pressed="false"');
  assert(!html.includes("<script"), "chip label escaped");
});

Deno.test("panel body renders loading, empty, degraded and populated states", () => {
  const loading = feedPanelBodyHtml({ loading: true });
  assertStringIncludes(loading, "feed-loading");
  assertStringIncludes(loading, "loading headlines");

  const empty = feedPanelBodyHtml({ items: [], tickers: ["MEGA"] });
  assertStringIncludes(empty, "feed-empty");
  assertStringIncludes(empty, "no recent headlines");
  assert(!empty.includes("feed-degraded"), "empty is not degraded");

  const degraded = feedPanelBodyHtml({ items: [], degraded: true });
  assertStringIncludes(degraded, "feed-degraded");
  assertStringIncludes(degraded, "headlines unavailable");
  assert(!degraded.includes("feed-empty"), "degraded is distinct from empty");

  const full = feedPanelBodyHtml({ items: [item()], tickers: ["MEGA"] });
  assertStringIncludes(full, "feed-list");
  assertStringIncludes(full, "Wire Service Daily");
});

Deno.test("the untrusted-headlines label is present in every state", () => {
  const label = "untrusted headlines — not evidence for trades";
  for (
    const body of [
      feedPanelBodyHtml({ loading: true }),
      feedPanelBodyHtml({ items: [] }),
      feedPanelBodyHtml({ items: [], degraded: true }),
      feedPanelBodyHtml({ items: [item()], tickers: ["MEGA"], active: "MEGA" }),
    ]
  ) assertStringIncludes(body, label);
});
