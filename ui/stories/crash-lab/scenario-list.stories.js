/**
 * Crash-lab scenario list — markup copied from `loadLabList` in ui/app.js. Each entry
 * is a real `<button>` (so it is keyboard operable and focus-visible by construction);
 * the scenarios also shown on the demo bar carry `.demo-tag`, and a scenario that is
 * mid-run is `disabled`.
 */

const SCENARIOS = [
  { id: "downgrade-auto", expected: "AUTO_EXECUTED", demo: true },
  {
    id: "large-trim-human-approve",
    expected: "APPROVED_AND_EXECUTED",
    demo: true,
  },
  {
    id: "hallucinated-citation",
    expected: "HALLUCINATION_BLOCKED",
    demo: true,
  },
  { id: "policy-trim-over-limit", expected: "POLICY_BLOCKED" },
  { id: "fuse-fault-midrun", expected: "FUSE_FAULT" },
  { id: "approval-hash-mismatch", expected: "PENDING_HUMAN_APPROVAL" },
  { id: "approval-expired", expected: "EXPIRED" },
  { id: "quiet-day-no-action", expected: "NO_ACTION" },
];

const list = (scenarios, busyId) =>
  `<div class="crashlab-wrap"><div class="crashlab-body"><div class="lab-list">${
    scenarios.map((s) =>
      `<button class="lab-btn ${s.demo ? "demo-tag" : ""}" data-id="${s.id}"${
        busyId === s.id ? " disabled" : ""
      }
        title="expected ${s.expected}">${s.id}</button>`
    ).join("\n    ")
  }</div></div></div>`;

export default {
  title: "Crash lab/Scenario list",
};

/** Every scenario the lab ships; the three demo-bar scenarios are tagged. */
export const Default = { render: () => list(SCENARIOS) };

/** One scenario is running: its button is disabled, the rest stay operable. */
export const Running = { render: () => list(SCENARIOS, "fuse-fault-midrun") };
