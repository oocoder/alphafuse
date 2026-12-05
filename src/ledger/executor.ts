import {
  type AuthorizedDecision,
  isAuthorizedDecision,
} from "../fuse/authorize.ts";
import {
  type AuditCell,
  AuditLog,
  type Clock,
  clockTime,
  freezeJson,
} from "../store/audit.ts";
import { type Fill, FillLedger, validateLegs } from "../store/fills.ts";
import {
  applyFill,
  genesisProjection,
  type Portfolio,
  type PortfolioGenesis,
  PortfolioProjection,
  verifyProjection,
} from "../store/projection.ts";

export interface ExecutionState {
  readonly portfolio: Portfolio;
  readonly fills: readonly Fill[];
}

export type Revalidate = (
  decision: AuthorizedDecision,
  currentState: ExecutionState,
) => void | Promise<void>;

export interface ExecutionContext {
  readonly audit: AuditLog;
  readonly fills: FillLedger;
  readonly projection: PortfolioProjection;
}

interface Internals {
  readonly clock: Clock;
  readonly genesis: PortfolioGenesis;
  readonly revalidate: Revalidate;
  readonly cell: AuditCell<ExecutionState>;
}

const contexts = new WeakMap<ExecutionContext, Internals>();
const attachedAudits = new WeakSet<AuditLog>();

/** One ledger per audit log. The mutable cell capability never leaves this module. */
export function createExecutionContext(options: {
  readonly clock: Clock;
  readonly genesis: PortfolioGenesis;
  readonly revalidate: Revalidate;
  readonly audit?: AuditLog;
}): ExecutionContext {
  if (typeof options.revalidate !== "function") {
    throw new Error("Revalidation is required");
  }
  const audit = options.audit ?? new AuditLog(options.clock);
  if (attachedAudits.has(audit)) {
    throw new Error("Audit log already has an executor");
  }
  const genesis = freezeJson(options.genesis);
  const cell = audit.createCell<ExecutionState>({
    portfolio: genesisProjection(genesis),
    fills: [],
  });
  const fills = new FillLedger(options.clock, () => cell.read().fills);
  const projection = new PortfolioProjection(
    genesis,
    () => cell.read().fills,
    () => cell.read().portfolio,
  );
  const context = Object.freeze({ audit, fills, projection });
  contexts.set(context, {
    clock: options.clock,
    genesis,
    revalidate: options.revalidate,
    cell,
  });
  attachedAudits.add(audit);
  return context;
}

/** The only fill writer. All fallible work precedes one atomic snapshot publication. */
export async function execute(
  decision: AuthorizedDecision,
  ctx: ExecutionContext,
): Promise<Fill> {
  if (!isAuthorizedDecision(decision)) throw new Error("Unbranded decision");
  const internals = contexts.get(ctx);
  if (!internals) throw new Error("Unknown execution context");
  const { clock, genesis, revalidate, cell } = internals;
  return await ctx.audit.transaction(async (tx) => {
    const state = tx.read(cell);
    // Explicitly select fields: the private authorization symbol is not JSON.
    const payload = freezeJson({
      portfolioVersion: decision.portfolioVersion,
      legs: decision.legs.map((leg) => ({ ...leg })),
      l1Passed: true,
      l2Passed: true,
      ...(decision.approvalId === undefined
        ? {}
        : { approvalId: decision.approvalId }),
    });
    const authorized = await tx.append({
      kind: "decision.authorized",
      correlationId: decision.correlationId,
      payload,
    });
    if (!verifyProjection(genesis, state.fills, state.portfolio)) {
      throw new Error("Projection divergence");
    }
    if (decision.portfolioVersion !== state.portfolio.version) {
      throw new Error("Stale portfolio version");
    }
    if (
      state.fills.some((fill) =>
        fill.correlationId === decision.correlationId ||
        (decision.approvalId !== undefined &&
          fill.approvalId === decision.approvalId)
      )
    ) {
      throw new Error("Decision was already executed");
    }
    // Runtime callers must also honor the void/throws contract; false cannot pass.
    const result: unknown = await revalidate(decision, state);
    if (result !== undefined) {
      throw new Error("Revalidation must return void or throw");
    }
    const ts = clockTime(clock);
    if (
      ts < authorized.ts ||
      (state.fills.length && ts < state.fills[state.fills.length - 1].ts)
    ) {
      throw new Error("Execution clock moved backwards");
    }
    const fill: Fill = freezeJson({
      _id: `fill_${state.fills.length + 1}`,
      correlationId: decision.correlationId,
      ...(decision.approvalId === undefined
        ? {}
        : { approvalId: decision.approvalId }),
      legs: decision.legs,
      cashDelta: validateLegs(decision.legs),
      ts,
    });
    const portfolio = applyFill(state.portfolio, fill);
    // Include the full fill in the chain so both legs and cash are auditable.
    const recorded = await tx.append({
      kind: "fill.appended",
      correlationId: fill.correlationId,
      payload: { ...fill, legs: fill.legs.map((leg) => ({ ...leg })) },
    });
    if (recorded.ts < fill.ts) throw new Error("Audit clock precedes fill");
    tx.set(cell, { fills: [...state.fills, fill], portfolio });
    return fill;
  });
}
