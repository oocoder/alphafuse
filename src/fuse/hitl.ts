import type { CandidateHash, SizedCandidate } from "../types.ts";
import { canonicalJSON, freezeJson, sha256 } from "../store/audit.ts";
import { candidateHash as queueHash } from "../store/approvals.ts";

export interface RoutingResult {
  readonly route: "auto" | "human";
  readonly threshold: 1000;
  readonly candidate: Readonly<SizedCandidate>;
  readonly portfolioVersion: number;
  /** SHA-256 of the candidate, which includes portfolioVersion. */
  readonly candidateHash: CandidateHash;
  /** Existing ApprovalQueue hashes its own versioned envelope. Use this at CAS. */
  readonly approvalHash: string;
}

export async function routeHitl(
  candidate: Readonly<SizedCandidate>,
): Promise<RoutingResult> {
  const frozen = freezeJson(candidate);
  if (
    !Number.isFinite(frozen.notional) || frozen.notional <= 0 ||
    !Number.isSafeInteger(frozen.publisherCount) || frozen.publisherCount < 1 ||
    !Number.isSafeInteger(frozen.portfolioVersion) ||
    frozen.portfolioVersion < 0
  ) {
    throw new Error("Invalid routing input");
  }
  return Object.freeze({
    route: frozen.publisherCount >= 2 && frozen.notional < 1_000
      ? "auto"
      : "human",
    threshold: 1_000,
    candidate: frozen,
    portfolioVersion: frozen.portfolioVersion,
    candidateHash: await sha256(canonicalJSON(frozen)) as CandidateHash,
    approvalHash: await queueHash({ ...frozen }, frozen.portfolioVersion),
  });
}
