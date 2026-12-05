/**
 * L1 citation / evidence block — markup copied from `evidenceHtml` and
 * `renderCitations` in ui/app.js. The cited quote is highlighted verbatim *inside*
 * the retrieved snippet with <mark>; a claim whose url was never retrieved renders
 * as `.snippet-card.claim-fail` with the quote orphaned and the failure reason named.
 *
 * All copy here is synthetic (example.com publishers, invented numbers).
 */

const card = (body) =>
  `<div class="col center"><div class="stage"><div class="card">${body}</div></div></div>`;

const snippet = ({ publisher, when, text, url, fail, reason }) =>
  `<div class="snippet-card${fail ? " claim-fail" : ""}">
        <div class="snippet-head"><span class="snippet-pub">${publisher}</span>
          <span class="snippet-time">${when}</span></div>
        <div class="snippet-text">${text}</div>
        <div class="snippet-url">${url}</div>
        ${reason ? `<div class="fail-reason">L1 failure: ${reason}</div>` : ""}
      </div>`;

const QUOTE = "revenue missed consensus by 11% in Q4";

export default {
  title: "Centre stage/Citation evidence",
};

/** Two publishers corroborate the same verbatim quote — the pass case. */
export const Corroborated = {
  render: () =>
    card(
      `<h3>L1 · Sources: every claim is matched word for word to a published source</h3>
      <div class="evidence">${
        snippet({
          publisher: "Reuters Wire",
          when: "2026-12-04 09:12 UTC",
          text:
            `Analysts cut full-year guidance after <mark>${QUOTE}</mark>, citing softer enterprise demand.`,
          url: "reuters.example/wire/acme-guidance-cut",
        })
      }${
        snippet({
          publisher: "MarketLine Daily",
          when: "2026-12-04 09:40 UTC",
          text:
            `The company confirmed <mark>${QUOTE}</mark> in a same-day statement to the exchange.`,
          url: "marketline.example/acme-statement",
        })
      }</div>`,
    ),
};

/** A single corroborating source — the quote still highlighted verbatim. */
export const SingleSource = {
  render: () =>
    card(
      `<h3>L1 · Sources: every claim is matched word for word to a published source</h3>
      <div class="evidence">${
        snippet({
          publisher: "Reuters Wire",
          when: "2026-12-04 09:12 UTC",
          text:
            `Analysts cut full-year guidance after <mark>${QUOTE}</mark>, citing softer enterprise demand.`,
          url: "reuters.example/wire/acme-guidance-cut",
        })
      }</div>`,
    ),
};

/** The model cited a url that was never retrieved: one card fails, the row still reads. */
export const FabricatedCitation = {
  render: () =>
    card(
      `<h3>L1 · Sources: every claim is matched word for word to a published source</h3>
      <div class="evidence">${
        snippet({
          publisher: "Reuters Wire",
          when: "2026-12-04 09:12 UTC",
          text:
            `Analysts cut full-year guidance after <mark>${QUOTE}</mark>, citing softer enterprise demand.`,
          url: "reuters.example/wire/acme-guidance-cut",
        })
      }${
        snippet({
          publisher: "source not in retrieved results",
          when: "",
          text: '"the board has opened an internal investigation"',
          url: "newsroom.example/acme-investigation",
          fail: true,
          reason: "url_not_retrieved",
        })
      }</div>`,
    ),
};

/** Zero citable claims — worse than one bad citation, and said so in words. */
export const NoClaims = {
  render: () =>
    card(`<h3>L1 · citation grounding — vacuous</h3>
      <div class="snippet-text">the model proposed a trim with zero citable claims. one fabricated citation discredits everything — and zero claims are worse.</div>`),
};
