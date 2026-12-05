import type { AuditPort, Clock, PortResult, AuditEvent, AuditAppend, FillRecord, PortfolioProjection, ApprovalDoc, Cas } from "./ports.ts";
import { AuditLog, type AuditTransaction, type AuditInput, type JsonValue, freezeJson, canonicalJSON } from "../store/audit.ts";
import { ApprovalQueue, type ApprovalDocument } from "../store/approvals.ts";
import { createExecutionContext, execute, type ExecutionContext, type Revalidate } from "../ledger/executor.ts";
import type { AuthorizedDecision } from "../fuse/authorize.ts";

const ok = <T>(value: T): PortResult<T> => ({ ok: true, value });
const failure = (): PortResult<never> => ({ ok: false, error: { service: "audit", kind: "transport", detail: "store failure" } });
const iso = (n: number) => new Date(n).toISOString();
export function toPortEvent(e: import("../store/audit.ts").AuditEvent): AuditEvent {
  return { ...e, _id: e.seq, ts: iso(e.ts) };
}
export function fromPortEvent(e: AuditEvent): import("../store/audit.ts").AuditEvent {
  return { ...e, _id: `audit_${e.seq}`, ts: Date.parse(e.ts), payload: e.payload as JsonValue };
}
interface Backend {
  log: AuditLog; context?: ExecutionContext; seed?: FillRecord;
  active?: AuditTransaction; port?: AuditPort; revalidate?: Revalidate;
  tail?: readonly AuditAppend[];
  queue?: ApprovalQueue; approvalId?: string;
}
// Key survives a fault wrapper's shallow copies, without exposing a write capability.
const backends = new WeakMap<AuditPort["approvals"]["get"], Backend>();
const ports = new WeakMap<AuditLog, AuditPort>();

/** The port translates records; executor remains the sole trade writer. */
export function asAuditPort(log: AuditLog, clock: Clock): AuditPort {
  const existing = ports.get(log);
  if (existing) return existing;
  const backend: Backend = { log };
  const queue = new ApprovalQueue(clock);
  backend.queue = queue;
  const reasons = new Map<string, ApprovalDoc["closeReason"]>();
  const document = (d: ApprovalDocument): ApprovalDoc => ({
    id: d._id, correlationId: d.correlationId, candidate: d.candidate,
    candidateHash: d.candidateHash, portfolioVersion: d.portfolioVersion,
    status: d.status, createdAt: iso(d.createdAt),
    ...(d.status === "pending" ? {} : { decidedAt: iso(d.updatedAt), closeReason: reasons.get(d._id) ?? "human" }),
  });
  const safe = async <T>(f: () => T | Promise<T>): Promise<PortResult<T>> => {
    try { return ok(await f()); } catch { return failure(); }
  };
  const records = (): FillRecord[] => [
    ...(backend.seed ? [backend.seed] : []),
    ...(backend.context?.fills.all() ?? []).map((f, i) => ({
      seq: i + 2, ts: iso(f.ts), kind: "trade" as const, correlationId: f.correlationId,
      ...(f.approvalId ? { approvalId: f.approvalId } : {}), legs: f.legs, cashDelta: f.cashDelta,
    })),
  ];
  const projection = (): PortfolioProjection => {
    const replayed = replayPortFills(records());
    const current = backend.context!.projection.current();
    return { ...replayed, cash: current.cash, version: current.version,
      positions: current.positions.map(p => ({ ...p, avgPrice: replayed.positions.find(x => x.ticker === p.ticker)!.avgPrice })) };
  };
  const port: AuditPort = {
    provenance: "twin", label: "audit: twin",
    events: {
      append: (e) => safe(async () => toPortEvent(await (backend.active
        ? backend.active.append(e as AuditInput) : log.append(e as AuditInput)))),
      byCorrelation: async (cid) => ok(log.byCid(cid).map(toPortEvent)),
      scan: async () => ok(log.all().map(toPortEvent)),
    },
    fills: {
      append: (fill, next, expectedVersion) => safe(async (): Promise<Cas<FillRecord>> => {
        if (fill.kind !== "seed") throw new Error("Trade append requires authorization");
        if (backend.context || expectedVersion !== 0) return { applied: false, reason: "version_conflict" };
        const seed = freezeJson({ ...fill, seq: 1, ts: iso(clock.now()) });
        const replayed = replayPortFills([seed]);
        if (canonicalJSON({ cash: replayed.cash, positions: replayed.positions }) !== canonicalJSON({ cash: next.cash, positions: [...next.positions].sort((a,b)=>a.ticker.localeCompare(b.ticker)) })) throw new Error("Invalid seed projection");
        // Executor transactions route their audit writes through the pinned port, so
        // injected failures cover decision.authorized, fill.appended and completion.
        const audit = new Proxy(log, { get(target, key) {
          if (key === "transaction") return <T>(work: (tx: AuditTransaction) => Promise<T>) => target.transaction(async tx => {
            backend.active = tx;
            const routed: AuditTransaction = { ...tx, append: async e => {
              const result = await backend.port!.events.append(e);
              if (!result.ok) throw result.error;
              if (e.kind === "fill.appended") for (const event of backend.tail ?? []) {
                const appended = await backend.port!.events.append(event);
                if (!appended.ok) throw appended.error;
              }
              return fromPortEvent(result.value);
            }};
            try {
              const result = await work(routed);
              // The CAS is the final fallible operation, before the audit transaction
              // publishes its snapshot. No asynchronous work follows this point.
              if (backend.approvalId) {
                const pending = queue.get(backend.approvalId);
                if (!pending || pending.status !== "pending") throw new Error("Approval conflict");
                const applied = queue.approve(pending._id, pending.candidateHash);
                if (!("ok" in applied)) throw new Error("Approval conflict");
              }
              return result;
            } finally { backend.active = undefined; }
          });
          const value = Reflect.get(target, key, target);
          return typeof value === "function" ? value.bind(target) : value;
        }});
        backend.context = createExecutionContext({ audit, clock,
          genesis: { cash: next.cash, positions: next.positions.map(({ticker,qty})=>({ticker,qty})) },
          revalidate: (d, state) => {
            if (!backend.revalidate) throw new Error("Revalidation required");
            return backend.revalidate(d, state);
          },
        });
        backend.seed = seed;
        return { applied: true, doc: seed };
      }),
      list: async () => ok(records()),
      projection: async () => backend.seed ? ok(projection()) : failure(),
    },
    approvals: {
      create: a => safe(async () => document(await queue.create({ _id: a.id,
        correlationId: a.correlationId, candidate: a.candidate as JsonValue,
        candidateHash: a.candidateHash, portfolioVersion: a.portfolioVersion }))),
      get: async id => ok(queue.get(id) ? document(queue.get(id)!) : null),
      listPending: async () => ok(queue.pending().map(document)),
      transition: (id, to, guard) => safe((): Cas<ApprovalDoc> => {
        const doc = queue.get(id);
        if (!doc) return { applied: false, reason: "not_found" };
        if ("candidateHash" in guard && guard.candidateHash !== doc.candidateHash) return { applied: false, reason: "hash_mismatch" };
        if (doc.status !== "pending") return { applied: false, reason: "status_conflict" };
        if (to !== "expired" && !("candidateHash" in guard)) throw new Error("Hash required");
        const result = to === "expired" ? queue.expire(id) : to === "approved" ? queue.approve(id, doc.candidateHash) : queue.reject(id, doc.candidateHash);
        if (!("ok" in result)) return { applied: false, reason: "status_conflict" };
        reasons.set(id, "reason" in guard ? guard.reason : "human");
        return { applied: true, doc: document(queue.get(id)!) };
      }),
    },
  };
  backends.set(port.approvals.get, backend);
  ports.set(log, port);
  return Object.freeze(port);
}

/** Execute and completion publish atomically, including all L4 writes. */
export async function executeOnAuditPort(port: AuditPort, decision: AuthorizedDecision,
  tail: readonly AuditAppend[], revalidate: Revalidate): Promise<void> {
  const backend = backends.get(port.approvals.get);
  if (!backend?.context) throw new Error("Execution backend unavailable");
  if (decision.approvalId && backend.queue?.get(decision.approvalId)?.status !== "pending") throw new Error("Approval conflict");
  backend.port = port; backend.tail = tail; backend.revalidate = revalidate;
  backend.approvalId = decision.approvalId;
  try { await execute(decision, backend.context); }
  finally { backend.port = undefined; backend.tail = undefined; backend.revalidate = undefined; backend.approvalId = undefined; }
}

/** Replays the public seed+trade stream, including weighted acquisition costs. */
export function replayPortFills(fills: readonly FillRecord[]): PortfolioProjection {
  let cash = 0, version = 0, asOfFillSeq = 0;
  const positions = new Map<string, {ticker:string;qty:number;avgPrice:number}>();
  for (const f of fills) {
    cash += f.cashDelta;
    for (const leg of f.legs) {
      const p = positions.get(leg.ticker) ?? { ticker: leg.ticker, qty: 0, avgPrice: 0 };
      const qty = p.qty + (leg.side === "buy" ? leg.qty : -leg.qty);
      if (!Number.isFinite(qty) || qty < 0 || !Number.isFinite(leg.price) || leg.price <= 0 || !Number.isFinite(leg.qty) || leg.qty <= 0) throw new Error("Invalid fill");
      const avgPrice = leg.side === "buy" ? (p.qty * p.avgPrice + leg.qty * leg.price) / qty : p.avgPrice;
      if (qty === 0) positions.delete(leg.ticker); else positions.set(leg.ticker, { ticker: leg.ticker, qty, avgPrice });
    }
    if (f.kind === "trade") version++;
    asOfFillSeq = f.seq;
  }
  if (!Number.isFinite(cash) || cash < 0) throw new Error("Invalid cash");
  return {cash, positions:[...positions.values()].sort((a,b)=>a.ticker < b.ticker ? -1 : a.ticker > b.ticker ? 1 : 0), version, asOfFillSeq};
}
