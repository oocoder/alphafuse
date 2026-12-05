import { canonicalJSON, freezeJson } from "./audit.ts";
import { type Fill, validateFill } from "./fills.ts";

export interface Position {
  readonly ticker: string;
  readonly qty: number;
}

export interface Portfolio {
  readonly cash: number;
  readonly positions: readonly Position[];
  readonly version: number;
  readonly asOfFillId: string | null;
}

export interface PortfolioGenesis {
  readonly cash: number;
  readonly positions: readonly Position[];
}

export function genesisProjection(genesis: PortfolioGenesis): Portfolio {
  if (!Number.isFinite(genesis.cash) || genesis.cash < 0) {
    throw new Error("Invalid genesis cash");
  }
  const seen = new Set<string>();
  for (const { ticker, qty } of genesis.positions) {
    if (
      typeof ticker !== "string" || !/^[A-Z][A-Z0-9.-]*$/.test(ticker) ||
      seen.has(ticker) ||
      !Number.isFinite(qty) || qty <= 0
    ) throw new Error("Invalid genesis position");
    seen.add(ticker);
  }
  return freezeJson({
    cash: genesis.cash,
    positions: [...genesis.positions].sort((a, b) =>
      a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0
    ),
    version: 0,
    asOfFillId: null,
  });
}

export function applyFill(current: Portfolio, fill: Fill): Portfolio {
  validateFill(fill);
  if (fill._id !== `fill_${current.version + 1}`) {
    throw new Error("Out-of-order fill");
  }
  const positions = new Map(
    current.positions.map((position) => [position.ticker, position.qty]),
  );
  for (const leg of fill.legs) {
    const held = positions.get(leg.ticker) ?? 0;
    const qty = held + (leg.side === "sell" ? -leg.qty : leg.qty);
    if (!Number.isFinite(qty) || qty < 0 || qty === held) {
      throw new Error("Uncovered or unrepresentable position change");
    }
    if (qty === 0) positions.delete(leg.ticker);
    else positions.set(leg.ticker, qty);
  }
  const cash = current.cash + fill.cashDelta;
  if (
    !Number.isFinite(cash) || cash < 0 ||
    (fill.cashDelta !== 0 && cash === current.cash)
  ) throw new Error("Invalid projected cash");
  return freezeJson({
    cash,
    positions: [...positions].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0)
      .map(([ticker, qty]) => ({ ticker, qty })),
    version: current.version + 1,
    asOfFillId: fill._id,
  });
}

export function replayFills(
  genesis: PortfolioGenesis,
  fills: readonly Fill[],
): Portfolio {
  let portfolio = genesisProjection(genesis);
  let lastTs = 0;
  const cids = new Set<string>();
  const approvals = new Set<string>();
  for (const fill of fills) {
    if (
      fill.ts < lastTs || cids.has(fill.correlationId) ||
      (fill.approvalId !== undefined && approvals.has(fill.approvalId))
    ) {
      throw new Error("Non-monotonic or duplicate fill");
    }
    portfolio = applyFill(portfolio, fill);
    lastTs = fill.ts;
    cids.add(fill.correlationId);
    if (fill.approvalId !== undefined) approvals.add(fill.approvalId);
  }
  return portfolio;
}

export function verifyProjection(
  genesis: PortfolioGenesis,
  fills: readonly Fill[],
  current: Portfolio,
): boolean {
  try {
    return canonicalJSON(replayFills(genesis, fills)) ===
      canonicalJSON(current);
  } catch {
    return false;
  }
}

/** Rebuildable read-only cache; the executor publishes its replacement atomically. */
export class PortfolioProjection {
  constructor(
    private readonly genesis: PortfolioGenesis,
    private readonly fills: () => readonly Fill[],
    private readonly source: () => Portfolio,
  ) {}

  current(): Portfolio {
    return freezeJson(this.source());
  }
  rebuild(): Portfolio {
    return replayFills(this.genesis, this.fills());
  }
  verifyProjection(): boolean {
    return verifyProjection(this.genesis, this.fills(), this.source());
  }
}
