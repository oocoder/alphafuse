/**
 * Fuse light — the brand primitive.
 *
 * Markup mirrors ui/index.html (the `.fuse-panel` / `.fuse-stage` block) and the DOM that
 * ui/app.js `renderFuse()` produces: `#fuse-light.fuse-light.<tone>`,
 * `#fuse-label.fuse-label.<tone>` holding the uppercased tone, and `#fuse-sub.fuse-sub`
 * holding `FUSE_SUBTEXT[tone]`. The subtexts below are the app's own copy, so the stories
 * read exactly like the running app. ui/app.js is deliberately untouched.
 */

// mirrors ui/app.js FUSE_SUBTEXT
const FUSE_SUBTEXT = {
  green: "no open proposal — nothing moves without verified evidence",
  amber:
    "candidate frozen behind a human approval — maker-checker, at the data layer",
  red: "gate held the line — nothing was executed",
};

/** The fuse stage, rendered inside the real `.panel.fuse-panel` that consumes `--fuse`. */
function fuseLight({ tone }) {
  const panel = document.createElement("div");
  panel.className = "panel fuse-panel";
  panel.innerHTML = `
    <h2>FUSE</h2>
    <div class="fuse-stage">
      <div id="fuse-light" class="fuse-light ${tone}"></div>
      <div class="fuse-copy">
        <div id="fuse-label" class="fuse-label ${tone}">${tone.toUpperCase()}</div>
        <div id="fuse-sub" class="fuse-sub">${FUSE_SUBTEXT[tone]}</div>
      </div>
    </div>`;
  return panel;
}

export default {
  title: "Primitives/Fuse light",
  tags: ["autodocs"],
  render: fuseLight,
  argTypes: {
    tone: {
      control: { type: "radio" },
      options: ["green", "amber", "red"],
      description:
        "Fuse state. Also re-points `--fuse` via `body:has(#fuse-light.amber|.red)`, which tints the surrounding `.fuse-panel`.",
    },
  },
  args: { tone: "green" },
};

export const Green = {
  args: { tone: "green" },
  parameters: { docs: { description: { story: "Idle: no open proposal." } } },
};

export const Amber = {
  args: { tone: "amber" },
  parameters: {
    docs: {
      description: {
        story:
          "A candidate is frozen behind a human approval. The panel picks up the amber `--fuse` through the body-level `:has()` selector, and the light pulses.",
      },
    },
  },
};

export const Red = {
  args: { tone: "red" },
  parameters: {
    docs: {
      description: {
        story: "A gate tripped; nothing was executed. The panel tints red.",
      },
    },
  },
};
