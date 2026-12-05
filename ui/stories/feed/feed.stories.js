/**
 * Feed panel stories (CSF, @storybook/html-vite).
 *
 * The markup comes from the SAME builders the app uses (ui/feed.js), so a
 * story can never drift from the shipped panel. Storybook infrastructure is
 * owned by the sibling Storybook ticket: no config, package.json or build
 * script is added here. `npm run build-storybook` verification is DEFERRED
 * until this branch is rebased onto that PR.
 */
import {
  feedChipsHtml,
  feedItemHtml,
  feedListHtml,
  feedPanelBodyHtml,
} from "../../feed.js";

const NOW = Date.parse("2026-01-03T12:00:00.000Z");

const ITEMS = [
  {
    id: "h1",
    tickers: ["MEGA"],
    title: "MegaCorp (MEGA) guidance raised after strong cloud bookings",
    url: "https://example.test/mega-guidance",
    publisher: "Wire Service Daily",
    publishedAt: "2026-01-03T10:00:00.000Z",
    snippet:
      "MegaCorp lifted its full-year outlook, citing accelerating enterprise cloud demand and lower churn in its subscription segment.",
  },
  {
    id: "h2",
    tickers: ["NVDA"],
    title: "NVDA supplier flags longer lead times into next quarter",
    url: "https://example.test/nvda-supplier",
    publisher: "Market Pulse",
    publishedAt: "2026-01-03T07:00:00.000Z",
    snippet:
      "A key component supplier told investors that order backlogs now extend into the following quarter, without specifying unit volumes.",
  },
  {
    id: "h3",
    tickers: ["SGOV"],
    title: "Short-term yields steady ahead of this week's bill auction",
    url: "https://example.test/sgov-bills",
    publisher: "Treasury Desk Notes",
    publishedAt: "2026-01-02T12:00:00.000Z",
    snippet:
      "Money-market desks reported little movement in short bill yields as the Treasury prepares its regular short-duration auction.",
  },
  {
    id: "h4",
    tickers: ["MEGA", "NVDA"],
    title: "MegaCorp and NVDA both named in semiconductor supply-chain roundup",
    url: "https://example.test/roundup",
    publisher: "Sector Watch",
    publishedAt: "2026-01-02T09:00:00.000Z",
    snippet:
      "An industry roundup grouped both names among firms exposed to the same upstream fabrication capacity constraints this quarter.",
  },
  {
    id: "h5",
    tickers: ["MEGA"],
    title: "MegaCorp labor filing surfaces in regional press, details thin",
    url: "https://example.test/mega-filing",
    publisher: "Overnight Briefing",
    publishedAt: null,
    snippet:
      "A regional outlet referenced an employment filing involving MegaCorp's logistics unit; the publisher did not supply a publish date.",
  },
];

const TICKERS = ["MEGA", "NVDA", "SGOV"];

const panel = (body) => `<section class="panel feed-panel">${body}</section>`;

export default {
  title: "Feed/Feed panel",
  argTypes: {
    active: {
      name: "active ticker filter",
      control: "select",
      options: [null, ...TICKERS],
    },
    degraded: { name: "search lane degraded", control: "boolean" },
    loading: { name: "loading", control: "boolean" },
  },
  args: { active: null, degraded: false, loading: false },
};

/** The zero-setup state: headlines for every held ticker, newest first. */
export const Populated = (args) =>
  panel(feedPanelBodyHtml({
    items: ITEMS,
    tickers: TICKERS,
    nowMs: NOW,
    ...args,
  }));

/** One chip pressed: only items attributed to that ticker, with a clear affordance. */
export const FilteredByTicker = () =>
  panel(feedPanelBodyHtml({
    items: ITEMS.filter((i) => i.tickers.includes("MEGA")),
    tickers: TICKERS,
    active: "MEGA",
    nowMs: NOW,
  }));

/** A single item card — publisher, relative time, title link, snippet, ticker tags. */
export const Item = () =>
  panel(`<ul class="feed-list">${feedItemHtml(ITEMS[0], NOW)}</ul>`);

/** An item the source gave no date for: "no timestamp", never a fabricated one. */
export const ItemWithoutDate = () =>
  panel(`<ul class="feed-list">${feedItemHtml(ITEMS[4], NOW)}</ul>`);

/** The list on its own, as the list landmark the panel body wraps. */
export const List = () => panel(feedListHtml(ITEMS, NOW));

/** The ticker filter bar alone, in both unpressed and pressed states. */
export const TickerFilter = () =>
  panel(feedChipsHtml(TICKERS, null) + feedChipsHtml(TICKERS, "NVDA"));

/** Nothing attributable to the holdings — distinct from degraded. */
export const Empty = () =>
  panel(feedPanelBodyHtml({ items: [], tickers: TICKERS }));

/** The filtered-to-nothing variant of the empty state. */
export const EmptyFiltered = () =>
  panel(feedPanelBodyHtml({ items: [], tickers: TICKERS, active: "SGOV" }));

/** The search lane failed: an amber notice, never an error dialog or a 500. */
export const Degraded = () =>
  panel(feedPanelBodyHtml({ items: [], tickers: TICKERS, degraded: true }));

/** Before the first GET /api/feed resolves: one muted line, no skeleton rows. */
export const Loading = () => panel(feedPanelBodyHtml({ loading: true }));

/** Wrapping stress: a very long title, long publisher and an unbroken URL-like token. */
export const LongTitleWrap = () =>
  panel(feedPanelBodyHtml({
    items: [{
      ...ITEMS[0],
      publisher:
        "The Exceptionally Long-Named Financial Wire Service Of Record",
      title:
        "MegaCorp (MEGA) raises full-year guidance for the third consecutive quarter as enterprise cloud bookings accelerate, churn falls to a multi-year low, and management reiterates its unusually long capital-return commitment",
      snippet:
        "An unbroken token stresses the wrap rules: https://example.test/a/very/long/path/that/never/breaks/anywhere/at/all/segment-after-segment-after-segment",
    }],
    tickers: TICKERS,
    nowMs: NOW,
  }));
