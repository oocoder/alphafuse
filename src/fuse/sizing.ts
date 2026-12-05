import type { Position, Quote, SizedCandidate } from "../types.ts";
import { BASE_SEVERITY, type MaterialityResult } from "./materiality.ts";

export const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** Fixture convention: full confirmation at a drawdown of 5% or greater. */
export function priceConf(dayReturn: number): number {
  if (!Number.isFinite(dayReturn)) throw new Error("Invalid day return");
  return clamp(0.7 + 6 * Math.max(0, -dayReturn), 0.7, 1);
}

export interface SizingInput {
  readonly position: Readonly<Position>;
  readonly quote: Readonly<Quote>;
  readonly materiality: MaterialityResult;
  readonly target: string;
  readonly portfolioVersion: number;
  readonly theta?: number;
}

/** null means immaterial or dust; malformed load-bearing inputs throw. */
export function sizeCandidate(input: SizingInput): SizedCandidate | null {
  const { position: p, quote: q, materiality: m, target, portfolioVersion } =
    input;
  const theta = input.theta ?? 0.35;
  if (
    !/^[A-Z][A-Z0-9.-]*$/.test(p.ticker) || q.ticker !== p.ticker ||
    m.ticker !== p.ticker ||
    !Number.isSafeInteger(p.qty) || p.qty <= 0 || !Number.isFinite(p.weight) ||
    p.weight < 0 || p.weight > 1 ||
    !Number.isFinite(q.last) || q.last <= 0 || !Number.isFinite(q.dayReturn) ||
    Math.abs(q.dayReturn) >= 0.3 ||
    !Number.isSafeInteger(portfolioVersion) || portfolioVersion < 0 ||
    !Number.isFinite(theta) || theta < 0.35 || theta > 1 ||
    typeof target !== "string" || !target ||
    !Object.hasOwn(BASE_SEVERITY, m.category) ||
    m.base !== BASE_SEVERITY[m.category] ||
    !Number.isSafeInteger(m.publisherCount) || m.publisherCount < 0 ||
    m.publisherCount !== m.publishers.length ||
    new Set(m.publishers).size !== m.publisherCount ||
    m.publishers.some((publisher) =>
      !publisher || publisher !== publisher.trim().toLowerCase()
    )
  ) {
    throw new Error("Invalid sizing input");
  }
  if (m.category === "none" || m.publisherCount === 0) return null;
  const corroboration = m.publisherCount >= 2 ? 1 : 0.85;
  const severity = Math.min(1, m.base * corroboration * priceConf(q.dayReturn));
  if (severity < theta) return null;
  const kConc = clamp(1 + (p.weight - 0.1) / 0.2, 1, 1.5);
  const trimPercent = Math.min(0.15, 0.1 * severity * kConc);
  const sellQty = Math.floor(trimPercent * p.qty);
  if (sellQty === 0) return null;
  const notional = sellQty * q.last;
  if (!Number.isFinite(notional) || notional <= 0) {
    throw new Error("Invalid notional");
  }
  return {
    ticker: p.ticker,
    heldQty: p.qty,
    weight: p.weight,
    dayReturn: q.dayReturn,
    publisherCount: m.publisherCount,
    portfolioVersion,
    trimPercent,
    sellQty,
    notional,
    refPrice: q.last,
    severity,
    category: m.category,
    target,
  };
}
