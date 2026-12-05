/**
 * Toast and banner — the two transient notices.
 *
 * The toast mirrors ui/index.html line 101 (`#toast.toast.hidden`) and ui/app.js `toast()`,
 * which sets `className = "toast" + (tone ? " " + tone : "")` and the text as `textContent`.
 * The banner mirrors ui/index.html line 20 (`#banner.banner.hidden`) and the branch of
 * `renderBadges()` that drops `hidden` and writes `state.banner` into it.
 *
 * `.toast` is `position: fixed; bottom: 22px; left: 50%` in ui/style.css, so in the canvas it
 * docks to the bottom centre of the viewport exactly as it does in the app — that is the real
 * behaviour, not a story artefact. All copy below is invented demo text.
 */

function notice({ kind, tone, text }) {
  const el = document.createElement("div");
  if (kind === "banner") {
    // renderBadges() only ever writes text into the single `.banner` element; it has no tones
    el.id = "banner";
    el.className = "banner";
    el.textContent = text;
    return el;
  }
  el.id = "toast";
  el.className = "toast" + (tone ? " " + tone : "");
  el.textContent = text;
  return el;
}

export default {
  title: "Blocks/Toast & banner",
  tags: ["autodocs"],
  render: notice,
  argTypes: {
    kind: {
      control: { type: "inline-radio" },
      options: ["toast", "banner"],
      description:
        "`toast` is the bottom-centre transient notice; `banner` is the header-right degraded-service notice.",
    },
    tone: {
      control: { type: "inline-radio" },
      options: ["", "amber", "red"],
      description:
        "Toast tone, passed as the second argument to `toast()`. Empty string is the neutral default (`--tone: var(--line-2)`). Ignored when `kind` is `banner`, which has no tones.",
    },
    text: { control: { type: "text" }, description: "Notice copy." },
  },
  args: { kind: "toast", tone: "", text: "portfolio reset to v1" },
};

export const ToastNeutral = {
  name: "Toast · neutral",
  args: { kind: "toast", tone: "", text: "portfolio reset to v1" },
  parameters: {
    docs: {
      description: {
        story: "The default tone: a plain confirmation after a reset.",
      },
    },
  },
};

export const ToastAmber = {
  name: "Toast · amber",
  args: {
    kind: "toast",
    tone: "amber",
    text: "candidate held for approval — maker-checker",
  },
  parameters: {
    docs: {
      description: {
        story:
          "A hold: something needs a human. Picks up `--hold` for border and text.",
      },
    },
  },
};

export const ToastRed = {
  name: "Toast · red",
  args: {
    kind: "toast",
    tone: "red",
    text: "approval rejected — candidate hash stale",
  },
  parameters: {
    docs: {
      description: { story: "A failure or refusal. Picks up `--fail`." },
    },
  },
};

export const Banner = {
  args: {
    kind: "banner",
    tone: "",
    text: "market data degraded — last quote 4m old, twin values in use",
  },
  parameters: {
    docs: {
      description: {
        story:
          "The header-right banner, shown next to the service badges whenever the run reports degraded provenance. Always styled from `--fail`; it is hidden entirely when there is nothing to say.",
      },
    },
  },
};
