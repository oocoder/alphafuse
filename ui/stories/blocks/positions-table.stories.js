/**
 * Positions table — the portfolio block in the left column.
 *
 * Markup mirrors the `.panel` in ui/index.html (lines 45–50: `h2`, `#pf-version`,
 * `table.positions` with its five-column `thead` and `#positions` `tbody`) and the rows that
 * ui/app.js `renderPortfolio()` writes into that tbody: `<td><b>ticker</b></td>`, qty, last to
 * two decimals, the day cell carrying `day-pos`/`day-neg`, and the `td.w-bar` weight cell with
 * its `.w-track` / `.w-fill` inline-width bar. `—` is the app's own placeholder for a null
 * last/day. ui/app.js is deliberately untouched (mirror, don't extract).
 *
 * All tickers, quantities and prices below are invented. The cash line lives in the
 * `Blocks/Cashline & fills` stories, which own that markup.
 */

/** Mirrors the row template in ui/app.js `renderPortfolio()`. */
function positionRow(pos) {
  // NOTE: the app's class names read inverted (a negative day gets `day-pos`); mirrored verbatim
  const dayCls = pos.dayReturn === null
    ? ""
    : pos.dayReturn < 0
    ? "day-pos"
    : "day-neg";
  const last = pos.last === null ? "—" : pos.last.toFixed(2);
  const day = pos.dayReturn === null
    ? "—"
    : (pos.dayReturn * 100).toFixed(2) + "%";
  const w = (pos.weight * 100).toFixed(1);
  return `<tr>
      <td><b>${pos.ticker}</b></td>
      <td>${pos.qty}</td>
      <td>${last}</td>
      <td class="${dayCls}">${day}</td>
      <td class="w-bar"><span class="w-track"><span class="w-fill" style="width:${
    Math.min(100, w)
  }%"></span></span> ${w}%</td>
    </tr>`;
}

/** Synthetic holdings — invented tickers, invented numbers. */
const POSITIONS = [
  {
    ticker: "NUMETRA",
    qty: 1800,
    last: 64.12,
    dayReturn: 0.0214,
    weight: 0.312,
  },
  {
    ticker: "VANTRIX",
    qty: 950,
    last: 128.4,
    dayReturn: -0.0387,
    weight: 0.264,
  },
  {
    ticker: "CALDREX",
    qty: 4200,
    last: 19.77,
    dayReturn: 0.0042,
    weight: 0.181,
  },
  {
    ticker: "ORSINET",
    qty: 610,
    last: 88.05,
    dayReturn: -0.0119,
    weight: 0.147,
  },
  { ticker: "PELMONT", qty: 300, last: null, dayReturn: null, weight: 0.096 },
];

function positionsTable({ rowCount, version }) {
  const rows = POSITIONS.slice(0, rowCount).map(positionRow).join("");
  const panel = document.createElement("div");
  panel.className = "panel";
  panel.innerHTML = `
    <h2>Portfolio <span class="muted" id="pf-version">v${version}</span></h2>
    <table class="positions">
      <thead><tr><th>ticker</th><th>qty</th><th>last</th><th>day</th><th>weight</th></tr></thead>
      <tbody id="positions">${rows}</tbody>
    </table>`;
  return panel;
}

export default {
  title: "Blocks/Positions table",
  tags: ["autodocs"],
  render: positionsTable,
  argTypes: {
    rowCount: {
      control: { type: "range", min: 0, max: POSITIONS.length, step: 1 },
      description:
        "How many synthetic holdings to render. `0` is the app's real empty state: `renderPortfolio()` writes an empty string into `#positions`, so only the header row remains.",
    },
    version: {
      control: { type: "number" },
      description: "Portfolio version shown in `#pf-version`, as `v<n>`.",
    },
  },
  args: { rowCount: POSITIONS.length, version: 7 },
};

export const Populated = {
  args: { rowCount: POSITIONS.length, version: 7 },
  parameters: {
    docs: {
      description: {
        story:
          "Five synthetic holdings: gainers, losers, and a position whose last price has not printed yet (`—` for both last and day, and no day class).",
      },
    },
  },
};

export const Empty = {
  args: { rowCount: 0, version: 1 },
  parameters: {
    docs: {
      description: {
        story:
          "The app's own empty state. There is no placeholder copy for an empty portfolio — `renderPortfolio()` clears `#positions`, leaving the column header visible on its own.",
      },
    },
  },
};
