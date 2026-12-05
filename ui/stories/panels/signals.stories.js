/**
 * Signals panel and the decision card additions for #8 — markup copied from
 * `renderSignals` and `renderPending` in ui/app.js. Synthetic data only.
 *
 * A signal is one run: what arrived and what came of it. The panel is built from
 * the audit tail, so it can never disagree with the log. It is not the headline
 * feed, which stays display-only and labelled as untrusted.
 */

const OUTCOMES = [
  ["Real news, two sources", "amber", "Needs your approval", "Run 14"],
  ["Small position", "green", "Traded automatically", "Run 13"],
  ["Nothing happened", "green", "No action needed", "Run 12"],
  ["Rumor, no source", "red", "Discarded: no published source", "Run 11"],
  ["Real news, two sources", "red", "Blocked by a rule", "Run 10"],
  ["Run 9", "dim", "Expired", "Run 9"],
];

const signalRow = ([title, tone, outcome, run]) =>
  `<div class="signal-row">
      <div class="signal-line"><span class="signal-title">${title}</span>
        <span class="signal-when">2026-12-04 21:05 UTC</span></div>
      <div class="signal-line"><span class="signal-outcome ${tone}">${outcome}</span>
        <span class="signal-run">${run}</span></div>
    </div>`;

const signals = (rows) =>
  `<div class="col right"><div class="panel">
    <h2>Signals <span class="muted">news about your holdings, and what came of it</span></h2>
    <div class="signals">${
    rows.length
      ? rows.map(signalRow).join("")
      : '<div class="empty-state">No signals yet. A signal is a piece of news about something you hold. Each one is checked, and you are asked to approve any change it leads to.</div>'
  }</div>
  </div></div>`;

const decision = ({ busy = false } = {}) =>
  `<div class="col left"><div class="panel">
    <h2>Needs your approval</h2>
    <div class="pending"><div class="pending-card">
      <div class="head"><span class="pid">apr_run_14</span><span class="hash">da2478d0…d6e1</span></div>
      <div class="signal-block">
        <div class="signal-k">Signal received</div>
        <div class="signal-t">Research desks lower price targets on MegaCorp after the guidance reduction</div>
        <div class="signal-s">Halden Row Research Desk and 1 more</div>
      </div>
      <div class="desc">Sell <b class="mono">MEGA</b> and move it to <b class="mono">SGOV</b>
        <span class="muted">(portfolio v0)</span></div>
      <div class="notional">$5,084</div>
      <div class="pending-effect">If approved, MEGA goes from <b>43.6%</b> to <b>39.1%</b> of your holdings.</div>
      <div class="pending-what"><b>Approve</b> places the sell order and buys SGOV with the proceeds.
        <b>Reject</b> closes the proposal and changes nothing.</div>
      <div class="pending-actions">
        <button class="btn approve${busy ? " busy" : ""}" ${busy ? "disabled" : ""}>Approve</button>
        <button class="btn reject" ${busy ? "disabled" : ""}>Reject</button>
      </div>
      <div class="pending-note">Your approval covers this exact proposal. If anything changes, it&#39;s void.
        Proposal <span class="mono">da2478d0…d6e1</span></div>
    </div></div>
  </div></div>`;

const howChecks = () =>
  `<div class="col center"><div class="stage"><div class="stage-empty">No signal has arrived yet. When one does, the AI&#39;s proposal appears here with the four code checks that decide what happens to it.
    <ol class="how-checks">
      <li><b>Sources</b> The news must match a published article word for word.</li>
      <li><b>Rules</b> The trade must pass every one of your limits.</li>
      <li><b>Sign-off</b> A trade above the limit waits for you to approve or reject it.</li>
      <li><b>Record</b> Every step is logged, and the log can&#39;t be edited.</li>
    </ol>
    <button class="btn" type="button">Show simulation controls</button></div></div></div>`;

export default {
  title: "Panels/Signals and decision",
  argTypes: { busy: { control: "boolean" } },
};

export const SignalsEveryOutcome = { render: () => signals(OUTCOMES) };
export const SignalsEmpty = { render: () => signals([]) };
export const DecisionCard = { render: (args) => decision(args), args: { busy: false } };
export const DecisionCardInFlight = { render: () => decision({ busy: true }) };
export const IdleStageExplainsTheChecks = { render: () => howChecks() };
