/**
 * L2 policy checklist — markup copied from `renderChecklist` in ui/app.js.
 * Every rule is evaluated, none short-circuited, so a failing run still shows its
 * passing rows. A fail row is distinguished by border, background, dot and text
 * colour *and* by its observed/limit wording — never by colour alone.
 */

const rule = (r) =>
  `<div class="rules-row ${r.passed ? "pass" : "fail"}" role="row">
        <span class="rule-main" role="cell"><span class="rname">${r.name || r.id}</span><span class="rid">${r.id}</span></span>
        <span class="lim" role="cell">${r.limit}</span>
        <span class="rule-trade" role="cell">${r.observed}</span>
        <span role="cell"></span>
        <span class="rule-result" role="cell"><span class="signal-outcome ${
    r.passed ? "green" : "red"
  }">${r.passed ? "Passed" : "Failed"}</span></span>
      </div>`;

const checklist = (rules) =>
  `<div class="col center"><div class="stage"><div class="card">
      <h3>L2 · Rules: all of them run every time, even after one fails</h3>
      <div class="rules-table" role="table" aria-label="Rules">
        <div class="rules-row rules-head" role="row"><span role="columnheader">Rule</span><span role="columnheader">Limit</span>
          <span role="columnheader">This trade</span><span role="columnheader">Share of limit used</span><span role="columnheader">Result</span></div>
        ${rules.map(rule).join("")}
      </div>
    </div></div></div>`;

const PASS_ROWS = [
  {
    id: "max_trim_pct",
    name: "Sell at most 15% of a holding",
    observed: "trim 6.0%",
    limit: "≤ 15.0%",
    passed: true,
  },
  {
    id: "whitelisted_target",
    observed: "target TREASURIES",
    limit: "whitelist",
    passed: true,
  },
  {
    id: "min_publisher_count",
    observed: "2 publishers",
    limit: "≥ 2",
    passed: true,
  },
  {
    id: "max_daily_turnover",
    observed: "turnover 1.8%",
    limit: "≤ 10.0%",
    passed: true,
  },
];

export default {
  title: "Centre stage/Policy checklist",
};

/** Every rule passed — the L2 pass case. */
export const AllPass = { render: () => checklist(PASS_ROWS) };

/** One rule failed; the passing rows stay visible beside it. */
export const WithFailRow = {
  render: () =>
    checklist([
      PASS_ROWS[1],
      {
        id: "max_trim_pct",
        observed: "trim 18.2%",
        limit: "≤ 15.0% — FAIL",
        passed: false,
      },
      PASS_ROWS[2],
      PASS_ROWS[3],
    ]),
};

/** Several failures at once — the blocked case the operator has to read in full. */
export const MultipleFailures = {
  render: () =>
    checklist([
      {
        id: "max_trim_pct",
        observed: "trim 24.0%",
        limit: "≤ 15.0% — FAIL",
        passed: false,
      },
      {
        id: "whitelisted_target",
        observed: "target SMALLCAP_ETF",
        limit: "whitelist — FAIL",
        passed: false,
      },
      PASS_ROWS[2],
      PASS_ROWS[3],
    ]),
};
