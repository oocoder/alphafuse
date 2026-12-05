// Panel — .panel (and its .card sibling), with heading and muted meta.
// No loading state exists: ui/app.js renders synchronously from in-memory
// demo state, so there is nothing to spin on.

const panel = (
  { heading = "Portfolio", meta = "v14", body = "", kind = "panel" },
) => {
  const h = kind === "card" ? "h3" : "h2";
  const metaHtml = meta ? ` <span class="muted">${meta}</span>` : "";
  return `<div class="${kind}"><${h}>${heading}${metaHtml}</${h}>${body}</div>`;
};

export default {
  title: "Base/Panel",
  render: panel,
  argTypes: {
    kind: {
      control: { type: "radio" },
      options: ["panel", "card"],
      description: ".panel (column box) or .card (stage box)",
    },
    heading: { control: "text" },
    meta: { control: "text", description: "muted meta beside the heading" },
    body: { control: "text" },
  },
  args: {
    kind: "panel",
    heading: "Portfolio",
    meta: "v14",
    body:
      '<div class="cashline">cash <span class="mono">$1,204,330</span></div>',
  },
};

export const Default = {};

export const WithMutedMeta = {
  args: {
    heading: "Audit tail",
    meta: "append-only · hash-chained",
    body: '<div class="muted">no entries yet</div>',
  },
};

// The app's real empty state: a muted line, never a collapsed region.
export const Empty = {
  args: {
    heading: "Fills",
    meta: "",
    body: '<div class="fills mono muted">no trade fills yet</div>',
  },
};

export const Card = {
  args: {
    kind: "card",
    heading: "Execution · two-leg paper fill",
    meta: "",
    body: '<div class="muted">write-ahead audit</div>',
  },
};
