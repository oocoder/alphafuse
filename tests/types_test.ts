import {
  type AuthorizedDecision,
  type CandidateHash,
  constructAuthorizedDecision,
  type SizedCandidate,
} from "../src/types.ts";

const candidate: SizedCandidate = {
  trimPercent: 0.1,
  sellQty: 1,
  notional: 100,
  refPrice: 100,
  severity: 0.7,
  category: "guidance_cut",
  target: "SGOV",
};
const candidateHash = "hash" as CandidateHash;

// @ts-expect-error The module-private unique-symbol brand prevents forging.
const forged: AuthorizedDecision = {
  correlationId: "run_1",
  candidate,
  candidateHash,
  portfolioVersion: 0,
};
void forged;

Deno.test("AuthorizedDecision is minted only after both gates pass", () => {
  const decision = constructAuthorizedDecision({
    correlationId: "run_1",
    candidate,
    candidateHash,
    portfolioVersion: 0,
    l1Passed: true,
    l2Passed: true,
  });
  if (!Object.isFrozen(decision) || !Object.isFrozen(decision.candidate)) {
    throw new Error("authorized decision must be immutable");
  }
  let rejected = false;
  try {
    constructAuthorizedDecision({
      correlationId: "run_2",
      candidate,
      candidateHash,
      portfolioVersion: 0,
      l1Passed: true,
      l2Passed: false,
    });
  } catch {
    rejected = true;
  }
  if (!rejected) throw new Error("failed L2 must not mint authority");
});
