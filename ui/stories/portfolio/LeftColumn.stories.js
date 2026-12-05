/* Left column: FUSE hero panel (green/amber/red), positions table
 * (normal / empty / loading) and the fills list (rows / empty).
 * CSF (html-vite); classes come from ui/style.css, data is synthetic. */

export default {
  title: "Left column/Portfolio",
  argTypes: {
    state: {
      control: { type: "inline-radio" },
      options: ["green", "amber", "red"],
    },
  },
  parameters: { layout: "padded" },
};

const SUBTEXT = {
  green: "no open proposal — nothing moves without verified evidence",
  amber:
    "candidate frozen behind a human approval — maker-checker, at the data layer",
  red: "gate held the line — nothing was executed",
};

const POSITIONS = [
  { ticker: "ANCH", qty: 200, last: "78.60", day: -0.59, weight: 13.9 },
  { ticker: "MEGA", qty: 300, last: "164.00", day: -9.0, weight: 43.6 },
  { ticker: "STU", qty: 500, last: "96.00", day: 0.15, weight: 42.5 },
];

const fusePanel = (state = "green") => `
<div style="--fuse: var(--fuse-${state}); max-width: 360px">
  <div class="panel fuse-panel">
    <h2>FUSE</h2>
    <div class="fuse-stage" role="status" aria-live="polite">
      <div class="fuse-light ${state}" aria-hidden="true"></div>
      <div class="fuse-copy">
        <div class="fuse-label ${state}">${state.toUpperCase()}</div>
        <div class="fuse-sub">${SUBTEXT[state]}</div>
      </div>
    </div>
  </div>
</div>`;

const row = (p) => `
<tr>
  <td><b>${p.ticker}</b></td>
  <td>${p.qty}</td>
  <td>${p.last}</td>
  <td class="${p.day < 0 ? "day-pos" : "day-neg"}">
    <span class="day-glyph" aria-hidden="true">${
  p.day < 0 ? "▼" : "▲"
}</span> ${p.day.toFixed(2)}%</td>
  <td class="w-bar"><span class="w-track"><span class="w-fill" style="width:${p.weight}%"></span></span> ${p.weight}%</td>
</tr>`;

const positionsPanel = (body, { busy = false } = {}) => `
<div style="max-width: 360px">
  <div class="panel" id="pf-panel" aria-busy="${busy}">
    <h2>Portfolio <span class="muted">v0</span></h2>
    ${
  busy
    ? `<div class="pf-loading"><span class="sr-only">loading portfolio…</span>
          <span class="skel-row"></span><span class="skel-row"></span><span class="skel-row"></span></div>`
    : ""
}
    <table class="positions">
      <thead><tr><th>ticker</th><th>qty</th><th>last</th><th>day</th><th>weight</th></tr></thead>
      <tbody>${body}</tbody>
    </table>
    <div class="cashline">cash <span class="mono">$20,053</span></div>
  </div>
</div>`;

export const FusePanelGreen = {
  name: "FUSE panel — green",
  render: () => fusePanel("green"),
};
export const FusePanelAmber = {
  name: "FUSE panel — amber",
  render: () => fusePanel("amber"),
};
export const FusePanelRed = {
  name: "FUSE panel — red",
  render: () => fusePanel("red"),
};
export const FusePanel = {
  name: "FUSE panel (control)",
  render: ({ state }) => fusePanel(state),
  args: { state: "amber" },
};

export const PositionsTable = {
  render: () => positionsPanel(POSITIONS.map(row).join("")),
};

export const PositionsEmpty = {
  name: "Positions — empty",
  render: () =>
    positionsPanel(
      '<tr><td colspan="5"><div class="empty-state">No holdings yet. This session starts with cash only.</div></td></tr>',
    ),
};

export const PositionsLoading = {
  name: "Positions — loading",
  render: () => positionsPanel("", { busy: true }),
};

const fillsPanel = (inner) => `
<div style="max-width: 360px">
  <div class="panel">
    <h2>Fills</h2>
    <div class="fills mono">${inner}</div>
  </div>
</div>`;

export const FillsWithRows = {
  name: "Fills — with rows",
  render: () =>
    fillsPanel(`
    <div class="fill-row"><span class="muted mono">run 1796418300000</span>
      <span class="leg sell">SELL 31 MEGA</span><span class="leg buy">BUY 31 SGOV</span>
      <span class="muted">cash $0</span></div>
    <div class="fill-row"><span class="muted mono">run 1796418300001</span>
      <span class="leg sell">SELL 12 ANCH</span><span class="leg buy">BUY 12 BIL</span>
      <span class="muted">cash $943.20</span></div>`),
};

export const FillsEmpty = {
  name: "Fills — empty",
  render: () =>
    fillsPanel(
      '<div class="empty-state">No trades yet. A trade appears here the moment the checks let one through.</div>',
    ),
};
