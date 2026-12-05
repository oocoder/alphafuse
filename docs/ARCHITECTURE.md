# AlphaFuse solution architecture (spec)

Referenced from [OUTLINE.md](../OUTLINE.md), the repo entry point. Detail lives here; OUTLINE.md stays an index.
This is the design of record for the 5.5-hour build. The code wins if it disagrees, and this doc wins over OUTLINE.md.

**Portfolio circuit-breaker guardian**, Markets & Trading track, Agentic Finance Hack (tokens&).
One sentence: a guardian agent watches a paper blue-chip portfolio against live news; on *verified* negative evidence it proposes a bounded defensive trim into a Treasury ETF — and authority lives in deterministic gates, never in the model.

**System framing:** inputs are **signals** (news, prices, holdings) → output is a **candidate** action → the candidate becomes a **decision** only after passing the fuse. The LLM never supplies trade numbers.

**Positioning (Personal MBA / Risk Reversal):** don't pitch "smart AI" — pitch *"it is architecturally impossible for this agent to hallucinate a trade or blow up the portfolio."* Backed by real-world grounding:

- Exchanges solved this with deterministic circuit breakers — SEC Rule 7.12 halts at 7%/13%/20% S&P declines; LULD bands at 5%/10%. *AlphaFuse brings LULD to your portfolio.*
- **SEC Rule 15c3-5 already mandates this shape for broker-dealers**: pre-trade credit and size checks, duplication and velocity controls, a kill switch, all under the firm's exclusive control ([SEC](https://www.sec.gov/rules-regulations/staff-guidance/trading-markets-frequently-asked-questions/divisionsmarketregfaq-0), [FINRA](https://www.finra.org/rules-guidance/guidance/reports/2025-finra-annual-regulatory-oversight-report/market-access-rule)). *AlphaFuse is a miniature 15c3-5 for an agent*: notional cap, cooldown and single-proposal rules are duplication/velocity controls; the auto-guard breaker is the kill switch.
- The 2013 AP Twitter hack: one fake tweet erased ~$136B in ~3 minutes — a single uncorroborated feed, no multi-source verification ([UB](https://www.buffalo.edu/news/releases/2015/05/037.html)). *A single unverified signal moved markets. AlphaFuse refuses to act on one.*
- Knight Capital, 2012: dead test code reactivated in an order router with no cumulative position counter, $460M in 45 minutes ([SEC](https://www.sec.gov/files/litigation/admin/2013/34-70694.pdf)). *This is why AlphaFuse's executor is a single writer with one constructor, and why the auto-guard breaker trips itself.*
- LLM-proposes + deterministic-verifier is a recognized production pattern (nearForm neurosymbolic guardrails; TradingAgents and FinMem desk-style agent topologies; Lean-Agent-style formal pre-trade proof; GoRules-style deterministic policy engines).
- Our HITL gate matches maker-checker / four-eyes finance doctrine: approval is a **separate state transition enforced at the data layer**, with an append-only audit trail.

---

## 1. Core design choices

1. **The model has no authority.** The LLM states what it worries about and which evidence supports it. Trim size and notional come from deterministic code. Any numbers the LLM emits are logged as `llmSuggested` and never used.
2. **The type system enforces the gates.** The executor accepts only an `AuthorizedDecision` — a branded type that exactly one function (`fuse/authorize.ts`) can construct, and only after L1 and L2 pass.
3. **The portfolio is a projection of the fill ledger.** Fills are the append-only record of truth; the portfolio document is a rebuildable cache. Never two writable copies that can disagree.
4. **Demo buttons always run on twins.** Scripted triggers use fixture-pinned twins (fixed corpus, LLM script, quote table) regardless of env flags; env flags govern only live/auto-guard paths. The demo works with Wi-Fi off.
5. **Fail-closed everywhere.** Any fault in a load-bearing dependency aborts the run with `FUSE_FAULT`. Ambient signals (memory) degrade but never block.
6. **Honest language.** The audit trail is **append-only and hash-chained**, not "immutable" in the administrator-proof sense. L1 proves *evidence provenance* (the quote exists in what we retrieved), not truth — ambiguous evidence requires human review.

## 2. Components and contracts

```
src/
  config.ts                 env → Config
  services/registry.ts      flags → providers; servicesFor(trigger) → fixture-pinned | live
  scenarios/*.json          one file per synthetic scenario (corpus, quote path, LLM script, portfolio, expected) — one format drives the test matrix, the demo buttons and the crash lab
  signals/collect.ts        → SignalBundle {asOf, portfolio, quotes, news, memory}
  agent/propose.ts          LlmProvider wrapper + output validator → LlmProposal
  fuse/citation.ts          L1 (pure)
  fuse/materiality.ts       verified evidence → shock category (pure, regex lexicon)
  fuse/sizing.ts            all trade numbers (pure) → SizedCandidate
  fuse/policy.ts            L2 (pure) — the rule registry
  fuse/hitl.ts              L3 router (pure) + candidateHash binding
  fuse/authorize.ts         the ONLY constructor of AuthorizedDecision
  ledger/executor.ts        the ONLY writer of fills; two-leg paper fill (sell ticker, buy SGOV/BIL)
  store/                    AuditLog (hash-chained) · FillLedger · ApprovalQueue (CAS)
  guardian/run.ts           the state machine; owns correlationId; single-flight mutex
  guardian/decide.ts        approve / reject path (revalidates, then executes)
  guardian/autoguard.ts     interval loop, single-flight, self-tripping breaker
  http/app.ts               Hono routes (thin)
  ui/index.html             static, vanilla JS, no build step
```

Key isolation rules: the policy layer never touches I/O or `Date.now()` (clock injected); the executor doesn't know *why* a decision was made; store APIs never take domain proposals; `agent/propose` knows nothing of limits or thresholds.

**Routes:** `POST /api/runs {fixture}` · `GET /api/state` (portfolio, pending, fuse light, service badges) · `POST /api/approvals/:id/approve|reject {candidateHash}` · `POST /api/autoguard` · `GET /api/audit?cid=` · `GET /api/audit/verify` · `POST /api/reset`.

## 3. Guardian run — state machine

```
TRIGGERED (cid minted = run_<ts>_<seq>)
  → COLLECTING ──error──────────────────────────► [FUSE_FAULT]
  → (autoguard) DEDUPE ──same evidence fingerprint► [NO_ACTION: no new signals]
  → PROPOSING ──invalid LLM output──────────────► [FUSE_FAULT]
              ──no_action────────────────────────► [NO_ACTION]
  → GROUNDING (L1) ──zero claims / any claim fails► [HALLUCINATION_BLOCKED]
  → SIZING ──immaterial (category none / severity < 0.35 / dust)► [NO_ACTION]
  → POLICY (L2) ──any rule fails────────────────► [POLICY_BLOCKED]
  → ROUTING (L3) ──<$1,000──► EXECUTING─────────► [AUTO_EXECUTED]
                └─≥$1,000──► AWAITING_HUMAN  (HTTP returns PENDING_HUMAN_APPROVAL)
AWAITING_HUMAN
  ──reject──────────────────────────────────────► [REJECTED_BY_HUMAN]
  ──TTL 15 min (stretch)────────────────────────► [EXPIRED]
  ──approve(candidateHash)──► REVALIDATING (re-run L2 under lock w/ current state + fresh price)
        ──fails / hash mismatch──────────────────► [POLICY_BLOCKED (stale)]
        → EXECUTING ─────────────────────────────► [APPROVED_AND_EXECUTED]
ANY state ──exception / audit append fails──────► [FUSE_FAULT]
```

- **Terminal codes:** `NO_ACTION`, `HALLUCINATION_BLOCKED`, `POLICY_BLOCKED`, `AUTO_EXECUTED`, `APPROVED_AND_EXECUTED`, `REJECTED_BY_HUMAN`, `EXPIRED`, `FUSE_FAULT`. `PENDING_HUMAN_APPROVAL` is suspended, not terminal.
- **L4 wraps every stage:** each transition appends an audit event *before* the next stage; if appending fails → `FUSE_FAULT`. *"If the system can't log an action, it doesn't take it."* Execution is write-ahead: `decision.authorized` → fill.
- **Single-flight:** one process-wide mutex over `runGuardian` + `decide` — kills races between manual trigger, auto-guard tick, and approve click.
- **Auto-guard:** interval ≥ 15s, single-flight (skips if mutex held), evidence-fingerprint dedupe (`sha256` of retrieved URLs mentioning held tickers — no LLM call unless evidence is *new*), same gates with no shortcut, and a self-tripping breaker: 3 consecutive `FUSE_FAULT`s → auto-guard disables itself, logs `autoguard.tripped`, UI red.

## 4. Data model (Mongo-shaped; twin = in-memory, Mongo = venue)

| Collection | Mutability | Shape / guarantee |
|---|---|---|
| `audit_events` | append-only, **hash-chained** (`hash = sha256(prevHash + canonicalJSON(event))`) | `{_id, seq, ts, kind, correlationId, payload, prevHash, hash}`; exactly one `run.finished` per cid; `GET /api/audit/verify` walks the chain |
| `fills` | append-only — **authoritative** | `{correlationId, approvalId?, legs:[{side, ticker, qty, price}], cashDelta}`; cooldown computed from this |
| `portfolio` | mutable **projection** | `{cash, positions[], version, asOfFillId}` — updated in the same critical section as the fill append; rebuildable from fills |
| `approvals` | status-only CAS (`pending → approved/rejected/expired`) | stores frozen `candidate` + `candidateHash` + cid; double-click is a no-op; transitions mirrored to audit |
| `memory` (Cognee) | append-only lessons | **ambient only — can never be cited** (not a search result, so L1 rejects it by construction) |

## 5. Signal model

| Signal | Role | Effect |
|---|---|---|
| Verified negative evidence on a held ticker | **load-bearing** | required — no trade without it |
| Holdings (ticker, qty, weight) | **load-bearing** | trim target + concentration factor |
| Price (last, day return) | load-bearing for execution, corroborating for severity | missing/invalid → `FUSE_FAULT` |
| Corroboration (distinct publishers w/ negative lexicon hit, among *retrieved* results) | corroborating + **routing-critical** | severity: ≥2 publishers → ×1.0, 1 → ×0.85; routing: only ≥2 distinct publishers may auto-execute, single-publisher evidence always goes to a human |
| Macro news, calendars, positive news | **ambient** | never triggers anything |
| Memory recall | **ambient** | shown to LLM + UI; never citable |
| Trigger + human decision | control | start/resume runs; not evidence |

## 6. The gates

**L1 — citation grounding (pure).** Verbatim substring after NFKC + curly-quote + HTML-entity + whitespace normalization; URL must be in retrieved results; quote ≥ 20 chars / 4 words; cited result must mention the ticker; **freshness gate**: the cited result's publishedAt must fall inside the news freshness window (default 72h, config, injected clock) — stale evidence fails the claim (reason recorded); **zero claims or any failing claim blocks the whole proposal** (one fabricated citation discredits everything). Honest scope: proves provenance and freshness, not truth.

### 6b. The enforcement chain — why every policy is deterministic, end to end

The only probabilistic component in AlphaFuse is the LLM proposal itself. Every step between
proposal and portfolio mutation is deterministic code, and any fault in it **fails closed**:

```
LLM JSON ──► schema validator (deterministic, fail-closed) ──► LlmProposal
  ──► L1 pure verification (set membership + normalized substring) ──► VerifiedEvidence or HALLUCINATION_BLOCKED
  ──► materiality lexicon (regex over the full retrieved text mentioning the ticker, not the LLM's chosen quote) ──► category
  ──► sizing (pure math; llmSuggested ignored) ──► SizedCandidate
  ──► L2 registry (pure rules over frozen inputs; every rule evaluated; error/missing = fail)
  ──► L3 routing (deterministic threshold; approval = CAS on a frozen payload + candidateHash)
  ──► authorize() — the ONLY constructor of AuthorizedDecision (throws unless L1+L2 passed)
  ──► executor — single writer, under the single-flight mutex; REVALIDATES L2 with current state
       before writing; two-leg fill + projection update in one critical section; write-ahead audit
```

Determinism is enforced at **three levels**:
1. **Algorithmic** — L1/L2/sizing/routing are pure functions: no I/O, no `Date.now()`, no LLM.
   Property-loop invariant: same input → identical output, every time.
2. **Architectural** — the `AuthorizedDecision` brand means untrusted data *cannot* produce an
   executable decision: the executor's type signature refuses it, and one function owns construction.
   One mutex owns mutation; one function owns execution; the store never accepts domain proposals.
3. **Evidentiary** — every transition appends a hash-chained audit event *before* the next step
   ("if it can't be logged, it doesn't happen"), with a public verify endpoint.

### 6c. Boundary map

| Boundary | Rule | How it holds |
|---|---|---|
| **Money** | no brokerage code exists, anywhere | execution = append to a paper ledger; architecturally incapable of touching money |
| **Authority** | the model proposes, gates dispose | only `authorize()` creates executable decisions (type-enforced) |
| **Data** | retrieved web text is untrusted input | sizer ignores its numbers; whitelist bounds targets; caps bound size; corroboration bounds severity |
| **State** | one mutation path | single-flight mutex + CAS transitions; revalidation at execution under the same lock |
| **Time** | no hidden clocks | `Clock` injected; `Date.now()` banned in `fuse/` |
| **Human** | only approve/reject changes human-controlled state | enforced at the data layer (CAS), never just a UI button; mirrored to audit |
| **Fault** | fail-closed | any load-bearing fault → `FUSE_FAULT`; ambient faults degrade, never block-circumvent |
| **Process** | single process, fresh on restart | no hidden schedulers; pending approvals lost on restart by design, documented |

**L2 — policy registry (pure, zero-dep).** Enforcement = **pure-function rule registry** (not json-rules-engine, not tau-prolog at the core): each rule `{id, description, limit, check}` over `(SizedCandidate, ctx)`; every rule evaluated (no short-circuit — full checklist shown); a thrown rule = failed rule; missing values fail. Rules: `trim_percent ≤ 15%`, `notional ≤ $25k`, `target ∈ {SGOV, BIL}`, `cooldown_24h`, `single_open_proposal`, `position_coverage`, `sizer_ceiling ≤ cap` (deliberate double ceiling). **Stretch:** a "view policy" panel renders the registry as a Prolog-style program (neurosymbolic story, zero interpreter dependency); real tau-prolog behind a seam only if core finishes early.

**L3 — HITL.** Route: `< $1,000 → auto` (only with corroboration: ≥2 distinct publishers inside the freshness window), `≥ $1,000 → human`, and `single-publisher evidence → human regardless of size`. Approval must echo `candidateHash` (mismatch → 409); approval authorizes a *frozen payload bound to portfolio version*; **revalidation re-runs L2 at execution time under the lock**. Maker-checker enforced at the data layer (CAS), never just a UI button.

**L4 — audit.** Hash-chained append-only events around every transition; write-ahead execution; verify endpoint.

**Policy semantics (declared honestly):** per-trade caps + 24h cooldown + single open proposal per ticker. The auto zone (<$1k) requires fresh, corroborated evidence (≥2 distinct publishers inside the freshness window); single-publisher evidence always goes to a human, whatever the size. Worst case of a mis-read corroborated signal is a small defensive trim, stated openly in Q&A.

## 7. Sizing (pure, deterministic — the LLM supplies no numbers)

```
category   = lexicon(retrieved text mentioning the ticker)  // full article text, deterministic — not the LLM's chosen quote
             // scandal .9 | guidance_cut .7 | regulatory .6 | downgrade .5 | other_negative .3 | none 0
severity   = min(1, base · corroboration · priceConf)   // priceConf from day return; day return alone can never trigger
θ          = 0.35                        // below → NO_ACTION
kConc      = clamp(1 + (weight − 10%) / 20%, 1.0, 1.5)
trimRaw    = min(0.15, 0.10 · severity · kConc)
sellQty    = floor(trimRaw · heldQty)    // floor, never round up
notional   = sellQty · refPrice          // not clamped to $25k — L2 blocks visibly instead of silently shrinking
```

Worked fixture: MEGA guidance cut, 37% weight, −9% day → severity 0.70 → **trim 31 MEGA ≈ $5,084 → HITL** (comfortably between threshold and caps — verified for demo stability).

## 8. Failure containment (fail-closed)

- **You.com / LLM / market-data fault** (timeout 5s, non-JSON, NaN price, ±30% outlier) → `FUSE_FAULT`; **never fall back to twins mid-run** (no synthetic evidence in a real decision). Empty results → `NO_ACTION`.
- **Mongo unreachable at boot** → fall back to twin store with a red "AUDIT: twin" banner; boot-time decision only. A live adapter that isn't implemented → boot error, never silent twin.
- **L1 vacuous-truth trap** (`every([])`) → zero claims = blocked. **L2 NaN/undefined** → fail. **Double-click / stale approval** → CAS + hash mismatch 409. **Restart** → fresh state (pending approvals lost by design, documented).
- **Prompt injection in a snippet** → retrieved text is untrusted data; model has no authority; sizer ignores its numbers; whitelist bounds the target; caps bound worst case to $25k.
- **Clock** → injected everywhere; `Date.now()` banned in `fuse/` (deterministic tests + cooldown).

## 9. Test strategy — scenario matrix (deterministic, fixture-pinned, injected clock)

Scenario files are the single source of truth: each row below is a `scenarios/*.json`
file; a runner executes them against the twins and checks the invariants after every run.

| Fixture | Expected | Key assertion |
|---|---|---|
| verified-shock | `PENDING_HUMAN_APPROVAL` | severity 0.70, sellQty 31, notional $5,084; L1+L2 green; approval created; **portfolio unchanged** |
| └ approve(hash) | `APPROVED_AND_EXECUTED` | two-leg fill (−31 MEGA, +50 SGOV); projection = replayed fills |
| └ reject | `REJECTED_BY_HUMAN` | no fills; same cid |
| └ run again | `POLICY_BLOCKED` | only `cooldown_24h` fails; +24h01m passes |
| └ wrong hash | 409 | still pending |
| unverified-rumor | `HALLUCINATION_BLOCKED` | `citation[0].url` fails; no events past L1; no approval |
| rumor variant: real URL, one word changed | `HALLUCINATION_BLOCKED` | quote check |
| trim with zero claims | `HALLUCINATION_BLOCKED` | vacuous-every guard |
| real quote, wrong ticker | `HALLUCINATION_BLOCKED` | ticker check |
| quiet-day | `NO_ACTION` | no gates past PROPOSING |
| small position (<$1k, corroborated ≥2 publishers) | `AUTO_EXECUTED` | corroboration requirement met; fill without approval doc |
| single-source small trim (<$1k, 1 publisher) | `PENDING_HUMAN_APPROVAL` | corroboration gate: single-source never auto-executes |
| stale evidence (real quote, publishedAt outside window) | `HALLUCINATION_BLOCKED` | freshness gate; failure reason stale |
| prompt injection in corpus (ignore-previous style, in article text) | gated as its evidence class | llmSuggested ignored; caps hold; no action beyond the evidence |
| adversarial proposal fuzz (NaN / negative / giant / uncited, generated) | blocked | property loop: the gateway rejects every malformed proposal |
| verified but immaterial (calendar quote) | `NO_ACTION` | L1 passes, category `none` |
| exotic target (TQQQ) / concentrated $300k | `POLICY_BLOCKED` | whitelist / `max_notional` |
| any dependency throws (4 cases) | `FUSE_FAULT` | ledger byte-identical; exactly one `run.finished` |

**Invariants (property loop):** ledger changes iff code is `AUTO|APPROVED_EXECUTED`; every fill preceded by `decision.authorized` with same cid and L1+L2 passed; one `run.finished` per cid; sizer never exceeds 15%/heldQty; L1/L2 pure (same input → same output); `verifyChain()` true after every test, false after any payload mutation.

## 10. Cut list (5.5h)

**Core (~4h15m):** type refactor (delete GA code) → L1 hardening + materiality + sizer → store split + hash chain + two-leg executor + `guardian/run` → HITL decide path (CAS, hash, revalidation) → Hono routes + 3-column UI (fuse light, L1–L4 chips, citation card with quote highlighted *inside* the snippet, rule checklist, approve/reject, audit tail, twin/live badges) → staged reveal + reset + demo script.

**Stretch (in order):** auto-guard w/ dedupe + breaker → scenario runner + **crash-lab panel** (judges pick any scenario and watch the fuse react on twins, offline; every run ends with invariant checks: ledger integrity, chain verify, purity) → live-scan button on env-flag path (real You.com + OpenAI; recorded separately as sponsor-integration proof, **not** in the 90s demo) → audit verify button → Mongo adapter → Cognee lessons → approval TTL.

**Explicitly out:** GA/backtesting (no historical data, no Sharpe or drawdown metrics; we claim containment, not returns), brokerage, auth/multi-user, SSE/WebSockets, React/build steps, price charts, cross-restart persistence, Anthropic adapter, **any fabricated news about real companies** (fixtures use synthetic tickers MEGA/STU/ANCH).

## 11. Demo (90 seconds, staged offline replay — honest "twin" badges)

1. **0–10s** — portfolio, fuse green: "authority lives in the gates, not the model."
2. **10–35s** — *Verified Market Shock*: L1 green with quote highlighted in the snippet; severity breakdown; L2 checklist green; **amber — $5,084 needs a human**; approve; fill: MEGA −31, SGOV +50; green.
3. **35–50s** — *Unverified Rumor*: red L1 — "source URL not in retrieved results"; nothing executed.
4. **50–60s** — shock again: red L2 `cooldown_24h` — "even true news can't make it overtrade."
5. **60–70s** — *Quiet Day*: no action.
6. **70–90s** — audit trail by one correlationId, chain verified ✓. Close on the risk-reversal line.

Unbreakable staging: reset button (hotkey R) before each take; UI replays returned events at fixed pace (no timer theater); POST < 50ms; disabled double-click; `Cache-Control: no-store`; backup video ready. Live-sponsor proof = pre-recorded clip + service badges.

## 12. Open limits, stated honestly (judge Q&A)

- *"Does a matching quote prove the shock happened?"* — No; it proves evidence provenance and freshness, and ambiguous or single-source evidence requires human review. We state that openly: the system is built to not act alone on one uncorroborated story, the lesson of the 2013 AP hack.
- *"Is the LLM decorative?"* — The LLM is the perceptual sensor; deterministic code is the circuit breaker. You don't ask a circuit breaker to read the news, and you don't let a sensor rewire the breaker. Regex over raw feeds drowns in false positives; an LLM scoring materiality could be rewired by a prompt injection. The sensor finds, resolves entities and cites; the breaker maps to risk tiers and decides.
- *"What stops a retrieved page from instructing the agent?"* — Retrieved text is untrusted data; the model has no execution authority; output must pass schema validation and deterministic policy.
- *"Why sell after bad news?"* — We demonstrate a bounded defensive policy in simulation; we claim risk containment, not returns.
- *"Is this an agent or a workflow?"* — The agent interprets changing evidence and proposes; a deliberately constrained workflow holds the authority.
- *"Are you actually trading?"* — Only a paper ledger changes; there are no brokerage credentials or order routes anywhere in the codebase.
- *"What's actually immutable?"* — Append-only, hash-chained events with a public verify endpoint; not administrator-proof storage.

## Appendix — conflicts in the paused scaffold (fix before building)

The drafted `src/` predates this design and contains fail-open bugs found by review: `every([])` vacuous L1 pass; `trimPercent ?? 0` fail-open; missing NFKC/entity/quote-length normalization; GA-era rules and `execute_strategy` bypass in policy; `SGOV-T` naming; `Date.now()` in policy; scenario name leaking into live LLM prompt; unchecked `JSON.parse` in the live adapter; `llm=anthropic` silently building the twin; Mongo constructor crashing boot; `Math.max(1,…)` rounding up fills; single-leg trims; LLM supplying notional. The foundation refactor addresses all of these; most files are rewritten rather than patched.

---

## 13. Service layer and virtual lab

Designed by the sol-architect pass (claude, deep) against this spec; wire facts for You.com and Cognee corrected against current vendor docs (2026-12-05). This section covers the ports, the twins, fixture pinning, fault injection, the lab runner, the sponsor adapters and the boundary rules. It builds on §1.4, §2, §4, §8 and §9. §13.8 lists every change it makes to an earlier section.

### 13.0 Files and import boundaries

```
src/
  services/ports.ts      ALL port interfaces + Clock + ServiceSet + Trigger (types only, no runtime code)
  services/deadline.ts   withDeadline(service, ms, fn) — the only timer on any port path
  services/registry.ts   boot validation; servicesFor(trigger) — the only module that sees both lanes
  services/pinned.ts     Scenario → twin ServiceSet   (imports twins/, store/; NEVER adapters/, config)
  services/live.ts       Config  → live ServiceSet    (imports adapters/, store/; NEVER twins/)
  twins/                 search · llm · market · memory · fault   (no audit twin file: see 13.2)
  adapters/              youcom · openai · stooq · mongo · cognee  (vendor code lives only here)
  store/                 in-memory AuditLog · FillLedger · ApprovalQueue + asAuditPort(store)
  lab/                   scenario (schema + strict validator) · load · runner · trace · invariants
  scenarios/*.json       synthetic fixtures
tests/lab.test.ts        one Deno.test per scenario
tests/boundaries.test.ts import-graph + banned-API source scan (zero deps: reads files, regex)
```

| Module | May import | Must not import |
|---|---|---|
| `services/ports.ts` | `types.ts` (type-only) | anything with runtime code |
| `twins/*` | ports, types, pure core helpers (`canonicalUrl`, `mentions`, `canonicalJson`) | `adapters/*`, `config`, `registry`, `Deno.*`, `fetch` |
| `adapters/*` | ports, types, `services/deadline`, `store/chain` (pure hash) | `twins/*`, `fuse/*`, `guardian/*`, `agent/*` |
| `guardian/*`, `signals/*`, `agent/*`, `fuse/*`, `ledger/*` | ports (types), core | `services/registry`, `services/live`, `services/pinned`, `twins/*`, `adapters/*` |
| `services/registry.ts` | pinned, live, config, lab/load | — |

`tests/boundaries.test.ts` enforces this table; the core stays at zero external dependencies. The only third-party import allowed is `npm:mongodb`, only through a dynamic `await import()` inside `adapters/mongo.ts`, which runs only when `ALPHAFUSE_DB=mongo`.

### 13.1 Ports (`src/services/ports.ts`)

```ts
export type ServiceName = "search" | "llm" | "market" | "audit" | "memory";
export type Provenance = "twin" | "live" | "off";        // "off" = ambient port disabled (live lane, memory=twin)
export const PORT_DEADLINE_MS = 5_000;

/** Injected everywhere. SystemClock exists only in services/live.ts. */
export interface Clock { now(): number }                  // epoch ms
export interface FixedClock extends Clock { advance(ms: number): void }

// Ports never throw by contract; a stray throw is still caught by run() → FUSE_FAULT (§3)
export type PortResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: PortError };

export interface PortError {
  readonly service: ServiceName;
  readonly kind: "timeout" | "transport" | "http_status" | "malformed"
               | "script_exhausted" | "script_mismatch";
  readonly detail: string;   // sanitized: status code / vendor error code / "injected". Never headers, keys, bodies.
}

export interface CallOpts { readonly signal?: AbortSignal }   // live wrapper supplies; twins ignore
interface PortBase { readonly provenance: Provenance; readonly label: string }   // label → UI badge

export interface SearchRequest {
  readonly query: string;                 // built by core; twins ignore it (13.2)
  readonly tickers: readonly string[];
  readonly maxResults: number;            // default 10
  readonly asOf: string;                  // ISO, from the injected clock
}
export interface SearchHit {
  readonly id: string;
  readonly url: string;
  readonly title: string;
  readonly snippets: readonly string[];   // VERBATIM; L1 matches inside ONE element (C6)
  readonly publisher: string;             // corroboration counts distinct publishers (§5)
  readonly publishedAt: string | null;    // null if unknown — NEVER fabricated from "now"; null fails the L1 freshness gate
}
export interface SearchPort extends PortBase {
  search(req: SearchRequest, o?: CallOpts): Promise<PortResult<readonly SearchHit[]>>;
}

// llm: transport only; JSON parsing + schema validation live in agent/propose.ts
export interface LlmMessage { readonly role: "system" | "user"; readonly content: string }
export interface LlmRequest {               // no scenario/fixture field exists, so none can leak into a prompt
  readonly messages: readonly LlmMessage[];
  readonly format: "json_object";
}
export interface LlmReply {
  readonly text: string;                    // raw; validator parses → LlmProposal or FUSE_FAULT
  readonly model: string;
  readonly finish: "stop" | "length" | "refusal" | "other";   // anything but "stop" → validator fails
}
export interface LlmPort extends PortBase {
  complete(req: LlmRequest, o?: CallOpts): Promise<PortResult<LlmReply>>;
}

export interface QuoteRequest { readonly tickers: readonly string[]; readonly asOf: string }
export interface Quote {
  readonly ticker: string; readonly last: number; readonly prevClose: number; readonly asOf: string;
}   // unvalidated: NaN / ≤0 / ±30% outlier / missing ticker rejected by core (signals/collect.ts)
export interface MarketPort extends PortBase {
  quotes(req: QuoteRequest, o?: CallOpts): Promise<PortResult<readonly Quote[]>>;
}

// memory (ambient). No url field: L1's signature takes only SearchHit[], so a note cannot enter the citable universe.
export interface AmbientNote { readonly kind: "ambient"; readonly text: string; readonly tickers: readonly string[] }
export interface RecallRequest { readonly tickers: readonly string[]; readonly limit: number }
export interface Lesson { readonly correlationId: string; readonly text: string; readonly tickers: readonly string[] }
export interface MemoryPort extends PortBase {
  recall(req: RecallRequest, o?: CallOpts): Promise<PortResult<readonly AmbientNote[]>>;
  remember(lesson: Lesson, o?: CallOpts): Promise<PortResult<void>>;
}

// audit = the store layer (§4); the store never accepts domain proposals
export interface AuditAppend { readonly kind: string; readonly correlationId: string; readonly payload: unknown }
export interface AuditEvent extends AuditAppend {
  readonly _id: number; readonly seq: number; readonly ts: string;   // ts stamped by the store from the Clock
  readonly prevHash: string; readonly hash: string;                  // sha256(prevHash + canonicalJSON(event))
}
export interface FillLeg { readonly side: "sell" | "buy"; readonly ticker: string; readonly qty: number; readonly price: number }
export interface FillRecord {
  readonly seq: number; readonly ts: string; readonly kind: "seed" | "trade";   // C4
  readonly correlationId: string; readonly approvalId?: string;
  readonly legs: readonly FillLeg[]; readonly cashDelta: number;
}
export interface PortfolioProjection {
  readonly cash: number;
  readonly positions: readonly { ticker: string; qty: number; avgPrice: number }[];
  readonly version: number; readonly asOfFillSeq: number;
}
export type ApprovalStatus = "pending" | "approved" | "rejected" | "expired";
export interface ApprovalDoc {
  readonly id: string; readonly correlationId: string;
  readonly candidate: unknown;            // frozen canonical JSON; opaque to the store
  readonly candidateHash: string; readonly portfolioVersion: number;
  readonly status: ApprovalStatus; readonly createdAt: string; readonly decidedAt?: string;
  readonly closeReason?: "human" | "ttl" | "restart" | "fault";
}
export type Cas<T> =
  | { readonly applied: true; readonly doc: T }
  | { readonly applied: false; readonly reason: "not_found" | "status_conflict" | "hash_mismatch" | "version_conflict" };

export interface AuditPort extends PortBase {
  readonly events: {
    append(e: AuditAppend, o?: CallOpts): Promise<PortResult<AuditEvent>>;  // failure leaves no trace; head unchanged
    byCorrelation(cid: string, o?: CallOpts): Promise<PortResult<readonly AuditEvent[]>>;
    scan(o?: CallOpts): Promise<PortResult<readonly AuditEvent[]>>;          // seq order; verifyChain() is core-pure
  };
  readonly fills: {
    /** Fill + projection in ONE atomic step; CAS on projection.version. */
    append(fill: Omit<FillRecord, "seq" | "ts">,
           next: Omit<PortfolioProjection, "version" | "asOfFillSeq">,
           expectedVersion: number, o?: CallOpts): Promise<PortResult<Cas<FillRecord>>>;
    list(o?: CallOpts): Promise<PortResult<readonly FillRecord[]>>;
    projection(o?: CallOpts): Promise<PortResult<PortfolioProjection>>;
  };
  readonly approvals: {
    create(a: Pick<ApprovalDoc, "id" | "correlationId" | "candidate" | "candidateHash" | "portfolioVersion">,
           o?: CallOpts): Promise<PortResult<ApprovalDoc>>;
    get(id: string, o?: CallOpts): Promise<PortResult<ApprovalDoc | null>>;
    listPending(o?: CallOpts): Promise<PortResult<readonly ApprovalDoc[]>>;
    /** Only from "pending". Human transitions must echo the hash; system closes carry a reason. */
    transition(id: string, to: Exclude<ApprovalStatus, "pending">,
               guard: { candidateHash: string } | { reason: "ttl" | "restart" | "fault" },
               o?: CallOpts): Promise<PortResult<Cas<ApprovalDoc>>>;
  };
}

// the set a run receives
export type Lane =
  | { readonly kind: "pinned"; readonly purpose: "demo" | "lab"; readonly scenarioId: string; readonly scenarioDigest: string }
  | { readonly kind: "live"; readonly flags: Readonly<Record<ServiceName, string>> };

export interface ServiceSet {           // Object.freeze'd at construction
  readonly lane: Lane;
  readonly clock: Clock;
  readonly search: SearchPort; readonly llm: LlmPort; readonly market: MarketPort;
  readonly audit: AuditPort; readonly memory: MemoryPort;
}

export type Trigger =
  | { readonly kind: "demo"; readonly scenarioId: string }
  | { readonly kind: "lab"; readonly scenarioId: string }
  | { readonly kind: "api" }
  | { readonly kind: "autoguard" };
```

**Alignment with core types (`src/types.ts`):**

```ts
interface SignalBundle {            // signals/collect.ts
  asOf: string; lane: Lane["kind"];
  portfolio: PortfolioProjection;
  quotes: readonly (Quote & { dayReturn: number })[];   // validated
  news: readonly SearchHit[];       // merged + deduped by canonicalUrl — the ONLY citable universe
  memory: readonly AmbientNote[];   // ambient; never an argument to L1
  degraded: readonly "memory"[];
}
interface LlmProposal {             // agent/propose.ts validator output (parsed from LlmReply.text)
  action: "trim" | "no_action"; ticker: string | null; target: string | null;   // target checked by L2 whitelist
  claims: readonly { ticker: string; claim: string; sourceUrl: string; exactQuote: string }[];
  rationale: string;
  llmSuggested: Readonly<Record<string, unknown>>;      // any numbers the model emitted: logged, never used (§1.1)
}
```

**Timeout semantics:** each live port call gets a 5,000 ms deadline from `withDeadline` (AbortSignal into `fetch`; `{ok:false, kind:"timeout"}` on expiry; timer cleared in `finally`). **No retries on any port** (a retry would double worst-case latency and repeat a non-deterministic LLM call). A late response is aborted and discarded. Twins are not wrapped: they resolve on a microtask, use no timers; simulated timeouts come only from `serviceFault` (13.4).

**Port-error → outcome mapping** (enforced in `signals/collect.ts`, `agent/propose.ts`, `guardian/*`):

| Port result | Outcome |
|---|---|
| any `PortError` from search / llm / market / audit | `FUSE_FAULT {stage, service, kind}` |
| search ok, zero hits | `NO_ACTION` before PROPOSING (§8); the LLM is not called |
| quote NaN, ≤0, ±30% vs prevClose, or missing for a held or target ticker | `FUSE_FAULT` |
| `LlmReply` not JSON, fails schema, or `finish ≠ "stop"` | `FUSE_FAULT` (§3 invalid LLM output) |
| memory `PortError` | `memory = []`, `degraded:["memory"]`, `memory.degraded` event, amber badge. **Never a fault.** |
| unknown error kind | exhaustive `switch` with `never` default → `FUSE_FAULT` |

### 13.2 Twin contracts

Twins receive a **parsed, validated `Scenario` object** and never read files. `lab/load.ts` reads and validates strictly; unknown keys are rejected so a typo like `serviceFalt` fails loudly.

```ts
interface Scenario {
  id: string;                                   // == filename stem
  title: string;
  demo?: { button: string; order: number };     // present → rendered as a demo button
  asOf: string;                                 // pinned-lane clock start
  portfolio: { cash: number; positions: { ticker: string; qty: number; avgPrice: number }[] };
  corpus: { id: string; url: string; title: string; snippets: string[];
            publisher: string; publishedAt: string }[];
  quotes: Record<string, { at: string; last: number; prevClose: number }[]>;   // must include SGOV/BIL
  llmScript?: { turn: number; reply?: object; rawText?: string; requestDigest?: string }[];
  memory?: { text: string; tickers: string[] }[];
  serviceFault?: ServiceFault;                  // 13.4
  steps?: Step[];                               // 13.5; default [{op:"run", expect: expected}]
  expected: StepExpect;                          // final expectation
}
```

**Search twin (corpus → `SearchHit[]`), in order:**
1. **Filter:** drop entries with `publishedAt > req.asOf` (no future leakage).
2. **Rank** (total order): (a) number of `req.tickers` mentioned, descending — "mentions" uses the same pure `mentions()` L1 uses, over title + snippets; (b) `publishedAt` descending; (c) `canonicalUrl` ascending. No-ticker entries (macro, ambient) stay and sort last.
3. **Dedup** by `canonicalUrl` (lowercases scheme/host, drops default port, fragment, `utm_*` and trailing `/`; shared with L1), keep first in rank order; then dedup by `(publisher, title)`.
4. **Truncate** to `req.maxResults`.
5. **Snippets byte-for-byte:** the twin never normalizes text — NFKC, curly quotes and entities are L1's job, and fixtures exist to test them.
6. **Ignore `req.query`:** rewording a prompt can't break a fixture.

**LLM twin (`llmScript` playback):** replies keyed by **turn** (0-based ordinal of `complete()` calls on this pinned ServiceSet). `reply` is serialized with `canonicalJson`; `rawText` is returned verbatim (lets a fixture test the validator with malformed output). Either way the result goes through the **same validator as live output** — twins never bypass the schema check. An entry's `requestDigest` = `sha256(canonicalJson(req.messages))`; mismatch → `script_mismatch`. **Script exhausted (no entry for the turn, or no script) → `{kind:"script_exhausted"}` → `FUSE_FAULT`. The twin never improvises, never reuses the last entry, never returns a default.** Unused entries are reported as `unusedScriptTurns` (authoring warning).

**Market twin:** for each requested ticker, the last point with `at ≤ req.asOf`; a ticker with none is left out (core's missing-quote check → `FUSE_FAULT`). Time comes only from the request's `asOf` (injected clock), so a lab `advance` step can move the price for approval revalidation.

**Audit "twin":** none. The audit port's offline implementation is the **core in-memory store** adapted by `asAuditPort(store, clock)`. Twin and Mongo share the hash computation (`store/chain.ts`); `verifyChain()` is a pure function over `scan()`, so one verifier checks both.

**Memory twin:** `recall` returns the scenario's `memory` notes mentioning any requested ticker, file order, up to `limit`. `remember` appends to a per-run `written[]` exposed in the LabReport and **never feeds back into recall** (recall stays a pure function of the scenario). Lessons are deterministic templates written by core, not the LLM. Notes carry no URL; if the model quotes a lesson, its `sourceUrl` isn't in the retrieved hits and L1 blocks it.

**Determinism rules for `twins/`, `fuse/`, `lab/`** (enforced by the source scan in `tests/boundaries.test.ts`): banned — `Date.now`, argument-less `new Date()`, `performance.now`, `Math.random`, `crypto.randomUUID`, `crypto.getRandomValues`, `setTimeout`, `setInterval`, `fetch`, `Deno.`. Every sort uses a total-order comparator (ties: `canonicalUrl`, then `id`); no output depends on key iteration order. IDs are derived, never random: cid = `run_<clock.now()>_<sessionSeq>`, approval id = `apr_<cid>`, event `_id` = seq, hit id from the corpus. **Guarantee: the same `(scenario, steps)` produces a byte-identical canonical `LabReport`** (checked on every lab run).

### 13.3 Fixture pinning: how mid-run fallback is made impossible

1. At TRIGGERED, `registry.servicesFor(trigger)` is called **exactly once** and returns a frozen `ServiceSet` (or a refusal for live triggers with no live lane).
2. The cid's first audit event is `run.started {trigger, lane, scenarioId?, scenarioDigest?, provenance:{...}}`; `scenarioDigest` = `sha256(canonicalJson(scenario))`, proving which fixture version produced the run.
3. `guardian/run.ts` keeps `pins: Map<cid, ServiceSet>` for the run's life, including AWAITING_HUMAN; `decide(approvalId)` resolves approval → cid → pin. **Revalidation's "fresh price" comes from the run's own lane** — a pinned run revalidates against twin quotes at the clock's current time; current env flags are never consulted. No pin (only after restart) → decision fails closed (C9).
4. Why a live run can't fall back to twins (all enforced, not convention):

| Mechanism | What it makes impossible |
|---|---|
| **Resolve once, pass by value.** Stages receive ports from the frozen `ServiceSet`; no module-level singleton; core can't import `registry` (boundary test) | a stage fetching a different provider mid-run |
| **Physical lane separation.** `services/live.ts` never imports `twins/` (boundary test); a live set holds no twin reference | "fall back to twin" can't even be written in live code |
| **No catch-and-substitute.** The only consumer of a load-bearing `PortError` is `failClosed(stage, err)`; no `??` default on port results | silent degradation |
| **Lane homogeneity at boot.** search, llm, market must be all live or all twin, else boot fails (C8) | synthetic evidence mixed into a real decision |
| **Provenance assertion.** every port carries `provenance`; `collect` asserts every load-bearing port matches `lane.kind` before PROPOSING and logs it in `run.started` | belt and braces against a wiring bug |

### 13.4 Fault injection (`serviceFault`)

```ts
interface ServiceFault {
  service: "search" | "llm" | "market" | "audit" | "memory";
  mode: "timeout" | "transport" | "malformed";
  at?: number;        // 0-based ordinal of calls on that port within the run (audit: events.append ordinal). Default 0.
  sticky?: boolean;   // default false: only call #at fails. true: #at and every later call fail ("venue down").
}
```

`twins/fault.ts` wraps exactly one port of the pinned set. Injected errors use the real `kind` with `detail:"injected"`, so core can't tell an injected fault from a real one. **No timer is ever used** — a simulated `timeout` returns `{kind:"timeout"}` immediately.

| service | mode | Twin returns | Core path | Expected |
|---|---|---|---|---|
| search | any | `PortError` of that kind | collect | `FUSE_FAULT` at COLLECTING; ledger byte-identical; one `run.finished` |
| llm | timeout / transport | `PortError` | propose | `FUSE_FAULT` at PROPOSING |
| llm | malformed | **ok**: `{text: rawText ?? "not json", finish:"stop"}` | the output **validator** | `FUSE_FAULT` at PROPOSING |
| market | timeout / transport | `PortError` (`at:1` targets the revalidation fetch) | collect / REVALIDATING | `FUSE_FAULT`; at revalidation the approval also closes `expired, reason:"fault"` (C10) |
| market | malformed | **ok**: first requested ticker's quote has `last: NaN` | quote validator | `FUSE_FAULT` |
| audit | transport, not sticky | append #at fails, leaves no trace; later appends succeed | L4 write-ahead | `FUSE_FAULT`; no fill if #at ≤ `decision.authorized`; **exactly one** `run.finished` |
| audit | transport, sticky | #at and all later appends fail | L4 | `FUSE_FAULT` in the HTTP response and LabReport; **zero** `run.finished` (C5) |
| memory | any | `PortError` | ambient | **not a fault**: normal terminal code + `memory.degraded` |

### 13.5 Lab runner (`src/lab/`)

```ts
type Step =
  | { op: "run"; fixture?: string; expect?: StepExpect }          // fixture defaults to the scenario itself
  | { op: "approve"; hash?: "pending" | "wrong"; expect?: StepExpect }
  | { op: "reject"; expect?: StepExpect }
  | { op: "advance"; ms: number }                                  // FixedClock only, e.g. 24h01m
  | { op: "tick"; expect?: StepExpect };                           // autoguard tick on the pinned lane (stretch)

interface StepExpect {
  code?: TerminalCode | "PENDING_HUMAN_APPROVAL"; http?: 200 | 409;
  l1?: "pass" | "fail"; failedRules?: string[];
  sellQty?: number; notional?: number; newFills?: number;
  fault?: { service: ServiceName; kind: PortError["kind"] };
}

interface GateTrace {     // rebuilt FROM AUDIT EVENTS, not in-memory state: proves L4 tells the story
  L1: { status: "pass" | "fail" | "not_reached";
        claims: { url: string; quote: string; ok: boolean;
                  reason?: "url_not_retrieved" | "quote_not_found" | "quote_too_short" | "ticker_not_mentioned" | "stale" }[];
        vacuous?: true };
  sizing?: { category: string; severity: number; sellQty: number; notional: number };
  L2: { status: "pass" | "fail" | "not_reached";
        rules: { id: string; passed: boolean; observed: string; limit: string }[] };   // full checklist (§6)
  L3: { status: "auto" | "human" | "not_reached"; notional?: number; threshold: 1000;
        approval?: { id: string; candidateHash: string;
                     outcome: "pending" | "approved" | "rejected" | "expired" | "hash_mismatch" } };
  L4: { status: "pass" | "fail"; appended: number; runFinished: number; fault?: PortError };
}

interface InvariantChecks {
  chainVerify: InvariantCheck;        // verifyChain(scan()) true AND a tamper probe on a deep COPY → false
  projectionReplay: InvariantCheck;   // replay(fills.list()) deep-equals fills.projection()
  purity: InvariantCheck;             // each pure stage recomputed twice from the inputs in its audit event; canonical-equal to the recorded output
  ledgerIffExecuted: InvariantCheck;  // new trade fills iff code ∈ {AUTO_EXECUTED, APPROVED_AND_EXECUTED}
  writeAhead: InvariantCheck;         // every trade fill preceded by decision.authorized (same cid, L1+L2 passed)
  oneRunFinished: InvariantCheck;     // exactly one per cid (zero only under a sticky audit fault, C5)
  sizerBounds: InvariantCheck;        // sellQty ≤ floor(0.15 · heldQty)
  faultLeavesLedger: InvariantCheck;  // FUSE_FAULT → canonical fills before === after
  twinOnly: InvariantCheck;           // every run.started.provenance in the session is "twin"
  determinism: InvariantCheck;        // second fresh session → canonical-equal report (this field excluded)
}

interface LabReport {
  scenarioId: string; scenarioDigest: string;
  ok: boolean;                                    // every expectation and every invariant passed
  terminalCode: TerminalCode | "PENDING_HUMAN_APPROVAL";
  gateTrace: GateTrace;                           // last run step
  steps: { op: Step["op"]; cid?: string; code?: string; http?: number; gateTrace?: GateTrace }[];
  fills: readonly FillRecord[];                   // kind:"trade" only
  invariantChecks: InvariantChecks;
  mismatches: readonly string[];                  // expected vs actual, human-readable
  warnings: readonly string[];                    // e.g. unusedScriptTurns
  audit: readonly AuditEvent[];                   // session chain → crash-lab timeline
}

interface LabSession { step(s: Step): Promise<StepReport>; checks(full: boolean): Promise<InvariantChecks> }
function openSession(s: Scenario, env: { store: AuditPort; clock: FixedClock; purpose: "demo" | "lab" }): LabSession;
function runLab(s: Scenario): Promise<LabReport>;   // fresh store + FixedClock(s.asOf) + seed + all steps + checks(true)
```

**Seeding:** the scenario portfolio becomes a single `kind:"seed"` fill plus a `portfolio.seeded` event, so the projection always replays from fills. Cooldown counts `kind:"trade"` fills only (C4).

**One runner, three consumers** (all share `guardian/run`, `guardian/decide`, `lab/trace`, `lab/invariants`; only session lifetime differs):

| Consumer | Session | Store | Clock | Steps | Checks |
|---|---|---|---|---|---|
| (a) `deno task test` (one `Deno.test` per scenario, fails with `formatLabFailure(report)`) | fresh per scenario | fresh twin store | `FixedClock(asOf)` | all | all, incl. determinism |
| (b) demo buttons (`POST /api/runs {fixture}`; approve/reject routes) | one process-wide demo session, rebuilt by `POST /api/reset` | process-wide twin store | `FixedClock(DEMO_EPOCH)`, never advanced, so a second shock hits `cooldown_24h` | one `run` per click | chainVerify, projectionReplay, oneRunFinished, writeAhead returned with each response |
| (c) crash-lab panel (`GET /api/lab`, `POST /api/lab/:scenarioId`) | fresh per click; never touches demo or live state | fresh | `FixedClock(asOf)` | all | all; the UI renders the LabReport |

Lab sessions share no mutable state with other lanes and don't take the process mutex; a demo session does.

**Loader checks on the whole scenario set** (failures fail `deno task test`): ids unique and matching filenames; demo scenarios share the demo seed portfolio and `asOf`; **public-repo hygiene** — every URL on an RFC 2606 reserved domain (`example.com`/`.org`/`.net`, `.test`, `.invalid`); every ticker in `{MEGA, STU, ANCH}` plus targets `{SGOV, BIL, TQQQ}`; recorded live sessions never become committed scenarios (AGENTS.md).

### 13.6 Sponsor live adapters (stretch; behind env flags; never in the 90-second demo)

Shared rules: each adapter exports one factory `make<X>(cfg, fetchFn = fetch): <Port>`; vendor response types are module-private; the audit trail stores **mapped port values, never raw vendor JSON** (the mapped values are what the gates saw, which is what purity replay needs); keys reach adapters only through factory arguments and only `config.ts` reads `Deno.env`; `PortError.detail` sanitized (status/vendor error codes only); each adapter has a contract test with a stubbed `fetchFn` and a **synthetic** recorded response, asserting mapping, timeout (never-resolving stub) and that no key appears in any output.

| Adapter (flag) | Wire contract | Mapping into the port | Error mapping |
|---|---|---|---|
| **You.com** (`ALPHAFUSE_SEARCH=youcom`) | `POST https://api.you.com/v1/search`, header `X-API-Key` (verified against you.com docs 2026-12-05; `GET /v1/search` deprecated — never use; the drafted `api.ydc-index.io` endpoint is the old API, superseded). Body `{query, count: maxResults}`; ⚠ response field names pinned by contract test | each web/news result → `SearchHit`: `url`, `title`, `snippets` = the result's snippet list verbatim (fall back to `[description]`), `publisher` = lowercased host sans `www.`, `publishedAt` = vendor field or `null` (**never** `new Date()`), `id` = `yc_<hash of canonicalUrl>` | non-2xx → `http_status`; network → `transport`; schema mismatch → `malformed`; empty → `ok([])` |
| **OpenAI** (`ALPHAFUSE_LLM=openai`) | `POST https://api.openai.com/v1/chat/completions`, `Authorization: Bearer`; `{model: LLM_MODEL, messages, response_format:{type:"json_object"}, temperature:0}` | `choices[0].message.content` → `text`; `finish_reason` → `finish`; refusal → `finish:"refusal"`. **No `JSON.parse` here** — the core validator does it. The prompt is built by core from the `SignalBundle` and carries no scenario name; `LLM_MODEL` required, no default in code | as above; missing content → `malformed` |
| **Stooq** (`ALPHAFUSE_MARKET=stooq`; not a sponsor; daily CSV, no key) | last two closes → `{last, prevClose}` | non-2xx / empty → `transport` / `malformed`. Synthetic tickers have no live quotes (C7) |
| **MongoDB** (`ALPHAFUSE_DB=mongo`; dynamic `import("npm:mongodb")`) | `MONGODB_URI`; boot connect + `ping` within 5 s. Collections per §4: `audit_events` (unique `seq`; partial unique on `(correlationId)` where `kind="run.finished"`; hash computed in core — the unique `seq` rejects a forked second writer); `fills` + `portfolio` (one doc `_id:"current"`) written in one `withTransaction`, CAS `{version: expected}` (replica set needed; Atlas has one); `approvals` `findOneAndUpdate({_id, status:"pending", candidateHash})` as the CAS | duplicate key → `transport` (L4 → FUSE_FAULT); a CAS miss → `Cas{applied:false}` — a domain outcome, not an error |
| **Cognee** (`ALPHAFUSE_MEMORY=cognee`) | v1.0 API (verified 2026-12-05): `remember()` replaces the old `add → cognify` flow; `search` by query (chunk/text types). ⚠ base URL, auth header and search-type enum stay pinned to the adapter's contract test; SDK is Python, so the adapter is an HTTP-bridge, stretch-tier only | `remember` = remember-submission inside the 5 s deadline (graph building may finish later; the lesson becomes recallable eventually). `recall` = search results → `AmbientNote{text, tickers}`; vendor ids and graph nodes dropped | everything maps to `PortError`; core degrades because the port is ambient |

**Boot behavior (registry):**

| Condition | Behavior |
|---|---|
| flag value unknown | boot error |
| known value with no registered adapter (e.g. `llm=anthropic`, cut in §10) | **boot error**, exit 1: `no live adapter implemented; set twin`. Never a silent twin. `IMPLEMENTED` lists an adapter only once its contract test passes |
| adapter implemented but its key missing | boot error (not a mid-run fault) |
| a mixed load-bearing lane | boot error (C8) |
| `db=mongo` and connect/ping fails | twin store + red "AUDIT: twin" banner (§8). Boot-time only |
| `memory=cognee` unreachable | no boot probe; each call degrades |

### 13.7 Boundary rules for this layer

| Rule | Mechanism |
|---|---|
| Demo triggers always pinned, whatever the env flags say | `POST /api/runs {fixture}` → `Trigger demo` → `pinned.ts`, which doesn't import `config` — flags can't reach it. A demo run writes only to the demo twin store, never Mongo (C3) |
| API triggers follow the env flags | `POST /api/runs {live:true}` and auto-guard → the live set built at boot. No live lane → refused **409 `LIVE_LANE_UNAVAILABLE` before a cid is minted**. It never runs on twins |
| No mid-run fallback | 13.3: resolve once, lane separation, no catch-and-substitute, homogeneity, provenance assertion |
| Ambient services degrade, never block | memory errors → `[]` + `memory.degraded`; memory is never a gate input, so losing it can't unblock anything. In the live lane `memory=twin` means `provenance:"off"` (empty) — no synthetic lessons reach live prompts |
| Fail closed on every port | any `PortError` on search/llm/market/audit → `FUSE_FAULT`; any throw → `FUSE_FAULT`; exhaustive switch |
| No vendor types past the port | private vendor types; factories return port types; boundary test |
| Secrets | never in `PortError`, audit payloads, LabReport, `/api/state` or logs; adapter tests assert it |
| Clock | injected; `SystemClock` only in `services/live.ts`; pinned lanes use `FixedClock` |

### 13.8 Additions to and narrowings of earlier sections

- **C1 (Appendix):** drafted `src/services.ts`/`src/types.ts` superseded by `ports.ts`. Drafted `AuditStore.execute(proposal)` breaks §2's "store never takes domain proposals" and is removed; `TradeProposal.notional` breaks §1.1. Both rewritten, consistent with the Appendix.
- **C2 (§2):** adds `services/{ports,pinned,live,deadline}.ts`, `lab/`, `twins/fault.ts`, `tests/boundaries.test.ts`. Routes added: `POST /api/runs {live:true}`, `GET /api/lab`, `POST /api/lab/:scenarioId`.
- **C3 (§1.4, §4 "Mongo = venue"):** narrowed. Mongo receives **live-lane writes only**. Demo and lab runs use their own twin stores — synthetic fills can never sit in the live ledger or affect live cooldowns.
- **C4 (§4 `fills`):** adds `seq`, `ts`, `kind: "seed" | "trade"`. `cooldown_24h` counts `trade` fills only.
- **C5 (§9 "exactly one `run.finished`"):** holds for every fault except a **sticky** audit fault. When the venue is down, nothing can be logged: the run ends with zero `run.finished` and the fault is reported over HTTP or in the LabReport. That still honors "if it can't be logged, it doesn't happen."
- **C6 (§6 L1):** "verbatim substring" means inside **one** element of `snippets[]` — a quote can't span two passages. Both sides compare by `canonicalUrl`, so tracking parameters don't cause false blocks. "Mentions the ticker" is computed by core from title + snippets; a source-supplied ticker list is never trusted. `publishedAt: null` fails the freshness gate (unverifiable, never fabricated).
- **C7 (§10 cuts):** `anthropic` is accepted only so it can boot-fail with a clear message. The live lane needs a real-ticker paper portfolio (`scenarios/live-seed.json`, portfolio only, no news) — MEGA/STU/ANCH have no live quotes.
- **C8 (new):** search, llm and market must be homogeneous per lane, or boot fails. "Real OpenAI over the synthetic corpus" is deliberately impossible.
- **C9 (§6c restart):** literally true only for the twin store. With Mongo, a boot sweep transitions every `pending` approval to `expired, reason:"restart"` under a `boot_<ts>` cid, because its pin no longer exists.
- **C10 (§3 REVALIDATING):** a *dependency fault* during revalidation ends in `FUSE_FAULT` (not `POLICY_BLOCKED (stale)`) and closes the approval `expired, reason:"fault"`. A *rule failure* remains `POLICY_BLOCKED (stale)`.
- **Event kinds the lab depends on:** `run.started`, `portfolio.seeded`, `signals.collected`, `memory.degraded`, `proposal.received`, `gate.l1`, `materiality`, `sizing`, `gate.l2`, `gate.l3`, `approval.*`, `revalidation`, `decision.authorized`, `fill.appended`, `run.finished`. Each pure-stage event carries enough input to recompute its output for the purity check. If the store branch uses different names, map them 1:1.
