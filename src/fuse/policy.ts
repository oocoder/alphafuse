import type { Clock, Position, SizedCandidate } from "../types.ts";
import { epoch } from "./citation.ts";
import { BASE_SEVERITY } from "./materiality.ts";
import { clamp, priceConf } from "./sizing.ts";

export interface PolicyContext {
  readonly clock: Clock;
  readonly portfolio: {
    readonly version: number;
    readonly positions: readonly Position[];
  };
  /** Adapters must mark legacy executor fills as trade; missing kind fails closed. */
  readonly fills: readonly {
    readonly kind: "seed" | "trade";
    readonly ts: number | string;
    readonly legs: readonly { readonly ticker: string }[];
  }[];
  readonly approvals: readonly {
    readonly id: string;
    readonly ticker: string;
    readonly status: "pending" | "approved" | "rejected" | "expired";
  }[];
  /** Only the approval currently undergoing locked revalidation may be excluded. */
  readonly approvalId?: string;
}

export interface PolicyRule {
  readonly id: string;
  readonly description: string;
  readonly limit: string;
  readonly check: (
    candidate: Readonly<SizedCandidate>,
    ctx: PolicyContext,
  ) => boolean;
}
const positive = (n: number): boolean => Number.isFinite(n) && n > 0;
const ticker = (s: string): boolean =>
  typeof s === "string" && /^[A-Z][A-Z0-9.-]*$/.test(s);
const held = (
  c: Readonly<SizedCandidate>,
  ctx: PolicyContext,
): Position | undefined => {
  const positions = ctx.portfolio.positions.filter((p) =>
    p.ticker === c.ticker
  );
  return positions.length === 1 ? positions[0] : undefined;
};

export const POLICY_RULES: readonly PolicyRule[] = Object.freeze(([
  {
    id: "trim_percent_max_15",
    description: "Trim no more than 15% of the held position",
    limit: "0 < trim ≤ 15%",
    check: (c) => positive(c.trimPercent) && c.trimPercent <= 0.15,
  },
  {
    id: "max_notional_25000",
    description: "Bound the sell notional",
    limit: "$25,000",
    check: (c) =>
      positive(c.notional) && c.notional <= 25_000 &&
      positive(c.refPrice) && positive(c.sellQty) &&
      c.notional === c.sellQty * c.refPrice,
  },
  {
    id: "target_whitelist",
    description: "Rotate only into a permitted Treasury ETF",
    limit: "SGOV | BIL",
    check: (c) =>
      (c.target === "SGOV" || c.target === "BIL") && c.target !== c.ticker,
  },
  {
    id: "cooldown_24h",
    description: "No trade touching this ticker within 24 hours",
    limit: "age ≥ 24h; trade fills only",
    check: (c, ctx) => {
      const now = ctx.clock.now();
      if (
        !ticker(c.ticker) || !Number.isSafeInteger(now) || now < 0 ||
        !Array.isArray(ctx.fills)
      ) return false;
      return Array.from(ctx.fills).every(
        (fill: PolicyContext["fills"][number]) => {
          if (fill.kind !== "seed" && fill.kind !== "trade") return false;
          if (fill.kind === "seed") return true;
          const ts = epoch(fill.ts);
          if (
            !Number.isSafeInteger(ts) || ts < 0 || ts > now ||
            !Array.isArray(fill.legs) || fill.legs.length === 0 ||
            fill.legs.some((leg) => !ticker(leg.ticker))
          ) return false;
          return !fill.legs.some((leg) => leg.ticker === c.ticker) ||
            now - ts >= 86_400_000;
        },
      );
    },
  },
  {
    id: "single_open_proposal",
    description: "At most one pending proposal per ticker",
    limit: "0 other pending proposals",
    check: (c, ctx) =>
      ticker(c.ticker) && Array.isArray(ctx.approvals) &&
      Array.from(ctx.approvals).every((a) =>
        typeof a.id === "string" && a.id.length > 0 && ticker(a.ticker) &&
        ["pending", "approved", "rejected", "expired"].includes(a.status) &&
        (a.status !== "pending" || a.ticker !== c.ticker ||
          a.id === ctx.approvalId)
      ),
  },
  {
    id: "position_coverage",
    description: "Sell whole shares covered by the bound portfolio",
    limit: "0 < quantity ≤ held; current version",
    check: (c, ctx) => {
      const p = held(c, ctx);
      return ticker(c.ticker) && !!p && Number.isSafeInteger(p.qty) &&
        p.qty > 0 &&
        Number.isSafeInteger(c.sellQty) && c.sellQty > 0 &&
        c.sellQty <= p.qty &&
        c.heldQty === p.qty && Number.isFinite(p.weight) && p.weight >= 0 &&
        p.weight <= 1 && c.weight === p.weight &&
        Number.isSafeInteger(c.portfolioVersion) && c.portfolioVersion >= 0 &&
        c.portfolioVersion === ctx.portfolio.version;
    },
  },
  {
    id: "sizer_ceiling",
    description: "Independently verify deterministic sizing and both ceilings",
    limit: "deterministic quantity; ≤ 15%; ≤ $25,000",
    check: (c, ctx) => {
      const p = held(c, ctx);
      if (
        !p || !Number.isSafeInteger(p.qty) || p.qty <= 0 ||
        !Number.isFinite(p.weight) || p.weight < 0 || p.weight > 1 ||
        !Number.isSafeInteger(c.publisherCount) || c.publisherCount < 1 ||
        !Object.hasOwn(BASE_SEVERITY, c.category) || c.category === "none" ||
        !Number.isFinite(c.dayReturn) || Math.abs(c.dayReturn) >= 0.3
      ) return false;
      const severity = Math.min(
        1,
        BASE_SEVERITY[c.category] * (c.publisherCount >= 2 ? 1 : 0.85) *
          priceConf(c.dayReturn),
      );
      const trim = Math.min(
        0.15,
        0.1 * severity * clamp(1 + (p.weight - 0.1) / 0.2, 1, 1.5),
      );
      return severity >= 0.35 && c.severity === severity &&
        c.trimPercent === trim &&
        Number.isSafeInteger(c.sellQty) && c.sellQty > 0 &&
        c.sellQty === Math.floor(trim * p.qty) &&
        c.sellQty <= Math.floor(0.15 * p.qty) && positive(c.refPrice) &&
        positive(c.notional) && c.notional === c.sellQty * c.refPrice &&
        c.notional <= 25_000;
    },
  },
] satisfies PolicyRule[]).map((rule) => Object.freeze(rule)));

export interface PolicyResult {
  readonly passed: boolean;
  readonly rules: readonly {
    readonly id: string;
    readonly description: string;
    readonly limit: string;
    readonly passed: boolean;
    readonly observed: string;
  }[];
}

/** Evaluate the entire registry, including after a failure or thrown check. */
export function evaluatePolicy(
  candidate: Readonly<SizedCandidate>,
  ctx: PolicyContext,
  registry: readonly PolicyRule[] = POLICY_RULES,
): PolicyResult {
  const rules = registry.map((rule) => {
    let passed = false;
    let observed = "failed";
    try {
      passed = rule.check(candidate, ctx) === true;
      observed = passed ? "passed" : "failed";
    } catch {
      observed = "check threw or input missing";
    }
    return {
      id: rule.id,
      description: rule.description,
      limit: rule.limit,
      passed,
      observed,
    };
  });
  return {
    passed: rules.length > 0 && rules.every((rule) => rule.passed),
    rules,
  };
}
