/**
 * Crash-lab run report — markup copied from `renderLabReport` in ui/app.js.
 * The invariant keys are the real ones from src/lab/invariants.ts (`InvariantChecks`),
 * including the determinism and ledger-identity checks the report exists to show.
 * Each row spells its state out in words (PASS/FAIL) next to the dot, so the table
 * never relies on colour alone.
 */

const INVARIANTS = [
  ["chainVerify", "chain verifies and copied payload tampering fails"],
  ["projectionReplay", "seed and trade replay equals projection"],
  ["purity", "every pure stage recomputes to its audited output"],
  ["ledgerIffExecuted", "fills exist if and only if the run executed"],
  ["writeAhead", "L1 and L2 pass before authorization before each fill"],
  ["oneRunFinished", "exactly one run.finished event per correlation id"],
  ["sizerBounds", "trim stays inside the deterministic sizer bounds"],
  ["faultLeavesLedger", "each fault leaves the complete ledger byte-identical"],
  ["twinOnly", "no live dependency was reached — offline twins only"],
  [
    "determinism",
    "pure stages replay twice from audited inputs, byte-identical",
  ],
];

const checkRow = ([key, detail], ok) =>
  `<div class="check ${ok ? "pass" : "fail"}"><span class="dot"></span>
        <span class="ck">${key}</span><span class="dt">${detail}</span>
        <span class="st">${ok ? "PASS" : "FAIL"}</span></div>`;

const checksTable = (failing = []) =>
  `<div class="checks">${
    INVARIANTS.map((i) => checkRow(i, !failing.includes(i[0]))).join("")
  }</div>`;

const gateTrace = (t) =>
  `<div class="block"><h4>Gate trace (last run)</h4><div class="checks">
      <div class="check ${
    t.L1 === "pass" ? "pass" : "fail"
  }"><span class="dot"></span><span class="ck">L1 citation</span><span class="dt">${t.L1}</span><span class="st">${
    t.L1 === "pass" ? "PASS" : "FAIL"
  }</span></div>
      <div class="check ${
    t.L2 === "pass" ? "pass" : "fail"
  }"><span class="dot"></span><span class="ck">L2 policy</span><span class="dt">${t.L2}</span><span class="st">${
    t.L2 === "pass" ? "PASS" : t.L2 === "not_reached" ? "—" : "FAIL"
  }</span></div>
      <div class="check pass"><span class="dot"></span><span class="ck">L3 routing</span><span class="dt">${t.L3}</span><span class="st">${
    t.L3 === "not_reached" ? "—" : "ROUTED"
  }</span></div>
      <div class="check ${
    t.L4 === "pass" ? "pass" : "fail"
  }"><span class="dot"></span><span class="ck">L4 audit</span><span class="dt">${t.appended} events</span><span class="st">${
    t.L4 === "pass" ? "PASS" : "FAIL"
  }</span></div>
    </div></div>`;

const head = ({ scenarioId, ok, terminalCode, tone, digest }) =>
  `<div class="block"><div class="lab-head">
      <span class="mono"><b>${scenarioId}</b></span>
      <span class="ok-badge ${ok ? "pass" : "fail"}">${
    ok ? "PASS" : "FAIL"
  }</span>
      <span class="terminal-pill ${tone}">${terminalCode}</span>
      <span class="muted">fresh session · digest ${digest}</span>
    </div></div>`;

const report = (body) =>
  `<div class="crashlab-wrap"><div class="lab-report">${body}</div></div>`;

export default {
  title: "Crash lab/Run report",
};

/** A scenario that behaved: every invariant holds, the terminal code is the expected one. */
export const PassingRun = {
  render: () =>
    report(`${
      head({
        scenarioId: "downgrade-auto",
        ok: true,
        terminalCode: "AUTO_EXECUTED",
        tone: "green",
        digest: "a93f0e21b7c4…",
      })
    }
    <div class="block"><h4>Invariant checks</h4>${checksTable()}</div>
    <div class="block"><h4>Fills</h4><div class="lab-list-simple">run_2026_1204_01 · sell 420 ACME @ 43.86 + buy 184 TREASURIES @ 99.84 · cash $18,421.20</div></div>
    ${
      gateTrace({
        L1: "pass",
        L2: "pass",
        L3: "auto",
        L4: "pass",
        appended: 14,
      })
    }
    <div class="block"><h4>Steps</h4><div class="lab-list-simple">run → AUTO_EXECUTED [2026_1204_01]</div></div>`),
};

/** A fault scenario: the ledger is intact and no fill exists, so the report still passes. */
export const FaultRun = {
  render: () =>
    report(`${
      head({
        scenarioId: "fuse-fault-midrun",
        ok: true,
        terminalCode: "FUSE_FAULT",
        tone: "red",
        digest: "c01d8be4f920…",
      })
    }
    <div class="block"><h4>Invariant checks</h4>${checksTable()}</div>
    <div class="block"><h4>Warnings</h4><div class="warning">! market twin injected a timeout at L1 — expected for this scenario</div></div>
    <div class="block"><h4>Fills</h4><div class="muted">no trade fills</div></div>
    ${
      gateTrace({
        L1: "fail",
        L2: "not_reached",
        L3: "not_reached",
        L4: "pass",
        appended: 6,
      })
    }
    <div class="block"><h4>Steps</h4><div class="lab-list-simple">run → FUSE_FAULT [2026_1204_07]</div></div>`),
};

/** A report that failed: a broken invariant, and the expected-vs-actual mismatch named. */
export const FailingRun = {
  render: () =>
    report(`${
      head({
        scenarioId: "policy-trim-over-limit",
        ok: false,
        terminalCode: "AUTO_EXECUTED",
        tone: "green",
        digest: "7bd4411ac8e0…",
      })
    }
    <div class="block"><h4>Invariant checks</h4>${
      checksTable(["writeAhead", "ledgerIffExecuted"])
    }</div>
    <div class="block"><h4>Mismatches (expected vs actual)</h4><div class="mismatch">✗ terminal code: expected POLICY_BLOCKED, got AUTO_EXECUTED</div></div>
    <div class="block"><h4>Fills</h4><div class="lab-list-simple">run_2026_1204_03 · sell 1480 ACME @ 43.86 + buy 650 TREASURIES @ 99.84 · cash $64,900.00</div></div>
    ${
      gateTrace({
        L1: "pass",
        L2: "fail",
        L3: "auto",
        L4: "pass",
        appended: 11,
      })
    }
    <div class="block"><h4>Steps</h4><div class="lab-list-simple">run → AUTO_EXECUTED [2026_1204_03]</div></div>`),
};

/** The invariants table on its own, with one failing row, for reading the row rhythm. */
export const InvariantsTable = {
  render: () =>
    report(
      `<div class="block"><h4>Invariant checks</h4>${
        checksTable(["writeAhead"])
      }</div>`,
    ),
};
