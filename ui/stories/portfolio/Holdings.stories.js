/**
 * Holdings, portfolio value and the charts added for #8 — markup copied from
 * `renderPortfolio`, `renderPortfolioSummary`, `renderAllocation`, `renderSeverity`
 * and `ruleUseHtml` in ui/app.js. Synthetic data only.
 *
 * Series colours carry identity, never state: a holding keeps its series for as
 * long as it keeps its place in the portfolio, and none of the four borrows a
 * fuse hue. Every chart has a text alternative beside it.
 */

const POSITIONS = [
  { ticker: "ANCH", qty: 200, last: "78.60", value: "$15,720", day: "-0.59%", down: true, w: "13.9" },
  { ticker: "MEGA", qty: 300, last: "164.00", value: "$49,200", day: "-9.00%", down: true, w: "43.6" },
  { ticker: "STU", qty: 500, last: "96.00", value: "$48,000", day: "0.15%", down: false, w: "42.5" },
];

const row = (p, i) =>
  `<tr>
      <td><span class="swatch series-${i + 1}" aria-hidden="true"></span><b>${p.ticker}</b></td>
      <td>${p.qty}</td>
      <td>${p.last}</td>
      <td>${p.value}</td>
      <td class="${p.down ? "day-pos" : "day-neg"}"><span class="day-glyph" aria-hidden="true">${
    p.down ? "▼" : "▲"
  }</span> ${p.day}</td>
      <td class="w-bar"><span class="w-track"><span class="w-fill" style="width:${p.w}%"></span></span> ${p.w}%</td>
    </tr>`;

const holdings = (positions) =>
  `<section class="panel holdings-panel" aria-label="What you hold">
  <h2>What you hold <span class="muted">v0</span></h2>
  <div class="table-scroll">
    <table class="positions">
      <thead><tr><th>Holding</th><th>Shares</th><th>Price</th><th>Value</th><th>Today</th><th>Share of holdings</th></tr></thead>
      <tbody>${
    positions.length
      ? positions.map(row).join("")
      : '<tr><td colspan="6"><div class="empty-state">No holdings yet. This session starts with cash only.</div></td></tr>'
  }</tbody>
    </table>
  </div>
  <div class="cashline">Cash, not invested <span class="mono">$20,053</span></div>
  <div class="cashline total">Total <span class="mono">${positions.length ? "$132,973" : "$20,053"}</span></div>
</section>`;

const summary = ({ dir = "down" } = {}) =>
  `<div class="col left"><div class="panel">
    <h2>Portfolio value</h2>
    <div class="pf-value mono">$132,973</div>
    <div class="pf-change ${dir}">${
    dir === "flat"
      ? "Unchanged today"
      : `<span aria-hidden="true">${dir === "down" ? "▼" : "▲"}</span> ${
        dir === "down" ? "Down" : "Up"
      } $4,890 today (3.5%)`
  }</div>
    <div class="pf-split">$112,920 invested and $20,053 in cash.</div>
  </div></div>`;

const seg = (i, pct, name) =>
  `<span class="alloc-seg series-${i}" style="flex:${pct} 1 0" title="${name} ${pct}%"></span>`;

const allocation = () =>
  `<div class="col center"><div class="stage"><div class="card approval-card"><figure class="alloc">
    <figcaption>Your holdings, now and if approved</figcaption>
    <div class="alloc-rows">
      <span class="alloc-k">Now</span><div class="alloc-bar" role="img" aria-label="Now: ANCH 13.9%, MEGA 43.6%, STU 42.5%">${
    seg(1, 13.9, "ANCH") + seg(2, 43.6, "MEGA") + seg(3, 42.5, "STU")
  }</div>
      <span class="alloc-k">If approved</span><div class="alloc-bar" role="img" aria-label="If approved: ANCH 13.9%, MEGA 39.1%, STU 42.5%, SGOV 4.5%">${
    seg(1, 13.9, "ANCH") + seg(2, 39.1, "MEGA") + seg(3, 42.5, "STU") + seg(4, 4.5, "SGOV")
  }</div>
    </div>
    <table class="alloc-table">
      <thead><tr><th>Holding</th><th>Now</th><th>If approved</th></tr></thead>
      <tbody>
        <tr><td><span class="swatch series-1" aria-hidden="true"></span>ANCH</td><td>13.9%</td><td>13.9%</td></tr>
        <tr><td><span class="swatch series-2" aria-hidden="true"></span>MEGA</td><td>43.6%</td><td class="changed">39.1%</td></tr>
        <tr><td><span class="swatch series-3" aria-hidden="true"></span>STU</td><td>42.5%</td><td>42.5%</td></tr>
        <tr><td><span class="swatch series-4" aria-hidden="true"></span>SGOV</td><td>—</td><td class="changed">4.5%</td></tr>
      </tbody>
    </table>
  </figure></div></div></div>`;

const ruleWithMeter = ({ pct = 70 } = {}) =>
  `<div class="col center"><div class="stage"><div class="card"><div class="rules">
    <div class="rule pass">
      <span class="dot"></span><span class="rule-main"><span class="rname">Sell at most 15% of a holding</span><span class="rid">trim_percent_max_15</span></span>
      <span class="obs">passed</span><span class="lim">0 &lt; trim ≤ 15%</span>
      <span class="rule-use"><span class="rule-meter" role="img" aria-label="${pct}% of the limit used"><span class="rule-meter-fill" style="width:${pct}%"></span></span><span class="rule-used">${pct}% of the limit used</span></span>
    </div>
  </div></div></div></div>`;

const severityScale = ({ sev = 70 } = {}) =>
  `<div class="col center"><div class="stage"><div class="card">
    <h3>Trade size: calculated by code, not by the AI (guidance cut)</h3>
    <div class="sev-grid">
      <div class="k">Severity</div><div class="v">${sev}% <span class="muted">of max 100%</span></div>
      <div class="sev-bar" role="img" aria-label="severity ${sev}% of the maximum"><div class="sev-fill" style="width:${sev}%"></div></div>
    </div>
    <div class="sev-scale" aria-hidden="true"><span>0%</span><span>50%</span><span>100%</span></div>
    <div class="sev-note">The size comes from how severe the news is and how concentrated the holding is. It is capped at 15% of the holding.</div>
  </div></div></div>`;

export default {
  title: "Portfolio/Holdings and charts",
  argTypes: {
    dir: { control: { type: "inline-radio" }, options: ["down", "up", "flat"] },
    pct: { control: { type: "range", min: 0, max: 100 } },
    sev: { control: { type: "range", min: 0, max: 100 } },
  },
};

export const HoldingsTable = { render: () => holdings(POSITIONS) };
export const HoldingsEmpty = { render: () => holdings([]) };
export const PortfolioValue = { render: (args) => summary(args), args: { dir: "down" } };
export const AllocationNowAndIfApproved = { render: () => allocation() };
export const RuleLimitUsed = { render: (args) => ruleWithMeter(args), args: { pct: 70 } };
export const SeverityScale = { render: (args) => severityScale(args), args: { sev: 70 } };
