/**
 * Right column: a pending-approval card carrying the model's stated reason
 * between the notional and the approve/reject controls.
 */

import {
  LONG_REASON,
  mount,
  NO_ACTION_REASON,
  reasonHtml,
  SHORT_REASON,
} from "../reason/reason.js";

const pendingCard = (rationale) =>
  `<div class="panel"><h2>Pending approvals</h2>
  <div class="pending">
    <div class="pending-card">
      <div class="head"><span class="pid">appr_8f2a1c</span><span class="hash">9e41b7a2…</span></div>
      <div class="desc">trim <b class="mono">MEGA</b> → <b class="mono">SGOV</b>
        <span class="muted">(portfolio v14)</span></div>
      <div class="notional">$48,200</div>
      ${reasonHtml(rationale)}
      <div class="pending-actions">
        <button class="btn approve">Approve</button>
        <button class="btn reject">Reject</button>
      </div>
      <div class="pending-note">Your approval covers this exact proposal. If anything changes, it&#39;s void. Proposal <span class="mono">9e41b7a2…</span></div>
    </div>
  </div>
</div>`;

export default {
  title: "Panels/Pending approval reason",
  argTypes: {
    rationale: { control: "text", name: "model rationale (unverified)" },
  },
  render: ({ rationale }) => mount(pendingCard(rationale)),
};

export const Normal = { args: { rationale: SHORT_REASON } };

export const Long = { args: { rationale: LONG_REASON } };

export const MissingLegacy = {
  name: "Missing / legacy",
  args: { rationale: null },
};

export const NoAction = {
  name: "No action reason",
  args: { rationale: NO_ACTION_REASON },
};
