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

export interface SearchHit {
  readonly id: string;
  url: string;
  publisher: string;
  title: string;
  snippets: readonly string[];
  publishedAt: string | null;
}
export type NewsResult = SearchHit;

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
  degraded?: readonly "memory"[];
}

export type ProposalAction = "no_action" | "trim";

export interface LlmProposal {
  action: ProposalAction;
  ticker: string | null;
  target: string | null;
  claims: readonly Claim[];
  rationale: string;
  /** Untrusted model numbers. Logging only; deterministic sizing must ignore them. */
  llmSuggested: Readonly<Record<string, unknown>>;
}

export interface Claim {
  ticker: string;
  claim: string;
  sourceUrl: string;
  exactQuote: string;
}

export interface LlmReply {
  text: string;
  model: string;
  finish: "stop" | "length" | "refusal" | "other";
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
  ticker: string;
  heldQty: number;
  weight: number;
  dayReturn: number;
  publisherCount: number;
  portfolioVersion: number;
  /** Fraction of the position, e.g. 0.105 means 10.5%. */
  trimPercent: number;
  sellQty: number;
  notional: number;
  refPrice: number;
  severity: number;
  category: ShockCategory;
  target: string;
  /**
   * The model's stated reason, copied verbatim from the validated proposal and
   * bound into the frozen candidate hash. UNVERIFIED display/audit text; never
   * an input to sizing, gating, routing or execution. Optional so records
   * persisted before the field existed still load ("no reason recorded").
   */
  rationale?: string;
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

export type { AuthorizedDecision } from "./fuse/authorize.ts";

export interface RunResult {
  cid?: string;
  code: TerminalRunCode | "PENDING_HUMAN_APPROVAL" | "RUN_BUSY" | "APPROVAL_NOT_FOUND" | "APPROVAL_CONFLICT";
  http: 200 | 409;
  stage?: string;
  failedRules?: string[];
  approvalId?: string;
  candidateHash?: string;
  fault?: import("./services/ports.ts").PortError;
  auditUnavailable?: boolean;
  stale?: boolean;
}

export interface GateTrace {
  L1: { status: "pass" | "fail" | "not_reached"; claims: {url:string;quote:string;ok:boolean;reason?:string}[]; vacuous?:true };
  sizing?: {category:string; severity:number;sellQty:number;notional:number};
  L2: {status:"pass"|"fail"|"not_reached"; rules:{id:string;passed:boolean;observed:string;limit:string}[]};
  L3: {status:"auto"|"human"|"not_reached";notional?:number;threshold:1000;approval?:{id:string;candidateHash:string;outcome:"pending"|"approved"|"rejected"|"expired"|"hash_mismatch"}};
  L4: {status:"pass"|"fail";appended:number;runFinished:number;fault?:import("./services/ports.ts").PortError};
}
