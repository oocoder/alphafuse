/** Live audit venue port — MongoDB (npm:mongodb via dynamic import only).
 *
 * Contract (§4, §13.1, §13.6; pinned by tests/adapters_test.ts): implements the
 * SAME AuditPort surface the in-memory store does (`asAuditPort`), so the
 * guardian, decide path and lab invariants are venue-agnostic. Collections
 * (db default "alphafuse"): `events` (append-only hash chain), `fills`
 * (authoritative ledger), `approvals` (status-only CAS), `meta` (projection
 * document + boot marker).
 *
 * Hash chain: computed with the STORE's own algorithm — sha256(prevHash +
 * canonicalJSON(body)) imported from store/audit.ts, never reimplemented here.
 * Documents use the store's exact event shape (ts epoch, _id `audit_<seq>`), so
 * `verifyChain(events.map(fromPortShape))` over a scan() is byte-identical to
 * the twin. The chain continues across restarts: boot loads the head (max seq →
 * prevHash/hash) and verifies the WHOLE chain fail-closed before serving.
 *
 * Atomicity without replica-set transactions: append is insert-only (unique
 * `_id` rejects a forked second writer; duplicate → transport → L4
 * FUSE_FAULT, fail-closed — C5: "if it can't be logged, it doesn't happen").
 * fills.append CAS-claims the projection document FIRST (findOneAndUpdate on
 * {version: expectedVersion}); a failed fill insert restores the projection
 * before reporting, leaving no trace. A CAS miss is a domain outcome
 * {applied:false}, never an error.
 *
 * Boot (C9): every `pending` approval is transitioned `expired, reason:
 * "restart"` under a `boot_<ts>` cid and mirrored to the audit chain — its run
 * pin no longer exists after a restart.
 */
import type {
  ApprovalDoc,
  AuditAppend,
  AuditEvent,
  AuditPort,
  Cas,
  Clock,
  FillRecord,
  PortfolioProjection,
  PortError,
  PortResult,
} from "../services/ports.ts";
import {
  canonicalJSON,
  freezeJson,
  GENESIS_PREV_HASH,
  sha256,
  verifyChain,
  type JsonValue,
} from "../store/audit.ts";
import { validateLegs } from "../store/fills.ts";
import type { FillLeg } from "../services/ports.ts";

export interface MongoConfig {
  readonly uri: string;
  readonly db: string;                       // default "alphafuse" applied by live.ts
  readonly clock: Clock;                     // SystemClock in the live lane
  readonly timeoutMs: number;
}

/** Structural client surface — injectable so tests never touch npm:mongodb. */
export interface MongoDoc { readonly [key: string]: unknown }
export interface MongoFilter { readonly [key: string]: unknown }
export interface MongoFindOptions { readonly sort?: MongoFilter; readonly limit?: number }
export interface MongoCursorLike { readonly toArray: () => Promise<readonly MongoDoc[]> }
export interface MongoUpdateOptions { readonly returnDocument?: "before" | "after"; readonly upsert?: boolean }
export interface MongoCollectionLike {
  readonly findOne: (filter: MongoFilter, options?: MongoFindOptions) => Promise<MongoDoc | null>;
  readonly find: (filter: MongoFilter, options?: MongoFindOptions) => MongoCursorLike;
  readonly insertOne: (doc: MongoDoc) => Promise<unknown>;
  readonly findOneAndUpdate: (
    filter: MongoFilter,
    update: { readonly $set?: MongoFilter; readonly $setOnInsert?: MongoFilter },
    options?: MongoUpdateOptions,
  ) => Promise<MongoDoc | null>;
}
export interface MongoDatabaseLike {
  readonly collection: (name: string) => MongoCollectionLike;
  readonly command: (command: MongoFilter) => Promise<MongoDoc>;
}
export interface MongoClientLike {
  readonly connect: () => Promise<void>;
  readonly close: () => Promise<void>;
  readonly db: (name?: string) => MongoDatabaseLike;
}
export type MongoClientFactory = (config: MongoConfig) => Promise<MongoClientLike>;

export const DEFAULT_MONGO_DB = "alphafuse";

// ── port ⇄ venue shape mapping (kept in lockstep with services/audit-port.ts) ──

interface EventDoc {
  readonly [key: string]: unknown;
  readonly _id: string;                      // `audit_<seq>` — the store shape
  readonly seq: number;
  readonly ts: number;                       // epoch ms — the store shape
  readonly kind: string;
  readonly correlationId: string;
  readonly payload: JsonValue;
  readonly prevHash: string;
  readonly hash: string;
}

function isEventDocument(doc: MongoDoc): doc is EventDoc {
  return typeof doc._id === "string" && typeof doc.seq === "number" &&
    typeof doc.ts === "number" && typeof doc.kind === "string" &&
    typeof doc.correlationId === "string" && doc.payload !== undefined &&
    typeof doc.prevHash === "string" && typeof doc.hash === "string";
}

function eventToPort(doc: EventDoc): AuditEvent {
  return Object.freeze({
    _id: doc.seq,
    seq: doc.seq,
    ts: new Date(doc.ts).toISOString(),
    kind: doc.kind,
    correlationId: doc.correlationId,
    payload: doc.payload,
    prevHash: doc.prevHash,
    hash: doc.hash,
  });
}

function isoOf(ts: number): string {
  return new Date(ts).toISOString();
}

function fillToPort(doc: MongoDoc): FillRecord {
  return Object.freeze({
    seq: doc.seq as number,
    ts: isoOf(doc.ts as number),
    kind: doc.kind as FillRecord["kind"],
    correlationId: doc.correlationId as string,
    ...(typeof doc.approvalId === "string" ? { approvalId: doc.approvalId } : {}),
    legs: doc.legs as FillRecord["legs"],
    cashDelta: doc.cashDelta as number,
  });
}

function approvalToPort(doc: MongoDoc): ApprovalDoc {
  return Object.freeze({
    id: doc.id as string,
    correlationId: doc.correlationId as string,
    candidate: doc.candidate,
    candidateHash: doc.candidateHash as string,
    portfolioVersion: doc.portfolioVersion as number,
    status: doc.status as ApprovalStatus,
    createdAt: isoOf(doc.createdAt as number),
    ...(typeof doc.decidedAt === "number"
      ? { decidedAt: isoOf(doc.decidedAt) }
      : {}),
    ...(typeof doc.closeReason === "string"
      ? { closeReason: doc.closeReason as ApprovalDoc["closeReason"] }
      : {}),
  });
}

// ── error plumbing ──────────────────────────────────────────────────────────

function auditError(e: unknown, context: string): PortError {
  const code = (e as { code?: unknown })?.code;
  if (e instanceof Error && e.name === "MongoNetworkTimeoutError") {
    return { service: "audit", kind: "timeout", detail: "mongo timeout" };
  }
  if (code === 11000 || (e instanceof Error && e.message.includes("E11000"))) {
    return { service: "audit", kind: "transport", detail: `duplicate key (${context})` };
  }
  return { service: "audit", kind: "transport", detail: `mongo error (${context})` };
}

async function attempt<T>(context: string, f: () => Promise<PortResult<T>>): Promise<PortResult<T>> {
  try {
    return await f();
  } catch (e) {
    return { ok: false, error: auditError(e, context) };
  }
}

/** Serializes chain appends so concurrent callers cannot fork the head. */
function serialized<T>(tail: { promise: Promise<unknown> }, fn: () => Promise<T>): Promise<T> {
  const next = tail.promise.then(fn, fn);
  tail.promise = next.then(() => undefined, () => undefined);
  return next;
}

function epochOrNull(clock: Clock, context: string): PortResult<number> {
  const now = clock.now();
  if (!Number.isSafeInteger(now) || now < 0) {
    return { ok: false, error: { service: "audit", kind: "transport", detail: `invalid clock (${context})` } };
  }
  return { ok: true, value: now };
}

type ApprovalStatus = ApprovalDoc["status"];

// ── factory ─────────────────────────────────────────────────────────────────

async function defaultClientFactory(config: MongoConfig): Promise<MongoClientLike> {
  const { MongoClient } = await import("npm:mongodb@^6.20.0");
  const client = new MongoClient(config.uri, {
    serverSelectionTimeoutMS: config.timeoutMs,
    connectTimeoutMS: config.timeoutMs,
    timeoutMS: config.timeoutMs,
  });
  await client.connect();
  try {
    await client.db(config.db).command({ ping: 1 }); // boot connect + ping, §13.6
  } catch (e) {
    try {
      await client.close();
    } catch { /* keep the connect error */ }
    throw e;
  }
  if (typeof (client as { db?: unknown }).db !== "function") {
    throw new Error("mongo client lacks db()");
  }
  return client as unknown as MongoClientLike;
}

export interface MongoAuditDeps {
  readonly clientFactory?: MongoClientFactory; // injectable (tests: mocked client)
}

export async function makeMongoAudit(
  config: MongoConfig,
  deps: MongoAuditDeps = {},
): Promise<AuditPort> {
  const client = await (deps.clientFactory ?? defaultClientFactory)(config);
  const db = client.db(config.db);
  const events = db.collection("events");
  const fills = db.collection("fills");
  const approvals = db.collection("approvals");
  const meta = db.collection("meta");
  const clock = config.clock;
  const tail = { promise: Promise.resolve() as Promise<unknown> };

  const ok = <T>(value: T): PortResult<T> => ({ ok: true, value });

  const buildEvent = (seq: number, ts: number, e: AuditAppend, payload: JsonValue, prevHash: string, hash: string): EventDoc => {
    const doc = freezeJson({
      _id: `audit_${seq}`,
      seq,
      ts,
      kind: e.kind,
      correlationId: e.correlationId,
      payload,
      prevHash,
      hash,
    });
    return doc as unknown as EventDoc;
  };
  const hashOf = (seq: number, ts: number, e: AuditAppend, payload: JsonValue, prevHash: string): Promise<string> =>
    sha256(prevHash + canonicalJSON({
      _id: `audit_${seq}`,
      seq,
      ts,
      kind: e.kind,
      correlationId: e.correlationId,
      payload,
    }));

  // ── boot: verify the existing chain fail-closed, then run the C9 sweep ──
  const stored: EventDoc[] = [];
  for (const doc of await events.find({}, { sort: { seq: 1 } }).toArray()) {
    if (!isEventDocument(doc)) throw new Error("malformed audit event document at boot");
    stored.push(doc);
  }
  const verification = await verifyChain(stored);
  if (!verification.ok) {
    throw new Error(
      `audit chain verification failed at seq ${verification.seq}: ${verification.reason}`,
    );
  }
  let chainSeq = stored.at(-1)?.seq ?? 0;
  let chainHash = stored.at(-1)?.hash ?? GENESIS_PREV_HASH;

  try {
    await meta.findOneAndUpdate(
      { _id: "boot" },
      { $set: { chainSeq, chainHash, at: clock.now() } },
      { upsert: true },
    );
    for (const doc of await approvals.find({ status: "pending" }).toArray()) {
      const updated = await approvals.findOneAndUpdate(
        { _id: doc._id!, status: "pending" },
        { $set: { status: "expired", decidedAt: clock.now(), closeReason: "restart" } },
        { returnDocument: "after" },
      );
      if (updated === null) continue; // lost a race; no longer pending
      const cid = `boot_${clock.now()}`;
      const ts = clock.now();
      const event: AuditAppend = {
        kind: "approval.expired",
        correlationId: cid,
        payload: { approvalId: updated.id, reason: "restart" },
      };
      const seq = chainSeq + 1;
      const hash = await hashOf(seq, ts, event, freezeJson(event.payload) as JsonValue, chainHash);
      await events.insertOne(buildEvent(seq, ts, event, freezeJson(event.payload) as JsonValue, chainHash, hash));
      chainSeq = seq;
      chainHash = hash;
    }
  } catch (e) {
    throw new Error(`mongo boot failed: ${e instanceof Error ? e.name : "error"}`);
  }

  const port: AuditPort = {
    provenance: "live",
    label: "audit: mongodb",
    events: {
      append: (e: AuditAppend) =>
        attempt("events.append", () =>
          serialized(tail, async (): Promise<PortResult<AuditEvent>> => {
            if (typeof e.kind !== "string" || !e.kind) {
              return { ok: false, error: { service: "audit", kind: "malformed", detail: "missing event kind" } };
            }
            if (typeof e.correlationId !== "string" || !e.correlationId) {
              return { ok: false, error: { service: "audit", kind: "malformed", detail: "missing correlationId" } };
            }
            let payload: JsonValue;
            try {
              payload = freezeJson(e.payload) as JsonValue;
            } catch {
              return { ok: false, error: { service: "audit", kind: "malformed", detail: "payload is not strict JSON" } };
            }
            const stamped = epochOrNull(clock, "events.append");
            if (!stamped.ok) return stamped;
            const ts = stamped.value;
            let seq = chainSeq;
            for (let attemptIndex = 0; attemptIndex < 3; attemptIndex++) {
              seq += 1;
              const hash = await hashOf(seq, ts, e, payload, chainHash);
              const event = buildEvent(seq, ts, e, payload, chainHash, hash);
              try {
                await events.insertOne(event);
              } catch (insertError) {
                const error = auditError(insertError, "events.append");
                // A forked second writer advanced the head: re-read it and retry.
                if (error.detail.startsWith("duplicate key") && attemptIndex < 2) {
                  const latest = (await events.find({}, { sort: { seq: -1 }, limit: 1 }).toArray())[0];
                  if (latest && isEventDocument(latest)) {
                    seq = latest.seq;
                    chainSeq = latest.seq;
                    chainHash = latest.hash;
                    continue;
                  }
                }
                return { ok: false, error };
              }
              chainSeq = seq;
              chainHash = hash;
              return ok(Object.freeze(eventToPort(event)));
            }
            return {
              ok: false,
              error: { service: "audit", kind: "transport", detail: "duplicate key (events.append) after retries" },
            };
          })),
      byCorrelation: (cid) =>
        attempt("events.byCorrelation", async () => {
          const docs: AuditEvent[] = [];
          for (const doc of await events.find({ correlationId: cid }, { sort: { seq: 1 } }).toArray()) {
            if (isEventDocument(doc)) docs.push(eventToPort(doc));
          }
          return ok(Object.freeze(docs));
        }),
      scan: () =>
        attempt("events.scan", async () => {
          const docs: AuditEvent[] = [];
          for (const doc of await events.find({}, { sort: { seq: 1 } }).toArray()) {
            if (isEventDocument(doc)) docs.push(eventToPort(doc));
          }
          return ok(Object.freeze(docs));
        }),
    },
    fills: {
      append: (fill, next, expectedVersion) =>
        attempt("fills.append", () =>
          serialized(tail, async (): Promise<PortResult<Cas<FillRecord>>> => {
            if (fill.kind !== "seed" && fill.kind !== "trade") {
              return { ok: false, error: { service: "audit", kind: "malformed", detail: "invalid fill kind" } };
            }
            let cashDelta: number;
            try {
              cashDelta = validateLegs(fill.legs as readonly FillLeg[]);
            } catch (le) {
              return {
                ok: false,
                error: {
                  service: "audit",
                  kind: "malformed",
                  detail: `invalid legs: ${le instanceof Error ? le.message.slice(0, 60) : "unknown"}`,
                },
              };
            }
            if (fill.cashDelta !== cashDelta) {
              return { ok: false, error: { service: "audit", kind: "malformed", detail: "unbalanced cash delta" } };
            }
            let nextProjection: JsonValue;
            try {
              nextProjection = freezeJson({
                cash: next.cash,
                positions: [...next.positions].sort((a, b) => a.ticker.localeCompare(b.ticker)),
              }) as JsonValue;
            } catch {
              return { ok: false, error: { service: "audit", kind: "malformed", detail: "projection is not strict JSON" } };
            }
            const makeFillDoc = (seq: number): MongoDoc => freezeJson({
              _id: seq,
              seq,
              ts: clock.now(),
              kind: fill.kind,
              correlationId: fill.correlationId,
              ...(fill.approvalId === undefined ? {} : { approvalId: fill.approvalId }),
              legs: fill.legs,
              cashDelta: fill.cashDelta,
            });

            const previous = await meta.findOne({ _id: "portfolio" });
            if (previous === null) {
              // Seed path: empty ledger; the projection document is created atomically here.
              if (fill.kind !== "seed" || expectedVersion !== 0) {
                return { ok: true, value: { applied: false, reason: "version_conflict" } };
              }
              const seed = makeFillDoc(1);
              try {
                await fills.insertOne(seed);
                await meta.insertOne({
                  _id: "portfolio",
                  cash: (nextProjection as { cash: number }).cash,
                  positions: (nextProjection as { positions: unknown }).positions,
                  version: expectedVersion,
                  asOfFillSeq: 1,
                });
              } catch (e) {
                return { ok: false, error: auditError(e, "fills.insert") };
              }
              return { ok: true, value: { applied: true, doc: fillToPort(seed) } };
            }

            // Trade path: CAS on the projection version BEFORE inserting the fill.
            if (previous.version !== expectedVersion) {
              return { ok: true, value: { applied: false, reason: "version_conflict" } };
            }
            if (typeof previous.asOfFillSeq !== "number") {
              return { ok: false, error: { service: "audit", kind: "malformed", detail: "projection missing asOfFillSeq" } };
            }
            const seq = previous.asOfFillSeq + 1;
            let claimed: MongoDoc | null;
            try {
              claimed = await meta.findOneAndUpdate(
                { _id: "portfolio", version: expectedVersion },
                {
                  $set: {
                    cash: (nextProjection as { cash: number }).cash,
                    positions: (nextProjection as { positions: unknown }).positions,
                    version: expectedVersion + 1,
                    asOfFillSeq: seq,
                  },
                },
                { returnDocument: "before" },
              );
            } catch (e) {
              return { ok: false, error: auditError(e, "projection.cas") };
            }
            if (claimed === null) {
              return { ok: true, value: { applied: false, reason: "version_conflict" } };
            }
            const doc = makeFillDoc(seq);
            try {
              await fills.insertOne(doc);
            } catch (e) {
              // Leave no trace: restore the projection the CAS claimed.
              try {
                await meta.findOneAndUpdate(
                  { _id: "portfolio", version: expectedVersion + 1 },
                  { $set: { ...claimed, _id: "portfolio" } },
                );
              } catch { /* the venue is wedged; the port error reports it */ }
              return { ok: false, error: auditError(e, "fills.insert") };
            }
            return { ok: true, value: { applied: true, doc: fillToPort(doc) } };
          })),
      list: () =>
        attempt("fills.list", async () =>
          ok(Object.freeze((await fills.find({}, { sort: { seq: 1 } }).toArray()).map(fillToPort)))),
      projection: () =>
        attempt("fills.projection", async () => {
          const doc = await meta.findOne({ _id: "portfolio" });
          if (doc === null || typeof doc.version !== "number") {
            const none: PortError = {
              service: "audit",
              kind: "transport",
              detail: "no portfolio projection",
            };
            return { ok: false as const, error: none };
          }
          return ok(Object.freeze({
            cash: doc.cash as number,
            positions: Object.freeze((doc.positions as PortfolioProjection["positions"] | undefined) ?? []),
            version: doc.version,
            asOfFillSeq: doc.asOfFillSeq as number,
          }));
        }),
    },
    approvals: {
      create: (a) =>
        attempt("approvals.create", async () => {
          let candidate: JsonValue;
          try {
            candidate = freezeJson(a.candidate) as JsonValue;
          } catch {
            return { ok: false as const, error: { service: "audit", kind: "malformed", detail: "candidate is not strict JSON" } };
          }
          const doc = freezeJson({
            _id: a.id,
            id: a.id,
            correlationId: a.correlationId,
            candidate,
            candidateHash: a.candidateHash,
            portfolioVersion: a.portfolioVersion,
            status: "pending",
            createdAt: clock.now(),
          });
          try {
            await approvals.insertOne(doc);
          } catch (e) {
            return { ok: false as const, error: auditError(e, "approvals.create") };
          }
          return ok(approvalToPort(doc));
        }),
      get: (id) =>
        attempt("approvals.get", async () => {
          const doc = await approvals.findOne({ _id: id });
          return doc === null ? { ok: true as const, value: null } : { ok: true as const, value: approvalToPort(doc) };
        }),
      listPending: () =>
        attempt("approvals.listPending", async () =>
          ok(Object.freeze(
            (await approvals.find({ status: "pending" }, { sort: { createdAt: 1, _id: 1 } }).toArray())
              .map(approvalToPort),
          ))),
      transition: (id, to, guard) =>
        attempt("approvals.transition", async (): Promise<PortResult<Cas<ApprovalDoc>>> => {
          const doc = await approvals.findOne({ _id: id });
          if (doc === null) return { ok: true as const, value: { applied: false as const, reason: "not_found" as const } };
          if (doc.status !== "pending") {
            return { ok: true as const, value: { applied: false as const, reason: "status_conflict" as const } };
          }
          if ("candidateHash" in guard) {
            if (guard.candidateHash !== doc.candidateHash) {
              return { ok: true as const, value: { applied: false as const, reason: "hash_mismatch" as const } };
            }
          } else if (to !== "expired") {
            throw new Error("Hash required"); // twin parity: human transitions echo the hash
          }
          const updated = await approvals.findOneAndUpdate(
            { _id: id, status: "pending" },
            {
              $set: {
                status: to,
                decidedAt: clock.now(),
                closeReason: "candidateHash" in guard ? "human" : guard.reason,
              },
            },
            { returnDocument: "after" },
          );
          if (updated === null) {
            return { ok: true as const, value: { applied: false as const, reason: "status_conflict" as const } };
          }
          return { ok: true as const, value: { applied: true as const, doc: approvalToPort(updated) } };
        }),
    },
  };
  return Object.freeze(port);
}
