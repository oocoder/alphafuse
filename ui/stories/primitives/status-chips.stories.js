/**
 * Gate chips and the terminal verdict — `.chip`, `.terminal`, `.terminal-pill`, `.ok-badge`.
 *
 * Markup mirrors the real sources:
 *   - chips: `ui/index.html` lines 63-68 (`<div class="chip" id="chip-L1"><b>L1</b><span>citation</span></div>`)
 *     with the tone class applied the way `ui/app.js` `setChip()` applies it
 *     (`chip.className = "chip " + cls`, optional subtext swap).
 *   - terminal: `ui/app.js` `setTerminal()` — `className = "terminal " + tone`,
 *     `innerHTML = code + <small>detail</small>`, tone from `TERMINAL_TONE`.
 *   - pills: `ui/app.js` `TONE_PILL(code)` -> `terminal-pill <tone>` and the
 *     `.ok-badge.pass/.fail` in `renderLabReport()`.
 * Codes and detail strings below are real terminal codes with synthetic ids/hashes.
 */

const CHIP_TONES = ["", "waiting", "pass", "fail", "skip"];

/** `setChip()`'s output for one chip. */
function chipEl(id, label, cls) {
  const el = document.createElement("div");
  el.className = "chip " + cls;
  el.id = `chip-${id}`;
  el.innerHTML = `<b>${id}</b><span>${label}</span>`;
  return el;
}

function chipRow(children) {
  const row = document.createElement("div");
  row.className = "chips";
  for (const c of children) row.appendChild(c);
  return row;
}

export default {
  title: "Primitives/Status chips",
  tags: ["autodocs"],
  render: ({ tone }) =>
    chipRow([
      chipEl("L1", "citation", tone),
      chipEl("L2", "policy", tone),
      chipEl("L3", "routing", tone),
      chipEl("L4", "audit", tone),
    ]),
  argTypes: {
    tone: {
      control: { type: "radio" },
      options: CHIP_TONES,
      description:
        'Chip state as `setChip()` sets it: "" (idle), `waiting`, `pass`, `fail`, `skip`.',
    },
  },
  args: { tone: "waiting" },
};

export const Idle = {
  args: { tone: "" },
  parameters: {
    docs: {
      description: {
        story: "The four gates before a run — plain `.chip`, neutral tone.",
      },
    },
  },
};

export const AllTones = {
  name: "All tones",
  argTypes: { tone: { table: { disable: true } } },
  render: () =>
    chipRow([
      chipEl("L1", "citation", "waiting"),
      chipEl("L2", "policy", "pass"),
      chipEl("L3", "routing", "fail"),
      chipEl("L4", "skipped", "skip"),
    ]),
  parameters: {
    docs: {
      description: {
        story:
          "Every tone at once: waiting (blinking dot), pass (✓), fail (✕), skip (dashed, dimmed).",
      },
    },
  },
};

export const WaitingOnHuman = {
  name: "Waiting on a human (amber fuse)",
  argTypes: { tone: { table: { disable: true } } },
  parameters: {
    fuseState: "amber",
    docs: {
      description: {
        story:
          "With the fuse amber, `body:has(#fuse-light.amber) #chip-L3.waiting` re-tones the still-waiting routing chip to the hold colour. The preview decorator supplies that body state.",
      },
    },
  },
  render: () =>
    chipRow([
      chipEl("L1", "citation", "pass"),
      chipEl("L2", "policy", "pass"),
      chipEl("L3", "human", "waiting"),
      chipEl("L4", "audit", "pass"),
    ]),
};

/* ---------------- terminal verdict ---------------- */

/** `setTerminal()`'s output. */
function terminal({ tone, code, detail }) {
  const el = document.createElement("div");
  el.className = "terminal " + tone;
  el.innerHTML = `${code}${detail ? `<small>${detail}</small>` : ""}`;
  return el;
}

export const Terminal = {
  name: "Terminal verdict",
  render: terminal,
  argTypes: {
    tone: {
      control: { type: "radio" },
      options: ["green", "amber", "red", "dim"],
      description:
        "Tone derived from the terminal code by `TERMINAL_TONE` / `CODE_TONE()`.",
    },
    code: { control: "text", description: "The terminal code itself." },
    detail: {
      control: "text",
      description: "The `<small>` detail line `setTerminal()` assembles.",
    },
  },
  args: {
    tone: "amber",
    code: "PENDING_HUMAN_APPROVAL",
    detail: "approval apr_0f31c8 · hash 9a41bd22e7c0… · stage L3",
  },
  parameters: {
    docs: {
      description: {
        story:
          "Switch the tone to see all four: green (executed / no action), amber (pending approval), red (blocked / fault), dim (expired).",
      },
    },
  },
};

export const TerminalTones = {
  name: "Terminal tones",
  render: () => {
    const wrap = document.createElement("div");
    wrap.innerHTML = [
      ["green", "AUTO_EXECUTED", "stage L3"],
      [
        "amber",
        "PENDING_HUMAN_APPROVAL",
        "approval apr_0f31c8 · hash 9a41bd22e7c0…",
      ],
      [
        "red",
        "HALLUCINATION_BLOCKED",
        "failed rules: citation_resolves, quote_match",
      ],
      ["dim", "EXPIRED", "approval apr_0f31c8"],
    ].map(([tone, code, detail]) =>
      `<div class="terminal ${tone}">${code}<small>${detail}</small></div>`
    ).join("");
    return wrap;
  },
  parameters: {
    docs: {
      description: {
        story: "The four tones of the verdict block, top to bottom.",
      },
    },
  },
};

export const Pills = {
  name: "Pills (terminal-pill, ok-badge)",
  render: ({ tone, ok }) => {
    const head = document.createElement("div");
    head.className = "lab-head";
    const code = {
      green: "AUTO_EXECUTED",
      amber: "PENDING_HUMAN_APPROVAL",
      red: "POLICY_BLOCKED",
      dim: "EXPIRED",
    }[tone];
    head.innerHTML = `
      <span class="mono"><b>sc_newsshock_01</b></span>
      <span class="ok-badge ${ok ? "pass" : "fail"}">${
      ok ? "PASS" : "FAIL"
    }</span>
      <span class="terminal-pill ${tone}">${code}</span>
      <span class="muted">fresh session · digest 4c71e9a0b533…</span>`;
    return head;
  },
  argTypes: {
    tone: {
      control: { type: "radio" },
      options: ["green", "amber", "red", "dim"],
      description: "`TONE_PILL(code)` -> `terminal-pill <tone>`.",
    },
    ok: {
      control: "boolean",
      description:
        "`.ok-badge.pass` / `.ok-badge.fail` from the lab report head.",
    },
  },
  args: { tone: "green", ok: true },
  parameters: {
    docs: {
      description: {
        story:
          "The crash-lab report head: scenario id, pass/fail badge, terminal pill, digest. Synthetic ids.",
      },
    },
  },
};
