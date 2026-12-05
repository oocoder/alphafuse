/* Right column: pending approval card — normal, in flight (disabled), empty.
 * CSF (html-vite); classes from ui/style.css, synthetic approval data. */

export default {
  title: "Right column/Pending approvals",
  argTypes: {
    inFlight: { control: "boolean" },
    notional: { control: "text" },
    ticker: { control: "text" },
    target: { control: "text" },
  },
  parameters: { layout: "padded" },
};

const HASH_FULL = "baf26e05b1dec4327c9a0f6d5e1b8c7a2f40915ab3cd77e091e4ff26b35c058d";
const HASH_SHORT = "baf26e05…058d";

const card = ({ inFlight = false, notional = "$5,084", ticker = "MEGA", target = "SGOV" } = {}) => `
<div class="pending-card">
  <div class="head">
    <span class="pid">apr_run_1796418300000_9</span>
    <span class="hash" title="${HASH_FULL}">${HASH_SHORT}</span>
  </div>
  <div class="desc">trim <b class="mono">${ticker}</b> → <b class="mono">${target}</b>
    <span class="muted">(portfolio v0)</span></div>
  <div class="notional">${notional}</div>
  <div class="pending-actions">
    <button class="btn approve ${inFlight ? "busy" : ""}" ${inFlight ? "disabled" : ""}
      aria-label="approve apr_run_1796418300000_9 — ${notional}">Approve</button>
    <button class="btn reject" ${inFlight ? "disabled" : ""}
      aria-label="reject apr_run_1796418300000_9 — ${notional}">Reject</button>
  </div>
  <div class="pending-note">Your approval covers this exact proposal. If anything changes, it&#39;s void. Proposal
    <span class="mono" title="${HASH_FULL}">${HASH_SHORT}</span></div>
</div>`;

const panel = (inner) => `
<div style="max-width: 400px">
  <div class="panel"><h2>Pending approvals</h2>
    <div class="pending">${inner}</div>
  </div>
</div>`;

export const Normal = { render: (args) => panel(card(args)), args: { inFlight: false, notional: "$5,084", ticker: "MEGA", target: "SGOV" } };

export const InFlight = {
  name: "In flight (both actions disabled)",
  render: () => panel(card({ inFlight: true })),
};

export const Empty = {
  render: () => panel('<div class="empty-state">Nothing needs your approval. A proposed trade appears here when it passes every check and is large enough to need sign-off.</div>'),
};

export const Stacked = {
  name: "Two pending approvals",
  render: () => panel(card({}) + card({ notional: "$12,400", ticker: "ANCH", target: "BIL" })),
};
