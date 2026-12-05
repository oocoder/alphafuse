import type { AuthorizedDecision } from "../src/types.ts";
import { authorize, type DecisionInput } from "../src/fuse/authorize.ts";

const input: DecisionInput = {
  correlationId: "run_1",
  portfolioVersion: 0,
  legs: [
    { side: "sell", ticker: "MEGA", qty: 1, price: 100 },
    { side: "buy", ticker: "SGOV", qty: 1, price: 99 },
  ],
};
// @ts-expect-error The module-private unique-symbol brand prevents forging.
const forged: AuthorizedDecision = input;
void forged;

Deno.test("AuthorizedDecision is minted only after both gates pass", () => {
  const decision = authorize(input, { l1Passed: true, l2Passed: true });
  if (!Object.isFrozen(decision) || !Object.isFrozen(decision.legs)) {
    throw new Error("authorized decision must be immutable");
  }
  let rejected = false;
  try {
    authorize(input, { l1Passed: true, l2Passed: false });
  } catch {
    rejected = true;
  }
  if (!rejected) throw new Error("failed L2 must not mint authority");
});
