/** Contract tests for the live sponsor adapters (§13.6).
 *
 * Zero network: every HTTP adapter gets an injected fetch-like fn; the Mongo
 * venue gets a mocked client via the injectable clientFactory. Each test pins
 * the wire contract (URL, method, headers, body), the port mapping, every
 * PortError kind (timeout via an aborting fetch, transport, http_status with
 * the status in detail, malformed) and asserts no API key ever leaks into an
 * error — the secrets boundary (§13.7).
 */
import { makeYoucom } from "../src/adapters/youcom.ts";
import { makeOpenai } from "../src/adapters/openai.ts";
import { makeCognee } from "../src/adapters/cognee.ts";
import { makeStooq } from "../src/adapters/stooq.ts";
import {
  makeMongoAudit,
  type MongoClientFactory,
  type MongoCollectionLike,
  type MongoCursorLike,
  type MongoDatabaseLike,
  type MongoDoc,
  type MongoFilter,
  type MongoFindOptions,
} from "../src/adapters/mongodb.ts";
import { makeLiveSet } from "../src/services/live.ts";
import { configFromEnv } from "../src/config.ts";
import { canonicalUrl } from "../src/core/canonical.ts";
import { sha256, verifyChain } from "../src/store/audit.ts";
import { fromPortEvent } from "../src/services/audit-port.ts";
import type { Clock, FixedClock } from "../src/services/ports.ts";

function assert(ok: unknown, message = "assertion failed"): asserts ok {
  if (!ok) throw new Error(message);
}
/** Narrow a PortResult to its value or fail the test. */
function expectOk<T>(result: { ok: boolean; value?: T; error?: unknown }): T {
  assert(result.ok, `expected ok, got ${JSON.stringify(result.error ?? result)}`);
  return (result as { value: T }).value;
}

// ── fetch stubbing ──────────────────────────────────────────────────────────

interface Recorded {
  readonly url: string;
  readonly init?: RequestInit;
}
type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

function stubFetch(responder: (call: Recorded) => Response): { fetch: FetchLike; calls: Recorded[] } {
  const calls: Recorded[] = [];
  return {
    calls,
    fetch: (url, init) => {
      calls.push({ url, init });
      return Promise.resolve(responder({ url, init }));
    },
  };
}
const json = (status: number, body: unknown): Response =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

/** A fetch that never resolves but rejects with TimeoutError once aborted. */
const abortingFetch: FetchLike = (_url, init) =>
  new Promise<Response>((_, reject) => {
    init?.signal?.addEventListener("abort", () =>
      reject(new DOMException("The operation was aborted due to timeout", "TimeoutError")), { once: true });
  });

const transportFetch: FetchLike = () => Promise.reject(new TypeError("fetch failed"));

function errorOf<T>(result: { ok: boolean; error?: unknown }): { kind: string; detail: string } {
  assert(!result.ok, "expected a PortError");
  const error = result.error as { kind: string; detail: string };
  return { kind: error.kind, detail: error.detail };
}

const noKeyLeak = (value: unknown, keys: readonly string[]) => {
  for (const key of keys) {
    assert(!JSON.stringify(value).includes(key), `key leaked: ${key}`);
  }
};

// ── You.com (search) ────────────────────────────────────────────────────────

Deno.test("youcom: POST {base}/v1/search with X-API-Key and {query,num_results}", async () => {
  const { fetch, calls } = stubFetch(() => json(200, { results: [] }));
  const port = makeYoucom({ apiKey: "sk-you-test", base: "https://you.test/", timeoutMs: 25 }, fetch);
  const result = await port.search({ query: "MEGA guidance", tickers: ["MEGA"], maxResults: 10, asOf: "2026-12-04T00:00:00Z" });
  assert(result.ok);
  const call = calls[0];
  assert(call.url === "https://you.test/v1/search", `unexpected URL ${call.url}`);
  assert(call.init?.method === "POST");
  const headers = call.init?.headers as Record<string, string>;
  assert(headers["X-API-Key"] === "sk-you-test");
  const body = JSON.parse(String(call.init?.body));
  assert(body.query === "MEGA guidance" && body.num_results === 10);
});

Deno.test("youcom: maps results to SearchHits (publisher host sans www, date field, yc_ id, 2 chunks)", async () => {
  const { fetch } = stubFetch(() => json(200, { results: [
    {
      title: "MEGA cuts guidance",
      url: "https://news.example.com/mega?utm_source=x",
      description: "alpha ".repeat(30).trim(),
      content: "bravo ".repeat(30).trim(),
      date: "2026-12-04",
    },
    { title: "Short note", url: "https://www.wire.example.com/n", description: "tiny description" },
  ] }));
  const port = makeYoucom({ apiKey: "k", timeoutMs: 25 }, fetch);
  const result = await port.search({ query: "q", tickers: ["MEGA"], maxResults: 10, asOf: "2026-12-04T00:00:00Z" });
  assert(result.ok);
  const [first, second] = result.value;
  assert(first.url === "https://news.example.com/mega?utm_source=x"); // verbatim; L1 canonicalizes both sides
  assert(first.publisher === "news.example.com");
  assert(second.publisher === "wire.example.com");
  assert(first.publishedAt === "2026-12-04");
  assert(first.id === `yc_${await sha256(canonicalUrl(first.url))}`);
  assert(first.snippets.length === 2, "description+content are two verbatim chunks");
  assert(JSON.stringify(first.snippets).includes("alpha") && JSON.stringify(first.snippets).includes("bravo"));
  assert(second.snippets.length === 1 && second.snippets[0] === "tiny description");
});

Deno.test("youcom: null publishedAt when no date field; maxResults truncation; empty results ok([])", async () => {
  const { fetch } = stubFetch(() => json(200, { results: [
    { title: "No date", url: "https://news.example.com/x", description: "d" },
    { title: "x2", url: "https://news.example.com/y", description: "d" },
  ] }));
  const port = makeYoucom({ apiKey: "k", timeoutMs: 25 }, fetch);
  const result = await port.search({ query: "q", tickers: [], maxResults: 1, asOf: "2026-12-04T00:00:00Z" });
  assert(result.ok);
  assert(result.value.length === 1);
  assert(result.value[0].publishedAt === null);
  const empty = await makeYoucom({ apiKey: "k", timeoutMs: 25 }, fetch).search({ query: "q", tickers: [], maxResults: 5, asOf: "x" });
  assert(empty.ok);
});

Deno.test("youcom: every error kind is typed and sanitized (no key in output)", async () => {
  const key = "sk-you-secret-value";
  const base = { apiKey: key, timeoutMs: 25 };

  const http = errorOf(await makeYoucom({ ...base }, stubFetch(() => json(429, { error: "rate" })).fetch)
    .search({ query: "q", tickers: [], maxResults: 1, asOf: "x" }));
  assert(http.kind === "http_status" && http.detail.includes("429"), JSON.stringify(http));

  const malformed = errorOf(await makeYoucom({ ...base }, stubFetch(() => json(200, { hits: [] })).fetch)
    .search({ query: "q", tickers: [], maxResults: 1, asOf: "x" })); // wrong response field
  assert(malformed.kind === "malformed");

  const missingUrl = errorOf(await makeYoucom({ ...base }, stubFetch(() => json(200, { results: [{ title: "t" }] })).fetch)
    .search({ query: "q", tickers: [], maxResults: 1, asOf: "x" }));
  assert(missingUrl.kind === "malformed");

  const badJson = errorOf(await makeYoucom({ ...base }, stubFetch(() => json(200, "<html>not json</html>")).fetch)
    .search({ query: "q", tickers: [], maxResults: 1, asOf: "x" }));
  assert(badJson.kind === "malformed");

  const timeout = errorOf(await makeYoucom({ ...base }, abortingFetch).search({ query: "q", tickers: [], maxResults: 1, asOf: "x" }));
  assert(timeout.kind === "timeout", JSON.stringify(timeout));

  const transport = errorOf(await makeYoucom({ ...base }, transportFetch).search({ query: "q", tickers: [], maxResults: 1, asOf: "x" }));
  assert(transport.kind === "transport");

  noKeyLeak({ http, malformed, missingUrl, badJson, timeout, transport }, [key]);
});

// ── OpenAI (llm) ────────────────────────────────────────────────────────────

Deno.test("openai: POST chat/completions with Bearer key, temperature 0, json_object response_format", async () => {
  const { fetch, calls } = stubFetch(() => json(200, {
    choices: [{ message: { content: '{"action":"no_action"}' }, finish_reason: "stop" }],
    model: "gpt-4o-mini",
  }));
  const port = makeOpenai({ apiKey: "sk-open-test", base: "https://oai.test/v1", model: "gpt-4o-mini", timeoutMs: 25 }, fetch);
  const result = await port.complete({
    messages: [{ role: "system", content: "sys" }, { role: "user", content: "u" }],
    format: "json_object",
  });
  assert(result.ok);
  const call = calls[0];
  assert(call.url === "https://oai.test/v1/chat/completions");
  assert(call.init?.method === "POST");
  const headers = call.init?.headers as Record<string, string>;
  assert(headers.Authorization === "Bearer sk-open-test");
  const body = JSON.parse(String(call.init?.body));
  assert(body.model === "gpt-4o-mini");
  assert(body.temperature === 0);
  assert(body.response_format.type === "json_object");
  assert(body.messages.length === 2);
  assert(result.value.finish === "stop" && result.value.model === "gpt-4o-mini");
  assert(result.value.text === '{"action":"no_action"}'); // raw; the validator parses, never the adapter
});

Deno.test("openai: finish_reason != stop maps to malformed; missing content/choices malformed", async () => {
  const respond = (body: unknown) => json(200, body);
  const portWith = (fetch: FetchLike) => makeOpenai({ apiKey: "k", model: "gpt-4o-mini", timeoutMs: 25 }, fetch);
  const length = errorOf(await portWith(stubFetch(() =>
    respond({ choices: [{ message: { content: "{}" }, finish_reason: "length" }] })).fetch)
    .complete({ messages: [], format: "json_object" }));
  assert(length.kind === "malformed" && length.detail.includes("length"));
  const refusal = errorOf(await portWith(stubFetch(() =>
    respond({ choices: [{ message: { content: "{}" }, finish_reason: "refusal" }] })).fetch)
    .complete({ messages: [], format: "json_object" }));
  assert(refusal.kind === "malformed" && refusal.detail.includes("refusal"));
  const noContent = errorOf(await portWith(stubFetch(() =>
    respond({ choices: [{ message: {}, finish_reason: "stop" }] })).fetch)
    .complete({ messages: [], format: "json_object" }));
  assert(noContent.kind === "malformed");
  const noChoices = errorOf(await portWith(stubFetch(() => respond({ choices: [] })).fetch)
    .complete({ messages: [], format: "json_object" }));
  assert(noChoices.kind === "malformed");
});

Deno.test("openai: http_status / timeout / transport, key never in errors", async () => {
  const key = "sk-open-secret-value";
  const cfg = { apiKey: key, model: "gpt-4o-mini", timeoutMs: 25 };
  const status = errorOf(await makeOpenai({ ...cfg }, stubFetch(() => json(500, { error: { message: key } })).fetch)
    .complete({ messages: [], format: "json_object" }));
  assert(status.kind === "http_status" && status.detail.includes("500"));
  assert(!status.detail.includes(key), "vendor error body must be sanitized out");
  const timeout = errorOf(await makeOpenai(cfg, abortingFetch).complete({ messages: [], format: "json_object" }));
  assert(timeout.kind === "timeout");
  const transport = errorOf(await makeOpenai(cfg, transportFetch).complete({ messages: [], format: "json_object" }));
  assert(transport.kind === "transport");
  noKeyLeak([status, timeout, transport], [key]);
});

// ── Stooq (market) ──────────────────────────────────────────────────────────

const LIGHT_CSV = "Symbol,Date,Time,Open,High,Low,Close,Volume\nMEGA,2026-12-04,22:00:00,10,10.5,9.9,10.4,1234\n";
const HISTORY_CSV = (rows: readonly string[]): string =>
  "Date,Open,High,Low,Close,Volume\n" + rows.join("\n") + "\n";

Deno.test("stooq: light quote + daily history for the prior session close", async () => {
  const { fetch, calls } = stubFetch((call) =>
    call.url.includes("/q/l/")
      ? new Response(LIGHT_CSV, { status: 200 })
      : new Response(
        HISTORY_CSV(["2026-12-03,,,,10.0,", "2026-12-04,,,,10.4,"]),
        { status: 200 },
      ));
  const port = makeStooq({ base: "https://stooq.test", timeoutMs: 25 }, fetch);
  const result = await port.quotes({ tickers: ["MEGA"], asOf: "2026-12-04T00:00:00Z" });
  assert(result.ok);
  const quote = result.value[0];
  assert(quote.ticker === "MEGA" && quote.last === 10.4 && quote.prevClose === 10.0);
  assert(quote.asOf === "2026-12-04T00:00:00.000Z");
  assert(calls[0].url === "https://stooq.test/q/l/?s=mega.us&f=sd2t2ohlcv&h&e=csv", calls[0].url);
  assert(calls[1].url.startsWith("https://stooq.test/q/d/l/?s=mega.us&d1="));
  assert(calls[1].url.includes("d2=20261204") && calls[1].url.includes("i=d"));
  // collect.ts would derive dayReturn 10.4/10.0-1 = 4%: inside the boundary, but the
  // adapter did NOT pre-filter — the honest pass-through test follows with +30%.
});

const RALLY_CSV = "Symbol,Date,Time,Open,High,Low,Close,Volume\nMEGA,2026-12-04,22:00:00,5.2,6.6,5.1,6.5,999\n";
Deno.test("stooq: pass-through honesty — a +30% dayReturn reaches the port unfiltered", async () => {
  const { fetch } = stubFetch((call) =>
    call.url.includes("/q/l/")
      ? new Response(RALLY_CSV, { status: 200 })
      : new Response(HISTORY_CSV(["2026-12-01,,,,5.0,", "2026-12-04,,,,6.5,"]), { status: 200 }));
  const port = makeStooq({ base: "https://stooq.test", timeoutMs: 25 }, fetch);
  const result = await port.quotes({ tickers: ["MEGA"], asOf: "x" });
  assert(result.ok);
  assert(result.value[0].last === 6.5 && result.value[0].prevClose === 5.0); // 30% — collect rejects, not the adapter
});

Deno.test("stooq: unavailable prevClose degrades honestly to dayReturn 0 with a note", async () => {
  const { fetch } = stubFetch((call) =>
    call.url.includes("/q/l/")
      ? new Response(LIGHT_CSV, { status: 200 })
      : new Response(HISTORY_CSV(["2026-12-04,,,,10.4,"]), { status: 200 })); // single session
  const port = makeStooq({ base: "https://stooq.test", timeoutMs: 25 }, fetch);
  const result = await port.quotes({ tickers: ["MEGA"], asOf: "x" });
  assert(result.ok);
  const quote = result.value[0] as { prevClose: number; note?: string };
  assert(quote.prevClose === 10.4);
  assert(typeof quote.note === "string" && quote.note.includes("prevClose unavailable"));
});

Deno.test("stooq: error kinds (http_status, no-data malformed, bad columns, timeout, transport)", async () => {
  const base = { base: "https://stooq.test", timeoutMs: 25 };
  const http = errorOf(await makeStooq(base, stubFetch((call) =>
    call.url.includes("/q/l/") ? json(500, "boom") : json(200, "")) .fetch)
    .quotes({ tickers: ["MEGA"], asOf: "x" }));
  assert(http.kind === "http_status" && http.detail.includes("500"));
  const noData = errorOf(await makeStooq(base, stubFetch((call) =>
    call.url.includes("/q/l/") ? new Response("No data", { status: 200 }) : new Response("", { status: 200 })).fetch)
    .quotes({ tickers: ["ZZZZ"], asOf: "x" }));
  assert(noData.kind === "malformed"); // sanitized: the body text is never echoed
  const columns = errorOf(await makeStooq(base, stubFetch((call) =>
    call.url.includes("/q/l/")
      ? new Response("Unexpected,Nope\n1,2", { status: 200 })
      : new Response("", { status: 200 })).fetch)
    .quotes({ tickers: ["MEGA"], asOf: "x" }));
  assert(columns.kind === "malformed");
  const timeout = errorOf(await makeStooq(base, abortingFetch).quotes({ tickers: ["MEGA"], asOf: "x" }));
  assert(timeout.kind === "timeout");
  const transport = errorOf(await makeStooq(base, transportFetch).quotes({ tickers: ["MEGA"], asOf: "x" }));
  assert(transport.kind === "transport");
});

// ── MongoDB (audit venue) — mocked client factory ───────────────────────────

function mockMongo(): { factory: MongoClientFactory; db: () => MockDb } {
  const database = new MockDb();
  return {
    db: () => database,
    factory: () => Promise.resolve({
      connect: () => Promise.resolve(),
      close: () => Promise.resolve(),
      db: () => database,
    }),
  };
}

class MockDb implements MongoDatabaseLike {
  readonly collections = new Map<string, MockCollection>();
  collection(name: string): MockCollection {
    let c = this.collections.get(name);
    if (!c) { c = new MockCollection(); this.collections.set(name, c); }
    return c;
  }
  command(_command: MongoFilter): Promise<MongoDoc> { return Promise.resolve({ ok: 1 }); }
}

class MockCollection implements MongoCollectionLike {
  readonly docs: MongoDoc[] = [];
  #dupNext = 0;
  /** Queue N synthetic 11000 duplicate-key failures for the next inserts. */
  failInsertDuplicates(times: number): void { this.#dupNext = times; }
  findOne(filter: MongoFilter): Promise<MongoDoc | null> {
    return Promise.resolve(this.docs.find(matcher(filter)) ?? null);
  }
  find(filter: MongoFilter, options?: MongoFindOptions): MongoCursorLike {
    let out = this.docs.filter(matcher(filter));
    if (options?.sort) {
      const fields = Object.entries(options.sort);
      out = [...out].sort((a, b) => {
        for (const [key, direction] of fields) {
          const av = a[key] as number, bv = b[key] as number;
          if (av === bv) continue;
          return (av < bv ? -1 : 1) * (direction === 1 ? 1 : -1);
        }
        return 0;
      });
    }
    if (options?.limit !== undefined) out = out.slice(0, options.limit);
    return { toArray: () => Promise.resolve(out) };
  }
  insertOne(doc: MongoDoc): Promise<unknown> {
    if (this.#dupNext > 0) {
      this.#dupNext -= 1;
      throw duplicateKeyError();
    }
    if (this.docs.some((d) => d._id === doc._id)) throw duplicateKeyError();
    this.docs.push({ ...doc });
    return Promise.resolve({ acknowledged: true });
  }
  findOneAndUpdate(
    filter: MongoFilter,
    update: { readonly $set?: MongoFilter; readonly $setOnInsert?: MongoFilter },
    options?: { returnDocument?: "before" | "after"; upsert?: boolean },
  ): Promise<MongoDoc | null> {
    const index = this.docs.findIndex(matcher(filter));
    // (non-async: throws surface synchronously, returns wrap in Promise)
    if (index === -1) {
      if (!options?.upsert) return Promise.resolve(null);
      const inserted = { ...filter, ...(update.$set ?? {}) };
      this.docs.push(inserted);
      return Promise.resolve(options?.returnDocument === "after" ? inserted : null);
    }
    const before = { ...this.docs[index] };
    const after = { ...before, ...(update.$set ?? {}) };
    this.docs[index] = after;
    return Promise.resolve(options?.returnDocument === "after" ? after : before);
  }
}

function matcher(filter: MongoFilter): (doc: MongoDoc) => boolean {
  const entries = Object.entries(filter);
  return (doc) => entries.every(([key, value]) => doc[key] === value);
}

function duplicateKeyError(): Error {
  const error = new Error("E11000 duplicate key");
  (error as { code?: number }).code = 11000;
  return error;
}

const legs = Object.freeze([
  { side: "sell" as const, ticker: "MEGA", qty: 31, price: 164 },
  { side: "buy" as const, ticker: "SGOV", qty: 50, price: 100 },
]);

function seedFill(correlationId = "run_1_1"): Omit<import("../src/services/ports.ts").FillRecord, "seq" | "ts"> {
  return {
    kind: "seed",
    correlationId,
    legs,
    cashDelta: 31 * 164 - 50 * 100,
  };
}

Deno.test("mongodb: boot verifies empty chain; events append + scan round-trip through verifyChain", async () => {
  const { factory, db } = mockMongo();
  let t = 1_760_000_000_000;
  const clock: FixedClock = { now: () => t, advance: (ms) => { t += ms; } };
  const audit = await makeMongoAudit({ uri: "mongodb://mock", db: "alphafuse", clock, timeoutMs: 25 }, { clientFactory: factory });

  const first = await audit.events.append({ kind: "run.started", correlationId: "run_1_1", payload: { n: 1 } });
  await clock.advance(15);
  const second = await audit.events.append({ kind: "run.finished", correlationId: "run_1_1", payload: { code: "NO_ACTION" } });
  assert(first.ok && second.ok);
  assert(first.value.seq === 1 && second.value.seq === 2);
  assert(second.value.prevHash === first.value.hash, "chain continues on the venue");

  const scan = await audit.events.scan();
  assert(scan.ok && scan.value.length === 2);
  const chain = await verifyChain(scan.value.map(fromPortEvent));
  assert(chain.ok && chain.count === 2, JSON.stringify(chain));
  assert(expectOk(await audit.events.byCorrelation("run_1_1")).length === 2);
  assert(db().collection("events").docs.length === 2);
});

Deno.test("mongodb: hash chain continues across a restart (boot loads the head)", async () => {
  const { factory, db } = mockMongo();
  const clock: Clock = { now: () => 1_760_000_000_000 };
  const first = await makeMongoAudit({ uri: "mongodb://mock", db: "alphafuse", clock, timeoutMs: 25 }, { clientFactory: factory });
  const a = await first.events.append({ kind: "run.started", correlationId: "r1", payload: {} });
  assert(a.ok);

  const second = await makeMongoAudit({ uri: "mongodb://mock", db: "alphafuse", clock, timeoutMs: 25 }, { clientFactory: factory });
  const b = await second.events.append({ kind: "run.started", correlationId: "r2", payload: {} });
  assert(b.ok);
  assert(b.value.seq === 2 && b.value.prevHash === a.value.hash, "boot loaded the last hash");

  const chain = await verifyChain(expectOk(await second.events.scan()).map(fromPortEvent));
  assert(chain.ok && chain.count === 2);
  assert(db().collection("events").docs.length === 2);
});

Deno.test("mongodb: broken stored chain boot-fails (fail-closed venue)", async () => {
  const { factory, db } = mockMongo();
  const clock: Clock = { now: () => 1_760_000_000_000 };
  const first = await makeMongoAudit({ uri: "mongodb://mock", db: "alphafuse", clock, timeoutMs: 25 }, { clientFactory: factory });
  await first.events.append({ kind: "run.started", correlationId: "r1", payload: {} });
  const docs = db().collection("events").docs;
  docs[0] = { ...docs[0], hash: "f".repeat(64) }; // tampered payload
  let message = "";
  try {
    await makeMongoAudit({ uri: "mongodb://mock", db: "alphafuse", clock, timeoutMs: 25 }, { clientFactory: factory });
  } catch (e) {
    message = String(e);
  }
  assert(message.includes("audit chain verification failed"), message);
});

Deno.test("mongodb: fills — seed then trade CAS on projection version; misses leave no trace", async () => {
  const { factory } = mockMongo();
  const clock: Clock = { now: () => 1_760_000_000_000 };
  const audit = await makeMongoAudit({ uri: "mongodb://mock", db: "alphafuse", clock, timeoutMs: 25 }, { clientFactory: factory });

  const seed = await audit.fills.append(
    seedFill(),
    { cash: 10_000, positions: [{ ticker: "MEGA", qty: 269, avgPrice: 170 }, { ticker: "STU", qty: 50, avgPrice: 40 }] },
    0,
  );
  assert(seed.ok && seed.value.applied && seed.value.doc.seq === 1);
  assert(expectOk(await audit.fills.projection()).version === 0);
  assert(expectOk(await audit.fills.projection()).asOfFillSeq === 1);

  const trade = await audit.fills.append(
    { kind: "trade", correlationId: "run_2_1", approvalId: "apr_run_2_1", legs, cashDelta: 31 * 164 - 50 * 100 },
    { cash: 10_084, positions: [{ ticker: "MEGA", qty: 238, avgPrice: 170 }, { ticker: "STU", qty: 50, avgPrice: 40 }] },
    0,
  );
  assert(trade.ok && trade.value.applied && trade.value.doc.seq === 2);
  const after = expectOk(await audit.fills.projection());
  assert(after.version === 1 && after.asOfFillSeq === 2 && after.cash === 10_084);
  assert(expectOk(await audit.fills.list()).length === 2);

  // Stale version → domain CAS miss, ledger untouched.
  const stale = await audit.fills.append(
    { kind: "trade", correlationId: "run_3_1", legs, cashDelta: 31 * 164 - 50 * 100 },
    { cash: 9_999, positions: [{ ticker: "MEGA", qty: 200, avgPrice: 170 }] },
    0,
  );
  assert(stale.ok && !stale.value.applied && stale.value.reason === "version_conflict");
  assert(expectOk(await audit.fills.projection()).version === 1, "no trace");
  assert(expectOk(await audit.fills.list()).length === 2);

  // A trade before any seed is refused.
  const freshFactory = mockMongo();
  const fresh = await makeMongoAudit({ uri: "mongodb://mock", db: "alphafuse", clock, timeoutMs: 25 }, { clientFactory: freshFactory.factory });
  const noProjection = (await fresh.fills.projection()).ok!;
  assert(noProjection === false);
  const unseeded = await fresh.fills.append(
    { kind: "trade", correlationId: "r", legs, cashDelta: 84 },
    { cash: 1, positions: [] },
    0,
  );
  assert(unseeded.ok && !unseeded.value.applied);
});

Deno.test("mongodb: approvals lifecycle — create, hash CAS, status conflicts, restart sweep (C9)", async () => {
  const { factory, db } = mockMongo();
  const clock: Clock = { now: () => 1_760_000_000_000 };
  const audit = await makeMongoAudit({ uri: "mongodb://mock", db: "alphafuse", clock, timeoutMs: 25 }, { clientFactory: factory });
  const candidate = { ticker: "MEGA", qty: 31 };

  const create = await audit.approvals.create({
    id: "apr_r1", correlationId: "r1", candidate, candidateHash: "hash-r1", portfolioVersion: 0,
  });
  assert(create.ok && create.value.status === "pending" && create.value.decidedAt === undefined);
  assert(expectOk(await audit.approvals.listPending()).map((p) => p.id).includes("apr_r1"));

  const wrongHash = await audit.approvals.transition("apr_r1", "approved", { candidateHash: "bogus" });
  assert(wrongHash.ok && !wrongHash.value!.applied && wrongHash.value!.reason === "hash_mismatch");

  const unknown = await audit.approvals.transition("apr_x", "approved", { candidateHash: "h" });
  assert(unknown.ok && !unknown.value!.applied && unknown.value!.reason === "not_found");

  const approved = await audit.approvals.transition("apr_r1", "approved", { candidateHash: "hash-r1" });
  assert(approved.ok && approved.value!.applied && approved.value!.doc.status === "approved");
  assert(approved.value!.doc.decidedAt !== undefined && approved.value!.doc.closeReason === "human");
  const twice = await audit.approvals.transition("apr_r1", "rejected", { candidateHash: "hash-r1" });
  assert(twice.ok && !twice.value!.applied && twice.value!.reason === "status_conflict");

  const recreated = await audit.approvals.create({
    id: "apr_r1", correlationId: "r1", candidate, candidateHash: "hash-r1", portfolioVersion: 0,
  });
  assert(!recreated.ok && recreated.error!.kind === "transport", "duplicate approval → transport → FUSE_FAULT");

  await audit.approvals.create({ id: "apr_r2", correlationId: "r2", candidate, candidateHash: "hash-r2", portfolioVersion: 1 });
  // a human transition without a hash echo is refused (twin parity)
  const noHash = await audit.approvals.transition("apr_r2", "approved", { reason: "restart" });
  assert(!noHash.ok, "human transitions must echo the hash");

  // C9 restart sweep: next boot expires every pending with reason=restart under a boot cid.
  await audit.approvals.create({ id: "apr_r3", correlationId: "r3", candidate, candidateHash: "hash-r3", portfolioVersion: 2 });
  const again = await makeMongoAudit({ uri: "mongodb://mock", db: "alphafuse", clock, timeoutMs: 25 }, { clientFactory: factory });
  assert(expectOk(await again.approvals.listPending()).length === 0);
  const expired = expectOk(await again.approvals.get("apr_r3"));
  assert(expired && expired.status === "expired" && expired.closeReason === "restart");
  const events = expectOk(await again.events.scan());
  const sweep = events.filter((e) => e.correlationId.startsWith("boot_"));
  assert(sweep.length >= 1 && sweep.every((e) => e.kind === "approval.expired"));
  const chain = await verifyChain(events.map(fromPortEvent));
  assert(chain.ok, "the sweep event extends the chain validly");
  assert(db().collection("meta").docs.some((d) => d._id === "boot"), "boot marker in meta");
});

Deno.test("mongodb: dead venue — duplicate inserts leave no trace (C5), transient duplicate retries", async () => {
  const { factory, db } = mockMongo();
  const clock: Clock = { now: () => 1_760_000_000_000 };
  const audit = await makeMongoAudit({ uri: "mongodb://mock", db: "alphafuse", clock, timeoutMs: 25 }, { clientFactory: factory });

  // Sticky duplicate failures → append fails, chain untouched (zero run.finished semantics upstream).
  // An empty chain has no head to re-read, so the append makes exactly one insert attempt.
  db().collection("events").failInsertDuplicates(1);
  const dead = await audit.events.append({ kind: "run.started", correlationId: "rD", payload: {} });
  assert(!dead.ok && dead.error!.kind === "transport" && dead.error!.detail.startsWith("duplicate key"));
  assert(db().collection("events").docs.length === 0, "failure leaves no trace");

  // One transient duplicate against a non-empty chain: the head is re-read and the append still lands.
  const first = await audit.events.append({ kind: "run.started", correlationId: "r1", payload: {} });
  assert(first.ok && first.value!.seq === 1);
  db().collection("events").failInsertDuplicates(1);
  const late = await audit.events.append({ kind: "run.started", correlationId: "rT", payload: {} });
  assert(late.ok && late.value!.seq === 2 && late.value!.prevHash === first.value!.hash);
  assert((await verifyChain(expectOk(await audit.events.scan()).map(fromPortEvent))).ok);

  // Trade insert failure restores the projection the CAS claimed.
  const seed = await audit.fills.append(
    seedFill("rS"),
    { cash: 10_000, positions: [{ ticker: "MEGA", qty: 269, avgPrice: 170 }] },
    0,
  );
  assert(seed.ok && seed.value.applied);
  db().collection("fills").failInsertDuplicates(1);
  const failedTrade = await audit.fills.append(
    { kind: "trade", correlationId: "rF", legs, cashDelta: 31 * 164 - 50 * 100 },
    { cash: 10_084, positions: [{ ticker: "MEGA", qty: 238, avgPrice: 170 }] },
    0,
  );
  assert(!failedTrade.ok && failedTrade.error!.kind === "transport");
  const restored = expectOk(await audit.fills.projection());
  assert(restored.version === 0, "projection restored — no trace");
  assert(expectOk(await audit.fills.list()).length === 1);
});

Deno.test("mongodb: malformed inputs (invalid payload JSON, missing identity) and mongo timeout kind", async () => {
  const { factory, db } = mockMongo();
  const clock: Clock = { now: () => 1_760_000_000_000 };
  const audit = await makeMongoAudit({ uri: "mongodb://mock", db: "alphafuse", clock, timeoutMs: 25 }, { clientFactory: factory });
  const cyclic: Record<string, unknown> = {};
  cyclic.self = cyclic;
  const badPayload = await audit.events.append({ kind: "x", correlationId: "cid", payload: cyclic });
  assert(badPayload.ok === false && badPayload.error!.kind === "malformed");
  const missingKind = await audit.events.append({ kind: "", correlationId: "cid", payload: {} });
  assert(missingKind.ok === false && missingKind.error!.kind === "malformed");
  assert(db().collection("events").docs.length === 0);

  // Driver timeout class → PortError kind "timeout".
  const timingOut = await makeMongoAudit({ uri: "mongodb://mock", db: "alphafuse", clock, timeoutMs: 25 }, {
    clientFactory: async (config) => {
      const inner = await factory(config);
      const timeoutError = () => {
        const error = new Error("MongoNetworkTimeoutError");
        error.name = "MongoNetworkTimeoutError";
        return error;
      };
      return {
        connect: inner.connect,
        close: inner.close,
        db: (name?: string) => {
          const real = inner.db(name);
          return {
            command: real.command,
            collection: (col: string) => {
              const source = real.collection(col);
              return col === "meta"
                ? ({
                  find: (f: MongoFilter, o?: MongoFindOptions) => source.find(f, o),
                  insertOne: (d: MongoDoc) => source.insertOne(d),
                  findOneAndUpdate: (
                    f: MongoFilter,
                    u: { readonly $set?: MongoFilter },
                    o?: { returnDocument?: "before" | "after"; upsert?: boolean },
                  ) => source.findOneAndUpdate(f, u, o),
                  findOne: () => {
                    throw timeoutError();
                  },
                } satisfies MongoCollectionLike)
                : source;
            },
          };
        },
      };
    },
  });
  const timeout = (await timingOut.fills.projection()) as { ok: boolean; error?: { kind: string } };
  assert(!timeout.ok && timeout.error!.kind === "timeout", `expected timeout, got ${JSON.stringify(timeout)}`);
});

// ── Cognee (memory, ambient) ────────────────────────────────────────────────

Deno.test("cognee: remember POSTs {text} to /v1/remember; recall POSTs {query} to /v1/search", async () => {
  const { fetch, calls } = stubFetch((call) =>
    call.url.endsWith("/v1/search")
      ? json(200, [
        { text: "Lesson: MEGA gap-down confirmed", id: "n1", createdAt: "2026-12-04" },
        { text: "Macro lesson, no tickers" },
      ])
      : json(200, { remembered: true }));
  const port = makeCognee({ base: "http://cognee.test", timeoutMs: 25 }, fetch);
  const remembered = await port.remember({ correlationId: "r1", text: "Lesson text", tickers: ["MEGA"] });
  assert(remembered.ok && remembered.value === undefined);
  const rememberCall = calls[0];
  assert(rememberCall.url === "http://cognee.test/v1/remember");
  assert(JSON.parse(String(rememberCall.init?.body)).text === "Lesson text");
  assert(!((rememberCall.init?.headers as Record<string, string>).Authorization),
    "self-hosted Cognee sends no key header");

  const recall = await port.recall({ tickers: ["MEGA", "SGOV"], limit: 5 });
  assert(recall.ok);
  const searchCall = calls[1];
  assert(searchCall.url === "http://cognee.test/v1/search");
  assert(JSON.parse(String(searchCall.init?.body)).query === "MEGA SGOV");
  assert(recall.value.length === 2);
  assert(recall.value[0].kind === "ambient" && recall.value[0].text.startsWith("Lesson"));
  assert(JSON.stringify(Object.keys(recall.value[0]).sort()) === '["kind","text","tickers"]',
    "no url/ids/graph nodes on AmbiientNotes — never citable");
  assert(recall.value[0].tickers.includes("MEGA") && recall.value[1].tickers.length === 0);
});

Deno.test("cognee: {results} wrapper accepted; limit respected; every error kind mapped", async () => {
  const wrapped = stubFetch((call) =>
    call.url.endsWith("/v1/search")
      ? json(200, { results: [{ text: "l1" }, { text: "l2" }, { text: "l3" }] })
      : json(200, {}));
  const port = makeCognee({ base: "http://cognee.test", timeoutMs: 25 }, wrapped.fetch);
  const limited = await port.recall({ tickers: [], limit: 2 });
  assert(limited.ok && limited.value.length === 2, "limit slices the ambient list");

  const cfg = { base: "http://cognee.test", timeoutMs: 25 };
  const http = errorOf(await makeCognee(cfg, stubFetch(() => json(503, "down")).fetch).recall({ tickers: [], limit: 1 }));
  assert(http.kind === "http_status" && http.detail.includes("503"));
  const malformedJson = errorOf(await makeCognee(cfg, stubFetch(() => json(200, "not json")).fetch).recall({ tickers: [], limit: 1 }));
  assert(malformedJson.kind === "malformed");
  const notList = errorOf(await makeCognee(cfg, stubFetch(() => json(200, { result: 1 })).fetch).recall({ tickers: [], limit: 1 }));
  assert(notList.kind === "malformed");
  const noText = errorOf(await makeCognee(cfg, stubFetch(() => json(200, [{}])).fetch).recall({ tickers: [], limit: 1 }));
  assert(noText.kind === "malformed");
  const timeout = errorOf(await makeCognee(cfg, abortingFetch).recall({ tickers: [], limit: 1 }));
  assert(timeout.kind === "timeout");
  const transport = errorOf(await makeCognee(cfg, transportFetch).recall({ tickers: [], limit: 1 }));
  assert(transport.kind === "transport");
  const rememberMalformed = errorOf(await makeCognee(cfg, stubFetch(() => json(200, "nah")).fetch)
    .remember({ correlationId: "r", text: "t", tickers: [] }));
  assert(rememberMalformed.kind === "malformed");
});

// ── makeLiveSet boot-fail matrix ────────────────────────────────────────────

const LIVE_ENV = {
  ALPHAFUSE_SEARCH: "live",
  ALPHAFUSE_LLM: "live",
  ALPHAFUSE_MARKET: "live",
  ALPHAFUSE_AUDIT: "live",
  ALPHAFUSE_MEMORY: "live",
  ALPHAFUSE_YOUCOM_API_KEY: "k-you",
  ALPHAFUSE_OPENAI_API_KEY: "k-open",
  ALPHAFUSE_OPENAI_MODEL: "gpt-4o-mini",
  ALPHAFUSE_MONGO_URI: "mongodb://mock",
  ALPHAFUSE_COGNEE_BASE: "http://cognee.test",
};

Deno.test("makeLiveSet: no live flags → LIVE_LANE_UNAVAILABLE", async () => {
  let message = "";
  try {
    await makeLiveSet(configFromEnv({}));
  } catch (e) {
    message = String(e);
  }
  assert(message.includes("LIVE_LANE_UNAVAILABLE"), message);
});

Deno.test("makeLiveSet: mixed flags → C8 mixed-lane boot error", async () => {
  for (const env of [
    { ALPHAFUSE_SEARCH: "live" },
    { ALPHAFUSE_SEARCH: "live", ALPHAFUSE_LLM: "live", ALPHAFUSE_MARKET: "live" },
    { ...LIVE_ENV, ALPHAFUSE_AUDIT: "twin" },
  ]) {
    let message = "";
    try {
      await makeLiveSet(configFromEnv(env));
    } catch (e) {
      message = String(e);
    }
    assert(message.includes("C8"), `expected C8 for ${JSON.stringify(env)}: ${message}`);
    assert(message.includes("mixed live lane"), message);
    assert(message.includes("no live adapter implemented"), message);
  }
});

Deno.test("makeLiveSet: all five live but missing env → boot error itemizing exactly what is missing", async () => {
  const partial = { ...LIVE_ENV } as Record<string, string> & Partial<typeof LIVE_ENV>;
  delete partial.ALPHAFUSE_YOUCOM_API_KEY;
  delete partial.ALPHAFUSE_OPENAI_MODEL;
  delete partial.ALPHAFUSE_MONGO_URI;
  let message = "";
  try {
    await makeLiveSet(configFromEnv(partial));
  } catch (e) {
    message = String(e);
  }
  assert(message.includes("search: ALPHAFUSE_YOUCOM_API_KEY"), message);
  assert(message.includes("llm: ALPHAFUSE_OPENAI_MODEL"), message);
  assert(message.includes("audit: ALPHAFUSE_MONGO_URI"), message);
  assert(!message.includes("cognee"), "only the missing entries are listed");
  assert(message.includes("no live adapter implemented"), message);

  // Empty-string env values (shipped .env.example) count as missing.
  let emptyMessage = "";
  try {
    await makeLiveSet(configFromEnv({ ...LIVE_ENV, ALPHAFUSE_COGNEE_BASE: "" }));
  } catch (e) {
    emptyMessage = String(e);
  }
  assert(emptyMessage.includes("memory: ALPHAFUSE_COGNEE_BASE"), emptyMessage);
});

Deno.test("makeLiveSet: fully configured → live ServiceSet with all five adapters", async () => {
  const { factory, db } = mockMongo();
  const services = await makeLiveSet(configFromEnv(LIVE_ENV), {
    fetchFn: stubFetch(() => json(200, {})).fetch,
    mongoClientFactory: factory,
  });
  assert(services.lane.kind === "live");
  if (services.lane.kind === "live") {
    assert(services.lane.flags.search === "youcom" && services.lane.flags.audit === "mongodb");
  }
  assert(services.search.provenance === "live" && services.search.label === "search: you.com");
  assert(services.llm.provenance === "live" && services.llm.label === "llm: openai");
  assert(services.market.provenance === "live" && services.market.label === "market: stooq");
  assert(services.audit.provenance === "live" && services.audit.label === "audit: mongodb");
  assert(services.memory.provenance === "live" && services.memory.label === "memory: cognee");
  assert(db().collection("meta").docs.some((d) => d._id === "boot"), "mongo boot ran");
  const configClock = services.clock.now();
  assert(Number.isSafeInteger(configClock), "SystemClock epoch ms");
});

Deno.test("makeLiveSet: mongo boot failure is a boot error, never a silent twin", async () => {
  let message = "";
  try {
    await makeLiveSet(configFromEnv(LIVE_ENV), {
      mongoClientFactory: () => {
        throw new Error("connect ECONNREFUSED");
      },
    });
  } catch (e) {
    message = String(e);
  }
  // The failure names the venue; it must NOT fall back to the twin store.
  assert(message.length > 0 && !message.includes("twin store"), message);
});
