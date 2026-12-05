/**
 * Demo session manager — ARCHITECTURE.md §13.5 consumer (b).
 *
 * One process-wide demo session over the twin lane:
 *   - scenarios are loaded from src/scenarios at boot (loader validates set-level invariants);
 *   - a single twin store + FixedClock pinned to DEMO_EPOCH (never advanced,
 *     so a second Verified Shock hits cooldown_24h — §11 beat 4);
 *   - every demo run goes through the shared demo runtime (single-flight:
 *     a second concurrent run returns RUN_BUSY → HTTP 409);
 *   - reset() rebuilds the whole session fresh (seed fills replayed);
 *   - approve/reject call guardian/decide on the SAME runtime so the run's
 *     pinned ServiceSet resolves the approval back to its lane (§13.3).
 *
 * POST /api/lab/:id is consumer (c) and never touches this state: it goes
 * through lab/runner.runLab, which builds its own fresh session per call.
 *
 * This file holds session bookkeeping and projections only; route wiring
 * lives in app.ts and contains no business logic.
 */

import { loadScenarios, scenariosDir } from "../lab/load.ts";
import {
  FixedClock,
  openSession,
  type LabSession,
  type StepReport,
} from "../lab/runner.ts";
import {
  checkInvariants,
  type InvariantChecks,
  type ObservedStep,
} from "../lab/invariants.ts";
import { gateTrace as buildGateTrace } from "../lab/trace.ts";
import { decide } from "../guardian/decide.ts";
import { unwrap } from "../signals/collect.ts";
import { asAuditPort, fromPortEvent } from "../services/audit-port.ts";
import { AuditLog, verifyChain } from "../store/audit.ts";
import { configFromEnv, type Config } from "../config.ts";
import type { RunResult, SizedCandidate } from "../types.ts";
import { reasonOf } from "../core/reason.ts";
import type { AuditEvent, FillRecord } from "../services/ports.ts";
import type { Scenario } from "../lab/scenario.ts";

/** Shared demo clock: all demo fixtures share this asOf (§13.5 loader check). */
export const DEMO_EPOCH = "2026-12-04T21:05:00.000Z";

const BLOCK_CODES = new Set(["HALLUCINATION_BLOCKED", "POLICY_BLOCKED", "FUSE_FAULT"]);
const TAIL_SIZE = 30;

async function fillsList(session: LabSession): Promise<readonly FillRecord[]> {
  return unwrap(await session.store.fills.list(), "HTTP");
}
async function eventsScan(session: LabSession): Promise<readonly AuditEvent[]> {
  return unwrap(await session.store.events.scan(), "HTTP");
}

function runResultOf(step: StepReport): RunResult {
  const { op: _op, gateTrace: _g, newFills: _n, ...rest } = step;
  return (rest.code !== undefined ? rest as RunResult : { code: "RUN_BUSY", http: 409 });
}

export interface PendingApproval {
  readonly id: string;
  /** The model's stated, UNVERIFIED reason; null for legacy records. */
  readonly rationale: string | null;
  readonly candidateHash: string;
  readonly notional: number;
  readonly ticker: string;
  readonly target: string;
  readonly correlationId: string;
  readonly portfolioVersion: number;
}

export interface PositionView {
  readonly ticker: string;
  readonly qty: number;
  readonly avgPrice: number;
  readonly last: number | null;
  readonly dayReturn: number | null;
  readonly value: number;
  readonly weight: number;
}

/** The deterministic candidate plus the carried model reason (null when absent). */
export type CandidateView = Omit<SizedCandidate, "rationale"> & {
  readonly rationale: string | null;
};

export interface DemoSnapshot {
  readonly lane: "demo";
  readonly asOf: string;
  readonly baseScenarioId: string;
  readonly portfolio: {
    readonly cash: number;
    readonly version: number;
    readonly positions: readonly PositionView[];
  };
  readonly fuse: "green" | "amber" | "red";
  readonly pending: readonly PendingApproval[];
  readonly candidate: CandidateView | null;
  /** Latest proposal's action and stated reason (no_action included). */
  readonly proposal: { readonly action: string; readonly rationale: string | null } | null;
  readonly evidence: {
    readonly url: string;
    readonly title: string;
    readonly publisher: string;
    readonly publishedAt: string | null;
    readonly snippets: readonly string[];
  }[];
  readonly gateTrace: Awaited<ReturnType<typeof buildGateTrace>> | null;
  readonly lastRun: { readonly cid: string; readonly code: string } | null;
  readonly fills: readonly FillRecord[];
  readonly auditTail: readonly {
    readonly seq: number;
    readonly ts: string;
    readonly kind: string;
    readonly cid: string;
    readonly code?: string;
  }[];
  readonly badges: Readonly<Record<string, string>>;
  readonly banner: string | null;
}

export class DemoState {
  private readonly byId = new Map<string, Scenario>();
  private session!: LabSession;
  private store!: ReturnType<typeof asAuditPort>;
  private clock!: FixedClock;
  private observed: ObservedStep[] = [];
  private lastCid: string | null = null;
  private baseScenarioId = "";

  private constructor(
    readonly config: Config,
    readonly scenarios: readonly Scenario[],
  ) {
    for (const s of scenarios) this.byId.set(s.id, s);
    this.reset();
  }

  /** Boot: load + validate the scenario set, then build the demo session.
   * `scenarios` injects an in-memory set (serverless/bundled mode). */
  static async load(
    config: Config = configFromEnv({}),
    scenarios?: readonly Scenario[],
  ): Promise<DemoState> {
    const set = scenarios ?? await loadScenarios(scenariosDir());
    return new DemoState(config, Object.freeze([...set]));
  }

  /** Rebuild everything fresh: new twin store, new clock, empty session. */
  reset(): void {
    const base = [...this.scenarios]
      .filter((s) => s.demo !== undefined)
      .sort((a, b) => a.demo!.order - b.demo!.order)[0];
    if (!base) throw new Error("no demo scenario in the loaded set");
    this.baseScenarioId = base.id;
    // Fresh process-wide twin store + FixedClock pinned to the shared demo asOf.
    // The demo clock is never advanced, so a second Verified Shock hits cooldown_24h.
    this.clock = new FixedClock(DEMO_EPOCH);
    this.store = asAuditPort(new AuditLog(this.clock), this.clock);
    this.session = openSession(base, {
      store: this.store,
      clock: this.clock,
      purpose: "demo",
      scenarios: this.scenarios,
    });
    this.observed = [];
    this.lastCid = null;
  }

  scenario(id: string): Scenario | null {
    return this.byId.get(id) ?? null;
  }

  scenarioList(): {
    id: string;
    title: string;
    expected: string;
    demo: boolean;
    demoOrder: number | null;
  }[] {
    return this.scenarios.map((s) => ({
      id: s.id,
      title: s.title,
      expected: s.expected.code,
      demo: s.demo !== undefined,
      demoOrder: s.demo ? s.demo.order : null,
    }));
  }

  /** POST /api/runs {fixture} — consumer (b) run on the shared demo session. */
  async run(fixtureId: string): Promise<{ run: RunResult; gateTrace: unknown }> {
    const scenario = this.byId.get(fixtureId);
    if (!scenario) throw new Error(`Unknown fixture: ${fixtureId}`);
    const before = await fillsList(this.session);
    const step = await this.session.step({ op: "run", fixture: fixtureId });
    const after = await fillsList(this.session);
    const run = runResultOf(step);
    this.observed.push({ result: run, before, after });
    this.lastCid = step.cid ?? this.lastCid;
    return { run, gateTrace: step.gateTrace ?? null };
  }

  /** POST /api/approvals/:id/approve|reject — guardian/decide on the demo runtime. */
  async submitDecision(
    id: string,
    action: "approve" | "reject",
    candidateHash?: string,
  ): Promise<RunResult> {
    const before = await fillsList(this.session);
    const result = await decide(id, action, candidateHash, this.session.store, this.session.runtime);
    const after = await fillsList(this.session);
    this.observed.push({ result, before, after });
    this.lastCid = result.cid ?? this.lastCid;
    return result;
  }

  /** The four demo-facing invariant checks accompany every run/decision response. */
  async invariants(): Promise<InvariantChecks> {
    return await checkInvariants(this.session.store, this.observed);
  }

  /** GET /api/audit/verify — walk the demo chain + tamper probe on a copy. */
  async verifyAudit(): Promise<{ ok: boolean; count: number; detail: string }> {
    const events = (await eventsScan(this.session)).map(fromPortEvent);
    const head = await verifyChain(events);
    const tampered = structuredClone(events);
    let tamperFails = true;
    if (tampered.length > 0) {
      tampered[0] = { ...tampered[0], payload: { tampered: true } };
      tamperFails = !(await verifyChain(tampered)).ok;
    }
    const ok = head.ok && tamperFails;
    const detail = !head.ok
      ? `chain broken at seq ${head.seq}: ${head.reason}`
      : tamperFails
      ? "chain verifies; copied payload tampering fails"
      : "empty chain";
    return { ok, count: head.ok ? head.count : 0, detail };
  }

  /** GET /api/audit?cid= — events of one run, or the session tail. */
  async auditEvents(cid?: string): Promise<
    { seq: number; ts: string; kind: string; cid: string; code?: string; rationale?: string }[]
  > {
    const events = await eventsScan(this.session);
    const slice = cid ? events.filter((e) => e.correlationId === cid) : events.slice(-100);
    return slice.map((e) => {
      const code = e.kind === "run.finished"
        ? (e.payload as { code?: string } | undefined)?.code
        : undefined;
      // Row detail for the rows where a proposal appears: the model's stated,
      // UNVERIFIED reason. Omitted entirely for legacy records without one.
      const reason = e.kind === "proposal.received"
        ? reasonOf((e.payload as { proposal?: unknown }).proposal)
        : e.kind === "approval.created"
        ? reasonOf((e.payload as { candidate?: unknown }).candidate)
        : null;
      return {
        seq: e.seq,
        ts: e.ts,
        kind: e.kind,
        cid: e.correlationId,
        ...(code ? { code } : {}),
        ...(reason ? { rationale: reason } : {}),
      };
    });
  }

  /** GET /api/state — the whole demo surface, rebuilt from the audit trail. */
  async snapshot(): Promise<DemoSnapshot> {
    const session = this.session;
    const events = await eventsScan(session);
    const fills = await fillsList(session);
    const projection = unwrap(await session.store.fills.projection(), "HTTP");
    const trades = fills.filter((f) => f.kind === "trade");

    // Latest retrieved evidence (the citable universe of the last run).
    const signalEvent = [...events].reverse().find((e) => e.kind === "signals.collected");
    const evidence = signalEvent
      ? (signalEvent.payload as {
        news: {
          url: string;
          title: string;
          publisher: string;
          publishedAt: string | null;
          snippets: readonly string[];
        }[];
      }).news.map((h) => ({
        url: h.url,
        title: h.title,
        publisher: h.publisher,
        publishedAt: h.publishedAt,
        snippets: h.snippets,
      }))
      : [];

    // Latest candidate — deterministic sizing output; the LLM's numbers are ignored.
    const sizingEvent = [...events].reverse().find((e) => e.kind === "sizing");
    const sizedOutput = sizingEvent
      ? ((sizingEvent.payload as { output: SizedCandidate | null }).output) ?? null
      : null;
    // The reason rides with the proposal event, never with the pure sizing output.
    const proposalEvents = events.filter((e) => e.kind === "proposal.received");
    const reasonForRun = (cid: string): string | null =>
      reasonOf(
        ([...proposalEvents].reverse().find((e) => e.correlationId === cid)
          ?.payload as { proposal?: unknown } | undefined)?.proposal,
      );
    const candidate: CandidateView | null = sizedOutput
      ? { ...sizedOutput, rationale: reasonForRun(sizingEvent!.correlationId) }
      : null;
    const lastProposalEvent = proposalEvents.at(-1);
    const lastProposal = lastProposalEvent
      ? (lastProposalEvent.payload as { proposal: { action?: unknown } }).proposal
      : null;
    const proposal = lastProposal
      ? {
        action: typeof lastProposal.action === "string" ? lastProposal.action : "unknown",
        rationale: reasonOf(lastProposal),
      }
      : null;

    // Fuse light: amber while a human decision is pending, red on the latest
    // blocking terminal code, otherwise green (§11).
    const pending = unwrap(await session.store.approvals.listPending(), "HTTP").map((a) => {
      const c = a.candidate as SizedCandidate;
      return {
        id: a.id,
        rationale: reasonOf(c),
        candidateHash: a.candidateHash,
        notional: c.notional,
        ticker: c.ticker,
        target: c.target,
        correlationId: a.correlationId,
        portfolioVersion: a.portfolioVersion,
      } satisfies PendingApproval;
    });
    const finishEvents = events.filter((e) => e.kind === "run.finished");
    const lastFinished = finishEvents.at(-1)
      ? (finishEvents.at(-1)!.payload as RunResult)
      : null;
    const fuse = pending.length > 0
      ? "amber"
      : lastFinished && BLOCK_CODES.has(lastFinished.code)
      ? "red"
      : "green";

    // Market weights from the last collected quotes; before the first run,
    // seed the table from the base scenario's own fixture quotes so the
    // opening portfolio view is fully priced (display-only; runs always
    // collect their own quotes).
    const quotes = signalEvent
      ? (signalEvent.payload as { quotes: { ticker: string; last: number; dayReturn: number }[] }).quotes
      : Object.entries(this.byId.get(this.baseScenarioId)?.quotes ?? {}).map(
        ([ticker, series]) => {
          const point = series.at(-1)!;
          return {
            ticker,
            last: point.last,
            dayReturn: (point.last - point.prevClose) / point.prevClose,
          };
        },
      );
    const quoteFor = (t: string) => quotes.find((q) => q.ticker === t) ?? null;
    const valued = projection.positions.map((p) => {
      const q = quoteFor(p.ticker);
      return {
        ticker: p.ticker,
        qty: p.qty,
        avgPrice: p.avgPrice,
        value: q ? p.qty * q.last : p.qty * p.avgPrice,
      };
    });
    const totalValue = valued.reduce((s, p) => s + p.value, 0) || 1;
    const positions = valued.map((p) => {
      const q = quoteFor(p.ticker);
      return {
        ticker: p.ticker,
        qty: p.qty,
        avgPrice: p.avgPrice,
        last: q ? q.last : null,
        dayReturn: q ? q.dayReturn : null,
        value: p.value,
        weight: p.value / totalValue,
      };
    });

    const auditTail = events.slice(-TAIL_SIZE).map((e) => {
      const code = e.kind === "run.finished"
        ? (e.payload as { code?: string } | undefined)?.code
        : undefined;
      return {
        seq: e.seq,
        ts: e.ts,
        kind: e.kind,
        cid: e.correlationId,
        ...(code ? { code } : {}),
      };
    });

    // Service provenance: what actually served the last run (§13.3 provenance log).
    const startEvent = [...events].reverse().find((e) => e.kind === "run.started");
    const provenance = startEvent
      ? (startEvent.payload as { provenance: Record<string, string> }).provenance
      : {};
    const badges = Object.fromEntries(
      ["search", "llm", "market", "audit", "memory"].map((svc) => [
        svc,
        provenance[svc] ??
          (this.config.serviceFlags[svc as keyof Config["serviceFlags"]] === "live" ? "live" : "twin"),
      ]),
    );
    // §8: red banner only when a live store was requested and the lane is not live.
    const banner = this.config.serviceFlags.audit === "live"
      ? "AUDIT: twin — live audit store unavailable at boot"
      : null;

    return {
      lane: "demo",
      asOf: new Date(session.clock.now()).toISOString(),
      baseScenarioId: this.baseScenarioId,
      portfolio: { cash: projection.cash, version: projection.version, positions },
      fuse,
      pending,
      candidate,
      proposal,
      evidence,
      gateTrace: this.lastCid ? buildGateTrace(events, this.lastCid) : null,
      lastRun: lastFinished
        ? { cid: finishEvents.at(-1)!.correlationId, code: lastFinished.code }
        : null,
      fills: trades,
      auditTail,
      badges,
      banner,
    };
  }
}
