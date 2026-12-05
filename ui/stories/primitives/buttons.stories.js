/**
 * Buttons — `.btn`, `.btn.ghost`, `.btn.hot`.
 *
 * Markup is taken from the real sources, not re-derived:
 *   - the reset button is `ui/index.html` line 27:
 *       `<button id="btn-reset" class="btn ghost" title="hotkey R">Start over</button>`
 *   - the demo buttons are what `ui/app.js` `loadDemoButtons()` emits:
 *       `<button class="btn hot" data-fixture="${s.id}">${i + 1} · ${TITLE}</button>`
 * Scenario ids/titles below are synthetic stand-ins for whatever `/api/lab` returns.
 * ui/app.js is untouched.
 */

/** One button, with the tone as a class suffix exactly as the app composes it. */
function button({ tone, label, disabled }) {
  const el = document.createElement("button");
  el.className = "btn" + (tone === "default" ? "" : " " + tone);
  el.textContent = label;
  el.disabled = Boolean(disabled);
  return el;
}

export default {
  title: "Primitives/Buttons",
  tags: ["autodocs"],
  render: button,
  argTypes: {
    tone: {
      control: { type: "radio" },
      options: ["default", "ghost", "hot"],
      description:
        "`.btn` (default), `.btn.ghost` (demobar reset), `.btn.hot` (demo scenario buttons).",
    },
    label: { control: "text", description: "Button copy." },
    disabled: {
      control: "boolean",
      description:
        "The app disables every demo button and the reset button while a run is in flight (`setBusy()`).",
    },
  },
  args: { tone: "default", label: "RUN", disabled: false },
};

export const Default = {
  args: { tone: "default", label: "RUN" },
  parameters: {
    docs: { description: { story: "Plain `.btn` on the panel background." } },
  },
};

export const Ghost = {
  args: { tone: "ghost", label: "RESET" },
  parameters: {
    docs: {
      description: {
        story: "`.btn.ghost` — the demobar reset button (`#btn-reset`).",
      },
    },
  },
};

export const Hot = {
  args: { tone: "hot", label: "1 · SCANDAL FABRICATED CITATION" },
  parameters: {
    docs: {
      description: {
        story:
          "`.btn.hot` — a demo scenario button; the accent-tinted border marks it as the primary action.",
      },
    },
  },
};

export const Disabled = {
  args: { tone: "hot", label: "2 · GUIDANCE CUT, AUTO ROUTE", disabled: true },
  parameters: {
    docs: {
      description: { story: "Any button while a run is in flight." },
    },
  },
};

/** The whole `#demobar` row: demo buttons, reset, and the hotkey hint. */
export const DemoBar = {
  name: "Demo bar (in context)",
  argTypes: { tone: { table: { disable: true } } },
  render: () => {
    const nav = document.createElement("nav");
    nav.id = "demobar";
    nav.innerHTML = `
      <span class="demobar-label">DEMO</span>
      <div id="demo-buttons" class="demo-buttons">
        <button class="btn hot" data-fixture="demo_scandal">1 · SCANDAL FABRICATED CITATION</button>
        <button class="btn hot" data-fixture="demo_guidance">2 · GUIDANCE CUT, AUTO ROUTE</button>
        <button class="btn hot" data-fixture="demo_policy">3 · POLICY BLOCK</button>
      </div>
      <button id="btn-reset" class="btn ghost" title="hotkey R">Start over</button>
      <span class="hint">hotkeys: <kbd>1</kbd> <kbd>2</kbd> <kbd>3</kbd> · reset <kbd>R</kbd></span>`;
    return nav;
  },
  parameters: {
    docs: {
      description: {
        story:
          "The demobar as `ui/index.html` lays it out, filled with three synthetic scenarios.",
      },
    },
  },
};
