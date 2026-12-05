/**
 * Panel and card — the one elevation language (`ui/style.css`: `.panel, .card, #crashlab`).
 *
 * `.panel` is a top-level box in a grid column with an uppercase `h2` (`ui/index.html`
 * lines 35, 45, 53, 78, 82); `.card` is a result box rendered inside the run stage with an
 * `h3`. Copy below mirrors the app's own headings; the numbers are synthetic.
 */

function panel({ variant, heading, meta, body }) {
  const el = document.createElement("div");
  if (variant === "card") {
    el.className = "card";
    el.innerHTML = `<h3>${heading}</h3><div>${body}</div>`;
    return el;
  }
  el.className = "panel";
  el.innerHTML = `<h2>${heading}${
    meta ? ` <span class="muted">${meta}</span>` : ""
  }</h2><div>${body}</div>`;
  return el;
}

export default {
  title: "Primitives/Panel",
  tags: ["autodocs"],
  render: panel,
  argTypes: {
    variant: {
      control: { type: "radio" },
      options: ["panel", "card"],
      description:
        "`.panel` (column-level box, `h2` heading) or `.card` (stage result, `h3` heading).",
    },
    heading: { control: "text" },
    meta: {
      control: "text",
      description:
        "The dimmed `.muted` suffix a panel heading can carry (e.g. the portfolio version).",
    },
    body: { control: "text" },
  },
  args: {
    variant: "panel",
    heading: "Portfolio",
    meta: "v3",
    body:
      '<div class="cashline">cash <span class="mono">$12,400.00</span></div>',
  },
};

export const Panel = {
  args: { variant: "panel", heading: "Pending approvals", meta: "" },
  parameters: {
    docs: { description: { story: "A panel with an empty-state body." } },
  },
};

export const PanelWithMeta = {
  name: "Panel with meta",
  args: {
    variant: "panel",
    heading: "Audit tail",
    meta: "append-only · hash-chained",
  },
  parameters: {
    docs: {
      description: {
        story:
          "The heading suffix keeps its sentence case and loses the tracking.",
      },
    },
  },
};

export const Card = {
  args: {
    variant: "card",
    heading: "Candidate",
    body: '<div class="mono">SELL 40 NOVX @ 18.20</div>',
  },
  parameters: {
    docs: {
      description: {
        story:
          "`.card` — same elevation, `h3` heading, animates in on the stage.",
      },
    },
  },
};
