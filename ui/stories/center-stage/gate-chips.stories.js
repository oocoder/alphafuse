/**
 * Gate chip row (L1-L4) — the "why" line of the centre column.
 *
 * Markup copied from ui/index.html (static pending state) and ui/app.js
 * (`setChip`/`labelChip`, which set `chip <state>` and the aria-label). The row is a
 * single role="status" aria-live="polite" region, so a state change is announced once
 * with the chip's own spelled-out state; chips are never interactive, so nothing here
 * enters the tab order.
 */

const GATE_NAME = { L1: "citation", L2: "policy", L3: "routing", L4: "audit" };

/** The words `labelChip` puts in the aria-label for each state class. */
const STATE_WORD = {
  "": "pending",
  waiting: "in flight",
  pass: "pass",
  fail: "fail",
  skip: "skipped",
  human: "waiting on a human",
};

/**
 * @param {Array<{level: string, state: string, label?: string}>} chips
 */
function chipRow(chips) {
  const cells = chips.map(({ level, state, label }) => {
    // "human" is not a class: it is the amber-fuse variant of `waiting` (see
    // `body:has(#fuse-light.amber) #chip-L3.waiting` in ui/style.css).
    const cls = state === "human" ? "waiting" : state;
    const text = label ||
      (state === "skip" ? "skipped" : GATE_NAME[level] || level);
    return `<div class="chip${cls ? " " + cls : ""}" id="chip-${level}"
      aria-label="${level} ${GATE_NAME[level] || level}: ${
      STATE_WORD[state] ?? state
    }"><b>${level}</b><span>${text}</span></div>`;
  }).join("\n      ");
  return `<div class="col center">
    <div class="stage-head">
      <h2>Run stage</h2>
      <div class="chips" role="status" aria-live="polite" aria-label="gate sequence L1 to L4">
      ${cells}
      </div>
    </div>
  </div>`;
}

export default {
  title: "Centre stage/Gate chip row",
  argTypes: {
    L1: { control: "select", options: ["", "waiting", "pass", "fail", "skip"] },
    L2: { control: "select", options: ["", "waiting", "pass", "fail", "skip"] },
    L3: {
      control: "select",
      options: ["", "waiting", "human", "pass", "fail", "skip"],
    },
    L4: { control: "select", options: ["", "waiting", "pass", "fail", "skip"] },
  },
  render: (args) =>
    chipRow([
      { level: "L1", state: args.L1 },
      { level: "L2", state: args.L2 },
      { level: "L3", state: args.L3 },
      { level: "L4", state: args.L4 },
    ]),
};

/** Before a run: four pending fuses, no verdict. */
export const Pending = { args: { L1: "", L2: "", L3: "", L4: "" } };

/** `runScenario` marks every chip `waiting` up front, then resolves them in order. */
export const InFlight = {
  args: { L1: "waiting", L2: "waiting", L3: "waiting", L4: "waiting" },
};

/** Mid-sequence: L1 passed, L2 is in flight, L3/L4 still pending. */
export const Sequencing = {
  args: { L1: "pass", L2: "waiting", L3: "", L4: "" },
};

/** L3 held for maker-checker — the amber-fuse variant of `waiting`. */
export const WaitingOnHuman = {
  args: { L1: "pass", L2: "pass", L3: "human", L4: "waiting" },
};

/** All four gates passed (auto-executed run). */
export const Pass = {
  args: { L1: "pass", L2: "pass", L3: "pass", L4: "pass" },
};

/** L1 refused the citation, so L2/L3 were never reached and L4 still audited the refusal. */
export const Fail = {
  args: { L1: "fail", L2: "skip", L3: "skip", L4: "pass" },
};

/** Quiet day: the model proposed no action, so every gate below L4 is skipped. */
export const Skipped = {
  args: { L1: "skip", L2: "skip", L3: "skip", L4: "pass" },
};
