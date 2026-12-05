// Gate chip (.chip) and the terminal pill (.terminal-pill / .ok-badge).
// Chip tones in ui/style.css: neutral (no modifier), .waiting, .pass, .fail,
// .skip — plus the hold tone, which the stylesheet derives from the fuse state
// (body:has(#fuse-light.amber) #chip-L3.waiting), not from a chip class.

const chip = ({ code = "L1", label = "citation", tone = "neutral" }) => {
  const mod = tone === "neutral" ? "" : ` ${tone}`;
  return `<div class="chip${mod}"><b>${code}</b><span>${label}</span></div>`;
};

const chips = (inner) => `<div class="chips">${inner}</div>`;

export default {
  title: "Base/Chip",
  render: (args) => chips(chip(args)),
  argTypes: {
    code: { control: "text" },
    label: { control: "text" },
    tone: {
      control: { type: "select" },
      options: ["neutral", "waiting", "pass", "fail", "skip"],
      description: "tone modifier on .chip",
    },
  },
  args: { code: "L1", label: "citation", tone: "neutral" },
};

export const Neutral = { args: { tone: "neutral" } };

export const Waiting = {
  args: { code: "L3", label: "routing", tone: "waiting" },
};

export const Pass = { args: { code: "L1", label: "citation", tone: "pass" } };

export const Fail = { args: { code: "L2", label: "policy", tone: "fail" } };

export const Skip = { args: { code: "L4", label: "audit", tone: "skip" } };

// Hold is the fuse-driven tone: an amber #fuse-light anywhere in the document
// repaints the waiting #chip-L3. The light is display:none here; :has still
// matches, so this is the real rule rather than a hand-painted copy.
export const Hold = {
  render: () =>
    `<div id="fuse-light" class="amber hidden"></div>` +
    chips(
      `<div class="chip waiting" id="chip-L3"><b>L3</b><span>sign-off</span></div>`,
    ),
};

export const AllTones = {
  render: () =>
    chips(
      chip({ code: "L1", label: "citation", tone: "pass" }) +
        chip({ code: "L2", label: "policy", tone: "fail" }) +
        chip({ code: "L3", label: "routing", tone: "waiting" }) +
        chip({ code: "L4", label: "audit", tone: "skip" }),
    ),
};

// The pill shares the tone vocabulary of the terminal: green / amber / red / dim.
export const TerminalPill = {
  argTypes: {
    tone: {
      control: { type: "select" },
      options: ["green", "amber", "red", "dim"],
    },
    text: { control: "text" },
  },
  args: { tone: "green", text: "AUTO_EXECUTED" },
  render: ({ tone, text }) => `
    <div style="display:flex; gap:var(--space-4); flex-wrap:wrap; align-items:center">
      <span class="terminal-pill ${tone}">${text}</span>
      <span class="terminal-pill green">AUTO_EXECUTED</span>
      <span class="terminal-pill amber">PENDING_HUMAN_APPROVAL</span>
      <span class="terminal-pill red">POLICY_BLOCKED</span>
      <span class="terminal-pill dim">EXPIRED</span>
      <span class="ok-badge pass">PASS</span>
      <span class="ok-badge fail">FAIL</span>
    </div>`,
};
