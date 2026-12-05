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
      "Send a signal. You&#39;ll watch an AI propose a trade and four code checks decide what happens to it.",
    ),
};

/** The interim running state, between the POST and the first evidence card. */
export const Collecting = { render: () => stage("collecting signals…") };
