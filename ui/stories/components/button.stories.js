// Button — .btn and its modifiers, exactly as ui/style.css defines them.
// Variants: base (demo buttons), .ghost (RESET), .hot (crash-lab scenarios),
// .approve / .reject (approvals), .danger (generalised reject), .busy (loading).

/** @param {{label: string, tone: string, disabled: boolean, busy: boolean}} args */
const button = (
  { label = "PASS", tone = "base", disabled = false, busy = false },
) => {
  const mod = tone === "base" ? "" : ` ${tone}`;
  const el = document.createElement("button");
  el.className = `btn${mod}${busy ? " busy" : ""}`;
  el.textContent = label;
  el.disabled = disabled;
  return el;
};

const row = (children) => {
  const wrap = document.createElement("div");
  wrap.style.display = "flex";
  wrap.style.gap = "var(--space-3)";
  wrap.style.flexWrap = "wrap";
  wrap.style.alignItems = "center";
  for (const c of children) wrap.appendChild(c);
  return wrap;
};

export default {
  title: "Base/Button",
  render: button,
  argTypes: {
    label: { control: "text" },
    tone: {
      control: { type: "select" },
      options: ["base", "ghost", "hot", "approve", "reject", "danger"],
      description: "modifier class on .btn",
    },
    disabled: { control: "boolean" },
    busy: { control: "boolean", description: ".btn.busy — the spinner state" },
  },
  args: { label: "PASS", tone: "base", disabled: false, busy: false },
};

export const Primary = { args: { label: "PASS", tone: "base" } };

export const Ghost = { args: { label: "RESET", tone: "ghost" } };

export const Hot = { args: { label: "1 · stale price feed", tone: "hot" } };

export const Approve = { args: { label: "APPROVE", tone: "approve" } };

export const Reject = { args: { label: "REJECT", tone: "reject" } };

export const Danger = { args: { label: "ABORT", tone: "danger" } };

export const Disabled = { args: { label: "OFFLINE", disabled: true } };

export const Loading = { args: { label: "RUNNING", busy: true } };

// Focus the control on mount so the :focus-visible ring is the thing on screen.
export const FocusVisible = {
  args: { label: "TRIP", tone: "base" },
  render: (args) => {
    const el = button(args);
    requestAnimationFrame(() => el.focus({ focusVisible: true }));
    return el;
  },
};

export const AllStates = {
  render: () =>
    row([
      button({ label: "PASS" }),
      button({ label: "HOLD" }),
      button({ label: "OFFLINE", disabled: true }),
      button({ label: "RUNNING", busy: true }),
      button({ label: "RESET", tone: "ghost" }),
      button({ label: "SCENARIO", tone: "hot" }),
      button({ label: "APPROVE", tone: "approve" }),
      button({ label: "REJECT", tone: "reject" }),
      button({ label: "ABORT", tone: "danger" }),
    ]),
};
