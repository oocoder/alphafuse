/**
 * The run stage before (and at the start of) a run — the designed empty state.
 * Markup copied from ui/index.html and `resetStage`/`runScenario` in ui/app.js:
 * explanatory copy and an idle fuse glyph (`.stage-empty::before`), never a grid of
 * zero-value figures.
 */

const stage = (text) =>
  `<div class="col center"><div class="stage">
      <div class="stage-empty">${text}</div>
    </div></div>`;

export default {
  title: "Centre stage/Stage empty state",
  argTypes: { text: { control: "text" } },
};

/** Nothing has been run yet. */
export const Idle = {
  render: () =>
    stage(
      "Press a demo button. Every gate is deterministic code — the model only proposes.",
    ),
};

/** The interim running state, between the POST and the first evidence card. */
export const Collecting = { render: () => stage("collecting signals…") };
