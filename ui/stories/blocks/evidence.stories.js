/**
 * Evidence block — the L1 citation-grounding cards.
 *
 * Mirrors ui/app.js `evidenceHtml()` verbatim: the `.snippet-card` with `.snippet-head`
 * (`.snippet-pub` + `.snippet-time`), `.snippet-text`, `.snippet-url`, the optional
 * `.fail-reason`, the `claim-fail` modifier when a claim does not hold, and — the headline
 * case — the cited quote wrapped in `<mark>` INSIDE the retrieved snippet. The surrounding
 * `.card` / `h3` / `.evidence` grid mirrors `renderCitations()`.
 *
 * `evidenceHtml()` reads the retrieved hits from module state in the app, so it cannot be
 * called from here; the logic below is a mirror and ui/app.js stays untouched. Every
 * publisher, URL, headline and quote is invented — no real source is cited.
 */

/** Mirrors ui/app.js `escapeHtml()` (same five entities, same order). */
const ENTITIES = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ENTITIES[c]);
}

/** Mirrors ui/app.js `evidenceHtml()`, with the retrieved hit passed in instead of read from state. */
function evidenceHtml(claim, hit) {
  if (claim.reason === "url_not_retrieved" || !hit) {
    return `<div class="snippet-card claim-fail">
      <div class="snippet-head"><span class="snippet-pub">source not in retrieved results</span></div>
      <div class="snippet-text">"${escapeHtml(claim.quote)}"</div>
      <div class="snippet-url">${escapeHtml(claim.url)}</div>
      <div class="fail-reason">L1 failure: ${
      claim.reason || "url_not_retrieved"
    }</div>
    </div>`;
  }
  const idx = hit.snippets.findIndex((s) => s.includes(claim.quote));
  const shown = idx >= 0 ? hit.snippets[idx] : hit.snippets[0] || "";
  let text;
  if (idx >= 0) {
    text = escapeHtml(shown).replace(
      escapeHtml(claim.quote),
      `<mark>${escapeHtml(claim.quote)}</mark>`,
    );
  } else {
    text = escapeHtml(shown) + `<mark>${escapeHtml(claim.quote)}</mark>`;
  }
  const when = hit.publishedAt
    ? new Date(hit.publishedAt).toISOString().slice(0, 16).replace("T", " ") +
      " UTC"
    : "no timestamp";
  return `<div class="snippet-card ${claim.ok ? "" : "claim-fail"}">
    <div class="snippet-head"><span class="snippet-pub">${
    escapeHtml(hit.publisher)
  }</span>
      <span class="snippet-time">${when}</span></div>
    <div class="snippet-text">${text}</div>
    <div class="snippet-url">${escapeHtml(hit.url)}</div>
    ${
    claim.ok ? "" : `<div class="fail-reason">L1 failure: ${claim.reason}</div>`
  }
  </div>`;
}

/* ---- synthetic retrieved results and claims (all invented) ---- */

const GROUNDED_HIT = {
  url: "https://newswire.example/numetra-guidance-2031",
  publisher: "Example Newswire",
  publishedAt: "2031-04-18T09:12:00.000Z",
  snippets: [
    "Numetra said it now expects full-year revenue growth of 3% to 4%, down from the 7% to 9% range it gave in February, citing slower enterprise renewals.",
  ],
};

const GROUNDED_CLAIM = {
  url: GROUNDED_HIT.url,
  ok: true,
  quote: "full-year revenue growth of 3% to 4%, down from the 7% to 9% range",
};

const DRIFTED_HIT = {
  url: "https://markets.example/vantrix-filing-note",
  publisher: "Example Markets Desk",
  publishedAt: null,
  snippets: [
    "Vantrix filed an amended disclosure on Tuesday. The company did not quantify the impact and declined to comment further.",
  ],
};

const DRIFTED_CLAIM = {
  url: DRIFTED_HIT.url,
  ok: false,
  reason: "quote_not_verbatim",
  quote: "Vantrix confirmed a 40% write-down of its logistics unit",
};

const ORPHAN_CLAIM = {
  url: "https://research.example/caldrex-downgrade-note",
  ok: false,
  reason: "url_not_retrieved",
  quote: "Caldrex was cut to underweight on margin compression",
};

const VARIANTS = {
  grounded: [[GROUNDED_CLAIM, GROUNDED_HIT]],
  "not verbatim": [[DRIFTED_CLAIM, DRIFTED_HIT]],
  "not retrieved": [[ORPHAN_CLAIM, null]],
  "all three": [
    [GROUNDED_CLAIM, GROUNDED_HIT],
    [DRIFTED_CLAIM, DRIFTED_HIT],
    [ORPHAN_CLAIM, null],
  ],
};

function evidenceBlock({ variant }) {
  const cards = (VARIANTS[variant] || VARIANTS.grounded)
    .map(([claim, hit]) => evidenceHtml(claim, hit))
    .join("");
  const card = document.createElement("div");
  card.className = "card";
  card.innerHTML =
    `<h3>L1 · Sources: every claim is matched word for word to a published source</h3>
       <div class="evidence">${cards}</div>`;
  return card;
}

export default {
  title: "Blocks/Evidence",
  tags: ["autodocs"],
  render: evidenceBlock,
  argTypes: {
    variant: {
      control: { type: "inline-radio" },
      options: Object.keys(VARIANTS),
      description:
        "Which claim outcomes to render: a grounded claim (quote highlighted inside the retrieved snippet), a claim whose quote is not verbatim, a claim whose URL was never retrieved, or all three side by side in the `.evidence` grid.",
    },
  },
  args: { variant: "grounded" },
};

export const Grounded = {
  args: { variant: "grounded" },
  parameters: {
    docs: {
      description: {
        story:
          "The pass case and the point of the whole block: the cited quote is found verbatim inside the retrieved snippet and wrapped in `<mark>`, so a reviewer can see the claim sitting in its source.",
      },
    },
  },
};

export const QuoteNotVerbatim = {
  name: "Quote not verbatim",
  args: { variant: "not verbatim" },
  parameters: {
    docs: {
      description: {
        story:
          "`claim-fail`: the URL was retrieved but the quote is nowhere in it, so the fabricated quote is appended as a `<mark>` after the real snippet and the failure reason is named. The hit also has no timestamp, showing the `no timestamp` fallback.",
      },
    },
  },
};

export const SourceNotRetrieved = {
  name: "Source not retrieved",
  args: { variant: "not retrieved" },
  parameters: {
    docs: {
      description: {
        story:
          "`claim-fail` with nothing to highlight into: the model cited a URL that never appeared in the retrieved results, so the quote is shown orphaned in quotation marks.",
      },
    },
  },
};

export const Mixed = {
  args: { variant: "all three" },
  parameters: {
    docs: {
      description: {
        story:
          "All three outcomes in the responsive `.evidence` grid, as a real run shows them.",
      },
    },
  },
};
