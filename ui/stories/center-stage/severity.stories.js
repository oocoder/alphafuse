/**
 * Severity / sizing figures — markup copied from `renderSeverity` in ui/app.js.
 * Sizing is deterministic: the severity bar width is the severity percentage, and the
 * "model numbers" row exists to say out loud that the model's own figures are logged
 * and never used.
 */

export default {
  title: "Centre stage/Severity and sizing",
  argTypes: {
    category: {
      control: "select",
      options: [
        "GUIDANCE CUT",
        "SCANDAL",
        "REGULATORY",
        "DOWNGRADE",
        "OTHER NEGATIVE",
      ],
    },
    severity: { control: { type: "range", min: 0, max: 100, step: 1 } },
    trimPercent: { control: { type: "range", min: 0, max: 30, step: 0.1 } },
    publisherCount: { control: { type: "number", min: 0, max: 5 } },
  },
  args: {
    category: "GUIDANCE CUT",
    severity: 38,
    trimPercent: 6,
    publisherCount: 2,
  },
  render: ({ category, severity, trimPercent, publisherCount }) =>
    `<div class="col center"><div class="stage"><div class="card">
      <h3>Sizing · deterministic (${category})</h3>
      <div class="sev-grid">
        <div class="k">severity</div><div class="v">${severity}% <span class="muted">of max 100%</span></div>
        <div class="k">trim</div><div class="v">${
      trimPercent.toFixed(1)
    }% of holdings</div>
        <div class="k">corroboration</div><div class="v">${publisherCount} publisher${
      publisherCount === 1 ? "" : "s"
    }</div>
        <div class="k">model numbers</div><div class="v muted">logged, never used</div>
        <div class="sev-bar"><div class="sev-fill" style="width:${severity}%"></div></div>
      </div>
    </div></div></div>`,
};

/** The scenario-1 sizing: a moderate guidance cut, two publishers, a 6% trim. */
export const Default = { args: {} };

/** A severe, well-corroborated event — the bar runs into its red end. */
export const HighSeverity = {
  args: {
    category: "SCANDAL",
    severity: 92,
    trimPercent: 14.5,
    publisherCount: 4,
  },
};

/** Barely over the floor: one publisher, a token trim. */
export const LowSeverity = {
  args: {
    category: "OTHER NEGATIVE",
    severity: 11,
    trimPercent: 1.5,
    publisherCount: 1,
  },
};
