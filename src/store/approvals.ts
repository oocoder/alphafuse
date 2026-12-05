import {
  type AuditInput,
  canonicalJSON,
  type Clock,
  clockTime,
  freezeJson,
  type JsonValue,
  sha256,
} from "./audit.ts";

export type ApprovalStatus = "pending" | "approved" | "rejected" | "expired";
export type ApprovalResult =
  | { readonly ok: true }
  | { readonly stale: true }
  | { readonly conflict: true };

export interface ApprovalDocument {
  readonly _id: string;
  readonly correlationId: string;
  readonly candidate: JsonValue;
  readonly candidateHash: string;
  readonly portfolioVersion: number;
  readonly status: ApprovalStatus;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly expiresAt?: number;
}

export interface ApprovalEvent extends AuditInput {
  readonly seq: number;
  readonly ts: number;
  readonly payload: {
    readonly approvalId: string;
    readonly candidateHash: string;
    readonly portfolioVersion: number;
    readonly from: ApprovalStatus | null;
    readonly to: ApprovalStatus;
    readonly candidate: JsonValue;
  };
}

/** Bind both the frozen action and the portfolio version to approval. */
export function candidateHash(
  candidate: JsonValue,
  portfolioVersion: number,
): Promise<string> {
  if (!Number.isSafeInteger(portfolioVersion) || portfolioVersion < 0) {
    throw new Error("Invalid portfolio version");
  }
  return sha256(canonicalJSON({ candidate, portfolioVersion }));
}

const OK: ApprovalResult = Object.freeze({ ok: true });
const STALE: ApprovalResult = Object.freeze({ stale: true });
const CONFLICT: ApprovalResult = Object.freeze({ conflict: true });

/** Synchronous CAS after async creation; an append-only outbox exposes every transition. */
export class ApprovalQueue {
  #snapshot: {
    docs: ReadonlyMap<string, ApprovalDocument>;
    events: readonly ApprovalEvent[];
  } = {
    docs: new Map(),
    events: Object.freeze([]),
  };

  constructor(private readonly clock: Clock) {}

  async create(input: {
    readonly _id: string;
    readonly correlationId: string;
    readonly candidate: JsonValue;
    readonly portfolioVersion: number;
    readonly candidateHash?: string;
    readonly expiresAt?: number;
  }): Promise<ApprovalDocument> {
    const data = freezeJson(input);
    if (
      typeof data._id !== "string" || !data._id ||
      typeof data.correlationId !== "string" || !data.correlationId
    ) throw new Error("Invalid approval identity");
    const hash = await candidateHash(data.candidate, data.portfolioVersion);
    if (data.candidateHash !== undefined && data.candidateHash !== hash) {
      throw new Error("Candidate hash mismatch");
    }
    // Check after hashing: two simultaneous creates cannot overwrite each other.
    if (this.#snapshot.docs.has(data._id)) {
      throw new Error("Approval already exists");
    }
    const ts = clockTime(this.clock);
    if (
      data.expiresAt !== undefined &&
      (!Number.isSafeInteger(data.expiresAt) || data.expiresAt <= ts)
    ) {
      throw new Error("Invalid approval expiration");
    }
    const doc: ApprovalDocument = freezeJson({
      _id: data._id,
      correlationId: data.correlationId,
      candidate: data.candidate,
      candidateHash: hash,
      portfolioVersion: data.portfolioVersion,
      status: "pending",
      createdAt: ts,
      updatedAt: ts,
      ...(data.expiresAt === undefined ? {} : { expiresAt: data.expiresAt }),
    });
    this.#publish(doc, null);
    return doc;
  }

  approve(id: string, hash: string): ApprovalResult {
    return this.#decide(id, hash, "approved");
  }
  reject(id: string, hash: string): ApprovalResult {
    return this.#decide(id, hash, "rejected");
  }

  expire(id: string): ApprovalResult {
    const doc = this.#snapshot.docs.get(id);
    if (!doc) return CONFLICT;
    if (doc.status === "expired") return OK;
    if (doc.status !== "pending") return CONFLICT;
    const ts = this.#time(doc);
    if (doc.expiresAt !== undefined && ts < doc.expiresAt) return CONFLICT;
    this.#publish(
      freezeJson({ ...doc, status: "expired", updatedAt: ts }),
      "pending",
    );
    return OK;
  }

  #decide(
    id: string,
    hash: string,
    status: "approved" | "rejected",
  ): ApprovalResult {
    const doc = this.#snapshot.docs.get(id);
    if (!doc) return CONFLICT;
    if (hash !== doc.candidateHash) return STALE;
    if (doc.status === status) return OK; // Retry returns the prior result, without another event.
    if (doc.status !== "pending") return CONFLICT;
    const ts = this.#time(doc);
    if (doc.expiresAt !== undefined && ts >= doc.expiresAt) {
      this.#publish(
        freezeJson({ ...doc, status: "expired", updatedAt: ts }),
        "pending",
      );
      return CONFLICT;
    }
    this.#publish(freezeJson({ ...doc, status, updatedAt: ts }), "pending");
    return OK;
  }

  #time(doc: ApprovalDocument): number {
    const ts = clockTime(this.clock);
    if (ts < doc.updatedAt) throw new Error("Approval clock moved backwards");
    return ts;
  }

  #publish(doc: ApprovalDocument, from: ApprovalStatus | null): void {
    const event: ApprovalEvent = freezeJson({
      seq: this.#snapshot.events.length + 1,
      ts: doc.updatedAt,
      kind: `approval.${doc.status === "pending" ? "created" : doc.status}`,
      correlationId: doc.correlationId,
      payload: {
        approvalId: doc._id,
        candidateHash: doc.candidateHash,
        candidate: doc.candidate,
        portfolioVersion: doc.portfolioVersion,
        from,
        to: doc.status,
      },
    });
    const docs = new Map(this.#snapshot.docs);
    docs.set(doc._id, doc);
    this.#snapshot = {
      docs,
      events: Object.freeze([...this.#snapshot.events, event]),
    };
  }

  get(id: string): ApprovalDocument | undefined {
    return this.#snapshot.docs.get(id);
  }
  all(): readonly ApprovalDocument[] {
    return Object.freeze([...this.#snapshot.docs.values()]);
  }
  pending(): readonly ApprovalDocument[] {
    return Object.freeze(this.all().filter((doc) => doc.status === "pending"));
  }

  /** Caller mirrors these events to AuditLog before proceeding; seq is a retry cursor. */
  events(afterSeq = 0): readonly ApprovalEvent[] {
    if (!Number.isSafeInteger(afterSeq) || afterSeq < 0) {
      throw new Error("Invalid approval event cursor");
    }
    return Object.freeze(
      this.#snapshot.events.filter((event) => event.seq > afterSeq),
    );
  }
}
