/**
 * L3 routing — markup copied from `renderRouting` in ui/app.js. Two shapes, one gate:
 * `.card.exec-card` when the notional is under the threshold (auto zone) and
 * `.card.approval-card` when it is not (maker-checker, the candidate frozen behind a
 * hash-bound approval).
 */

const candGrid = (c) =>
  `<div class="cand-grid">
        <div class="stat"><div class="k">Trim</div><div class="v">${c.ticker}</div><div class="u">sell ${c.sellQty} @ ${c.refPrice}</div></div>
        <div class="stat"><div class="k">Notional</div><div class="v">${c.notional}</div><div class="u">deterministic sizing</div></div>
        <div class="stat"><div class="k">Rotate into</div><div class="v">${c.target}</div><div class="u">whitelisted treasuries</div></div>
        <div class="stat"><div class="k">LLM said</div><div class="v">—</div><div class="u">ignored by construction</div></div>
      </div>`;

const stage = (body) =>
  `<div class="col center"><div class="stage">${body}</div></div>`;

export default {
  title: "Centre stage/Routing",
};

/** Under the threshold: the run routes itself and goes straight to execution. */
export const AutoZone = {
  render: () =>
    stage(`<div class="card exec-card">
      <h3>L3 · auto zone — corroborated evidence, notional below $25,000</h3>
      ${
      candGrid({
        ticker: "ACME",
        sellQty: 420,
        refPrice: "43.86",
        notional: "$18,421.20",
        target: "TREASURIES",
      })
    }
    </div>`),
};

/** Over the threshold: the candidate waits, bound to the hash a human must echo back. */
export const HumanApproval = {
  render: () =>
    stage(`<div class="card approval-card">
      <h3>L3 · human approval required — notional $64,900.00 ≥ $25,000</h3>
      ${
      candGrid({
        ticker: "ACME",
        sellQty: 1480,
        refPrice: "43.86",
        notional: "$64,900.00",
        target: "TREASURIES",
      })
    }
      <div class="hash" style="margin-top:8px">approval ap_19 bound to candidateHash 9f2a1c04e8b1a773…</div>
    </div>`),
};
