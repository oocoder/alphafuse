import {
  AuditLog,
  type AuditTransaction,
  canonicalJSON,
  type Clock,
  GENESIS_PREV_HASH,
  sha256,
  verifyChain,
} from "../src/store/audit.ts";
import { ApprovalQueue, candidateHash } from "../src/store/approvals.ts";
import { FillLedger } from "../src/store/fills.ts";
import {
  genesisProjection,
  replayFills,
  verifyProjection,
} from "../src/store/projection.ts";
import {
  createExecutionContext,
  execute,
  type ExecutionContext,
  type Revalidate,
} from "../src/ledger/executor.ts";
import {
  type AuthorizedDecision,
  authorizeDecision,
  type DecisionInput,
  isAuthorizedDecision,
} from "../src/store/types.ts";

function assert(value: unknown, message = "Assertion failed"): asserts value {
  if (!value) throw new Error(message);
}
function equal(actual: unknown, expected: unknown): void {
  assert(
    canonicalJSON(actual) === canonicalJSON(expected),
    `Expected ${canonicalJSON(expected)}, got ${canonicalJSON(actual)}`,
  );
}
function throws(fn: () => unknown, contains = ""): void {
  try {
    fn();
  } catch (error) {
    assert(
      error instanceof Error && error.message.includes(contains),
      String(error),
    );
    return;
  }
  throw new Error("Expected throw");
}
async function rejects(
  fn: () => Promise<unknown>,
  contains = "",
): Promise<void> {
  try {
    await fn();
  } catch (error) {
    assert(
      error instanceof Error && error.message.includes(contains),
      String(error),
    );
    return;
  }
  throw new Error("Expected rejection");
}

class TestClock implements Clock {
  constructor(public time = 1_000_000) {}
  now(): number {
    return this.time;
  }
}
const genesis = { cash: 100, positions: [{ ticker: "MEGA", qty: 100 }] };
function input(cid = "run_1", portfolioVersion = 0): DecisionInput {
  return {
    correlationId: cid,
    portfolioVersion,
    legs: [
      { side: "sell", ticker: "MEGA", qty: 10, price: 10 },
      { side: "buy", ticker: "ANCH", qty: 9, price: 10 },
    ],
  };
}
function decision(cid = "run_1", version = 0): AuthorizedDecision {
  return authorizeDecision(input(cid, version), {
    l1Passed: true,
    l2Passed: true,
  });
}
function context(
  clock: Clock = new TestClock(),
  revalidate: Revalidate = () => {},
): ExecutionContext {
  return createExecutionContext({ clock, genesis, revalidate });
}
function bytes(ctx: ExecutionContext): string {
  return canonicalJSON({
    audit: ctx.audit.all(),
    fills: ctx.fills.all(),
    portfolio: ctx.projection.current(),
  });
}
const auditInput = {
  kind: "test.event",
  correlationId: "run_1",
  payload: { z: 2, a: { n: 1 } },
};

Deno.test("canonical JSON sorts numeric-looking keys lexically and normalizes finite numbers", async () => {
  equal(
    canonicalJSON({ z: -0, "2": 2, "10": 10, a: [1e-7, 1.0, "é"] }),
    '{"10":10,"2":2,"a":[1e-7,1,"é"],"z":0}',
  );
  equal(canonicalJSON({ b: 2, a: 1 }), canonicalJSON({ a: 1, b: 2 }));
  equal(
    await sha256("abc"),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
});

Deno.test("canonical JSON refuses values JSON.stringify silently loses or transforms", () => {
  const cyclic: unknown[] = [];
  cyclic.push(cyclic);
  for (
    const invalid of [
      undefined,
      NaN,
      Infinity,
      -Infinity,
      1n,
      () => {},
      Symbol(),
      { n: undefined },
      [undefined],
      Array(2),
      new Date(0),
      new Map(),
      cyclic,
      { [Symbol()]: 1 },
      Object.defineProperty({}, "secret", { value: 1 }),
      {
        get value() {
          throw new Error("getter ran");
        },
      },
    ]
  ) {
    throws(() => canonicalJSON(invalid));
  }
});

Deno.test("audit hashes the complete envelope, chains monotonically, and queries by cid and tail", async () => {
  const clock = new TestClock();
  const log = new AuditLog(clock);
  equal(await log.verifyChain(), { ok: true, count: 0 });
  const first = await log.append(auditInput);
  clock.time++;
  const second = await log.append({ ...auditInput, correlationId: "run_2" });
  equal(first.prevHash, GENESIS_PREV_HASH);
  const { prevHash, hash, ...body } = first;
  equal(hash, await sha256(prevHash + canonicalJSON(body)));
  equal(second.seq, 2);
  equal(second.prevHash, first.hash);
  equal(log.byCid("run_1"), [first]);
  equal(log.tail(1), [second]);
  equal(log.tail(0), []);
  equal(log.tail(10), [first, second]);
  throws(() => log.tail(-1));
  equal(await log.verifyChain(), { ok: true, count: 2 });
});

Deno.test("tampering with any event payload reports the first chain break", async () => {
  const log = new AuditLog(new TestClock());
  for (let i = 0; i < 5; i++) {
    await log.append({
      ...auditInput,
      payload: { i, nested: { value: "original" } },
    });
  }
  for (let i = 0; i < 5; i++) {
    const altered = structuredClone(log.all());
    Object.assign(altered[i], { payload: { changed: true } });
    const result = await verifyChain(altered);
    assert(!result.ok);
    equal(result.index, i);
    equal(result.seq, i + 1);
  }
  const multiple = structuredClone(log.all());
  Object.assign(multiple[3], { payload: null });
  Object.assign(multiple[1], { payload: null });
  const result = await verifyChain(multiple);
  assert(!result.ok && result.index === 1);
});

Deno.test("audit detects envelope tampering, deletion, reordering and wrong genesis", async () => {
  const log = new AuditLog(new TestClock());
  await log.append(auditInput);
  await log.append(auditInput);
  await log.append(auditInput);
  for (
    const patch of [
      { seq: 7 },
      { _id: "other" },
      { ts: 3 },
      { kind: "changed" },
      { correlationId: "other" },
      { prevHash: "f".repeat(64) },
      { hash: "f".repeat(64) },
    ]
  ) {
    const altered = structuredClone(log.all());
    Object.assign(altered[0], patch);
    assert(!(await verifyChain(altered)).ok);
  }
  assert(!(await verifyChain(log.all().slice(1))).ok);
  assert(!(await verifyChain([...log.all()].reverse())).ok);
});

Deno.test("audit detaches caller references before hashing and returns deeply frozen events", async () => {
  const log = new AuditLog(new TestClock());
  const data = structuredClone(auditInput);
  const pending = log.append(data);
  data.payload.a.n = 99;
  const saved = await pending;
  equal(saved.payload, auditInput.payload);
  assert(Object.isFrozen(saved) && Object.isFrozen(saved.payload));
  throws(() => Object.assign(saved.payload as object, { bad: true }));
  equal(await log.verifyChain(), { ok: true, count: 1 });
});

Deno.test("failed append propagates and consumes no event or sequence number", async () => {
  const clock = new TestClock();
  const log = new AuditLog(clock);
  await log.append(auditInput);
  const before = canonicalJSON(log.all());
  clock.time = NaN;
  await rejects(() => log.append(auditInput), "clock");
  equal(canonicalJSON(log.all()), before);
  clock.time = 1_000_001;
  equal((await log.append(auditInput)).seq, 2);
});

Deno.test("audit transactions hide draft state, publish atomically, and roll back cells on throw", async () => {
  const log = new AuditLog(new TestClock());
  const cell = log.createCell({ value: 1 });
  await rejects(() =>
    log.transaction(async (tx) => {
      await tx.append(auditInput);
      tx.set(cell, { value: 2 });
      equal(cell.read(), { value: 1 });
      equal(log.all(), []);
      throw new Error("abort");
    }), "abort");
  equal(cell.read(), { value: 1 });
  equal(log.all(), []);
  await log.transaction(async (tx) => {
    await tx.append(auditInput);
    tx.set(cell, { value: 2 });
    equal(tx.read(cell), { value: 2 });
  });
  equal(cell.read(), { value: 2 });
  equal(log.all().length, 1);
});

Deno.test("caught append or cell errors poison the transaction; escaped transactions are revoked", async () => {
  const clock = new TestClock(NaN);
  const log = new AuditLog(clock);
  await rejects(() =>
    log.transaction(async (tx) => {
      await rejects(() => tx.append(auditInput));
    }), "failed");
  clock.time = 1;
  const foreign = new AuditLog(clock).createCell({ n: 1 });
  await rejects(() =>
    log.transaction((tx) => {
      throws(() => tx.set(foreign, { n: 2 }));
    }), "failed");
  let escaped: AuditTransaction | undefined;
  await log.transaction((tx) => {
    escaped = tx;
  });
  assert(escaped);
  await rejects(() => escaped!.append(auditInput), "closed");
  equal(log.all(), []);
});

Deno.test("audit rejects overlapping writers without duplicate sequences", async () => {
  const log = new AuditLog(new TestClock());
  const first = log.append(auditInput);
  await rejects(() => log.append(auditInput), "active");
  await first;
  await log.append(auditInput);
  equal(await log.verifyChain(), { ok: true, count: 2 });
});

Deno.test("approval hash binds canonical candidate and portfolio version", async () => {
  equal(
    await candidateHash({ z: 1, a: 2 }, 0),
    await candidateHash({ a: 2, z: 1 }, 0),
  );
  assert(await candidateHash({ a: 2 }, 0) !== await candidateHash({ a: 2 }, 1));
  throws(() => candidateHash({}, NaN));
});

Deno.test("approval freezes payload before hashing and checks caller-supplied hash", async () => {
  const queue = new ApprovalQueue(new TestClock());
  const candidate = { ticker: "MEGA", nested: { qty: 10 } };
  const creating = queue.create({
    _id: "a1",
    correlationId: "run_1",
    candidate,
    portfolioVersion: 0,
  });
  candidate.nested.qty = 99;
  const doc = await creating;
  equal(doc.candidate, { ticker: "MEGA", nested: { qty: 10 } });
  assert(Object.isFrozen(doc.candidate));
  throws(() => Object.assign(doc, { status: "approved" }));
  await rejects(
    () =>
      queue.create({
        _id: "a2",
        correlationId: "run_2",
        candidate: {},
        portfolioVersion: 0,
        candidateHash: "wrong",
      }),
    "hash",
  );
  equal(queue.all().length, 1);
});

Deno.test("approval CAS rejects stale hash and double-click returns prior result without duplicate events", async () => {
  const queue = new ApprovalQueue(new TestClock());
  const doc = await queue.create({
    _id: "a1",
    correlationId: "run_1",
    candidate: {},
    portfolioVersion: 0,
  });
  equal(queue.approve("a1", "wrong"), { stale: true });
  equal(queue.get("a1")!.status, "pending");
  equal(queue.events().length, 1);
  const results = await Promise.all([
    Promise.resolve().then(() => queue.approve("a1", doc.candidateHash)),
    Promise.resolve().then(() => queue.approve("a1", doc.candidateHash)),
  ]);
  equal(results, [{ ok: true }, { ok: true }]);
  equal(queue.events().length, 2);
  equal(queue.pending(), []);
  equal(queue.reject("a1", doc.candidateHash), { conflict: true });
  equal(queue.expire("a1"), { conflict: true });
  equal(queue.approve("a1", "wrong"), { stale: true });
  equal(queue.approve("missing", doc.candidateHash), { conflict: true });
});

Deno.test("rejection and expiration are terminal, idempotent, and observable to audit mirror", async () => {
  const clock = new TestClock();
  const queue = new ApprovalQueue(clock);
  const audit = new AuditLog(clock);
  const rejected = await queue.create({
    _id: "a1",
    correlationId: "run_1",
    candidate: {},
    portfolioVersion: 0,
  });
  equal(queue.reject("a1", rejected.candidateHash), { ok: true });
  equal(queue.reject("a1", rejected.candidateHash), { ok: true });
  equal(queue.approve("a1", rejected.candidateHash), { conflict: true });
  const expiring = await queue.create({
    _id: "a2",
    correlationId: "run_2",
    candidate: {},
    portfolioVersion: 0,
    expiresAt: clock.time + 10,
  });
  equal(queue.expire("a2"), { conflict: true });
  clock.time += 10;
  equal(queue.approve("a2", expiring.candidateHash), { conflict: true });
  equal(queue.expire("a2"), { ok: true });
  equal(queue.get("a2")!.status, "expired");
  equal(queue.events().map((event) => event.kind), [
    "approval.created",
    "approval.rejected",
    "approval.created",
    "approval.expired",
  ]);
  for (const event of queue.events()) await audit.append(event);
  equal(audit.all().length, 4);
  assert((await audit.verifyChain()).ok);
  equal(queue.events(3).length, 1);
});

Deno.test("approval competing creates never overwrite; clock failure leaves status and events unchanged", async () => {
  const clock = new TestClock();
  const queue = new ApprovalQueue(clock);
  const request = {
    _id: "a1",
    correlationId: "run_1",
    candidate: {},
    portfolioVersion: 0,
  };
  const results = await Promise.allSettled([
    queue.create(request),
    queue.create(request),
  ]);
  equal(results.filter((r) => r.status === "fulfilled").length, 1);
  equal(queue.events().length, 1);
  const before = canonicalJSON({ docs: queue.all(), events: queue.events() });
  clock.time--;
  throws(
    () => queue.approve("a1", queue.get("a1")!.candidateHash),
    "backwards",
  );
  equal(canonicalJSON({ docs: queue.all(), events: queue.events() }), before);
});

Deno.test("cooldown checks either leg just inside, exactly at, and just outside 24h", async () => {
  const clock = new TestClock();
  const ctx = context(clock);
  const fill = await execute(decision(), ctx);
  const day = 24 * 60 * 60 * 1000;
  for (const ticker of ["MEGA", "ANCH"]) {
    clock.time = fill.ts;
    equal(ctx.fills.touchingWithin(ticker, day), [fill]);
    clock.time = fill.ts + day - 1;
    assert(ctx.fills.hasRecentFill(ticker, day));
    clock.time = fill.ts + day;
    assert(!ctx.fills.hasRecentFill(ticker, day));
    clock.time = fill.ts + day + 1;
    assert(!ctx.fills.hasRecentFill(ticker, day));
  }
  assert(!ctx.fills.hasRecentFill("STU", day));
  equal(ctx.fills.byCid("run_1"), [fill]);
  equal(ctx.fills.tail(0), []);
  equal(ctx.fills.tail(1), [fill]);
  clock.time = fill.ts;
  equal(ctx.fills.touchingWithin("MEGA", 0), []);
});

Deno.test("cooldown fails closed for clock regression and invalid windows", async () => {
  const clock = new TestClock();
  const ctx = context(clock);
  await execute(decision(), ctx);
  clock.time--;
  throws(() => ctx.fills.touchingWithin("MEGA", 100), "precedes");
  for (const value of [-1, NaN, Infinity, 0.5]) {
    throws(() => ctx.fills.touchingWithin("MEGA", value));
  }
  clock.time = NaN;
  throws(() => ctx.fills.touchingWithin("MEGA", 100), "clock");
});

Deno.test("fill ledger exposes no writer and detaches its read snapshots", async () => {
  const ctx = context();
  await execute(decision(), ctx);
  assert(!("append" in ctx.fills));
  const fills = ctx.fills.all();
  throws(() => Object.assign(fills[0].legs[0], { qty: 1000 }));
  equal(ctx.fills.all()[0].legs[0].qty, 10);
  equal(new FillLedger(new TestClock()).all(), []);
});

Deno.test("executor commits both legs and cash; replay exactly equals projection after every fill", async () => {
  const clock = new TestClock();
  const ctx = context(clock);
  for (let i = 0; i < 10; i++) {
    clock.time++;
    await execute(decision(`run_${i}`, i), ctx);
    equal(ctx.projection.current(), replayFills(genesis, ctx.fills.all()));
    assert(ctx.projection.verifyProjection());
    assert((await ctx.audit.verifyChain()).ok);
  }
  equal(ctx.projection.current(), {
    cash: 200,
    positions: [{ ticker: "ANCH", qty: 90 }],
    version: 10,
    asOfFillId: "fill_10",
  });
  equal(ctx.projection.rebuild(), ctx.projection.current());
});

Deno.test("projection verification detects tampering in cash, position, version and fill cursor", async () => {
  const ctx = context();
  await execute(decision(), ctx);
  for (
    const patch of [{ cash: 0 }, { positions: [] }, { version: 9 }, {
      asOfFillId: null,
    }]
  ) {
    assert(
      !verifyProjection(genesis, ctx.fills.all(), {
        ...ctx.projection.current(),
        ...patch,
      }),
    );
  }
  const bad = structuredClone(ctx.fills.all());
  Object.assign(bad[0], { cashDelta: 10000 });
  assert(!verifyProjection(genesis, bad, ctx.projection.current()));
});

Deno.test("projection replay refuses gaps, duplicate fills, reverse time, and invalid genesis", async () => {
  const clock = new TestClock();
  const ctx = context(clock);
  await execute(decision(), ctx);
  clock.time++;
  await execute(decision("run_2", 1), ctx);
  throws(() => replayFills(genesis, ctx.fills.all().slice(1)), "Out-of-order");
  const fills = structuredClone(ctx.fills.all());
  Object.assign(fills[1], { ts: fills[0].ts - 1 });
  throws(() => replayFills(genesis, fills), "Non-monotonic");
  Object.assign(fills[1], {
    ts: fills[0].ts,
    correlationId: fills[0].correlationId,
  });
  throws(() => replayFills(genesis, fills), "duplicate");
  throws(() => genesisProjection({ cash: NaN, positions: [] }));
  throws(() =>
    genesisProjection({
      cash: 0,
      positions: [{ ticker: "MEGA", qty: 1 }, { ticker: "MEGA", qty: 2 }],
    })
  );
});

Deno.test("authorization requires both gates and freezes the executable payload", () => {
  for (
    const gates of [{ l1Passed: false, l2Passed: true }, {
      l1Passed: true,
      l2Passed: false,
    }]
  ) {
    throws(() => authorizeDecision(input(), gates), "gates");
  }
  const original = input();
  const authorized = authorizeDecision(original, {
    l1Passed: true,
    l2Passed: true,
  });
  Object.assign(original.legs[0], { qty: 99 });
  equal(authorized.legs[0].qty, 10);
  throws(() => Object.assign(authorized.legs[0], { qty: 99 }));
  assert(isAuthorizedDecision(authorized));
  for (
    const forged of [
      null,
      input(),
      { ...authorized },
      Object.create(authorized),
      structuredClone(authorized),
    ]
  ) {
    assert(!isAuthorizedDecision(forged));
  }
});

// Compiled by deno test: plain decisions are forbidden by the public signature.
function typeBoundary(ctx: ExecutionContext): void {
  // @ts-expect-error Missing private AuthorizedDecision brand.
  void execute(input(), ctx);
}
void typeBoundary;

Deno.test("executor runtime guard rejects plain objects, copied brands, and forged context", async () => {
  const ctx = context();
  const before = bytes(ctx);
  const authorized = decision();
  for (
    const forged of [
      input(),
      { ...authorized },
      Object.create(authorized),
      structuredClone(authorized),
      null,
    ]
  ) {
    await rejects(
      () => execute(forged as AuthorizedDecision, ctx),
      "Unbranded",
    );
  }
  await rejects(() => execute(authorized, { ...ctx }), "Unknown");
  equal(bytes(ctx), before);
});

Deno.test("write-ahead authorization precedes fill in chain and revalidation sees current immutable state", async () => {
  let calls = 0;
  const ctx = context(new TestClock(), (d, state) => {
    calls++;
    equal(d.correlationId, "run_1");
    equal(state.portfolio.version, 0);
    assert(Object.isFrozen(state) && Object.isFrozen(state.portfolio));
    // Draft authorization is hashed, but no partial transaction is externally visible.
    equal(ctx.audit.all(), []);
    equal(ctx.fills.all(), []);
  });
  const fill = await execute(decision(), ctx);
  equal(calls, 1);
  equal(ctx.audit.all().map((event) => event.kind), [
    "decision.authorized",
    "fill.appended",
  ]);
  equal(ctx.audit.all()[1].prevHash, ctx.audit.all()[0].hash);
  equal(ctx.audit.all()[1].payload, fill);
  equal(ctx.audit.byCid(fill.correlationId).length, 2);
});

Deno.test("revalidation throw leaves an existing ledger, projection and audit byte-identical", async () => {
  let fail = false;
  const ctx = context(new TestClock(), () => {
    if (fail) throw new Error("fresh quote failed");
  });
  await execute(decision(), ctx);
  fail = true;
  const before = bytes(ctx);
  await rejects(() => execute(decision("run_2", 1), ctx), "fresh quote failed");
  equal(bytes(ctx), before);
  fail = false;
  await execute(decision("run_2", 1), ctx);
  equal(ctx.fills.all().length, 2);
  equal(ctx.audit.all().length, 4);
});

Deno.test("failure at either audit append aborts every write and releases the mutex", async () => {
  for (const failureAt of [1, 3]) {
    let calls = 0;
    let enabled = true;
    let revalidations = 0;
    const clock: Clock = {
      now: () => {
        calls++;
        if (enabled && calls === failureAt) {
          throw new Error("audit unavailable");
        }
        return 100;
      },
    };
    const ctx = context(clock, () => {
      revalidations++;
    });
    const before = bytes(ctx);
    await rejects(() => execute(decision(), ctx), "audit unavailable");
    equal(bytes(ctx), before);
    equal(revalidations, failureAt === 1 ? 0 : 1);
    enabled = false;
    await execute(decision(), ctx);
    equal(ctx.fills.all().length, 1);
  }
});

Deno.test("projection or cash failure rolls back authorization and both legs", async () => {
  for (
    const invalid of [
      {
        ...input(),
        legs: [
          { side: "sell", ticker: "MEGA", qty: 101, price: 10 },
          input().legs[1],
        ],
      },
      {
        ...input(),
        legs: [input().legs[0], {
          side: "buy",
          ticker: "ANCH",
          qty: 100,
          price: 10,
        }],
      },
    ] satisfies DecisionInput[]
  ) {
    const ctx = context();
    const before = bytes(ctx);
    const authorized = authorizeDecision(invalid, {
      l1Passed: true,
      l2Passed: true,
    });
    await rejects(() => execute(authorized, ctx));
    equal(bytes(ctx), before);
  }
});

Deno.test("stale versions, duplicate correlation ids and duplicate approvals cannot execute", async () => {
  const ctx = context();
  const authorized = authorizeDecision(
    { ...input(), approvalId: "approval_1" },
    { l1Passed: true, l2Passed: true },
  );
  await execute(authorized, ctx);
  const before = bytes(ctx);
  await rejects(() => execute(authorized, ctx), "Stale");
  await rejects(() => execute(decision("run_1", 1), ctx), "already");
  const duplicateApproval = authorizeDecision({
    ...input("run_2", 1),
    approvalId: "approval_1",
  }, { l1Passed: true, l2Passed: true });
  await rejects(() => execute(duplicateApproval, ctx), "already");
  equal(bytes(ctx), before);
});

Deno.test("mutex rejects concurrent and nested execution without deadlock or partial visibility", async () => {
  let release!: () => void;
  let entered!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const ready = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const ctx = context(new TestClock(), async () => {
    entered();
    await rejects(() => execute(decision("nested"), ctx), "active");
    await waiting;
  });
  const before = bytes(ctx);
  const first = execute(decision(), ctx);
  await ready;
  await rejects(() => execute(decision("concurrent"), ctx), "active");
  equal(bytes(ctx), before);
  release();
  await first;
  equal(ctx.fills.all().length, 1);
});

Deno.test("executor rejects runtime false revalidation and clocks moving backwards", async () => {
  const falseValidator = (() => false) as unknown as Revalidate;
  const ctx = context(new TestClock(), falseValidator);
  const before = bytes(ctx);
  await rejects(() => execute(decision(), ctx), "void");
  equal(bytes(ctx), before);
  const clock = new TestClock();
  const regressing = context(clock, () => {
    clock.time--;
  });
  const initial = bytes(regressing);
  await rejects(() => execute(decision(), regressing), "backwards");
  equal(bytes(regressing), initial);
});

Deno.test("one audit cannot attach multiple ledger writers", () => {
  const clock = new TestClock();
  const audit = new AuditLog(clock);
  createExecutionContext({ clock, audit, genesis, revalidate: () => {} });
  throws(
    () =>
      createExecutionContext({ clock, audit, genesis, revalidate: () => {} }),
    "already",
  );
});

Deno.test("unawaited or overlapping transaction appends cannot commit a partial draft", async () => {
  const log = new AuditLog(new TestClock());
  let unfinished!: Promise<unknown>;
  await rejects(() =>
    log.transaction((tx) => {
      unfinished = tx.append(auditInput);
    }), "Incomplete");
  await rejects(() => unfinished, "closed");
  equal(log.all(), []);
  await rejects(() =>
    log.transaction(async (tx) => {
      const first = tx.append(auditInput);
      await rejects(() => tx.append(auditInput), "Concurrent");
      await first;
    }), "failed");
  equal(log.all(), []);
  await log.append(auditInput);
  equal(log.all()[0].seq, 1);
});

Deno.test("audit clock regression at final append rolls back the whole execution", async () => {
  for (const times of [[100, 110, 99], [100, 110, 105]]) {
    const ctx = context({ now: () => times.shift()! });
    const before = bytes(ctx);
    await rejects(() => execute(decision(), ctx), "clock");
    equal(bytes(ctx), before);
  }
});

Deno.test("non-finite, underflowing or misordered fill legs cannot be authorized", () => {
  for (
    const patch of [
      { qty: 0 },
      { qty: -1 },
      { qty: NaN },
      { price: Infinity },
      { qty: Number.MIN_VALUE, price: Number.MIN_VALUE },
      { qty: Number.MAX_VALUE, price: 2 },
    ]
  ) {
    const malformed: DecisionInput = {
      ...input(),
      legs: [{ ...input().legs[0], ...patch }, input().legs[1]],
    };
    throws(() =>
      authorizeDecision(malformed, { l1Passed: true, l2Passed: true })
    );
  }
  throws(() =>
    authorizeDecision(
      { ...input(), legs: [input().legs[1], input().legs[0]] },
      { l1Passed: true, l2Passed: true },
    )
  );
  throws(() =>
    authorizeDecision({
      ...input(),
      legs: [input().legs[0], { ...input().legs[1], ticker: "MEGA" }],
    }, { l1Passed: true, l2Passed: true })
  );
});
