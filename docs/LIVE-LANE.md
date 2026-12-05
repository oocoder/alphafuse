# The live lane: twins, sponsor adapters, and how to enable them

Audience: a teammate who wants to run AlphaFuse against the real services, or at
least test the live adapters. This is the map: what the twins are, what the
live lane already does, what is deliberately NOT wired yet, and the exact
steps to go live or to test pieces of it with zero keys.

## 1. What the twins are

Every external service AlphaFuse depends on has a digital twin: an in-process,
deterministic fake that the demo and lab run against.

| Service | Twin | Live adapter |
|---|---|---|
| search (news) | `src/twins/search.twin.ts` | You.com (`src/adapters/youcom.ts`) |
| llm (analyst) | `src/twins/llm.twin.ts` | OpenAI chat completions (`src/adapters/openai.ts`) |
| market (quotes) | `src/twins/market.twin.ts` | Stooq daily CSV, zero key (`src/adapters/stooq.ts`) |
| audit (venue) | `src/twins/audit.twin.ts` | MongoDB append-only chain (`src/adapters/mongodb.ts`) |
| memory (lessons) | `src/twins/memory.twin.ts` | Cognee v1 API, self-hosted (`src/adapters/cognee.ts`) |

Twin guarantees (why the demo is trustworthy offline):

- **Deterministic.** No `Date.now`, no `Math.random`, no timers inside twins;
  the clock is a `FixedClock` the runner advances explicitly. The same fixture
  run twice produces byte-identical reports (the lab asserts this).
- **Fixture-pinned.** Demo buttons and lab runs pin the whole service set to
  one scenario file (`src/services/pinned.ts`), so nothing can drift mid-run.
- **Honest errors.** Twins fail the same way real services do (timeout,
  transport, malformed), because the crash lab injects those faults through
  the same code paths.

The twins are not a mock of the tests; the tests are a spec of the twins.

## 2. What the live lane already is

`src/services/live.ts` builds a `ServiceSet` of sponsor adapters. Its boot
matrix is fail-closed, at boot, never a silent fallback:

1. No service flagged live → `LIVE_LANE_UNAVAILABLE` (the API lane refuses to
   run on twins rather than pretend).
2. Any live flag without ALL five → C8 mixed-lane boot error. There is no
   "real OpenAI over the synthetic corpus": load-bearing services must be
   homogeneous.
3. All five live but env missing → boot error itemizing exactly which keys are
   missing.
4. All configured → adapters are constructed; the Mongo boot (connect, ping,
   chain verify, C9 restart sweep) propagates failure as a boot error.

The routing hook exists: `src/services/registry.ts` already sends live
triggers to `makeLiveSet(config)` and demo/lab triggers to the pinned twins.
The adapter wire contracts are pinned by 25 tests in `tests/adapters_test.ts`
against fakes, with no network and no keys.

Safety rails that apply identically to the live lane: L1 verbatim citation
gate against what was really retrieved, L2 policy caps (15% trim, $25k
notional, target whitelist, 24h cooldown), L3 human approval with hash
revalidation, L4 the Mongo hash chain with the C9 restart sweep (pending
approvals expire on restart because their execution pin is gone). Ambient
memory is never a gate input, so losing it cannot unblock anything.

## 3. What is deliberately NOT wired yet

The demo entrypoint (`main.ts`) boots a twin-only `DemoState` and
`POST /api/runs {live:true}` answers 409 before a cid is minted. That is by
design: the submitted demo lane never mixes. The wiring task is:

1. A live entrypoint (e.g. `main-live.ts` or `deno task live`): read config,
   load `src/scenarios/live-seed.json` (the real-ticker paper portfolio:
   AAPL, MSFT, NVDA), boot the live set once, open a session with
   `SystemClock`.
2. The guardian loop against that session: collect signals (real search hits
   for the held tickers), prompt the real LLM, run the same L1 to L4 gates.
3. An approvals surface for the live session (the same routes, on the live
   state; on restart, C9 expires stale approvals under a `boot_<ts>` cid).
4. Optional: the auto-guard interval trigger (`ALPHAFUSE_AUTOGUARD_INTERVAL_MS`)
   already exists in config.

Two constraints to keep while wiring:

- **C7:** synthetic tickers (MEGA, STU, ANCH) have no live quotes; the live
  portfolio is `live-seed.json` by design.
- **C8:** all five services live together or boot fails. There is no partial
  live lane to "try out". Test adapters in isolation instead (§4).

## 4. Testing the live pieces today, zero or low key

**No keys at all:**

```sh
deno task test          # 221 tests, including the 25 adapter wire-contract tests
```

The adapter tests run the real adapter code against fakes; they pin the exact
request shapes (You.com POST body, OpenAI chat format, Stooq CSV parsing,
Mongo chain semantics, Cognee v1 paths) and the error mapping.

**Stooq needs no key, but it drifted: run it to see honest failure.** The
example needs no account and is worth running exactly because of what it
shows today:

```sh
deno eval '
  const { makeStooq } = await import("./src/adapters/stooq.ts");
  const market = makeStooq({ timeoutMs: 8000 });
  const now = new Date().toISOString();
  const r = await market.quotes({ tickers: ["AAPL"], asOf: now });
  console.log(r.ok ? r.value : r.error);   // AAPL: a real {last, prevClose, asOf}
  const m = await market.quotes({ tickers: ["MEGA"], asOf: now });
  console.log(m.ok ? m.value : m.error);   // C7: the synthetic ticker fails honestly
'
```

Verified live on 2026-12-05: Stooq's light-quote route (`/q/l/`) now returns
404, and the daily-history route (`/q/d/l/`) serves a JavaScript
proof-of-work browser challenge, so plain HTTP clients are blocked. The
adapter maps that to an `http_status` `PortResult` error and fabricates
nothing, which is the fail-closed contract doing its job against a real
sponsor that changed underneath us. The upshot: the market adapter is the
first piece to re-point for the live lane (a sponsor quote API, or a proxy
that presents the same CSV contract via `ALPHAFUSE_MARKET_BASE`). The wire
contract itself stays pinned by the tests either way.

## 5. Enabling the full live lane, in order

Copy `.env.example` to `.env` and set all five flags plus the keys:

```
ALPHAFUSE_SEARCH=live     ALPHAFUSE_YOUCOM_API_KEY=...     # You.com search
ALPHAFUSE_LLM=live        ALPHAFUSE_OPENAI_API_KEY=...      # required model too
                          ALPHAFUSE_OPENAI_MODEL=gpt-4o-mini
ALPHAFUSE_MARKET=live     # stooq (needs re-pointing, see section 4)
ALPHAFUSE_AUDIT=live      ALPHAFUSE_MONGO_URI=...          # ALPHAFUSE_MONGO_DB defaults to alphafuse
ALPHAFUSE_MEMORY=live     ALPHAFUSE_COGNEE_BASE=...         # self-hosted cognee
```

Boot order that minimizes friction (each step is independently verifiable):

1. **Stooq**: needs re-pointing first (see §4, the public CSV routes are now
   behind a browser challenge). The adapter contract is ready; the source needs
   to be a sponsor quote API or a proxy behind `ALPHAFUSE_MARKET_BASE`.
2. **Mongo**: any reachable MongoDB (Atlas free tier is fine for a paper
   portfolio). Boot fails loudly if the URI is wrong; chain verify runs at
   boot.
3. **OpenAI**: key plus an explicit model (there is no default in code; a
   missing model is a boot error, not a silent fallback).
4. **You.com**: search key. L1 will only accept claims whose URL and verbatim
   quote appear in what You.com actually returned, so expect hallucinated or
   paraphrased citations to block, which is the point.
5. **Cognee**: self-host the cognee API and point `ALPHAFUSE_COGNEE_BASE` at
   it. C8 requires it to be live together with the rest; if you do not want
   to run it, you cannot boot the live lane, by design.

Then the wiring task of §3 is the remaining work; with the env in place, the
first `makeLiveSet(config)` call either boots or tells you exactly what is
missing.

## 6. Where to look

- `src/services/live.ts` (boot matrix), `src/services/registry.ts` (routing),
  `src/services/ports.ts` (the port contracts)
- `src/adapters/*.ts` (one file per sponsor; each header documents its wire
  contract and error mapping)
- `tests/adapters_test.ts` (wire-contract pins and the boot-fail matrix)
- `docs/ARCHITECTURE.md` §13.6 (sponsor adapters), §13.7 (constraints C7, C8,
  C9)
- `src/scenarios/live-seed.json` (the real-ticker paper portfolio)
