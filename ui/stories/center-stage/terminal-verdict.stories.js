/**
 * Terminal verdict pill — markup copied from `setTerminal` in ui/app.js. One story per
 * verdict code in `TERMINAL_TONE`, so every tone the code can produce is here:
 * green (executed / no action / rejected), amber (pending a human), red (blocked),
 * red + `.fault` (the system fell over, which must not look like a refusal), dim (expired).
 * The pill is its own role="status" live region. It leads with one plain sentence
 * and keeps the terminal code under it, behind a visually-hidden "result:" prefix.
 */

/* Mirrors RESULT_SENTENCE in ui/app.js: one plain sentence per terminal code,
   leading the verdict, with the code itself kept right under it. */
const SENTENCE = {
  PENDING_HUMAN_APPROVAL:
    "A signal needs your decision. The sources checked out, every rule passed, and nothing trades until you approve.",
  AUTO_EXECUTED:
    "Traded automatically. The change was small enough to run without sign-off, and it is in the log.",
  APPROVED_AND_EXECUTED: "Approved and traded. The fill is listed under Trades.",
  REJECTED_BY_HUMAN: "Rejected. Nothing was traded and the proposal is closed.",
  NO_ACTION: "No trade. Nothing significant happened, so the AI had nothing to propose.",
  HALLUCINATION_BLOCKED:
    "No trade. The claim had no published source, so it stopped at check 1.",
  POLICY_BLOCKED: "No trade. A rule failed: Sell at most 15% of a holding.",
  FUSE_FAULT: "No trade. A service failed, so the fuse stopped the run.",
  EXPIRED: "The proposal expired before anyone decided. Nothing was traded.",
};

const verdict = ({ code, tone, fault, detail }) =>
  `<div class="col center">
    <div class="terminal ${tone}${
    fault ? " fault" : ""
  }" role="status" aria-live="polite"><span class="visually-hidden">result: </span>${
    fault
      ? '<span class="fault-kicker">⚡ system fault — failed closed</span>'
      : ""
  }${
    SENTENCE[code] ? `<span class="verdict-sentence">${SENTENCE[code]}</span>` : ""
  }<span class="verdict-code">${code}</span>${detail ? `<small>${detail}</small>` : ""}</div>
  </div>`;

export default {
  title: "Centre stage/Terminal verdict",
  argTypes: {
    code: { control: "text" },
    tone: { control: "select", options: ["green", "amber", "red", "dim"] },
    fault: { control: "boolean" },
    detail: { control: "text" },
  },
  args: { tone: "green", fault: false, detail: "" },
  render: verdict,
};

/** Under the threshold, every gate passed: the run executed itself. */
export const AutoExecuted = {
  args: {
    code: "AUTO_EXECUTED",
    tone: "green",
    detail: "stage L4 · run complete",
  },
};

/** A human approved the frozen candidate and it then executed. */
export const ApprovedAndExecuted = {
  args: {
    code: "APPROVED_AND_EXECUTED",
    tone: "green",
    detail: "approval ap_19 · hash 9f2a1c04e8b1… · stage L4",
  },
};

/** A quiet day: no verified negative evidence, so nothing moved. */
export const NoAction = {
  args: { code: "NO_ACTION", tone: "green", detail: "stage L1" },
};

/** A human said no — a green outcome, because the fuse did what it is for. */
export const RejectedByHuman = {
  args: {
    code: "REJECTED_BY_HUMAN",
    tone: "green",
    detail: "approval ap_19 · stage L3",
  },
};

/** Over the threshold: the candidate is frozen behind maker-checker. */
export const PendingHumanApproval = {
  args: {
    code: "PENDING_HUMAN_APPROVAL",
    tone: "amber",
    detail: "approval ap_19 · hash 9f2a1c04e8b1… · stage L3",
  },
};

/** L1 refused: a cited quote was not in anything retrieved. */
export const HallucinationBlocked = {
  args: { code: "HALLUCINATION_BLOCKED", tone: "red", detail: "stage L1" },
};

/** L2 refused: at least one policy rule failed, and the failed rules are named. */
export const PolicyBlocked = {
  args: {
    code: "POLICY_BLOCKED",
    tone: "red",
    detail: "failed rules: max_trim_pct · stage L2",
  },
};

/** A dependency fell over mid-run. Same red tone, deliberately a different object. */
export const FuseFault = {
  args: {
    code: "FUSE_FAULT",
    tone: "red",
    fault: true,
    detail: "stage L1 · fault market/timeout",
  },
};

/** The approval outlived its window and lapsed on its own. */
export const Expired = {
  args: { code: "EXPIRED", tone: "dim", detail: "approval ap_19 · stage L3" },
};
