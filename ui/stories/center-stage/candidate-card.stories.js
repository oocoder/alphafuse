/**
 * Candidate card with the hero notional — markup copied from `renderCandidate` in
 * ui/app.js. The hero treatment comes from the card that wraps the grid
 * (`.exec-card .cand-grid:not([style]) .stat:nth-child(2)` / `.approval-card
 * .stat:nth-child(2)` in ui/style.css), so the candidate grid is always shown inside
 * its routing card — the notional is the one figure that should be readable at a glance.
 */

const candGrid = (c) =>
  `<div class="cand-grid">
      <div class="stat"><div class="k">Trim</div><div class="v">${c.ticker}</div><div class="u">sell ${c.sellQty} @ ${c.refPrice}</div></div>
      <div class="stat"><div class="k">Notional</div><div class="v">${c.notional}</div><div class="u">deterministic sizing</div></div>
      <div class="stat"><div class="k">Rotate into</div><div class="v">${c.target}</div><div class="u">whitelisted treasuries</div></div>
      <div class="stat"><div class="k">LLM said</div><div class="v">—</div><div class="u">ignored by construction</div></div>
    </div>`;

const CANDIDATE = {
  ticker: "ACME",
  sellQty: 420,
  refPrice: "43.86",
  notional: "$18,421.20",
  target: "TREASURIES",
};

export default {
  title: "Centre stage/Candidate card",
  argTypes: {
    ticker: { control: "text" },
    notional: { control: "text" },
    target: { control: "text" },
    sellQty: { control: "number" },
    refPrice: { control: "text" },
  },
  args: CANDIDATE,
};

/** Auto zone: the hero notional sits under the threshold, so no human is needed. */
export const Default = {
  render: (args) =>
    `<div class="col center"><div class="stage"><div class="card exec-card">
      <h3>L3 · auto zone — corroborated evidence, notional below $25,000</h3>
      ${candGrid(args)}
    </div></div></div>`,
};

/** The same card held for approval — the hero notional turns amber. */
export const AwaitingApproval = {
  args: { ...CANDIDATE, notional: "$64,900.00", sellQty: 1480 },
  render: (args) =>
    `<div class="col center"><div class="stage"><div class="card approval-card">
      <h3>L3 · human approval required — notional ${args.notional} ≥ $25,000</h3>
      ${candGrid(args)}
      <div class="hash" style="margin-top:8px">approval ap_19 bound to candidateHash 9f2a1c04e8b1a773…</div>
    </div></div></div>`,
};
