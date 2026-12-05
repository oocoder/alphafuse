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
