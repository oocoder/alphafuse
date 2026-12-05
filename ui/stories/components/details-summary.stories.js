// details / summary — the Crash lab disclosure (#crashlab in ui/index.html).
// The body content (.lab-list / .lab-report) belongs to other tickets; it is
// stubbed here so the summary's open and closed states are the subject.

const crashlab = ({ open = false, meta = "" }) => `
  <div class="crashlab-wrap">
    <details id="crashlab"${open ? " open" : ""}>
      <summary>Crash lab <span class="muted">${meta}</span></summary>
      <div class="crashlab-body">
        <div class="lab-list"><button class="btn hot">1 · stale price feed</button></div>
        <div class="lab-report">
          <span class="muted">pick a scenario to run it through the fuse</span>
        </div>
      </div>
    </details>
  </div>`;

export default {
  title: "Base/Details & summary",
  render: crashlab,
  argTypes: {
    open: { control: "boolean", description: "the [open] attribute" },
    meta: { control: "text", description: "muted meta inside the summary" },
  },
  args: {
    open: false,
    meta:
      "run any scenario from scratch — fresh session every time, offline twins",
  },
};

export const Closed = { args: { open: false } };

export const Open = { args: { open: true } };
