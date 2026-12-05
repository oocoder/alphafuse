import type { SizedCandidate } from "../types.ts";
import { normalizeReason } from "../core/reason.ts";
import { freezeJson } from "../store/audit.ts";

/**
 * Attach the model's stated reason to a candidate the deterministic sizer has
 * already produced. The sizer never sees it; this is a pure copy, after sizing,
 * so the reason is bound into the frozen candidate hash the approver approves
 * without ever being an input to a decision.
 */
export function withReason(
  candidate: Readonly<SizedCandidate>,
  rationale: unknown,
): Readonly<SizedCandidate> {
  const reason = normalizeReason(rationale);
  if (reason === null) throw new Error("Invalid proposal reason");
  return freezeJson({ ...candidate, rationale: reason });
}

export { normalizeReason, REASON_MAX_CHARS, reasonOf } from "../core/reason.ts";
