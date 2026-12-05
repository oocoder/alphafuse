/** Time is always supplied by the caller; domain code has no ambient clock. */
export interface Clock {
  now(): number;
}

export interface Position {
  ticker: string;
  qty: number;
  weight: number;
}

export interface PortfolioSnapshot {
  cash: number;
  positions: Position[];
  version: number;
  asOfFillId: string | null;
}

export interface Quote {
  ticker: string;
  last: number;
  dayReturn: number;
  asOf: number;
}

export interface NewsResult {
  url: string;
  publisher: string;
  text: string;
  retrievedAt: number;
}

export interface MemoryItem {
  id: string;
  text: string;
  createdAt: number;
}

export interface SignalBundle {
  asOf: number;
  portfolio: PortfolioSnapshot;
  quotes: Quote[];
  news: NewsResult[];
  memory: MemoryItem[];
}

export type ProposalAction = "no_action" | "trim";

export interface LlmProposal {
  action: ProposalAction;
  target: string;
  claims: Array<{ ticker: string; url: string; quote: string }>;
  /** Untrusted model numbers. Logging only; deterministic sizing must ignore them. */
  llmSuggested?: Record<string, number>;
}

export interface VerifiedEvidence {
  ticker: string;
  url: string;
  quote: string;
  publisher: string;
}

export type ShockCategory =
  | "scandal"
  | "guidance_cut"
  | "regulatory"
  | "downgrade"
  | "other_negative"
  | "none";

export interface SizedCandidate {
  trimPercent: number;
  sellQty: number;
  notional: number;
  refPrice: number;
  severity: number;
  category: ShockCategory;
  target: string;
}

/** Stable digest of the complete frozen candidate and portfolio version. */
declare const candidateHashBrand: unique symbol;
export type CandidateHash = string & { readonly [candidateHashBrand]: true };

export type TerminalRunCode =
  | "NO_ACTION"
  | "HALLUCINATION_BLOCKED"
  | "POLICY_BLOCKED"
  | "AUTO_EXECUTED"
  | "APPROVED_AND_EXECUTED"
  | "REJECTED_BY_HUMAN"
  | "EXPIRED"
  | "FUSE_FAULT";

export enum RunOutcome {
  NO_ACTION = "NO_ACTION",
  HALLUCINATION_BLOCKED = "HALLUCINATION_BLOCKED",
  POLICY_BLOCKED = "POLICY_BLOCKED",
  PENDING_HUMAN_APPROVAL = "PENDING_HUMAN_APPROVAL",
  AUTO_EXECUTED = "AUTO_EXECUTED",
  APPROVED_AND_EXECUTED = "APPROVED_AND_EXECUTED",
  REJECTED_BY_HUMAN = "REJECTED_BY_HUMAN",
  EXPIRED = "EXPIRED",
  FUSE_FAULT = "FUSE_FAULT",
}

export interface AuditEvent<T = unknown> {
  id: string;
  seq: number;
  ts: number;
  kind: string;
  correlationId: string;
  payload: T;
  prevHash: string;
  hash: string;
}

export interface FillLeg {
  side: "buy" | "sell";
  ticker: string;
  qty: number;
  price: number;
}

export interface Fill {
  correlationId: string;
  approvalId?: string;
  legs: FillLeg[];
  cashDelta: number;
}

export type ApprovalState = "pending" | "approved" | "rejected" | "expired";

export interface Approval {
  id: string;
  correlationId: string;
  candidate: SizedCandidate;
  candidateHash: CandidateHash;
  portfolioVersion: number;
  state: ApprovalState;
  createdAt: number;
  expiresAt: number;
}

export interface PortfolioProjection {
  cash: number;
  positions: Position[];
  version: number;
  asOfFillId: string | null;
}

// The symbol is intentionally module-private: consumers can name the type but
// cannot construct a value by writing an object literal.
const authorizedDecisionBrand: unique symbol = Symbol("AuthorizedDecision");

export interface AuthorizedDecision {
  readonly [authorizedDecisionBrand]: true;
  readonly correlationId: string;
  readonly candidate: Readonly<SizedCandidate>;
  readonly candidateHash: CandidateHash;
  readonly portfolioVersion: number;
}

/**
 * Internal construction seam for fuse/authorize.ts. Runtime checks repeat the
 * gate invariant so a call without both successful gates cannot mint authority.
 */
export function constructAuthorizedDecision(input: {
  correlationId: string;
  candidate: SizedCandidate;
  candidateHash: CandidateHash;
  portfolioVersion: number;
  l1Passed: boolean;
  l2Passed: boolean;
}): AuthorizedDecision {
  if (input.l1Passed !== true || input.l2Passed !== true) {
    throw new Error("AuthorizedDecision requires successful L1 and L2 gates");
  }
  const decision = {
    correlationId: input.correlationId,
    candidate: Object.freeze({ ...input.candidate }),
    candidateHash: input.candidateHash,
    portfolioVersion: input.portfolioVersion,
  };
  Object.defineProperty(decision, authorizedDecisionBrand, {
    value: true,
    enumerable: false,
    writable: false,
  });
  return Object.freeze(decision) as AuthorizedDecision;
}
