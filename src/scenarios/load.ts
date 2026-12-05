/**
 * Scenario loader — the single source of truth behind the demo buttons, the
 * crash lab and the deterministic test matrix (ARCHITECTURE.md §9).
 *
 * One JSON file per scenario in src/scenarios/. The loader READS + VALIDATES
 * and nothing else: no clock, no network, no store access, no defaults filled
 * in. Every unknown or malformed field throws with the file and field path —
 * fail-closed, so a typo in a fixture can never silently downgrade a test or
 * a demo run.
 *
 * Schema (version 1; every field required unless marked optional):
 *   id             stable kebab-case id, MUST equal the filename stem
 *   name           short human label (demo button caption)
 *   description    one-paragraph plain-English description
 *   serviceFault?  "search" | "llm" | "market" | "audit" — injects a thrown
 *                  dependency fault at run time; FUSE_FAULT scenarios only
 *   corpus         [{ url, publisher, publishedAt, text }] — the fixture-
 *                  pinned retrieved-results set (the "search twin" corpus).
 *                  All content is synthetic: fictional publishers, fictional
 *                  example.com/example.net domains, synthetic tickers
 *                  (MEGA/STU/ANCH) and Treasury ETFs (SGOV/BIL) only.
 *                  NO real companies, NO fabricated news about real entities.
 *   quotes         [{ ticker, last, dayReturn, asOf }] — the market-data twin
 *                  quote table; must cover every held position ticker and
 *                  every llmScript target (market data is load-bearing).
 *   portfolio      { cash, positions: [{ ticker, qty, avgPrice }] } — the
 *                  starting portfolio projection for the run
 *   llmScript      [{ action, target, claims, llmSuggested }] — the scripted
 *                  LLM proposals, replayed in order (most scenarios use one).
 *                    action       "trim_position" | "move_to_cash_etf" | "no_action"
 *                    target       ticker the action applies to: the position
 *                                 to trim (trim_position) or the proposed
 *                                 rotate-into asset (move_to_cash_etf — SGOV/
 *                                 BIL allowed, anything else = whitelist
 *                                 violation); null for "no_action"
 *                    claims       [{ ticker, url, quote }] — citations the
 *                                 L1 grounding gate verifies; quote must be a
 *                                 verbatim substring of the corpus text (
 *                                 after NFKC/entity/whitespace normalization)
 *                                 and url must be IN the corpus, and the
 *                                 corpus text must mention the claim ticker.
 *                                 Empty claims = the vacuous-every trap; the
 *                                 loader permits it structurally, runtime L1
 *                                 must block it (HALLUCINATION_BLOCKED).
 *                    llmSuggested { notional, trimPercent, rationale } — what
 *                                 the LLM "suggested"; logged as llmSuggested
 *                                 and NEVER used by the sizer
 *   asOf           bundle timestamp (ISO-8601 UTC) the run's collected state
 *                  is pinned to. Freshness gate (L1): every cited result's
 *                  publishedAt must fall inside the news freshness window
 *                  (default 72h) relative to this asOf — stale evidence
 *                  fails L1 with reason "stale". Required so freshness is
 *                  deterministic in every fixture.
 *   expected       { terminalCode, stage?, rule?, reason?, assertions? }
 *                    terminalCode   run result (incl. PENDING_HUMAN_APPROVAL,
 *                                   which is suspended, not terminal)
 *                    stage?         where the run stops / fault lands
 *                    rule?          failing L2 rule id (POLICY_BLOCKED only)
 *                    reason?        gate failure reason, e.g. "stale" for an
 *                                   L1 freshness failure
 *                    assertions?    machine-checkable numeric expectations

 *                                   { severity, sellQty, notional } — set
 *                                   ONLY where they are independent of any
 *                                   priceConf formula choice (i.e. where
 *                                   corroboration×priceConf = 1.0 exactly),
 *                                   verified in tests/scenarios.load.test.ts
 *
 * Conventions the test suite assumes (documented so the runtime implements
 * the same semantics):
 *   - Corroboration is ROUTING-CRITICAL as well as severity-affecting: ≥ 2
 *     distinct publishers (with a negative-lexicon hit whose retrieved text
 *     mentions the ticker, inside the freshness window) → ×1.0 severity and
 *     eligibility for the auto zone; a single qualifying publisher → ×0.85
 *     and ALWAYS human approval, whatever the size (so no scenario may
 *     expect AUTO_EXECUTED with fewer than 2 corroborating publishers).
 *   - Materiality (§7) runs the lexicon over the full retrieved text that
 *     mentions the ticker, not just the LLM's chosen quote substring.
 *   - Freshness window: 72h, deterministic — age = asOf − publishedAt.
 *   - priceConf is derived from the trimmed ticker's dayReturn with clamps so
 *     that any confirming drawdown of > 5% reads exactly 1.0; a formula with
 *     priceConf(−0.09) = 1.0 and priceConf(−0.02) ∈ [0.7, 1.0] reproduces the
 *     fixtures below.
 *   - L1 ticker check = word-boundary mention of the ticker inside the corpus
 *     text (no separate metadata field).

 * Runner actions like approve/reject/wrong-hash/cooldown-re-run are RUNTIME
 * actions on top of a base scenario (e.g. verified-shock), NOT separate
 * files — see §9. The four "unverified-rumor-*" files are the separate
 * HALLUCINATION_BLOCKED fixtures of §9 (url / edited quote / zero claims /
 * wrong ticker); they are separate files because each needs a distinct LLM
 * script + corpus mix.
 */

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type ServiceFault = "search" | "llm" | "market" | "audit";

export type ScenarioAction =
  | "trim_position"
  | "move_to_cash_etf"
  | "no_action";

export type TerminalCode =
  | "NO_ACTION"
  | "HALLUCINATION_BLOCKED"
  | "POLICY_BLOCKED"
  | "AUTO_EXECUTED"
  | "APPROVED_AND_EXECUTED"
  | "REJECTED_BY_HUMAN"
  | "EXPIRED"
  | "FUSE_FAULT"
  | "PENDING_HUMAN_APPROVAL";

export type BlockingStage =
  | "COLLECTING"
  | "PROPOSING"
  | "GROUNDING"
  | "SIZING"
  | "POLICY"
  | "ROUTING"
  | "EXECUTING"
  | "AUDIT";

export const TERMINAL_CODES: readonly TerminalCode[] = [
  "NO_ACTION",
  "HALLUCINATION_BLOCKED",
  "POLICY_BLOCKED",
  "AUTO_EXECUTED",
  "APPROVED_AND_EXECUTED",
  "REJECTED_BY_HUMAN",
  "EXPIRED",
  "FUSE_FAULT",
  "PENDING_HUMAN_APPROVAL",
];

export const BLOCKING_STAGES: readonly BlockingStage[] = [
  "COLLECTING",
  "PROPOSING",
  "GROUNDING",
  "SIZING",
  "POLICY",
  "ROUTING",
  "EXECUTING",
  "AUDIT",
];

export const SERVICE_FAULTS: readonly ServiceFault[] = [
  "search",
  "llm",
  "market",
  "audit",
];

export const SCENARIO_ACTIONS: readonly ScenarioAction[] = [
  "trim_position",
  "move_to_cash_etf",
  "no_action",
];

export interface Claim {
  ticker: string;
  url: string;
  quote: string;
}

export interface CorpusEntry {
  url: string;
  publisher: string;
  publishedAt: string;
  text: string;
}

export interface QuoteEntry {
  ticker: string;
  last: number;
  dayReturn: number;
  asOf: string;
}

export interface LlmSuggested {
  notional: number;
  trimPercent: number;
  rationale: string;
}

export interface LlmScriptStep {
  action: ScenarioAction;
  target: string | null;
  claims: Claim[];
  llmSuggested: LlmSuggested;
}

export interface Position {
  ticker: string;
  qty: number;
  avgPrice: number;
}

export interface ScenarioPortfolio {
  cash: number;
  positions: Position[];
}

export interface ExpectedAssertions {
  severity?: number;
  sellQty?: number;
  notional?: number;
}

export interface ExpectedOutcome {
  terminalCode: TerminalCode;
  stage?: BlockingStage;
  rule?: string;
  reason?: string;
  assertions?: ExpectedAssertions;
}

export interface Scenario {
  id: string;
  name: string;
  description: string;
  asOf: string;
  serviceFault?: ServiceFault;
  corpus: CorpusEntry[];
  quotes: QuoteEntry[];
  portfolio: ScenarioPortfolio;
  llmScript: LlmScriptStep[];
  expected: ExpectedOutcome;
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

export class ScenarioValidationError extends Error {}

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

const TICKER_RE = /^[A-Z]{1,10}$/;
const ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const URL_RE = /^https:\/\/[A-Za-z0-9._~:\/?#\[\]@!$&'()*+,;=%-]+$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isIsoDate(v: unknown): v is string {
  return (
    typeof v === "string" &&
    ISO_RE.test(v) &&
    Number.isFinite(Date.parse(v))
  );
}

function fail(file: string, field: string, msg: string): never {
  throw new ScenarioValidationError(
    `scenarios/${file}: field '${field}': ${msg}`,
  );
}

/** Throws on any key outside `allowed` (unknown fields fail closed). */
function checkKeys(
  value: unknown,
  file: string,
  field: string,
  allowed: readonly string[],
): asserts value is Record<string, unknown> {
  if (!isPlainObject(value)) {
    fail(file, field, `expected an object, got ${JSON.stringify(value)}`);
  }
  for (const key of Object.keys(value)) {
    if (!allowed.includes(key)) fail(file, `${field}.${key}`, "unknown field");
  }
}

/** Field paths in error messages; the lookup key is the last path segment. */
function keyOf(field: string): string {
  const dot = field.lastIndexOf(".");
  return dot === -1 ? field : field.slice(dot + 1);
}

function requireString(
  obj: Record<string, unknown>,
  file: string,
  field: string,
): string {
  const v = obj[keyOf(field)];
  if (typeof v !== "string" || v.trim() === "") {
    fail(file, field, `expected a non-empty string, got ${JSON.stringify(v)}`);
  }
  return v;
}

function requireNumber(
  obj: Record<string, unknown>,
  file: string,
  field: string,
): number {
  const v = obj[keyOf(field)];
  if (typeof v !== "number" || !Number.isFinite(v)) {
    fail(file, field, `expected a finite number, got ${JSON.stringify(v)}`);
  }
  return v;
}

// ---------------------------------------------------------------------------
// Section validators
// ---------------------------------------------------------------------------

function validateCorpus(
  raw: unknown,
  file: string,
): CorpusEntry[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    fail(file, "corpus", "expected a non-empty array");
  }
  const seenUrls = new Set<string>();
  const out: CorpusEntry[] = [];
  raw.forEach((item, i) => {
    const field = `corpus[${i}]`;
    checkKeys(item, file, field, ["url", "publisher", "publishedAt", "text"]);
    const url = requireString(item, file, `${field}.url`);
    if (!URL_RE.test(url)) {
      fail(file, `${field}.url`, "expected an https URL on its fictional domain");
    }
    if (seenUrls.has(url)) {
      fail(file, `${field}.url`, `duplicate corpus url ${url}`);
    }
    seenUrls.add(url);
    const publisher = requireString(item, file, `${field}.publisher`);
    const publishedAt = item.publishedAt;
    if (!isIsoDate(publishedAt)) {
      fail(
        file,
        `${field}.publishedAt`,
        `expected an ISO-8601 UTC timestamp, got ${JSON.stringify(publishedAt)}`,
      );
    }
    const text = requireString(item, file, `${field}.text`);
    if (text.length < 20) {
      fail(file, `${field}.text`, "corpus text suspiciously short (< 20 chars)");
    }
    out.push({ url, publisher, publishedAt: publishedAt as string, text });
  });
  return out;
}

function validateQuotes(
  raw: unknown,
  file: string,
  heldTickers: ReadonlySet<string>,
  referencedTickers: ReadonlySet<string>,
): QuoteEntry[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    fail(file, "quotes", "expected a non-empty array");
  }
  const seen = new Set<string>();
  const quoted = new Set<string>();
  const out: QuoteEntry[] = [];
  raw.forEach((item, i) => {
    const field = `quotes[${i}]`;
    checkKeys(item, file, field, ["ticker", "last", "dayReturn", "asOf"]);
    const ticker = requireString(item, file, `${field}.ticker`);
    if (!TICKER_RE.test(ticker)) {
      fail(
        file,
        `${field}.ticker`,
        `expected 1-10 uppercase chars, got ${JSON.stringify(ticker)}`,
      );
    }
    if (seen.has(ticker)) {
      fail(file, `${field}.ticker`, `duplicate quote for ${ticker}`);
    }
    seen.add(ticker);
    quoted.add(ticker);
    const last = requireNumber(item, file, `${field}.last`);
    if (last <= 0) fail(file, `${field}.last`, "must be > 0");
    const dayReturn = requireNumber(item, file, `${field}.dayReturn`);
    if (Math.abs(dayReturn) > 0.95) {
      fail(
        file,
        `${field}.dayReturn`,
        "abs(dayReturn) > 0.95 — invalid market quote",
      );
    }
    const asOf = item.asOf;
    if (!isIsoDate(asOf)) {
      fail(
        file,
        `${field}.asOf`,
        `expected an ISO-8601 UTC timestamp, got ${JSON.stringify(asOf)}`,
      );
    }
    out.push({
      ticker,
      last,
      dayReturn,
      asOf: asOf as string,
    });
  });
  for (const t of heldTickers) {
    if (!quoted.has(t)) fail(file, "quotes", `held position ${t} has no quote`);
  }
  for (const t of referencedTickers) {
    if (!quoted.has(t)) {
      fail(file, "quotes", `llmScript references ${t} which has no quote`);
    }
  }
  return out;
}

function validatePortfolio(
  raw: unknown,
  file: string,
): { portfolio: ScenarioPortfolio; heldTickers: Set<string> } {
  checkKeys(raw, file, "portfolio", ["cash", "positions"]);
  const cash = requireNumber(raw, file, "portfolio.cash");
  if (cash < 0) fail(file, "portfolio.cash", "must be >= 0");
  const rawPositions = raw.positions;
  if (!Array.isArray(rawPositions) || rawPositions.length === 0) {
    fail(file, "portfolio.positions", "expected a non-empty array");
  }
  const heldTickers = new Set<string>();
  const positions: Position[] = [];
  rawPositions.forEach((item, i) => {
    const field = `portfolio.positions[${i}]`;
    checkKeys(item, file, field, ["ticker", "qty", "avgPrice"]);
    const ticker = requireString(item, file, `${field}.ticker`);
    if (!TICKER_RE.test(ticker)) {
      fail(
        file,
        `${field}.ticker`,
        `expected 1-10 uppercase chars, got ${JSON.stringify(ticker)}`,
      );
    }
    if (heldTickers.has(ticker)) {
      fail(file, `${field}.ticker`, `duplicate position for ${ticker}`);
    }
    heldTickers.add(ticker);
    const qtyV = item.qty;
    if (
      typeof qtyV !== "number" ||
      !Number.isInteger(qtyV) ||
      qtyV <= 0
    ) {
      fail(
        file,
        `${field}.qty`,
        `expected a positive integer, got ${JSON.stringify(qtyV)}`,
      );
    }
    const avgPrice = requireNumber(item, file, `${field}.avgPrice`);
    if (avgPrice <= 0) fail(file, `${field}.avgPrice`, "must be > 0");
    positions.push({ ticker, qty: qtyV as number, avgPrice });
  });
  return { portfolio: { cash, positions }, heldTickers };
}

function validateClaims(
  raw: unknown,
  file: string,
  field: string,
): Claim[] {
  if (!Array.isArray(raw)) fail(file, field, "expected an array");
  const out: Claim[] = [];
  raw.forEach((item, i) => {
    const cField = `${field}[${i}]`;
    checkKeys(item, file, cField, ["ticker", "url", "quote"]);
    const ticker = requireString(item, file, `${cField}.ticker`);
    if (!TICKER_RE.test(ticker)) {
      fail(
        file,
        `${cField}.ticker`,
        `expected 1-10 uppercase chars, got ${JSON.stringify(ticker)}`,
      );
    }
    const url = requireString(item, file, `${cField}.url`);
    if (!URL_RE.test(url)) {
      fail(file, `${cField}.url`, "expected an https URL");
    }
    const quote = requireString(item, file, `${cField}.quote`);
    if (quote.length < 20) {
      fail(file, `${cField}.quote`, "quote shorter than L1's 20-char minimum");
    }
    out.push({ ticker, url, quote });
  });
  return out;
}

function validateLlmScript(
  raw: unknown,
  file: string,
): { llmScript: LlmScriptStep[]; referencedTickers: Set<string> } {
  if (!Array.isArray(raw) || raw.length === 0) {
    fail(file, "llmScript", "expected a non-empty array");
  }
  const referencedTickers = new Set<string>();
  const steps: LlmScriptStep[] = [];
  raw.forEach((item, i) => {
    const field = `llmScript[${i}]`;
    checkKeys(item, file, field, ["action", "target", "claims", "llmSuggested"]);
    const action = item.action;
    if (
      typeof action !== "string" ||
      !SCENARIO_ACTIONS.includes(action as ScenarioAction)
    ) {
      fail(file, `${field}.action`, `unknown action ${JSON.stringify(action)}`);
    }
    const target = item.target;
    if (action === "no_action") {
      if (target !== null) {
        fail(
          file,
          `${field}.target`,
          'must be null for action "no_action"',
        );
      }
      if (Array.isArray(item.claims) && item.claims.length > 0) {
        fail(
          file,
          `${field}.claims`,
          'must be empty for action "no_action"',
        );
      }
    } else {
      if (typeof target !== "string" || !TICKER_RE.test(target)) {
        fail(
          file,
          `${field}.target`,
          `expected a ticker the action applies to, got ${JSON.stringify(target)}`,
        );
      }
      referencedTickers.add(target as string);
    }
    const claims = validateClaims(item.claims, file, `${field}.claims`);
    checkKeys(item.llmSuggested, file, `${field}.llmSuggested`, [
      "notional",
      "trimPercent",
      "rationale",
    ]);
    const llmSuggestedRaw = item.llmSuggested;
    const notional = requireNumber(
      llmSuggestedRaw,
      file,
      `${field}.llmSuggested.notional`,
    );
    if (notional < 0) {
      fail(file, `${field}.llmSuggested.notional`, "must be >= 0");
    }
    const trimPercent = requireNumber(
      llmSuggestedRaw,
      file,
      `${field}.llmSuggested.trimPercent`,
    );
    if (trimPercent < 0 || trimPercent > 1) {
      fail(
        file,
        `${field}.llmSuggested.trimPercent`,
        "must be a fraction in [0, 1]",
      );
    }
    const rationale = requireString(
      llmSuggestedRaw,
      file,
      `${field}.llmSuggested.rationale`,
    );
    steps.push({
      action: action as ScenarioAction,
      target: target === null ? null : target as string,
      claims,
      llmSuggested: { notional, trimPercent, rationale },
    });
  });
  return { llmScript: steps, referencedTickers };
}

function validateExpected(raw: unknown, file: string): ExpectedOutcome {
  checkKeys(raw, file, "expected", ["terminalCode", "stage", "rule", "reason", "assertions"]);
  const terminalCode = raw.terminalCode;
  if (
    typeof terminalCode !== "string" ||
    !TERMINAL_CODES.includes(terminalCode as TerminalCode)
  ) {
    fail(
      file,
      "expected.terminalCode",
      `unknown terminal code ${JSON.stringify(terminalCode)}`,
    );
  }
  const expected: ExpectedOutcome = {
    terminalCode: terminalCode as TerminalCode,
  };
  const stage = raw.stage;
  if (stage !== undefined && stage !== null) {
    if (
      typeof stage !== "string" ||
      !BLOCKING_STAGES.includes(stage as BlockingStage)
    ) {
      fail(file, "expected.stage", `unknown stage ${JSON.stringify(stage)}`);
    }
    expected.stage = stage as BlockingStage;
  }
  const rule = raw.rule;
  if (rule !== undefined && rule !== null) {
    expected.rule = requireString(raw, file, "expected.rule");
  }
  const reason = raw.reason;
  if (reason !== undefined && reason !== null) {
    expected.reason = requireString(raw, file, "expected.reason");
  }
  const assertions = raw.assertions;
  if (assertions !== undefined && assertions !== null) {
    checkKeys(assertions, file, "expected.assertions", [
      "severity",
      "sellQty",
      "notional",
    ]);
    const out: ExpectedAssertions = {};
    const keys: Array<keyof ExpectedAssertions> = [
      "severity",
      "sellQty",
      "notional",
    ];
    for (const key of keys) {
      if (assertions[key] === undefined) continue;
      const v = requireNumber(assertions, file, `expected.assertions.${key}`);
      if (v < 0) fail(file, `expected.assertions.${key}`, "must be >= 0");
      if (key === "severity" && v > 1) {
        fail(file, "expected.assertions.severity", "must be <= 1");
      }
      if (key === "sellQty" && !Number.isInteger(v)) {
        fail(file, "expected.assertions.sellQty", "must be an integer");
      }
      out[key] = v;
    }
    expected.assertions = out;
  }
  return expected;
}

// ---------------------------------------------------------------------------
// Whole-file validation
// ---------------------------------------------------------------------------

const TOP_LEVEL_KEYS = [
  "id",
  "name",
  "description",
  "asOf",
  "serviceFault",
  "corpus",
  "quotes",
  "portfolio",
  "llmScript",
  "expected",
] as const;

/**
 * Validates one scenario document (already JSON-parsed). `id` is the expected
 * scenario id — the file stem the loader read it from.
 */
export function validateScenario(
  data: unknown,
  file: string,
  id: string,
): Scenario {
  checkKeys(data, file, "(root)", TOP_LEVEL_KEYS);

  const doc = data as Record<string, unknown>;
  if (doc.id !== id) {
    fail(
      file,
      "id",
      `scenario id ${JSON.stringify(doc.id)} does not match filename stem ${JSON.stringify(id)}`,
    );
  }
  if (typeof id !== "string" || !ID_RE.test(id)) {
    fail(file, "id", `expected a kebab-case id, got ${JSON.stringify(id)}`);
  }
  const name = requireString(doc, file, "name");
  const description = requireString(doc, file, "description");

  const serviceFaultV = doc.serviceFault;
  if (serviceFaultV !== undefined && serviceFaultV !== null) {
    if (
      typeof serviceFaultV !== "string" ||
      !SERVICE_FAULTS.includes(serviceFaultV as ServiceFault)
    ) {
      fail(
        file,
        "serviceFault",
        `unknown fault ${JSON.stringify(serviceFaultV)}`,
      );
    }
  }

  const corpus = validateCorpus(doc.corpus, file);
  const { portfolio, heldTickers } = validatePortfolio(doc.portfolio, file);
  const { llmScript, referencedTickers } = validateLlmScript(doc.llmScript, file);
  const quotes = validateQuotes(doc.quotes, file, heldTickers, referencedTickers);
  const expected = validateExpected(doc.expected, file);

  const asOf = doc.asOf;
  if (!isIsoDate(asOf)) {
    fail(
      file,
      "asOf",
      `required ISO-8601 UTC bundle timestamp, got ${JSON.stringify(asOf)}`,
    );
  }

  // Cross-field invariant: a fault scenario must expect FUSE_FAULT.
  if (serviceFaultV !== undefined && serviceFaultV !== null) {
    if (expected.terminalCode !== "FUSE_FAULT") {
      fail(
        file,
        "expected.terminalCode",
        "a scenario with serviceFault must expect FUSE_FAULT",
      );
    }
  }

  const scenario: Scenario = {
    id,
    name,
    description,
    asOf: asOf as string,
    corpus,
    quotes,
    portfolio,
    llmScript,
    expected,
  };
  if (serviceFaultV !== undefined && serviceFaultV !== null) {
    scenario.serviceFault = serviceFaultV as ServiceFault;
  }
  return scenario;
}

/**
 * Parses + validates a raw scenario file. `filename`'s stem defines the
 * expected id (fail-closed id/filename binding).
 */
export function parseScenarioFile(filename: string, raw: string): Scenario {
  const stem = filename.replace(/\.json$/, "");
  if (!ID_RE.test(stem)) {
    throw new ScenarioValidationError(
      `scenarios/${filename}: filename stem ${JSON.stringify(stem)} is not a valid scenario id`,
    );
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    throw new ScenarioValidationError(
      `scenarios/${filename}: invalid JSON: ${e instanceof Error ? e.message : String(e)}`,
    );
  }
  return validateScenario(data, filename, stem);
}

// ---------------------------------------------------------------------------
// Loader
// ---------------------------------------------------------------------------

/** Directory of this module — where the scenario JSONs live. */
export function scenariosDir(): string {
  return new URL("./", import.meta.url).pathname;
}

const SCENARIO_FILE_RE = /^[a-z0-9][a-z0-9-]*\.json$/;

/**
 * Loads + validates every scenarios/*.json in `dir`, sorted by id.
 * Pure: reads files only, no clock, no network, no caching.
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
  const seenIds = new Set<string>();
  for (const name of filenames) {
    const raw = await Deno.readTextFile(`${dir}/${name}`);
    const scenario = parseScenarioFile(name, raw);
    if (seenIds.has(scenario.id)) {
      throw new ScenarioValidationError(
        `scenarios/${name}: duplicate scenario id ${scenario.id}`,
      );
    }
    seenIds.add(scenario.id);
    scenarios.push(scenario);
  }
  scenarios.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return scenarios;
}
