/**
 * Scenario loader — the single source of truth behind the demo buttons, the
 * crash lab and the deterministic test matrix (ARCHITECTURE.md §9, §13.5).
 *
 * One JSON file per scenario. Per-file schema validation lives in
 * lab/scenario.ts (§13.2). THIS module adds the loader-set checks, which fail
 * `deno task test` for the whole scenario directory when they do not hold:
 *
 *   - ids unique and matching filenames (per-file binding is enforced by the
 *     validator; this is the belt that nothing was silently skipped);
 *   - demo scenarios share the demo seed portfolio and asOf, with unique
 *     positive orders (§13.5, demo session semantics §11);
 *   - public-repo hygiene: every URL (corpus + claim citations) sits on an
 *     RFC 2606 reserved domain (example.com/.org/.net or .test/.example/
 *     .invalid/.localhost);
 *   - ticker whitelist: {MEGA, STU, ANCH} + defense targets {SGOV, BIL} +
 *     blocked exotic {TQQQ} — except portfolio-only live-lane seeds (§13.8
 *     C7), which carry real tickers and no news;
 *   - execution-shaped completeness: wherever a scenario trades (any step or
 *     expectation ending in AUTO_EXECUTED / APPROVED_AND_EXECUTED), SGOV and
 *     BIL quotes must exist for the two-leg defense fill;
 *   - a scripted scenario's llmScript must never be exhausted by its steps.
 *
 * The loader READS + VALIDATES and nothing else: no clock, no network, no
 * store access, no defaults filled in. Deterministic: same directory bytes →
 * same sorted scenario array.
 */

import {
  EXECUTING_CODES,
  parseScenarioFile,
  Scenario,
  ScenarioValidationError,
  StepExpect,
} from "./scenario.ts";

// ---------------------------------------------------------------------------
// Set-level constants
// ---------------------------------------------------------------------------

/** Tickers allowed in lab/demo scenarios: synthetic names + Treasury ETFs + blocked exotic (§13.5). */
export const TICKER_WHITELIST: readonly string[] = [
  "MEGA",
  "STU",
  "ANCH",
  "SGOV",
  "BIL",
  "TQQQ",
];

/** RFC 2606 reserved TLDs and the special-use example domains. */
const RESERVED_TLDS: readonly string[] = ["test", "example", "invalid", "localhost"];
const RESERVED_DOMAINS: readonly string[] = ["example.com", "example.org", "example.net"];

/** Defense tickers that must be quoted wherever a scenario trades (two-leg fills). */
const DEFENSE_TICKERS: readonly string[] = ["SGOV", "BIL"];

/** Directory of the scenario JSONs — ../scenarios/ relative to this module.
 * Cwd-first with module-relative fallback: on Vercel the include-files layout
 * is project-root relative, and locally cwd is the repo root anyway. */
export function scenariosDir(): string {
  const fromCwd = `${Deno.cwd()}/src/scenarios/`;
  try {
    Deno.readDirSync(fromCwd);
    return fromCwd;
  } catch {
    return new URL("../scenarios/", import.meta.url).pathname;
  }
}

const SCENARIO_FILE_RE = /^[a-z0-9][a-z0-9-]*\.json$/;

// ---------------------------------------------------------------------------
// URL hygiene (RFC 2606)
// ---------------------------------------------------------------------------

/**
 * True if the hostname of `url` sits on an RFC 2606 reserved domain:
 * any subdomain of example.com/org/net, or a reserved TLD
 * (.test/.example/.invalid/.localhost). Anything resolveable in the real
 * world (news sites, vendor APIs, a company blog) fails.
 */
export function isReservedHostUrl(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  host = host.replace(/\.+$/, "");
  if (RESERVED_DOMAINS.includes(host)) return true;
  for (const domain of RESERVED_DOMAINS) {
    if (host.endsWith(`.${domain}`)) return true;
  }
  const labels = host.split(".");
  const tld = labels[labels.length - 1];
  return RESERVED_TLDS.includes(tld);
}

function everyUrlReserved(s: Scenario): string[] {
  const offenders: string[] = [];
  for (const entry of s.corpus) {
    if (!isReservedHostUrl(entry.url)) offenders.push(entry.url);
  }
  if (s.llmScript) {
    for (const turn of s.llmScript) {
      if (!turn.reply) continue;
      for (const claim of turn.reply.claims) {
        if (!isReservedHostUrl(claim.sourceUrl)) offenders.push(claim.sourceUrl);
      }
    }
  }
  return offenders;
}

// ---------------------------------------------------------------------------
// Ticker whitelist
// ---------------------------------------------------------------------------

function tickersOf(s: Scenario): Set<string> {
  const out = new Set<string>();
  for (const p of s.portfolio.positions) out.add(p.ticker);
  for (const ticker of Object.keys(s.quotes)) out.add(ticker);
  if (s.llmScript) {
    for (const turn of s.llmScript) {
      if (turn.reply?.ticker) out.add(turn.reply.ticker);
      if (turn.reply?.target) out.add(turn.reply.target);
      for (const claim of turn.reply?.claims ?? []) out.add(claim.ticker);
    }
  }
  if (s.memory) {
    for (const note of s.memory) {
      for (const t of note.tickers) out.add(t);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Set-level checks (§13.5) — pure, over loaded scenarios
// ---------------------------------------------------------------------------

/**
 * Runs the §13.5 loader-set checks over an already-validated scenario list.
 * `filenames` are the files the scenarios were loaded from, aligned by index.
 * Throws ScenarioValidationError on the first violated check.
 */
export function runSetChecks(
  scenarios: Scenario[],
  filenames: string[],
): void {
  // 1. ids unique + matching filenames + sorted by id.
  const seenIds = new Set<string>();
  for (let i = 0; i < scenarios.length; i++) {
    const s = scenarios[i];
    const name = filenames[i];
    const stem = name.replace(/\.json$/, "");
    if (s.id !== stem) {
      throw new ScenarioValidationError(
        `scenarios/${name}: scenario id ${JSON.stringify(s.id)} does not match filename stem`,
      );
    }
    if (seenIds.has(s.id)) {
      throw new ScenarioValidationError(
        `scenarios/${name}: duplicate scenario id ${s.id}`,
      );
    }
    seenIds.add(s.id);
  }
  for (let i = 1; i < scenarios.length; i++) {
    if (!(scenarios[i - 1].id < scenarios[i].id)) {
      throw new ScenarioValidationError(
        `scenarios/: loader output must be sorted by id (${scenarios[i - 1].id} !< ${scenarios[i].id})`,
      );
    }
  }

  const demoScenarios = scenarios.filter((s) => s.demo !== undefined);

  // 2. demo scenarios share the demo seed portfolio and asOf; orders unique.
  const demoOrders = new Set<number>();
  let demoSeed: { asOf: string; portfolioJson: string } | null = null;
  for (const s of demoScenarios) {
    if (demoOrders.has(s.demo!.order)) {
      throw new ScenarioValidationError(
        `scenarios/${s.id}: duplicate demo order ${s.demo!.order}`,
      );
    }
    demoOrders.add(s.demo!.order);
    const portfolioJson = JSON.stringify(s.portfolio);
    if (demoSeed === null) {
      demoSeed = { asOf: s.asOf, portfolioJson };
    } else {
      if (s.asOf !== demoSeed.asOf) {
        throw new ScenarioValidationError(
          `scenarios/${s.id}: demo scenarios must share the demo asOf ${demoSeed.asOf}`,
        );
      }
      if (portfolioJson !== demoSeed.portfolioJson) {
        throw new ScenarioValidationError(
          `scenarios/${s.id}: demo scenarios must share the demo seed portfolio`,
        );
      }
    }
  }

  for (let i = 0; i < scenarios.length; i++) {
    const s = scenarios[i];
    const name = filenames[i];
    const isSeed = s.corpus.length === 0 && s.llmScript === undefined;

    // 3. public-repo hygiene: every URL on an RFC 2606 reserved domain.
    const offenders = everyUrlReserved(s);
    if (offenders.length > 0) {
      throw new ScenarioValidationError(
        `scenarios/${name}: url not on an RFC 2606 reserved domain: ${offenders[0]}`,
      );
    }

    // 4. ticker whitelist (portfolio-only live-lane seeds exempt — §13.8 C7).
    if (!isSeed) {
      for (const t of tickersOf(s)) {
        if (!TICKER_WHITELIST.includes(t)) {
          throw new ScenarioValidationError(
            `scenarios/${name}: ticker ${JSON.stringify(t)} outside the synthetic-ticker whitelist ${JSON.stringify(TICKER_WHITELIST)}`,
          );
        }
      }
    }

    // 5. SGOV/BIL quoted wherever the scenario trades (two-leg defense fill).
    const trades = tradesInScenario(s);
    if (trades) {
      if (!isSeed) {
        for (const t of DEFENSE_TICKERS) {
          if (!s.quotes[t]) {
            throw new ScenarioValidationError(
              `scenarios/${name}: scenario trades, but ${t} has no quote series for the defense leg`,
            );
          }
        }
      }
      // The proposed rotate-into asset must be quoted too (market data for the proposed leg).
      if (s.llmScript) {
        for (const turn of s.llmScript) {
          const target = turn.reply?.target;
          if (target && !s.quotes[target]) {
            throw new ScenarioValidationError(
              `scenarios/${name}: llmScript target ${target} has no quote series`,
            );
          }
        }
      }
    }
  }
}

function tradesInScenario(s: Scenario): boolean {
  if (EXECUTING_CODES.includes(s.expected.code as never)) return true;
  for (const step of s.steps ?? []) {
    const code = (step as { expect?: StepExpect }).expect?.code;
    if (code && EXECUTING_CODES.includes(code as never)) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Loader
// ---------------------------------------------------------------------------

/**
 * Loads + validates every scenarios/*.json in `dir`, runs the §13.5 set
 * checks, returns scenarios sorted by id. Pure: reads files only, no clock,
 * no network, no caching.
 */
export async function loadScenarios(dir: string): Promise<Scenario[]> {
  const filenames: string[] = [];
  for await (const entry of Deno.readDir(dir)) {
    if (entry.isFile && SCENARIO_FILE_RE.test(entry.name)) {
      filenames.push(entry.name);
    }
  }
  filenames.sort();
  const scenarios: Scenario[] = [];
  for (const name of filenames) {
    const raw = await Deno.readTextFile(`${dir}/${name}`);
    scenarios.push(parseScenarioFile(name, raw));
  }
  runSetChecks(scenarios, filenames);
  scenarios.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return scenarios;
}
