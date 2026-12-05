/**
 * Scenario schema + strict validator — ARCHITECTURE.md §13.2 (single source
 * of truth). The lab scenario is the parsed, validated object handed to the
 * twins; the twins never read files, so every byte that matters to a run is
 * pinned here.
 *
 * src/lab/load.ts reads + parses + validates and runs the §13.5 set-level
 * checks; this module OWNS the per-file schema. The loader READS + VALIDATES
 * and nothing else: no clock, no network, no store access, no defaults filled
 * in. Every unknown or malformed field throws with the file and field path —
 * fail-closed, so a typo in a fixture (e.g. "serviceFalt") can never silently
 * downgrade a test or a demo run.
 *
 * Schema (version 2; every field required unless marked optional):
 *   id             stable kebab-case id, MUST equal the filename stem
 *   title          short human label (demo button caption source)
 *   demo?          { button, order } — present → rendered as a demo button
 *                  (§13.5: all demo scenarios share the demo seed portfolio
 *                  and asOf; orders unique). The demo session clock is never
 *                  advanced, so a second shock hits cooldown_24h (§11).
 *   asOf           ISO-8601 UTC pinned-lane clock start. Freshness gate (L1):
 *                  every cited result's publishedAt must fall inside the
 *                  72h window relative to this asOf.
 *   portfolio      { cash, positions: [{ ticker, qty, avgPrice }] }
 *   corpus         [{ id, url, title, snippets[], publisher, publishedAt }] —
 *                  the retrieved-results set the search twin serves. snippets
 *                  are VERBATIM passages (2-4 per article); a cited quote must
 *                  sit inside exactly ONE snippet (C6). publishedAt is never
 *                  fabricated; all content is synthetic: fictional publishers
 *                  on RFC 2606 reserved domains, synthetic tickers
 *                  (MEGA/STU/ANCH) + Treasury ETFs (SGOV/BIL) + blocked TQQQ.
 *                  NO real companies, NO fabricated news about real entities.
 *   quotes         Record<ticker, { at, last, prevClose }[]> — time series per
 *                  ticker; the market twin serves the last point with
 *                  at <= requested asOf (so a lab `advance` step can move the
 *                  price for revalidation). dayReturn is DERIVABLE:
 *                  last/prevClose - 1. SGOV/BIL must be present wherever the
 *                  scenario trades (two-leg defense fills).
 *   llmScript?     [{ turn, reply? | rawText?, requestDigest? }] — LLM twin
 *                  playback keyed by the 0-based turn of complete() calls.
 *                  `reply` is the proposal object (same validator as live
 *                  output); `rawText` is returned verbatim (validator test
 *                  cases). Script exhausted -> script_exhausted -> FUSE_FAULT.
 *   memory?        [{ text, tickers }] — ambient notes for the memory twin.
 *                  Notes carry no URL: if the model quotes a lesson, its
 *                  sourceUrl is not in the retrieved hits and L1 blocks it.
 *   serviceFault?  { service, mode, at?, sticky? } — §13.4 fault injection.
 *                  A scenario with serviceFault must expect FUSE_FAULT with
 *                  the same service/kind in `expected.fault`.
 *   steps?         §13.5 runner steps: run | approve | reject | advance |
 *                  tick, each (but advance) with an optional StepExpect.
 *                  Default [{op:"run", expect: expected}].
 *   expected       final StepExpect — { code (required), http?, l1?,
 *                  failedRules?, sellQty?, notional?, newFills?, fault? }.
 *                  Sizing severity is NOT recorded here: it is recomputed
 *                  from the pure §7 formulas in tests (the schema pins only
 *                  execution-shaped values the runner actually observes).
 *   The live-lane exception (§13.8 C7): a portfolio-only scenario (empty
 *   corpus + no llmScript, e.g. live-seed.json) carries real tickers, no
 *   news and no script — it seeds the live lane and is never a lab run.
 */

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type ServiceName = "search" | "llm" | "market" | "audit" | "memory";

export type FaultMode = "timeout" | "transport" | "malformed";

export type PortErrorKind =
  | "timeout"
  | "transport"
  | "http_status"
  | "malformed"
  | "script_exhausted"
  | "script_mismatch";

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

/** Codes whose terminal state contains an executed fill (two legs: sell + buy). */
export type ExecutingCode = "AUTO_EXECUTED" | "APPROVED_AND_EXECUTED";

export const SERVICE_NAMES: readonly ServiceName[] = [
  "search",
  "llm",
  "market",
  "audit",
  "memory",
];

export const FAULT_MODES: readonly FaultMode[] = [
  "timeout",
  "transport",
  "malformed",
];

export const PORT_ERROR_KINDS: readonly PortErrorKind[] = [
  "timeout",
  "transport",
  "http_status",
  "malformed",
  "script_exhausted",
  "script_mismatch",
];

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

export const EXECUTING_CODES: readonly ExecutingCode[] = [
  "AUTO_EXECUTED",
  "APPROVED_AND_EXECUTED",
];

export interface ServiceFaultSpec {
  service: ServiceName;
  mode: FaultMode;
  /** 0-based ordinal of calls on that port within the run. Default 0. */
  at?: number;
  /** Default false: only call #at fails. true: #at and every later call. */
  sticky?: boolean;
}

export interface ExpectFault {
  service: ServiceName;
  kind: PortErrorKind;
}

export interface StepExpect {
  code?: TerminalCode;
  http?: 200 | 409;
  l1?: "pass" | "fail";
  failedRules?: string[];
  sellQty?: number;
  notional?: number;
  newFills?: number;
  fault?: ExpectFault;
}

/** Final expectation: `code` is required on `expected`, optional on steps. */
export type ExpectedOutcome = StepExpect & { code: TerminalCode };

export type Step =
  | { readonly op: "run"; readonly fixture?: string; readonly expect?: StepExpect }
  | { readonly op: "approve"; readonly hash?: "pending" | "wrong"; readonly expect?: StepExpect }
  | { readonly op: "reject"; readonly expect?: StepExpect }
  | { readonly op: "advance"; readonly ms: number }
  | { readonly op: "tick"; readonly expect?: StepExpect };

export interface ReplyClaim {
  ticker: string;
  claim: string;
  sourceUrl: string;
  exactQuote: string;
}

export interface LlmSuggested {
  /** Untrusted model numbers: logged as llmSuggested, NEVER used by the sizer. */
  notional: number;
  trimPercent: number;
  rationale: string;
}

export interface LlmReplyProposal {
  action: "trim" | "no_action";
  /** The position to trim; null for no_action. */
  ticker: string | null;
  /** Proposed rotate-into asset (checked by L2 whitelist); null for plain trims to cash. */
  target: string | null;
  claims: ReplyClaim[];
  rationale: string;
  llmSuggested: LlmSuggested;
}

export interface LlmScriptEntry {
  /** 0-based ordinal of complete() calls on this pinned ServiceSet. */
  turn: number;
  /** Proposal object — goes through the same validator as live output. */
  reply?: LlmReplyProposal;
  /** Returned verbatim (lets a fixture test the validator with malformed output). */
  rawText?: string;
  /** sha256(canonicalJson(req.messages)); mismatch -> script_mismatch. */
  requestDigest?: string;
}

export interface MemoryNote {
  text: string;
  tickers: string[];
}

export interface CorpusEntry {
  id: string;
  url: string;
  title: string;
  /** VERBATIM passages; the L1 quote must match inside ONE element (C6). */
  snippets: string[];
  publisher: string;
  /** ISO-8601 UTC; null fails the freshness gate. Never fabricated. */
  publishedAt: string;
}

export interface QuotePoint {
  at: string;
  last: number;
  prevClose: number;
}

export interface ScenarioPortfolio {
  cash: number;
  positions: Position[];
}

export interface Position {
  ticker: string;
  qty: number;
  avgPrice: number;
}

export interface DemoMeta {
  button: string;
  order: number;
}

export interface Scenario {
  id: string;
  title: string;
  demo?: DemoMeta;
  asOf: string;
  portfolio: ScenarioPortfolio;
  corpus: CorpusEntry[];
  quotes: Record<string, QuotePoint[]>;
  llmScript?: LlmScriptEntry[];
  memory?: MemoryNote[];
  serviceFault?: ServiceFaultSpec;
  steps?: Step[];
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
const SHA256_RE = /^[0-9a-f]{64}$/;
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;

export function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

export function isIsoDate(v: unknown): v is string {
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

function requirePositiveInt(
  obj: Record<string, unknown>,
  file: string,
  field: string,
): number {
  const v = requireNumber(obj, file, field);
  if (!Number.isInteger(v) || v <= 0) {
    fail(file, field, `expected a positive integer, got ${JSON.stringify(v)}`);
  }
  return v;
}

function optionalEnum<V extends string>(
  obj: Record<string, unknown>,
  file: string,
  field: string,
  allowed: readonly V[],
): V | undefined {
  const v = obj[keyOf(field)];
  if (v === undefined) return undefined;
  if (typeof v !== "string" || !allowed.includes(v as V)) {
    fail(
      file,
      field,
      `expected one of ${JSON.stringify(allowed)}, got ${JSON.stringify(v)}`,
    );
  }
  return v as V;
}

// ---------------------------------------------------------------------------
// Section validators
// ---------------------------------------------------------------------------

function validateCorpus(
  raw: unknown,
  file: string,
): CorpusEntry[] {
  if (!Array.isArray(raw)) {
    fail(file, "corpus", "expected an array");
  }
  const seenIds = new Set<string>();
  const seenUrls = new Set<string>();
  const out: CorpusEntry[] = [];
  raw.forEach((item, i) => {
    const field = `corpus[${i}]`;
    checkKeys(item, file, field, ["id", "url", "title", "snippets", "publisher", "publishedAt"]);
    const entryId = requireString(item, file, `${field}.id`);
    if (!ID_RE.test(entryId)) {
      fail(file, `${field}.id`, `expected a kebab-case corpus entry id, got ${JSON.stringify(entryId)}`);
    }
    if (seenIds.has(entryId)) {
      fail(file, `${field}.id`, `duplicate corpus entry id ${entryId}`);
    }
    seenIds.add(entryId);
    const url = requireString(item, file, `${field}.url`);
    if (!URL_RE.test(url)) {
      fail(file, `${field}.url`, "expected an https URL on its fictional domain");
    }
    if (seenUrls.has(url)) {
      fail(file, `${field}.url`, `duplicate corpus url ${url}`);
    }
    seenUrls.add(url);
    requireString(item, file, `${field}.title`);
    const rawSnippets = item.snippets;
    if (!Array.isArray(rawSnippets) || rawSnippets.length === 0) {
      fail(file, `${field}.snippets`, "expected a non-empty array of verbatim passages");
    }
    const snippets: string[] = [];
    rawSnippets.forEach((s, j) => {
      if (typeof s !== "string" || s.trim() === "") {
        fail(file, `${field}.snippets[${j}]`, "expected a non-empty verbatim passage");
      }
      if (s.length < 20) {
        fail(file, `${field}.snippets[${j}]`, "snippet suspiciously short (< 20 chars)");
      }
      snippets.push(s as string);
    });
    const publisher = requireString(item, file, `${field}.publisher`);
    const publishedAt = item.publishedAt;
    if (!isIsoDate(publishedAt)) {
      fail(
        file,
        `${field}.publishedAt`,
        `expected an ISO-8601 UTC timestamp, got ${JSON.stringify(publishedAt)}`,
      );
    }
    out.push({
      id: entryId,
      url,
      title: item.title as string,
      snippets,
      publisher,
      publishedAt: publishedAt as string,
    });
  });
  return out;
}

function validateQuotes(
  raw: unknown,
  file: string,
  asOf: string,
  heldTickers: ReadonlySet<string>,
  referencedTickers: ReadonlySet<string>,
): Record<string, QuotePoint[]> {
  if (!isPlainObject(raw)) {
    fail(file, "quotes", "expected a Record<ticker, points[]>");
  }
  const record = raw as Record<string, unknown>;
  const out: Record<string, QuotePoint[]> = {};
  for (const ticker of Object.keys(record)) {
    const field = `quotes.${ticker}`;
    if (!TICKER_RE.test(ticker)) {
      fail(
        file,
        field,
        `expected 1-10 uppercase chars, got ${JSON.stringify(ticker)}`,
      );
    }
    const pointsRaw = record[ticker];
    if (!Array.isArray(pointsRaw) || pointsRaw.length === 0) {
      fail(file, field, "expected a non-empty time series");
    }
    const points: QuotePoint[] = [];
    let prevAt = -Infinity;
    (pointsRaw as unknown[]).forEach((item, i) => {
      const pField = `${field}[${i}]`;
      checkKeys(item, file, pField, ["at", "last", "prevClose"]);
      const at = item.at;
      if (!isIsoDate(at)) {
        fail(
          file,
          `${pField}.at`,
          `expected an ISO-8601 UTC timestamp, got ${JSON.stringify(at)}`,
        );
      }
      const atMs = Date.parse(at as string);
      if (atMs > Date.parse(asOf)) {
        fail(file, `${pField}.at`, "quote point is after the scenario asOf (future data)");
      }
      if (atMs < prevAt) {
        fail(file, `${pField}.at`, "quote time series must be ascending");
      }
      prevAt = atMs;
      const last = requireNumber(item as Record<string, unknown>, file, `${pField}.last`);
      const prevClose = requireNumber(item as Record<string, unknown>, file, `${pField}.prevClose`);
      if (last <= 0) fail(file, `${pField}.last`, "must be > 0");
      if (prevClose <= 0) fail(file, `${pField}.prevClose`, "must be > 0");
      // dayReturn is derivable: last/prevClose - 1. Bound it like a real market day.
      const dayReturn = last / prevClose - 1;
      if (Math.abs(dayReturn) > 0.95) {
        fail(
          file,
          `${pField}.prevClose`,
          `derived day return ${dayReturn.toFixed(4)} outside +/-95% — invalid market quote`,
        );
      }
      points.push({ at: at as string, last, prevClose });
    });
    out[ticker] = points;
  }
  for (const t of heldTickers) {
    if (!out[t]) fail(file, "quotes", `held position ${t} has no quote series`);
  }
  for (const t of referencedTickers) {
    if (!out[t]) {
      fail(file, "quotes", `llmScript references ${t} which has no quote series`);
    }
  }
  return out;
}

function validatePortfolio(
  raw: unknown,
  file: string,
): { portfolio: ScenarioPortfolio; heldTickers: Set<string> } {
  checkKeys(raw, file, "portfolio", ["cash", "positions"]);
  const cash = requireNumber(raw as Record<string, unknown>, file, "portfolio.cash");
  if (cash < 0) fail(file, "portfolio.cash", "must be >= 0");
  const rawPositions = (raw as Record<string, unknown>).positions;
  if (!Array.isArray(rawPositions) || rawPositions.length === 0) {
    fail(file, "portfolio.positions", "expected a non-empty array");
  }
  const heldTickers = new Set<string>();
  const positions: Position[] = [];
  rawPositions.forEach((item, i) => {
    const field = `portfolio.positions[${i}]`;
    checkKeys(item, file, field, ["ticker", "qty", "avgPrice"]);
    const ticker = requireString(item as Record<string, unknown>, file, `${field}.ticker`);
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
    const qtyV = (item as Record<string, unknown>).qty;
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
    const avgPrice = requireNumber(item as Record<string, unknown>, file, `${field}.avgPrice`);
    if (avgPrice <= 0) fail(file, `${field}.avgPrice`, "must be > 0");
    positions.push({ ticker, qty: qtyV as number, avgPrice });
  });
  return { portfolio: { cash, positions }, heldTickers };
}

function validateClaims(
  raw: unknown,
  file: string,
  field: string,
): ReplyClaim[] {
  if (!Array.isArray(raw)) fail(file, field, "expected an array");
  const out: ReplyClaim[] = [];
  raw.forEach((item, i) => {
    const cField = `${field}[${i}]`;
    checkKeys(item, file, cField, ["ticker", "claim", "sourceUrl", "exactQuote"]);
    const ticker = requireString(item as Record<string, unknown>, file, `${cField}.ticker`);
    if (!TICKER_RE.test(ticker)) {
      fail(
        file,
        `${cField}.ticker`,
        `expected 1-10 uppercase chars, got ${JSON.stringify(ticker)}`,
      );
    }
    requireString(item as Record<string, unknown>, file, `${cField}.claim`);
    const sourceUrl = requireString(item as Record<string, unknown>, file, `${cField}.sourceUrl`);
    if (!URL_RE.test(sourceUrl)) {
      fail(file, `${cField}.sourceUrl`, "expected an https URL");
    }
    const exactQuote = requireString(item as Record<string, unknown>, file, `${cField}.exactQuote`);
    if (exactQuote.length < 20 || exactQuote.split(/\s+/).length < 4) {
      fail(file, `${cField}.exactQuote`, "quote shorter than L1's verbatim minimum");
    }
    out.push({
      ticker,
      claim: (item as Record<string, unknown>).claim as string,
      sourceUrl,
      exactQuote,
    });
  });
  return out;
}

function validateLlmScript(
  raw: unknown,
  file: string,
): { llmScript: LlmScriptEntry[]; referencedTickers: Set<string> } {
  if (!Array.isArray(raw) || raw.length === 0) {
    fail(file, "llmScript", "expected a non-empty array when present");
  }
  const referencedTickers = new Set<string>();
  const seenTurns = new Set<number>();
  const entries: LlmScriptEntry[] = [];
  (raw as unknown[]).forEach((item, i) => {
    const field = `llmScript[${i}]`;
    checkKeys(item, file, field, ["turn", "reply", "rawText", "requestDigest"]);
    const entry = item as Record<string, unknown>;
    const turnV = entry["turn"];
    if (
      typeof turnV !== "number" ||
      !Number.isInteger(turnV) ||
      turnV < 0
    ) {
      fail(file, `${field}.turn`, `expected a non-negative integer, got ${JSON.stringify(turnV)}`);
    }
    if (seenTurns.has(turnV as number)) {
      fail(file, `${field}.turn`, `duplicate script turn ${turnV}`);
    }
    seenTurns.add(turnV as number);
    const hasReply = entry["reply"] !== undefined;
    const hasRawText = entry["rawText"] !== undefined;
    if (hasReply === hasRawText) {
      fail(file, field, "exactly one of reply or rawText is required per turn entry");
    }
    const digest = entry["requestDigest"];
    if (digest !== undefined && (typeof digest !== "string" || !SHA256_RE.test(digest))) {
      fail(file, `${field}.requestDigest`, "expected a lowercase sha-256 hex digest");
    }
    const reply = hasReply
      ? validateReply(entry["reply"], file, `${field}.reply`, referencedTickers)
      : undefined;
    entries.push({
      turn: turnV as number,
      ...(reply !== undefined ? { reply } : {}),
      ...(hasRawText ? { rawText: entry["rawText"] as string } : {}),
      ...(digest !== undefined ? { requestDigest: digest as string } : {}),
    });
  });
  // Turns must be contiguous 0..n-1: the twin indexes by ordinal of calls.
  for (let t = 0; t < entries.length; t++) {
    if (!seenTurns.has(t)) {
      fail(file, "llmScript", `script turns must be contiguous 0..${entries.length - 1}; missing turn ${t}`);
    }
  }
  return { llmScript: entries, referencedTickers };
}

function validateReply(
  raw: unknown,
  file: string,
  field: string,
  referencedTickers: Set<string>,
): LlmReplyProposal {
  checkKeys(raw, file, field, [
    "action",
    "ticker",
    "target",
    "claims",
    "rationale",
    "llmSuggested",
  ]);
  const doc = raw as Record<string, unknown>;
  const action = doc["action"];
  if (action !== "trim" && action !== "no_action") {
    fail(file, `${field}.action`, `unknown action ${JSON.stringify(action)}`);
  }
  const tickerV = doc["ticker"];
  const targetV = doc["target"];
  if (action === "no_action") {
    if (tickerV !== null) {
      fail(file, `${field}.ticker`, 'must be null for action "no_action"');
    }
    if (targetV !== null) {
      fail(file, `${field}.target`, 'must be null for action "no_action"');
    }
    if (Array.isArray(doc["claims"]) && doc["claims"].length > 0) {
      fail(file, `${field}.claims`, 'must be empty for action "no_action"');
    }
  } else {
    if (typeof tickerV !== "string" || !TICKER_RE.test(tickerV)) {
      fail(
        file,
        `${field}.ticker`,
        `expected a ticker the trim applies to, got ${JSON.stringify(tickerV)}`,
      );
    }
    referencedTickers.add(tickerV);
    if (targetV !== null) {
      if (typeof targetV !== "string" || !TICKER_RE.test(targetV)) {
        fail(
          file,
          `${field}.target`,
          `expected a target ticker or null, got ${JSON.stringify(targetV)}`,
        );
      }
      referencedTickers.add(targetV);
    }
  }
  requireString(doc, file, `${field}.rationale`);
  const claims = validateClaims(doc["claims"], file, `${field}.claims`);

  const sugRaw = doc["llmSuggested"];
  checkKeys(sugRaw, file, `${field}.llmSuggested`, ["notional", "trimPercent", "rationale"]);
  const sug = sugRaw as Record<string, unknown>;
  const notional = requireNumber(sug, file, `${field}.llmSuggested.notional`);
  if (notional < 0) {
    fail(file, `${field}.llmSuggested.notional`, "must be >= 0");
  }
  const trimPercent = requireNumber(sug, file, `${field}.llmSuggested.trimPercent`);
  if (trimPercent < 0 || trimPercent > 1) {
    fail(
      file,
      `${field}.llmSuggested.trimPercent`,
      "must be a fraction in [0, 1]",
    );
  }
  requireString(sug, file, `${field}.llmSuggested.rationale`);

  return {
    action: action as "trim" | "no_action",
    ticker: tickerV === null ? null : tickerV as string,
    target: targetV === null ? null : targetV as string,
    claims,
    rationale: doc["rationale"] as string,
    llmSuggested: {
      notional,
      trimPercent,
      rationale: sug["rationale"] as string,
    },
  };
}

function validateMemory(
  raw: unknown,
  file: string,
): MemoryNote[] {
  if (!Array.isArray(raw)) fail(file, "memory", "expected an array");
  const out: MemoryNote[] = [];
  (raw as unknown[]).forEach((item, i) => {
    const field = `memory[${i}]`;
    checkKeys(item, file, field, ["text", "tickers"]);
    const doc = item as Record<string, unknown>;
    requireString(doc, file, `${field}.text`);
    const tickersRaw = doc["tickers"];
    if (!Array.isArray(tickersRaw)) fail(file, `${field}.tickers`, "expected an array");
    const tickers: string[] = [];
    (tickersRaw as unknown[]).forEach((t, j) => {
      if (typeof t !== "string" || !TICKER_RE.test(t)) {
        fail(file, `${field}.tickers[${j}]`, `expected a ticker, got ${JSON.stringify(t)}`);
      }
      tickers.push(t as string);
    });
    out.push({ text: doc["text"] as string, tickers });
  });
  return out;
}

function validateServiceFault(
  raw: unknown,
  file: string,
): ServiceFaultSpec {
  checkKeys(raw, file, "serviceFault", ["service", "mode", "at", "sticky"]);
  const doc = raw as Record<string, unknown>;
  const service = optionalEnum(doc, file, "serviceFault.service", SERVICE_NAMES);
  if (service === undefined) {
    fail(file, "serviceFault.service", "is required");
  }
  const mode = optionalEnum(doc, file, "serviceFault.mode", FAULT_MODES);
  if (mode === undefined) {
    fail(file, "serviceFault.mode", "is required");
  }
  const spec: ServiceFaultSpec = { service, mode };
  if (doc["at"] !== undefined) {
    const atV = doc["at"];
    if (typeof atV !== "number" || !Number.isInteger(atV) || atV < 0) {
      fail(file, "serviceFault.at", `expected a non-negative integer, got ${JSON.stringify(atV)}`);
    }
    spec.at = atV as number;
  }
  if (doc["sticky"] !== undefined) {
    if (typeof doc["sticky"] !== "boolean") {
      fail(file, "serviceFault.sticky", "expected a boolean");
    }
    spec.sticky = doc["sticky"] as boolean;
  }
  return spec;
}

function validateSteps(
  raw: unknown,
  file: string,
): Step[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    fail(file, "steps", "expected a non-empty array when present");
  }
  const steps: Step[] = [];
  (raw as unknown[]).forEach((item, i) => {
    const field = `steps[${i}]`;
    checkKeys(item, file, field, ["op", "fixture", "hash", "ms", "expect"]);
    const doc = item as Record<string, unknown>;
    const op = doc["op"];
    if (
      typeof op !== "string" ||
      !["run", "approve", "reject", "advance", "tick"].includes(op)
    ) {
      fail(file, `${field}.op`, `unknown step op ${JSON.stringify(op)}`);
    }
    if (op === "advance") {
      const ms = requirePositiveInt(doc, file, `${field}.ms`);
      steps.push({ op: "advance", ms });
      return;
    }
    if (doc["ms"] !== undefined) {
      fail(file, `${field}.ms`, "only 'advance' steps carry ms");
    }
    const hash = optionalEnum(doc, file, `${field}.hash`, ["pending", "wrong"]);
    if (hash !== undefined && op !== "approve") {
      fail(file, `${field}.hash`, "only 'approve' steps carry hash");
    }
    const fixture = doc["fixture"];
    if (fixture !== undefined) {
      if (op !== "run") {
        fail(file, `${field}.fixture`, "only 'run' steps carry fixture");
      }
      if (typeof fixture !== "string" || !ID_RE.test(fixture)) {
        fail(file, `${field}.fixture`, `expected a scenario id, got ${JSON.stringify(fixture)}`);
      }
    }
    if (doc["expect"] !== undefined) {
      validateStepExpect(doc["expect"], file, `${field}.expect`);
    }
    steps.push(buildStep(op as Step["op"], doc, hash, fixture as string | undefined));
  });
  return steps;
}

function buildStep(
  op: Step["op"],
  doc: Record<string, unknown>,
  hash: "pending" | "wrong" | undefined,
  fixture: string | undefined,
): Step {
  const expect = doc["expect"];
  switch (op) {
    case "run":
      return {
        op: "run",
        ...(fixture !== undefined ? { fixture } : {}),
        ...(expect !== undefined ? { expect: expect as StepExpect } : {}),
      };
    case "approve":
      return {
        op: "approve",
        ...(hash !== undefined ? { hash } : {}),
        ...(expect !== undefined ? { expect: expect as StepExpect } : {}),
      };
    case "reject":
      return {
        op: "reject",
        ...(expect !== undefined ? { expect: expect as StepExpect } : {}),
      };
    case "tick":
      return {
        op: "tick",
        ...(expect !== undefined ? { expect: expect as StepExpect } : {}),
      };
    case "advance":
      return { op: "advance", ms: doc["ms"] as number };
  }
}

function validateStepExpect(
  raw: unknown,
  file: string,
  field: string,
): void {
  checkKeys(raw, file, field, [
    "code",
    "http",
    "l1",
    "failedRules",
    "sellQty",
    "notional",
    "newFills",
    "fault",
  ]);
  const doc = raw as Record<string, unknown>;
  if (doc["code"] !== undefined) {
    const code = doc["code"];
    if (
      typeof code !== "string" ||
      !TERMINAL_CODES.includes(code as TerminalCode)
    ) {
      fail(file, `${field}.code`, `unknown terminal code ${JSON.stringify(code)}`);
    }
  }
  const http = doc["http"];
  if (http !== undefined && http !== 200 && http !== 409) {
    fail(file, `${field}.http`, `expected 200 or 409, got ${JSON.stringify(http)}`);
  }
  optionalEnum(doc, file, `${field}.l1`, ["pass", "fail"]);
  const failedRules = doc["failedRules"];
  if (failedRules !== undefined) {
    if (!Array.isArray(failedRules) || failedRules.length === 0) {
      fail(file, `${field}.failedRules`, "expected a non-empty array of rule ids");
    }
    (failedRules as unknown[]).forEach((r, j) => {
      if (typeof r !== "string" || r.trim() === "") {
        fail(file, `${field}.failedRules[${j}]`, "expected a rule id");
      }
    });
  }
  for (const key of ["sellQty", "newFills"] as const) {
    const v = doc[key];
    if (v !== undefined) {
      if (typeof v !== "number" || !Number.isInteger(v) || v < 0) {
        fail(file, `${field}.${key}`, `expected a non-negative integer, got ${JSON.stringify(v)}`);
      }
    }
  }
  const notional = doc["notional"];
  if (notional !== undefined) {
    if (typeof notional !== "number" || !Number.isFinite(notional) || notional < 0) {
      fail(file, `${field}.notional`, "expected a non-negative finite number");
    }
  }
  if (doc["fault"] !== undefined) {
    checkKeys(doc["fault"], file, `${field}.fault`, ["service", "kind"]);
    const f = doc["fault"] as Record<string, unknown>;
    const service = optionalEnum(f, file, `${field}.fault.service`, SERVICE_NAMES);
    if (service === undefined) fail(file, `${field}.fault.service`, "is required");
    const kind = optionalEnum(f, file, `${field}.fault.kind`, PORT_ERROR_KINDS);
    if (kind === undefined) fail(file, `${field}.fault.kind`, "is required");
  }
}

function validateExpected(raw: unknown, file: string): ExpectedOutcome {
  checkKeys(raw, file, "expected", [
    "code",
    "http",
    "l1",
    "failedRules",
    "sellQty",
    "notional",
    "newFills",
    "fault",
  ]);
  const doc = raw as Record<string, unknown>;
  if (doc["code"] === undefined) {
    fail(file, "expected.code", "is required");
  }
  validateStepExpect(raw, file, "expected");
  return raw as unknown as ExpectedOutcome;
}

// ---------------------------------------------------------------------------
// Whole-file validation
// ---------------------------------------------------------------------------

const TOP_LEVEL_KEYS = [
  "id",
  "title",
  "demo",
  "asOf",
  "portfolio",
  "corpus",
  "quotes",
  "llmScript",
  "memory",
  "serviceFault",
  "steps",
  "expected",
] as const;

/** True when a scenario is a portfolio-only seed (live lane, §13.8 C7). */
export function isPortfolioSeed(s: Scenario): boolean {
  return s.corpus.length === 0 && s.llmScript === undefined;
}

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
  const title = requireString(doc, file, "title");

  let demo: DemoMeta | undefined;
  if (doc["demo"] !== undefined) {
    checkKeys(doc["demo"], file, "demo", ["button", "order"]);
    const d = doc["demo"] as Record<string, unknown>;
    requireString(d, file, "demo.button");
    const order = requireNumber(d, file, "demo.order");
    if (!Number.isInteger(order) || order <= 0) {
      fail(file, "demo.order", `expected a positive integer, got ${JSON.stringify(order)}`);
    }
    demo = { button: d["button"] as string, order: order as number };
  }

  const asOfV = doc.asOf;
  if (!isIsoDate(asOfV)) {
    fail(
      file,
      "asOf",
      `required ISO-8601 UTC pinned-lane clock start, got ${JSON.stringify(asOfV)}`,
    );
  }
  const asOf = asOfV as string;

  const { portfolio, heldTickers } = validatePortfolio(doc.portfolio, file);
  const corpus = validateCorpus(doc.corpus, file);

  if (corpus.length === 0 && doc["llmScript"] === undefined) {
    // Portfolio-only seed (§13.8 C7): no news, no script, never a lab run.
    for (const forbidden of ["steps", "serviceFault", "memory", "demo"]) {
      if (doc[forbidden] !== undefined) {
        fail(
          file,
          forbidden,
          "a portfolio-only seed (empty corpus + no llmScript) cannot carry this field",
        );
      }
    }
    const seedExpected = validateExpected(doc.expected, file);
    if (seedExpected.code !== "NO_ACTION") {
      fail(
        file,
        "expected.code",
        "a portfolio-only seed carries no scripted run and expects NO_ACTION",
      );
    }
    // Portfolio-only seed: no pinned quotes — the live market adapter supplies them.
    // No held-position coverage requirement (§13.8 C7: synthetic tickers have no
    // live quotes, and real-ticker holdings get their quotes from the provider).
    const quotes = validateQuotes(doc.quotes, file, asOf, new Set(), new Set());
    const scenario: Scenario = {
      id,
      title,
      asOf,
      portfolio,
      corpus,
      quotes,
      expected: seedExpected,
    };
    return scenario;
  }

  if (corpus.length === 0) {
    fail(file, "corpus", "a scripted lab scenario needs a non-empty corpus");
  }

  let llmScript: LlmScriptEntry[] | undefined;
  let referencedTickers = new Set<string>();
  if (doc["llmScript"] !== undefined) {
    const parsed = validateLlmScript(doc["llmScript"], file);
    llmScript = parsed.llmScript;
    referencedTickers = parsed.referencedTickers;
  } else {
    fail(file, "llmScript", "a scripted lab scenario requires an llmScript");
  }

  let memory: MemoryNote[] | undefined;
  if (doc["memory"] !== undefined) {
    memory = validateMemory(doc["memory"], file);
  }

  let serviceFault: ServiceFaultSpec | undefined;
  if (doc["serviceFault"] !== undefined) {
    serviceFault = validateServiceFault(doc["serviceFault"], file);
  }

  let steps: Step[] | undefined;
  if (doc["steps"] !== undefined) {
    steps = validateSteps(doc["steps"], file);
  }

  const expected = validateExpected(doc.expected, file);

  const quotes = validateQuotes(doc.quotes, file, asOf, heldTickers, referencedTickers);

  // Cross-field invariants.
  if (serviceFault !== undefined) {
    if (expected.code !== "FUSE_FAULT") {
      fail(
        file,
        "expected.code",
        "a scenario with serviceFault must expect FUSE_FAULT",
      );
    }
    if (expected.fault?.service !== serviceFault.service) {
      fail(
        file,
        "expected.fault.service",
        `must name the faulted service ${JSON.stringify(serviceFault.service)}`,
      );
    }
    if (expected.fault?.kind !== serviceFault.mode) {
      fail(
        file,
        "expected.fault.kind",
        `injected fault surfaces with kind ${JSON.stringify(serviceFault.mode)}`,
      );
    }
  }

  // Runner steps vs script: the LLM twin never improvises, so every run step
  // consumes one turn; a default single run needs turn 0 to exist.
  const runStepCount = steps
    ? steps.filter((st) => st.op === "run").length
    : 1;
  if (llmScript !== undefined && runStepCount > llmScript.length) {
    fail(
      file,
      "steps",
      `${runStepCount} run steps but llmScript only defines ${llmScript.length} turn(s) — the script would be exhausted`,
    );
  }

  const scenario: Scenario = {
    id,
    title,
    asOf,
    portfolio,
    corpus,
    quotes,
    expected,
  };
  if (demo !== undefined) scenario.demo = demo;
  if (llmScript !== undefined) scenario.llmScript = llmScript;
  if (memory !== undefined) scenario.memory = memory;
  if (serviceFault !== undefined) scenario.serviceFault = serviceFault;
  if (steps !== undefined) scenario.steps = steps;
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
