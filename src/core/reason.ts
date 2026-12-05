/**
 * The model's stated reason for a proposal ("rationale").
 *
 * UNVERIFIED text: it is carried for display and audit only. It is never
 * evidence, never a citation, and never an input to sizing, gating, routing or
 * execution (asserted in tests/boundaries.test.ts). Pure and dependency-free so
 * the LLM boundary, the fuse and the HTTP surface share one definition.
 */

/** Payload-stuffing bound; the validator rejects anything longer. */
export const REASON_MAX_CHARS = 600;

/** Trimmed plain text of 1..REASON_MAX_CHARS characters, else null. */
export function normalizeReason(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > REASON_MAX_CHARS) return null;
  return trimmed;
}

/** Reads a carried reason off a proposal/candidate; legacy records have none. */
export function reasonOf(carrier: unknown): string | null {
  if (typeof carrier !== "object" || carrier === null) return null;
  return normalizeReason((carrier as { rationale?: unknown }).rationale);
}
