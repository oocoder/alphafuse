/**
 * Centre stage: the candidate card (and the no-action card) carrying the
 * model's stated reason beneath the deterministic, verified facts.
 */

import {
  LONG_REASON,
  mount,
  NO_ACTION_REASON,
  reasonHtml,
  SHORT_REASON,
} from "../reason/reason.js";

const candGrid = `<div class="cand-grid">
  <div class="stat"><div class="k">Trim</div><div class="v">MEGA</div><div class="u">sell 120 @ 401.67</div></div>
  <div class="stat"><div class="k">Notional</div><div class="v">$48,200</div><div class="u">deterministic sizing</div></div>
  <div class="stat"><div class="k">Rotate into</div><div class="v">SGOV</div><div class="u">whitelisted treasuries</div></div>
  <div class="stat"><div class="k">LLM said</div><div class="v">—</div><div class="u">ignored by construction</div></div>
</div>`;

const candidateCard = (rationale) =>
  `<div class="card approval-card">
  <h3>L3 · human approval required — notional $48,200 ≥ $25,000</h3>
  ${candGrid}
  <div class="hash" style="margin-top:8px">approval appr_8f2a1c bound to candidateHash 9e41b7a2c0d4…</div>
  ${reasonHtml(rationale)}
</div>`;

const noActionCard = (rationale) =>
  `<div class="card">
  <h3>Proposal · no action</h3>
  ${reasonHtml(rationale)}
</div>`;

export default {
  title: "Stage/Candidate card reason",
  argTypes: {
    rationale: { control: "text", name: "model rationale (unverified)" },
  },
  render: ({ rationale }) => mount(candidateCard(rationale)),
};

export const Normal = { args: { rationale: SHORT_REASON } };

export const Long = { args: { rationale: LONG_REASON } };

export const MissingLegacy = {
  name: "Missing / legacy",
  args: { rationale: null },
};

export const NoActionCard = {
  name: "No action card",
  args: { rationale: NO_ACTION_REASON },
  render: ({ rationale }) => mount(noActionCard(rationale)),
};
