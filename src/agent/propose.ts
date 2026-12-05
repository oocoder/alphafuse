import type { Claim, LlmProposal, LlmReply } from "../types.ts";
import { normalizeReason } from "../core/reason.ts";
import { freezeJson } from "../store/audit.ts";

export class InvalidLlmOutput extends Error {
  constructor() {
    super("Invalid LLM output");
    this.name = "InvalidLlmOutput";
  }
}

function object(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new InvalidLlmOutput();
  }
  return value as Record<string, unknown>;
}
function keys(
  value: Record<string, unknown>,
  allowed: readonly string[],
): void {
  if (Object.keys(value).some((key) => !allowed.includes(key))) {
    throw new InvalidLlmOutput();
  }
}
function string(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new InvalidLlmOutput();
  return value;
}
function ticker(value: unknown): string {
  const result = string(value);
  if (!/^[A-Z][A-Z0-9.-]*$/.test(result)) throw new InvalidLlmOutput();
  return result;
}

/** Transport-free strict validator. The caller maps InvalidLlmOutput to FUSE_FAULT. */
export function parseLlmReply(reply: LlmReply): LlmProposal {
  try {
    if (reply.finish !== "stop" || typeof reply.text !== "string") {
      throw new InvalidLlmOutput();
    }
    const data = object(JSON.parse(reply.text));
    keys(data, [
      "action",
      "ticker",
      "target",
      "claims",
      "rationale",
      "llmSuggested",
    ]);
    if (data.action !== "trim" && data.action !== "no_action") {
      throw new InvalidLlmOutput();
    }
    if (!Array.isArray(data.claims)) throw new InvalidLlmOutput();
    // The reason is mandatory for both actions: trimmed plain text, length-bounded.
    const rationale = normalizeReason(data.rationale);
    if (rationale === null) throw new InvalidLlmOutput();
    const claims: Claim[] = data.claims.map((value) => {
      const c = object(value);
      keys(c, ["ticker", "claim", "sourceUrl", "exactQuote"]);
      return {
        ticker: ticker(c.ticker),
        claim: string(c.claim),
        sourceUrl: string(c.sourceUrl),
        exactQuote: string(c.exactQuote),
      };
    });
    const trim = data.action === "trim";
    if (trim && claims.length === 0) throw new InvalidLlmOutput();
    if (
      !trim &&
      (data.ticker !== null || data.target !== null || claims.length > 0)
    ) throw new InvalidLlmOutput();
    const source = trim ? ticker(data.ticker) : null;
    if (claims.some((c) => c.ticker !== source)) throw new InvalidLlmOutput();
    const suggested = data.llmSuggested === undefined
      ? {}
      : object(data.llmSuggested);
    // Strict finite JSON; numbers exist only in this logging-only bag. No numeric
    // execution fields are accepted at the top level or in a claim.
    return freezeJson({
      action: data.action,
      ticker: source,
      target: trim ? ticker(data.target) : null,
      claims,
      rationale,
      llmSuggested: suggested,
    });
  } catch {
    throw new InvalidLlmOutput();
  }
}

export const propose = parseLlmReply;
