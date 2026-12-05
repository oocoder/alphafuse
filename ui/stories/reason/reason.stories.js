/**
 * The reason component on its own — the model's stated, UNVERIFIED rationale.
 * Class names are the ones in ui/style.css ("reason" section).
 */

import {
  LONG_REASON,
  mount,
  NO_ACTION_REASON,
  reasonHtml,
  SHORT_REASON,
} from "./reason.js";

export default {
  title: "Reason/Reason block",
  argTypes: {
    rationale: { control: "text", name: "model rationale (unverified)" },
  },
  render: ({ rationale }) => mount(reasonHtml(rationale)),
};

export const Normal = { args: { rationale: SHORT_REASON } };

export const Long = { args: { rationale: LONG_REASON } };

export const MissingLegacy = {
  name: "Missing / legacy",
  args: { rationale: null },
};

export const NoAction = {
  name: "No action",
  args: { rationale: NO_ACTION_REASON },
};

export const HostileText = {
  name: "Hostile text (escaped)",
  args: { rationale: `<img src=x onerror=alert(1)>"'&` },
};
