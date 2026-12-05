# AGENTS.md — alphafuse

Open-source hackathon project for the **Agentic Finance Hack** (tokens&, Dec 5, NYC).
This repository is **public**. Everything committed here must be safe to publish.

## Hard rules (public repo)

1. **No credentials, secrets, tokens, or keys** — never in code, config, docs,
   comments, or commit messages. API keys live in `.env` (gitignored) with a
   sanitized `.env.example` committed instead. If a secret ever lands in git
   history, rotate it immediately — do not just delete the file.
2. **No PII** — no real names beyond public team attribution, no personal emails,
   phone numbers, account numbers, or client data. Use synthetic/mock data in
   demos, fixtures, and screenshots. Team member names + contact emails are
   submitted with the hackathon entry, NOT stored in this repo.
3. **No proprietary code** — only code we have the right to publish.

## Attribution (every commit)

- **Author** = git identity `Alex <1989220+oocoder@users.noreply.github.com>`
  (GitHub noreply standard; already configured). Never change `user.email` to a
  personal or placeholder address.
- **Exactly one AI co-author trailer** as the last line of every commit message:

  ```
  Co-Authored-By: <harness> (<model>) <vendor address>
  ```

  Examples for the harnesses used in this repo:
  - `Co-Authored-By: Ollama/PI (glm-5.3) <noreply@pensi.work>`
  - `Co-Authored-By: Claude (opus 5.5) <noreply@anthropic.com>`
  - `Co-Authored-By: Codex (gpt-6.2 astra) <noreply@openai.com>`

  If `AGENT_COAUTHOR` is set, use its value verbatim. Never put a person's
  address in this line.

- Write commit messages with real line breaks (`git commit -F file` or heredoc),
  never literal `\n`.

## Hackathon submission checklist (submitted via event form, not this repo)

- GitHub repository (public, reviewers can access)
- Short demo video with shareable link
- What you built + tools used
- Team names and contact emails

## Conventions

- Keep the working tree clean: commit early and often, small logical commits.
- Any live API used in the demo should work in read-only or sandboxed mode, or
  degrade gracefully with mock data so the project still runs for anyone
  cloning the repo with zero setup beyond `cp .env.example .env`.
