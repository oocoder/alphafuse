// Temporary authorization seam for reconciliation with the types/fuse worktree.
// Keep the symbol and registry private. Integration should relocate the guarded
// constructor to fuse/authorize.ts, preserving the runtime provenance check.
import { freezeJson } from "./store/audit.ts";
import { type FillLeg, validateLegs } from "./store/fills.ts";

const authorizedBrand: unique symbol = Symbol("AuthorizedDecision");
const authorizedInstances = new WeakSet<object>();

export interface DecisionInput {
  readonly correlationId: string;
  readonly approvalId?: string;
  readonly portfolioVersion: number;
  readonly legs: readonly [FillLeg, FillLeg];
}

export type AuthorizedDecision = Readonly<DecisionInput> & {
  readonly [authorizedBrand]: true;
};

/** Only the deterministic authorization layer should call this guarded seam. */
export function authorizeDecision(
  input: DecisionInput,
  gates: { readonly l1Passed: boolean; readonly l2Passed: boolean },
): AuthorizedDecision {
  if (gates.l1Passed !== true || gates.l2Passed !== true) {
    throw new Error("Authorization gates failed");
  }
  const frozen = freezeJson(input);
  if (
    typeof frozen.correlationId !== "string" || !frozen.correlationId ||
    (frozen.approvalId !== undefined &&
      (typeof frozen.approvalId !== "string" || !frozen.approvalId)) ||
    !Number.isSafeInteger(frozen.portfolioVersion) ||
    frozen.portfolioVersion < 0
  ) {
    throw new Error("Invalid authorization identity or version");
  }
  validateLegs(frozen.legs);
  const decision: AuthorizedDecision = Object.freeze({
    ...frozen,
    [authorizedBrand]: true as const,
  });
  authorizedInstances.add(decision);
  return decision;
}

export function isAuthorizedDecision(
  value: unknown,
): value is AuthorizedDecision {
  return typeof value === "object" && value !== null &&
    authorizedInstances.has(value);
}
