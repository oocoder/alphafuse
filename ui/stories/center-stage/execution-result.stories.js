/**
 * Execution result — markup copied from `renderExecution` in ui/app.js: the legs of
 * the last paper fill plus the cash delta, in a three-column `.cand-grid` (the inline
 * grid-template-columns is what `renderExecution` emits, and it is also what turns the
 * hero-notional rule off for this card).
 */

const leg = (l) =>
  `<div class="stat ${
    l.side === "sell" ? "accent" : ""
  }"><div class="k">${l.side}</div>
        <div class="v">${l.qty}</div><div class="u">${l.ticker} @ ${l.price}</div></div>`;

const execCard = (legs, cashDelta) =>
  `<div class="col center"><div class="stage"><div class="card exec-card">
      <h3>Trade placed: a simulated sell and buy, logged before they ran</h3>
      <div class="cand-grid" style="grid-template-columns:repeat(3,1fr)">${
    legs.map(leg).join("")
  }
        <div class="stat"><div class="k">cash Δ</div><div class="v">${cashDelta}</div><div class="u">projection replayed</div></div>
      </div>
    </div></div></div>`;

export default {
  title: "Centre stage/Execution result",
};

/** The auto-executed fill: sell the trimmed name, buy the whitelisted target. */
export const Default = {
  render: () =>
    execCard([
      { side: "sell", qty: 420, ticker: "ACME", price: "43.86" },
      { side: "buy", qty: 184, ticker: "TREASURIES", price: "99.84" },
    ], "+$18,421.20"),
};

/** The same card after a human approved a larger trim. */
export const AfterApproval = {
  render: () =>
    execCard([
      { side: "sell", qty: 1480, ticker: "ACME", price: "43.86" },
      { side: "buy", qty: 650, ticker: "TREASURIES", price: "99.84" },
    ], "+$64,900.00"),
};
