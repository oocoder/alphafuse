import { type Clock, clockTime, freezeJson } from "./audit.ts";

export interface FillLeg {
  readonly side: "sell" | "buy";
  readonly ticker: string;
  readonly qty: number;
  readonly price: number;
}

export interface Fill {
  readonly _id: string;
  readonly correlationId: string;
  readonly approvalId?: string;
  readonly legs: readonly [FillLeg, FillLeg];
  readonly cashDelta: number;
  readonly ts: number;
}

export function validateLegs(legs: readonly FillLeg[]): number {
  if (legs.length !== 2 || legs[0].side !== "sell" || legs[1].side !== "buy") {
    throw new Error("A fill requires a sell leg followed by a buy leg");
  }
  for (const leg of legs) {
    if (
      typeof leg.ticker !== "string" || !/^[A-Z][A-Z0-9.-]*$/.test(leg.ticker)
    ) throw new Error("Invalid ticker");
    if (
      !Number.isFinite(leg.qty) || leg.qty <= 0 ||
      !Number.isFinite(leg.price) || leg.price <= 0 ||
      !Number.isFinite(leg.qty * leg.price) || leg.qty * leg.price <= 0
    ) {
      throw new Error("Invalid fill quantity or price");
    }
  }
  if (legs[0].ticker === legs[1].ticker) {
    throw new Error("Fill tickers must differ");
  }
  const cashDelta = legs[0].qty * legs[0].price - legs[1].qty * legs[1].price;
  if (!Number.isFinite(cashDelta)) throw new Error("Invalid cash delta");
  return cashDelta;
}

export function validateFill(fill: Fill): void {
  if (
    typeof fill._id !== "string" || !fill._id ||
    typeof fill.correlationId !== "string" || !fill.correlationId ||
    (fill.approvalId !== undefined &&
      (typeof fill.approvalId !== "string" || !fill.approvalId))
  ) {
    throw new Error("Invalid fill identity");
  }
  if (!Number.isSafeInteger(fill.ts) || fill.ts < 0) {
    throw new Error("Invalid fill timestamp");
  }
  if (fill.cashDelta !== validateLegs(fill.legs)) {
    throw new Error("Unbalanced fill cash delta");
  }
}

/** Read-only view. The executor owns the source; there is deliberately no append API. */
export class FillLedger {
  constructor(
    private readonly clock: Clock,
    private readonly source: () => readonly Fill[] = () => [],
  ) {}

  all(): readonly Fill[] {
    return freezeJson(this.source());
  }

  byCid(cid: string): readonly Fill[] {
    return Object.freeze(
      this.all().filter((fill) => fill.correlationId === cid),
    );
  }

  tail(n: number): readonly Fill[] {
    if (!Number.isSafeInteger(n) || n < 0) {
      throw new Error("Invalid tail count");
    }
    return Object.freeze(n === 0 ? [] : this.all().slice(-n));
  }

  /** A fill blocks for 0 <= age < windowMs; exactly 24h is outside a 24h cooldown. */
  touchingWithin(ticker: string, windowMs: number): readonly Fill[] {
    if (!Number.isSafeInteger(windowMs) || windowMs < 0) {
      throw new Error("Invalid cooldown window");
    }
    const now = clockTime(this.clock);
    return Object.freeze(
      this.all().filter((fill) => {
        validateFill(fill);
        if (fill.ts > now) throw new Error("Clock precedes a recorded fill");
        return fill.legs.some((leg) => leg.ticker === ticker) &&
          now - fill.ts < windowMs;
      }),
    );
  }

  hasRecentFill(ticker: string, windowMs: number): boolean {
    return this.touchingWithin(ticker, windowMs).length > 0;
  }
}
