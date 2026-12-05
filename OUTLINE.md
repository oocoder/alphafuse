---
doc: OUTLINE
repo: alphafuse
purpose: Entry point for humans and LLMs. An index, NOT a spec; detail lives in the linked documents.
updated: 2026-12-05
how_to_read:
  - Read the solutions architect summary and the system diagram first; they describe the project as designed.
  - "Public repo: no secrets, credentials or PII ever. Team names and contact emails go on the hackathon submission form, never in this repo. AGENTS.md is the contract."
  - Status is current state only (3-6 short lines); follow Pointers for the architecture spec, attribution rules and repo hygiene.
  - When this file and a linked doc or the code disagree, the code and the linked doc win; fix this file.
how_to_update:
  - Keep this file at or under ~180 lines.
  - Never paste specs, procedures, rule tables, test matrices, logs or per-run evidence here; put detail in docs/ARCHITECTURE.md or other linked docs, and link them from Pointers.
  - On a checkpoint, replace Status (do not append) and bump `updated`; superseded text lives in git history.
  - Keep the summary and diagram true; never invent facts. Cite docs/ARCHITECTURE.md or the code.
  - Open work goes only in Open items.
  - Write in the house communication style: short direct sentences, no em dashes, contractions where natural.
sections: [Solutions architect summary, System diagram, Status, Open items, Pointers]
---

## Solutions architect summary

`alphafuse` is a portfolio circuit-breaker guardian built for the Agentic
Finance Hack (tokens&, Markets & Trading track): an agent that watches a paper
blue-chip portfolio against live news and, when verified negative evidence hits
a holding, proposes a bounded defensive trim into a Treasury ETF. Inputs are
signals; the output is a candidate; a candidate becomes a decision only after
the deterministic 4-layer fuse: L1 citation grounding (the URL and a verbatim
quote must exist in the retrieved results), L2 hard policy limits (pure
functions), L3 human sign-off above $1,000, L4 hash-chained audit. The LLM
only proposes. Authority lives in the gates, and the pitch is Risk Reversal:
it is architecturally impossible for this agent to hallucinate a trade or blow
up the portfolio.

Central decisions:
- **Model proposes, gates dispose.** The executor accepts only an
  `AuthorizedDecision` brand that one function constructs after L1 and L2 pass.
  The LLM supplies no numbers; its suggestions are logged and never used.
- **Deterministic enforcement at three levels.** Algorithmic (pure functions,
  injected clock, no I/O), architectural (type brand, single-flight mutex, one
  ledger writer), evidentiary (hash-chained events, public verify endpoint).
- **Digital twins behind every external service** (search, LLM, market data,
  audit, memory). One scenario format (`scenarios/*.json`) drives the test
  matrix, the demo buttons and the crash-lab panel; demo buttons pin fixtures
  and run offline whatever the env flags say; env flags swap in real sponsor
  APIs (You.com, MongoDB, Cognee) at the venue. Never fall back to twins
  mid-run on a live path.
- **Fills are the ledger of truth; the portfolio is a projection.** Paper
  execution only: no brokerage code exists anywhere.
- **Fail closed.** Any fault in a load-bearing dependency ends the run
  (`FUSE_FAULT`); if an action cannot be logged, it does not happen.

## System diagram

```mermaid
flowchart TB
  TRIG["Trigger: demo button, API call, or auto-guard tick"] --> RUN["Guardian run (state machine, one correlationId)"]
  RUN --> SIG["Signals: news (You.com), prices, portfolio"]
  SIG --> LLM["LLM proposes: action + risk claims, no numbers"]
  LLM --> L1{"L1 citation gate (pure): URL + verbatim quote in retrieved results"}
  L1 -- "fail" --> HB["HALLUCINATION_BLOCKED"]
  L1 -- "pass" --> SIZE["Deterministic sizing: severity, concentration, caps"]
  SIZE --> L2{"L2 policy rules (pure): trim %, notional, whitelist, cooldown"}
  L2 -- "fail" --> PB["POLICY_BLOCKED"]
  L2 -- "pass" --> L3{"L3 human-in-the-loop: notional under $1,000?"}
  L3 -- "auto" --> EX["Paper executor (two-leg fill, single writer)"]
  L3 -- "human" --> PEN["PENDING_HUMAN_APPROVAL (frozen payload + candidateHash)"]
  PEN -- "approve (re-run L2 under lock)" --> EX
  PEN -- "reject" --> REJ["REJECTED_BY_HUMAN"]
  EX --> DONE["APPROVED/AUTO_EXECUTED"]
  L4["L4 hash-chained audit wraps every transition; write-ahead: log before act"] -.- RUN
  TWIN["Digital twins (fixture-pinned for demos; env-flag swap for live sponsors)"] -.- SIG
```

Legend: solid edges are the decision path; dotted edges are cross-cutting
concerns. Every transition appends an audit event before the next stage starts.

## Status

- Submitted and live: form filed (working project URL points at the Vercel
  deploy), repo public and green (221/221), demo video published as a GitHub
  release asset (professional narrated cut, ~2:10).
- Deploy: zero-build `deno bundle` pipeline (`scripts/build-edge.ts`) served
  by Vercel's Node runtime with a Node (req,res) adapter; single ~247 kB
  `api/index.mjs` artifact. Design pass shipped (156px fuse light, 1080p fit).
- Docs current: docs/VIDEO.md records the video pipeline, verification gates
  and improvement backlog (`scripts/build-video.sh` re-renders in one
  command); docs/LIVE-LANE.md maps the live-lane twins and sponsor adapters
  for the second developer.
- Finalist demos 17:00 ET: live script in docs/SUBMISSION.md §5 against the
  hosted deploy; recorded cut is the fallback. Live-lane market adapter needs
  re-pointing first (public CSV routes now proof-of-work walled).

## Open items

- Operator sign-off, one consolidated approval:
  1. the original three decisions: sub-$1,000 auto-execute zone, synthetic
     tickers only (MEGA/STU/ANCH), cut-list ordering (twins-first core)
  2. the problem-space amendments: L1 freshness gate (72h), full-text
     materiality, single-publisher evidence always routes to a human
  3. the §13 service-layer decisions: demo runs never write to Mongo (C3),
     mixed lanes boot-fail (C8), a dead audit venue means zero `run.finished`
     (C5), a dependency fault during revalidation is `FUSE_FAULT` not stale
     policy (C10)
- After approval: merge the three foundation worktrees, migrate the 17
  scenario files to the §13 runtime schema (snippets arrays, quote time
  series, steps, turn-keyed scripts), then build the twins, lab runner and
  guardian against §13.

## Pointers

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): the full solution spec.
  Components and contracts, guardian state machine, data model, signal model,
  the gates, deterministic enforcement chain, boundary map, sizing math,
  failure containment, test matrix, 5.5-hour cut list, demo script, judge Q&A,
  §13 service layer and virtual lab (ports, twins, pinning, fault injection,
  lab runner, sponsor adapters), and the drafted-code bug list.
- [docs/VIDEO.md](docs/VIDEO.md): the demo video as a pipeline — beat map,
  build (`scripts/build-video.sh`), verification gates with measured
  thresholds, publish discipline, and the improvement backlog.
- [docs/LIVE-LANE.md](docs/LIVE-LANE.md): live-lane map for the second
  developer — twins and guarantees, sponsor adapters, fail-closed boot
  matrix, zero-key testing, env enable order.
- [README.md](README.md): project pitch with the live URL.
- [AGENTS.md](AGENTS.md): public-repo hard rules (no secrets, no PII), commit
  attribution contract (GitHub noreply author + one AI co-author trailer per
  commit), hackathon submission checklist.
- [.githooks/pre-commit](.githooks/pre-commit): tested secrets and PII guard
  for a public repo; install with `git config core.hooksPath .githooks`.
- [LICENSE](LICENSE): MIT.
