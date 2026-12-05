// Table — .positions, the Portfolio table. Markup and class mapping copied from
// ui/index.html and the renderPortfolio() path in ui/app.js: a negative day
// return takes .day-pos (red, risk view), a non-negative one .day-neg.

const row = ({ ticker, qty, last, day, weight }) => {
  const dayCls = day === null ? "" : (day < 0 ? "day-pos" : "day-neg");
  const w = (weight * 100).toFixed(1);
  return `<tr>
      <td><b>${ticker}</b></td>
      <td>${qty}</td>
      <td>${last === null ? "—" : last.toFixed(2)}</td>
      <td class="${dayCls}">${
    day === null ? "—" : (day * 100).toFixed(2) + "%"
  }</td>
      <td class="w-bar"><span class="w-track"><span class="w-fill" style="width:${
    Math.min(100, Number(w))
  }%"></span></span> ${w}%</td>
    </tr>`;
};

const table = ({ rows = [], cash = "$1,204,330" }) => `
  <div class="panel">
    <h2>Portfolio <span class="muted">v14</span></h2>
    <table class="positions">
      <thead>
        <tr><th>ticker</th><th>qty</th><th>last</th><th>day</th><th>weight</th></tr>
      </thead>
      <tbody>${rows.map(row).join("")}</tbody>
    </table>
    <div class="cashline">cash <span class="mono">${cash}</span></div>
  </div>`;

const POSITIONS = [
  { ticker: "AAPL", qty: 420, last: 231.1, day: 0.008, weight: 0.182 },
  { ticker: "MSFT", qty: 180, last: 415.3, day: -0.003, weight: 0.214 },
  { ticker: "NVDA", qty: 300, last: 128.44, day: 0.021, weight: 0.096 },
  { ticker: "TSLA", qty: 60, last: null, day: null, weight: 0.042 },
];

export default {
  title: "Base/Table (positions)",
  render: table,
  argTypes: {
    rows: { control: "object", description: "position rows" },
    cash: { control: "text" },
  },
  args: { rows: POSITIONS, cash: "$1,204,330" },
};

export const Positions = {};

export const SinglePosition = { args: { rows: [POSITIONS[0]] } };

// The app's real empty state for the table: an empty tbody, cash line intact.
export const Empty = { args: { rows: [], cash: "$2,000,000" } };
