# Submission prep (Agentic Finance Hack, 2026-12-05)

Referenced from [OUTLINE.md](../OUTLINE.md). Everything needed to submit at 16:30 and demo at 17:00.
Facts verified against the event's Luma page (luma.com/financehack) and partner pages on 2026-12-05.

## 1. The clock (reverse plan)

| Time | What |
|---|---|
| 16:30 | Project submission (form at the venue; exact fields TBD there) |
| 16:00 | Submit early with all assets pasted; never queue at the deadline |
| 15:00–15:45 | Record the demo video (2 takes), upload unlisted, paste the link |
| 14:30–15:00 | Rehearse the 90s script twice on the twin path, hotkey reset between takes |
| 13:00–14:30 | Build hardening: crash lab green, staged reveal verified, sponsor clip recorded |
| 11:00 | Kickoff: press go on the repo that already runs end-to-end |

## 2. Submission assets (drafts ready to paste)

- **Title:** AlphaFuse
- **Tagline:** A portfolio circuit-breaker agent: it can propose, it can never blow up.
- **Short description:** AlphaFuse watches a paper portfolio against live news. When verified negative evidence hits a holding, the LLM proposes a bounded defensive trim into a Treasury ETF. A deterministic four-layer fuse decides: citation grounding, hard policy limits, human sign-off, hash-chained audit. The model has no authority. Worst case, a small defensive trim. That is the point.
- **Repo:** https://github.com/oocoder/alphafuse (public, MIT, README leads with the pitch)
- **Video:** https://github.com/oocoder/alphafuse/releases/tag/demo-video — ~2:10, 1080p, narrated product cut (smooth zooms, crossfades, whooshes, captions); the same asset name is re-clobbered on video updates so the submitted link never changes
- **Team names and emails:** go on the submission form only, never in the repo (AGENTS.md rule)

## 3. Judge map (who is at the table, what they will look for)

| Judge | Company | What they will check |
|---|---|---|
| Veljko Kovac | Cognee (Head of FDE) | the memory integration: v1.0 API (`remember()`, `search`), lessons are ambient and never citable |
| Patrick Donohoe | You.com (AI Engineer) | the search adapter: `POST /v1/search`, X-API-Key, snippets verbatim into L1 |
| Hunter Leath | Archil (Founder) | sandboxes and persistent storage for agents; an Archil S3 audit export wins this table |
| Douglas Luman, Noah Jenkins | Coder | technical implementation quality, reproducibility, clean repo |
| Jeffrey Chi, Francesco Coacci | Monk (AR automation) | finance-ops realism: does it look like something a finance team could run |

## 4. Sponsor integration proof (recorded clip, never in the 90s live demo)

One 60-90s recorded clip, screen-captured on the live lane with venue credits, linked from the README as "live sponsor path":

- **You.com**: `ALPHAFUSE_SEARCH=youcom` real search returning real news results feeding the same L1
- **OpenAI**: live LLM proposals (model named), same validator, same gates
- **MongoDB**: `ALPHAFUSE_DB=mongo` live venue: audit chain and fills in collections, `GET /api/audit/verify` walks the Mongo chain
- **Cognee**: `ALPHAFUSE_MEMORY=cognee` lessons remembered and recalled, ambient only
- **Archil** (stretch): S3-compatible export of the audit chain to an Archil disk; one line in the clip, founder is judging

If the live lane misbehaves at the venue, the clip is the fallback proof and the demo stays twins.

## 5. The 90-second demo script (twins, offline, fixed pace)

Where: any browser, https://alphafuse.vercel.app (hosted, single-bundle) or
`deno task start` locally. Screen: the 3-column UI. VO lines below (house style,
no em dashes). Reset (hotkey R) before the take.

1. **0–10s, portfolio:** "This is AlphaFuse, a portfolio circuit-breaker guardian. The portfolio is paper, the agent is real, and authority lives in gates, not in the model."
2. **10–35s, Verified Market Shock:** "A guidance cut on MEGA, verified against the retrieved source. The model proposed the trim. The fuse sized it: thirty-one shares, about five thousand dollars. Over the auto limit, so it waits for a human. I approve. Two legs: sell MEGA, buy the Treasury ETF. Executed, logged, hash-chained."
3. **35–50s, Unverified Rumor:** "Now a rumor. The citation looks real, but the source is not in what we retrieved. Level one blocks it. Nothing executes."
4. **50–60s, Cooldown:** "The same shock comes back, and it is still true. The cooldown blocks it anyway. Even true news cannot make it overtrade."
5. **60–70s, Quiet Day:** "A quiet day. No evidence, no trade. The agent is not paid to be busy."
6. **70–90s, Audit:** "Every step is on an append-only, hash-chained audit trail, one correlation id per run, verifiable by anyone. It is LULD for your portfolio, and it is architecturally impossible for the model to hallucinate a trade."

Recording notes: `Cmd+Shift+5`, 1080p, one window; two takes, keep the better; no timer theater (UI replays events at fixed pace); Wi-Fi off to prove it.

## 6. Finalist demo at 17:00

Same script, performed live. If selected: same twin path, same reset discipline, same order of beats. Q&A crib sheet: [docs/ARCHITECTURE.md §12](ARCHITECTURE.md). The one-line close: "Give an agent too little authority and it's useless. Too much and it's dangerous. We built the balance."
