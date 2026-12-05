/**
 * Cashline and fills — the money blocks under the positions table.
 *
 * `.cashline` mirrors ui/index.html line 51 (`cash` + `#cash.mono`, filled by
 * `renderPortfolio()` through the app's `money()` formatter). The fills block mirrors
 * ui/index.html line 55 (`#fills.fills.mono.muted`, whose default text is literally
 * "no trade fills yet") and the rows ui/app.js `renderFills()` generates: a `.fill-row` per
 * fill holding a `run <id>` label, one `.leg.buy` / `.leg.sell` per leg, and the cash delta.
 *
 * ui/app.js is untouched; the `money()` below is a mirror of it. All amounts, tickers and
 * correlation ids are invented.
 */

/** Mirrors ui/app.js `money()`. */
function money(n) {
  return "$" + Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 });
}

/** Synthetic fills — the run id is the third `_` segment of a correlationId, as in the app. */
const FILLS = [
  {
    correlationId: "run_demo_a41c7e",
    cashDelta: 48213.5,
    legs: [{ side: "sell", qty: 400, ticker: "VANTRIX" }],
  },
  {
    correlationId: "run_demo_b92f04",
    cashDelta: -17460,
    legs: [
      { side: "buy", qty: 900, ticker: "CALDREX" },
      { side: "sell", qty: 120, ticker: "ORSINET" },
    ],
  },
];

/** Mirrors the row template in ui/app.js `renderFills()`. */
function fillRow(f) {
  const legs = f.legs
    .map(
      (l) =>
        `<span class="leg ${l.side}">${l.side.toUpperCase()} ${l.qty} ${l.ticker}</span>`,
    )
    .join("");
  return `<div class="fill-row"><span class="muted mono">run ${
    f.correlationId.split("_")[2] || ""
  }</span>${legs}
      <span class="muted">cash ${money(f.cashDelta)}</span></div>`;
}

function cashlineFills({ populated, cash }) {
  const fills = populated ? FILLS : [];
  const frag = document.createElement("div");
  frag.innerHTML = `
    <div class="panel">
      <h2>Portfolio <span class="muted" id="pf-version">v7</span></h2>
      <div class="cashline">cash <span id="cash" class="mono">${
    money(cash)
  }</span></div>
    </div>
    <div class="panel">
      <h2>Fills</h2>
      <div id="fills" class="fills mono muted">${
    fills.length === 0 ? "no trade fills yet" : fills.map(fillRow).join("")
  }</div>
    </div>`;
  return frag;
}

export default {
  title: "Blocks/Cashline & fills",
  tags: ["autodocs"],
  render: cashlineFills,
  argTypes: {
    populated: {
      control: { type: "boolean" },
      description:
        'Off renders the app\'s own empty state: the literal string "no trade fills yet" left in `#fills` by ui/index.html.',
    },
    cash: {
      control: { type: "number" },
      description: "Uninvested cash, formatted by the app's `money()` helper.",
    },
  },
  args: { populated: true, cash: 128450.75 },
};

export const Populated = {
  args: { populated: true, cash: 128450.75 },
  parameters: {
    docs: {
      description: {
        story:
          "Two synthetic fills: a single-leg sell that raised cash, and a two-leg rebalance mixing `.leg.buy` (green left border) and `.leg.sell` (red left border) with a negative cash delta.",
      },
    },
  },
};

export const Empty = {
  args: { populated: false, cash: 250000 },
  parameters: {
    docs: {
      description: {
        story:
          "Before any run has executed: the cashline shows the opening balance and the fills block carries its default copy, styled `.mono.muted`.",
      },
    },
  },
};
