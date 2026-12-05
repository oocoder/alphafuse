/**
 * Feed panel — DISPLAY-ONLY headlines for the held tickers (W-2).
 *
 * Everything here is markup-building over `GET /api/feed`. The feed carries no
 * authority: it never reaches the fuse, the LLM prompt, the citation gate or
 * memory (tests/boundaries.test.ts enforces that server-side), and nothing in
 * this module writes anywhere. The panel is always visible and always labelled
 * "untrusted headlines — not evidence for trades".
 *
 * Every provider-supplied string (title, snippet, publisher, url, ticker) is
 * HTML-escaped before insertion — on the live search lane those strings are
 * attacker-controlled. See tests/feed_render.test.ts (AC-11).
 *
 * The builders are pure so a Deno test can import them without a DOM; the
 * controller at the bottom only runs in a browser.
 */
"use strict";

const DISCLAIMER = "untrusted headlines — not evidence for trades";

/** Same rule as escapeHtml() in ui/app.js — kept local so this module is importable alone. */
export function escapeHtml(s) {
  return String(s).replace(
    /[&<>"']/g,
    (
      c,
    ) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[c]),
  );
}

/**
 * Relative time for a feed item. Never fabricates a date: a missing or
 * unparseable publishedAt reads "no timestamp", exactly as the citation cards
 * in ui/app.js already do.
 */
export function relativeTime(publishedAt, nowMs) {
  if (publishedAt === null || publishedAt === undefined) return "no timestamp";
  const t = Date.parse(publishedAt);
  if (Number.isNaN(t)) return "no timestamp";
  const now = nowMs === undefined ? Date.now() : nowMs;
  const secs = Math.round((now - t) / 1000);
  if (secs < 60) return "just now";
  const mins = Math.floor(secs / 60);
  if (mins < 60) return mins + "m ago";
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours + "h ago";
  const days = Math.floor(hours / 24);
  if (days < 30) return days + "d ago";
  return new Date(t).toISOString().slice(0, 10);
}

/** One feed item: publisher + relative time, title link, snippet, ticker tags. */
export function feedItemHtml(item, nowMs, active) {
  const tags = (item.tickers || []).map((t) =>
    `<span class="feed-tag${active && t === active ? " on" : ""}">${
      escapeHtml(t)
    }</span>`
  ).join("");
  return `<li class="feed-item">
      <div class="feed-item-head">
        <span class="snippet-pub">${escapeHtml(item.publisher)}</span>
        <span class="snippet-time">${
    escapeHtml(relativeTime(item.publishedAt, nowMs))
  }</span>
      </div>
      <a class="feed-title" href="${
    escapeHtml(item.url)
  }" target="_blank" rel="noopener noreferrer">${escapeHtml(item.title)}</a>
      <div class="feed-snippet">${escapeHtml(item.snippet)}</div>
      <div class="feed-tags">${tags}</div>
    </li>`;
}

/** The list landmark wrapping the items. */
export function feedListHtml(items, nowMs, active) {
  const rows = (items || []).map((i) => feedItemHtml(i, nowMs, active)).join(
    "",
  );
  return `<ul class="feed-list" aria-label="headlines for your holdings">${rows}</ul>`;
}

/** Ticker filter chips: real buttons, "all" first, pressed state on the active one. */
export function feedChipsHtml(tickers, active) {
  const chip = (label, value, on) =>
    `<button type="button" class="feed-chip${
      on ? " active" : ""
    }" data-ticker="${escapeHtml(value)}" aria-pressed="${
      on ? "true" : "false"
    }">${escapeHtml(label)}${
      on && value !== "" ? ' <span aria-hidden="true">✕</span>' : ""
    }</button>`;
  const all = chip("all", "", !active);
  const rest = (tickers || []).map((t) => chip(t, t, t === active)).join("");
  return `<div class="feed-chip-bar" role="group" aria-label="filter headlines by ticker">${all}${rest}</div>`;
}

/**
 * The whole panel body for one state. `loading` wins, then `degraded`, then
 * empty, then the populated list. The disclaimer is part of the body so it is
 * visible in every state (AC-13).
 */
export function feedPanelBodyHtml(view) {
  const v = view || {};
  const items = v.items || [];
  const active = v.active || null;
  const sub = v.loading
    ? "headlines for your holdings"
    : active
    ? "filtered: " + active
    : "headlines for your holdings";
  const head = `<div class="feed-head">
      <h2>Feed <span class="muted">${escapeHtml(sub)}</span></h2>
      <span class="feed-disclaimer">${DISCLAIMER}</span>
    </div>`;
  if (v.loading) {
    return head + '<div class="feed-loading muted">loading headlines…</div>';
  }
  const chips = feedChipsHtml(v.tickers, active);
  if (v.degraded) {
    return head + chips +
      '<div class="feed-degraded" role="status">headlines unavailable — the search lane did not respond. portfolio and proposals are unaffected.</div>';
  }
  if (items.length === 0) {
    const scope = active ? "for " + escapeHtml(active) : "for your holdings";
    return head + chips +
      `<div class="feed-empty muted" role="status">no recent headlines ${scope}</div>`;
  }
  return head + chips + feedListHtml(items, v.nowMs, active);
}

/* ---------------- controller (browser only) ---------------- */

/**
 * Mount the panel into `#feed-panel`: fetch GET /api/feed at load, re-fetch
 * with ?ticker= on chip click, clear on re-click. Mirrors the audit tail's
 * click-to-filter / explicit-clear interaction in ui/app.js.
 */
export function mountFeedPanel(root, fetchFn) {
  if (!root) return null;
  const doFetch = fetchFn || ((path) => fetch(path).then((r) => r.json()));
  let active = null;
  let tickers = [];

  function paint(view) {
    root.innerHTML = feedPanelBodyHtml(view);
    for (const btn of root.querySelectorAll(".feed-chip")) {
      btn.addEventListener("click", () => {
        const t = btn.dataset.ticker || null;
        load(t === active || t === null || t === "" ? null : t);
      });
    }
  }

  async function load(ticker) {
    active = ticker || null;
    paint({ loading: true, active, tickers });
    let body;
    try {
      body = await doFetch(
        "/api/feed" + (active ? "?ticker=" + encodeURIComponent(active) : ""),
      );
    } catch {
      // The route never 500s; a dropped connection still degrades, never throws.
      paint({ items: [], degraded: true, active, tickers });
      return;
    }
    const items = (body && body.items) || [];
    if (!active) {
      // Chips come from the unfiltered response so filtering cannot shrink them.
      const seen = [];
      for (const i of items) {
        for (const t of i.tickers || []) if (!seen.includes(t)) seen.push(t);
      }
      if (seen.length > 0) tickers = seen.sort();
    }
    paint({ items, degraded: Boolean(body && body.degraded), active, tickers });
  }

  load(null);
  return { refresh: () => load(active) };
}

if (typeof document !== "undefined") {
  const mounted = mountFeedPanel(document.getElementById("feed-panel"));
  if (mounted) globalThis.alphafuseFeed = mounted;
}
