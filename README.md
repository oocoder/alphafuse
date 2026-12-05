# AlphaFuse

> A portfolio circuit-breaker agent: it can propose. It can never blow up.

**Try it live: [alphafuse.vercel.app](https://alphafuse.vercel.app)** — the full
demo, hosted. No install, no keys.

AlphaFuse watches a paper blue-chip portfolio against the news. When *verified*
negative evidence hits a holding, an LLM proposes a bounded defensive trim into
a Treasury ETF. A deterministic four-layer fuse decides whether the proposal
becomes a decision. The model has no authority: it supplies no numbers, it can
not mint an executable trade, and worst case is a small defensive trim.

Give an agent too little authority and it's useless. Too much and it's
dangerous. AlphaFuse is the balance, built.

## Why it is architecturally impossible for the model to hallucinate a trade

- **The executor accepts one type**, `AuthorizedDecision`, that exactly one
  function (`fuse/authorize.ts`) can construct, and only after the citation
  gate and the policy gate pass. There is no code path from model output to the
  ledger that skips it.
- **The LLM supplies no numbers.** Any numbers it emits are captured in
  `llmSuggested`, logged, and never used. Sizing is pure math over verified
  text: severity, concentration factor, caps.
- **Evidence must exist, verbatim, and fresh.** Every claim's URL must be in
  what we actually retrieved, its quote must appear character-for-character
  inside a retrieved snippet, and it must clear a 72-hour freshness window.
  One fabricated or stale citation blocks the whole proposal.
- **One writer, one ledger.** Fills are append-only; the portfolio is a
  projection, replayable from fills. Every transition appends a hash-chained
  audit event *before* the next step: if it cannot be logged, it does not
  happen. A public verify endpoint walks the chain.
- **Humans own the gray zone.** Under $1,000 with corroborated evidence
  (two independent publishers) the system may auto-execute. Single-source
  evidence always goes to a human, whatever the size. Approval binds a frozen
  candidate hash, and execution re-runs the policy under the lock.

Exchanges solved this for markets with deterministic circuit breakers: SEC
Rule 7.12 halts at 7/13/20% declines, LULD bands at 5/10%. Broker-dealers are
required to run pre-trade risk checks under Rule 15c3-5. AlphaFuse brings the
same doctrine to an agent: it is a miniature 15c3-5 with a kill switch. And the
market already priced what happens without it: one fake AP tweet erased ~$136B
in three minutes on a single uncorroborated source; Knight Capital lost $460M
in 45 minutes to an unguarded automation path.

## The four layers

| Layer | Gate | What it enforces |
|---|---|---|
| **L1** | Citation grounding (pure) | URL in retrieved results; verbatim quote inside one snippet; ticker mentioned; 72h freshness; zero claims or any failure blocks everything |
| **L2** | Policy registry (pure, zero-dep) | Trim ≤ 15%, notional ≤ $25k, target ∈ {SGOV, BIL}, 24h cooldown, one open proposal per ticker, double sizing ceiling; every rule evaluated, every failure listed |
| **L3** | Human-in-the-loop | Corroborated < $1,000 auto; anything else to a human; hash-bound approvals, revalidated at execution under the lock |
| **L4** | Audit (append-only, hash-chained) | Write-ahead: `decision.authorized` precedes every fill; `GET /api/audit/verify` walks the chain |

The only probabilistic component is the proposal itself. Everything between
proposal and portfolio mutation is deterministic code that fails closed. The
LLM is the perceptual sensor; deterministic code is the circuit breaker. You
don't ask a circuit breaker to read the news, and you don't let a sensor rewire
the breaker.

## Run it

Zero API keys, fully offline. The demo runs on fixture-pinned digital twins of
every external service (search, LLM, market data, audit venue, memory), so the
same repo behaves identically with Wi-Fi off.

```sh
deno task start   # server + UI at http://localhost:8787
deno task test    # the full deterministic gate, twins only
```

The hosted instance is the same app bundled to a single serverless function
(scripts/build-edge.ts): UI and fixtures inlined, twin-only, no fs, no env.

Try to break it: the crash lab runs adversarial scenarios on the twins —
fabricated citations, stale news, prompt-injected articles, exotic targets,
dependency faults mid-run — and checks eleven invariants after every run,
including that the ledger is byte-identical after any fault and that reports
are deterministic.

## UI / Storybook

The `ui/` layer is vanilla HTML/CSS/JS, so its components are developed and reviewed
in isolation through Storybook (`@storybook/html-vite`). It is a **dev-only tool**: the
Deno server, the edge bundle and the deployed function never import it, and build output
(`node_modules/`, `storybook-static/`) is gitignored.

```sh
npm ci                   # once, installs the dev-only Storybook toolchain
npm run storybook        # dev server at http://localhost:6006
npm run build-storybook  # static build into storybook-static/ (not committed)
```

Stories live in `ui/stories/`, grouped by kind (e.g. `ui/stories/primitives/`), one
`*.stories.js` file per component. `.storybook/preview.js` imports `ui/style.css` — the
single source of design tokens, never copied — and installs a decorator that reproduces
the body-level state the app's CSS depends on (`body:has(#fuse-light.amber)` re-points
`--fuse`), so a component looks in isolation exactly as it looks in the app.

To add one: create `ui/stories/<group>/<name>.stories.js`, default-export a meta with
`title`, `tags: ["autodocs"]`, a `render(args)` returning the **real** markup from
`ui/index.html` / `ui/app.js` (mirror it; do not invent new classes), and `argTypes` for
whatever varies (tone, label, state). Export one named story per state. Data must be
synthetic — this repo is public: no secrets, no PII, no real account identifiers.

Note: Deno auto-discovers the root `package.json`, so Storybook's npm dependencies also
appear in `deno.lock`. Nothing in `main.ts`, `src/`, `api/` or `scripts/` imports them.

## Live sponsors (env-flagged, never silently substituted)

`ALPHAFUSE_SEARCH/LLM/MARKET/DB/MEMORY` swap any twin for a real adapter:
You.com search (`POST /v1/search`), OpenAI proposals, MongoDB as the audit and
fill venue, Cognee v1.0 memory (`remember`/`search`, ambient only — memory can
never be cited). A live lane that cannot be fully built fails at boot; it never
falls back to twins mid-run. Demo buttons always run pinned fixtures.

## Ticker feed (display-only)

`GET /api/feed` (optional `?ticker=`) returns headlines for the tickers the
portfolio currently holds: `{items, degraded}`, always HTTP 200. Items are
derived from the existing `SearchPort` lane — attributed only to held tickers
they actually mention, deduped by canonical URL, newest first with undated
items last, capped at 50. A failing news lane returns an empty list with
`degraded: true`; it never 500s and never raises a fuse or run fault.

The feed has **no authority**. It is not a signal: it cannot reach the fuse,
the LLM prompt, the citation gate or memory, and feed reads write nothing to
the audit chain (the same treatment the other display-only read, `GET
/api/state`, gets — the chain exists to make decision authority traceable, and
the feed has none). `tests/boundaries.test.ts` enforces the isolation. Treat
the headlines as untrusted: they are not evidence for trades.

**OPEN QUESTION Q-1 (recorded, not decided).** Is the existing `SearchPort`
(twin fixtures + You.com live) the intended data source for the ticker feed, or
is a dedicated news/feed provider wanted? Nothing in this repo provides
per-ticker news other than `SearchPort`. This change deliberately does NOT
pick or add a provider, key, or paid API; the `FeedPort` interface
(`src/feed/ports.ts`) exists so a dedicated source can be dropped in later
without touching the API or the UI.

## Honest limits

- Matching quotes prove provenance and freshness, not truth. Ambiguous or
  single-source evidence goes to a human.
- Append-only and hash-chained means publicly verifiable, not
  administrator-proof.
- This is a paper ledger. There is no brokerage code, no order routing, no
  credentials anywhere in this repo.
- We claim risk containment, not returns.

## More

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — the design of record: the
  state machine, the enforcement chain, the boundary map, the sizing math, the
  test matrix, the judge Q&A.
- [docs/SUBMISSION.md](docs/SUBMISSION.md) — demo script and judge map.

MIT — see [LICENSE](LICENSE). Built during the Agentic Finance Hack (tokens&,
New York) for the Markets & Trading track.
