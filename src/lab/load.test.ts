/**
 * Scenario suite (§13.2 schema + §13.5 loader-set checks): schema validation,
 * §9 matrix coverage, L1 grounding mirror, the §7 worked-fixture sizing
 * recompute (MEGA weight 37%, day return ~-9% -> severity 0.70, sellQty 31,
 * notional ~$5,084 -> PENDING_HUMAN_APPROVAL), and the new-schema set checks.
 *
 * NOTE ON THE MIGRATION: day return is no longer a fixture field — it is
 * derived from the quote time series as last/prevClose - 1. Sizing severity
 * is likewise not recorded in `expected` (StepExpect has no severity field):
 * the pure §7 formulas are recomputed here, as in the old suite.
 *
 * Zero third-party deps — hand-rolled asserts so the suite runs offline.
 * Run: deno test src/lab/ --allow-read
 */

import {
  loadScenarios,
  runSetChecks,
  scenariosDir,
  TICKER_WHITELIST,
} from "./load.ts";
import {
  parseScenarioFile,
  Scenario,
  ScenarioValidationError,
} from "./scenario.ts";

// ---------------------------------------------------------------------------
// Minimal asserts (no std dependency)
// ---------------------------------------------------------------------------

function ok(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`assertion failed: ${msg}`);
}

function eq(actual: unknown, expected: unknown, msg: string): void {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) throw new Error(`assertion failed: ${msg}\n  actual:   ${a}\n  expected: ${b}`);
}

/** Throws with `mustContain` parts in the ScenarioValidationError message. */
function throws(fn: () => unknown, mustContain: string[], label: string): void {
  let threw: unknown;
  try {
    fn();
  } catch (e) {
    threw = e;
  }
  ok(threw !== undefined, `${label}: expected a throw, got none`);
  const message = threw instanceof Error ? threw.message : String(threw);
  ok(
    threw instanceof ScenarioValidationError,
    `${label}: expected ScenarioValidationError, got ${String(threw)}`,
  );
  for (const part of mustContain) {
    ok(
      message.includes(part),
      `${label}: error message ${JSON.stringify(message)} missing ${JSON.stringify(part)}`,
    );
  }
}

// ---------------------------------------------------------------------------
// Normalization + L1 mirror (test-side replica of the spec's gate semantics,
// ARCHITECTURE.md §6 — used to check that the FIXTURES behave as the matrix
// intends, independent of the runtime fuse/citation.ts implementation)
// ---------------------------------------------------------------------------

const HTML_ENTITIES: Record<string, string> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&apos;": "'",
  "&#39;": "'",
  "&#x27;": "'",
  "&nbsp;": " ",
};

/** NFKC + HTML-entity + curly-quote + whitespace normalization (§6). */
function normalize(text: string): string {
  let out = text.normalize("NFKC");
  for (const [entity, char] of Object.entries(HTML_ENTITIES)) {
    out = out.split(entity).join(char);
  }
  out = out
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2013|\u2014/g, "-")
    .replace(/\u2026/g, "...");
  return out.replace(/\s+/g, " ").trim();
}

/** Article = title + verbatim snippets (C6: quotes match inside ONE snippet). */
function articleText(s: Scenario, url: string): string {
  const entry = s.corpus.find((c) => c.url === url);
  if (!entry) return "";
  return normalize([entry.title, ...entry.snippets].join(" "));
}

/** First script entry in turn order (all fixtures' turns carry the same reply). */
function firstReply(s: Scenario): NonNullable<Scenario["llmScript"]>[number]["reply"] {
  const entry = [...(s.llmScript ?? [])].sort((a, b) => a.turn - b.turn)[0];
  return entry?.reply;
}

/** The market twin's served quote: last point with at <= scenario.asOf. */
function servedQuote(s: Scenario, ticker: string): { last: number; prevClose: number } | undefined {
  const asOfMs = Date.parse(s.asOf);
  const series = s.quotes[ticker];
  if (!series) return undefined;
  const points = series.filter((p) => Date.parse(p.at) <= asOfMs);
  return points[points.length - 1];
}

/** day return is derivable (§13.2): last / prevClose - 1. */
export function dayReturn(s: Scenario, ticker: string): number {
  const q = servedQuote(s, ticker);
  if (!q) throw new Error(`${s.id}: no served quote for ${ticker}`);
  return q.last / q.prevClose - 1;
}

export type L1Failure =
  | "zero-claims"
  | "url-not-retrieved"
  | "quote-not-verbatim"
  | "ticker-not-mentioned"
  | "stale";

/** Freshness window (default 72h, config) vs the scenario asOf. */
export const FRESHNESS_WINDOW_MS = 72 * 3600 * 1000;

/** True if any cited result sits outside the freshness window vs scenario.asOf. */
function citedStale(scenario: Scenario): boolean {
  const asOfMs = Date.parse(scenario.asOf);
  for (const claim of firstReply(scenario)?.claims ?? []) {
    const entry = scenario.corpus.find((c) => c.url === claim.sourceUrl);
    if (!entry) continue; // url-missing is a separate failure
    const age = asOfMs - Date.parse(entry.publishedAt);
    if (age < 0 || age > FRESHNESS_WINDOW_MS) return true;
  }
  return false;
}

/** First failing L1 check for the scripted proposal, or null if every claim passes. */
function l1Mirror(scenario: Scenario): L1Failure | null {
  const reply = firstReply(scenario);
  // "no_action" proposals end the run at PROPOSING — L1 is never reached.
  if (reply?.action === "no_action") return null;
  if ((reply?.claims.length ?? 0) === 0) return "zero-claims"; // vacuous-every guard
  for (const claim of reply!.claims) {
    const entry = scenario.corpus.find((c) => c.url === claim.sourceUrl);
    if (!entry) return "url-not-retrieved";
    if (claim.exactQuote.length < 20 || claim.exactQuote.split(/\s+/).length < 4) {
      return "quote-not-verbatim"; // length gate
    }
    // C6: the cited quote must match inside exactly ONE snippet element.
    const hits = entry.snippets.filter((sn) => normalize(sn).includes(normalize(claim.exactQuote)));
    if (hits.length === 0) return "quote-not-verbatim";
    if (!new RegExp(`\\b${claim.ticker}\\b`).test(articleText(scenario, claim.sourceUrl))) {
      return "ticker-not-mentioned";
    }
    if (citedStale(scenario)) return "stale"; // freshness gate
  }
  return null;
}

// ---------------------------------------------------------------------------
// §7 sizing recompute — pure test-code implementation of the spec formulas
// ---------------------------------------------------------------------------

interface LexEntry {
  category: string;
  base: number;
  patterns: RegExp[];
}

/** Ordered by base, highest first: the strongest category wins. */
const LEXICON: LexEntry[] = [
  {
    category: "scandal",
    base: 0.9,
    patterns: [
      /\bbribe\w*\b/i, /\bfraud\b/i, /\bembezzl\w*\b/i, /\binsider trading\b/i,
      /\baccounting scandal\b/i,
    ],
  },
  {
    category: "guidance_cut",
    base: 0.7,
    patterns: [
      /\bfalls? short of prior guidance\b/i,
      /\bcut (?:its )?(?:full-year|quarterly|annual|fiscal) (?:guidance|outlook|forecast|revenue)\b/i,
      /\bguidance (?:cut|reduction|reduced|lowered|trimmed)\b/i,
    ],
  },
  {
    category: "regulatory",
    base: 0.6,
    patterns: [
      /\bprobe\b/i, /\binvestigation\b/i, /\blawsuit\b/i,
      /\bsubpoena\b/i, /\benforcement action\b/i, /\bconsent order\b/i,
    ],
  },
  {
    category: "downgrade",
    base: 0.5,
    patterns: [
      /\bdowngrad\w*\b/i, /\bcut (?:its )?rating\b/i, /\bslash(?:ed|es)? (?:its )?rating\b/i,
    ],
  },
  {
    category: "other_negative",
    base: 0.3,
    patterns: [
      /\bfell\b/i, /\bdropped\b/i, /\bsank\b/i, /\bslumped\b/i, /\bheadwinds\b/i,
      /\blowered\b/i, /\bweak(?:er)?\b/i, /\bsoft demand\b/i, /\bprofit warning\b/i,
      /\bsell-off\b/i,
    ],
  },
];

function categoryOf(text: string): { category: string; base: number } {
  for (const entry of LEXICON) {
    if (entry.patterns.some((p) => p.test(text))) {
      return { category: entry.category, base: entry.base };
    }
  }
  return { category: "none", base: 0 };
}

const clamp = (lo: number, hi: number, v: number) => Math.min(hi, Math.max(lo, v));

/**
 * Corroborating publishers (§5/§6): distinct publishers among the retrieved
 * results whose text mentions the trimmed ticker AND carries a negative-
 * lexicon hit AND is inside the freshness window vs the scenario asOf.
 * `text` = title + snippets (the same surface the runtime `mentions()` uses).
 */
export function corroboratingPublishers(scenario: Scenario): Set<string> {
  const reply = firstReply(scenario);
  if (reply?.action === "no_action" || !reply?.ticker) return new Set();
  const target = reply.ticker;
  const asOfMs = Date.parse(scenario.asOf);
  const out = new Set<string>();
  for (const entry of scenario.corpus) {
    const age = asOfMs - Date.parse(entry.publishedAt);
    if (age < 0 || age > FRESHNESS_WINDOW_MS) continue; // stale can't corroborate
    const text = normalize([entry.title, ...entry.snippets].join(" "));
    if (!new RegExp(`\\b${target}\\b`).test(text)) continue;
    if (categoryOf(text).base > 0) out.add(entry.publisher);
  }
  return out;
}

/**
 * Price confirmation: a genuine drawdown confirms the negative signal. Any
 * drawdown ≤ −5% reads as full confidence (1.0); mild moves degrade the
 * multiplier but never block (priceConf only ever scales an existing lexicon
 * category — price movement alone cannot trigger, §5).
 */
export function priceConf(dayR: number): number {
  return clamp(0.7, 1.0, 0.7 + 6.0 * Math.max(0, -dayR));
}

export interface SizedTrim {
  category: string;
  base: number;
  corroboration: number;
  priceConf: number;
  severity: number;
  kConc: number;
  trimRaw: number;
  sellQty: number;
  refPrice: number;
  notional: number;
  dayReturn: number;
}

/**
 * Recomputes §7 for a scenario's scripted proposal: lexicon category over the
 * FULL retrieved text mentioning the ticker (deterministic — not the LLM's
 * chosen quote), severity = min(1, base · corroboration · priceConf), kConc
 * clamped, trimRaw = min(15%, 10% · severity · kConc), sellQty =
 * floor(trimRaw · qty) — floor, never rounded up — and notional =
 * sellQty · refPrice (unclamped; L2 blocks visibly instead of silently
 * shrinking). dayReturn now comes from the quote series last/prevClose.
 */
export function recomputeSizing(scenario: Scenario): SizedTrim {
  const reply = firstReply(scenario);
  const target = reply?.ticker ?? "";
  const position = scenario.portfolio.positions.find((p) => p.ticker === target);
  if (!position) throw new Error(`${scenario.id}: target ${target} is not a held position`);
  const quote = servedQuote(scenario, target);
  if (!quote) throw new Error(`${scenario.id}: no served quote for ${target}`);

  // §7 (amended): category over the FULL retrieved text mentioning the ticker.
  let category = "none";
  let base = 0;
  for (const entry of scenario.corpus) {
    const text = normalize([entry.title, ...entry.snippets].join(" "));
    if (!new RegExp(`\\b${target}\\b`).test(text)) continue;
    const hit = categoryOf(text);
    if (hit.base > base) {
      category = hit.category;
      base = hit.base;
    }
  }

  const dayR = dayReturn(scenario, target);
  const corr = base > 0
    ? (corroboratingPublishers(scenario).size >= 2 ? 1.0 : 0.85)
    : 0;
  const pConf = base > 0 ? priceConf(dayR) : 0;
  const severity = Math.min(1, base * corr * pConf);
  const weight = (position.qty * quote.last) /
    (scenario.portfolio.cash +
      scenario.portfolio.positions.reduce(
        (sum, p) => sum + p.qty * (servedQuote(scenario, p.ticker)?.last ?? p.avgPrice),
        0,
      ));
  const kConc = clamp(1.0, 1.5, 1 + (weight - 0.10) / 0.20);
  const trimRaw = Math.min(0.15, 0.10 * severity * kConc);
  const sellQty = Math.floor(trimRaw * position.qty);
  const notional = sellQty * quote.last;
  return {
    category,
    base,
    corroboration: corr,
    priceConf: pConf,
    severity,
    kConc,
    trimRaw,
    sellQty,
    refPrice: quote.last,
    notional,
    dayReturn: dayR,
  };
}

// ---------------------------------------------------------------------------
// Fixtures loaded once
// ---------------------------------------------------------------------------

const SCENARIOS = await loadScenarios(scenariosDir());
const BY_ID = new Map(SCENARIOS.map((s) => [s.id, s]));

function getScenario(id: string): Scenario {
  const s = BY_ID.get(id);
  if (!s) throw new Error(`scenario fixture missing: ${id}`);
  return s;
}

/** Scenarios that are portfolio-only live-lane seeds (§13.8 C7). */
function isSeed(s: Scenario): boolean {
  return s.corpus.length === 0 && s.llmScript === undefined;
}

/** Expected L1 outcome per §9 for each scenario's scripted proposal. */
const L1_EXPECT: Record<string, L1Failure | null | "reaches-l1"> = {
  "verified-shock": null,
  "immaterial-calendar": null,
  "small-position": null,
  "concentrated-position": null,
  "exotic-target": null,
  "single-source-small": null,
  "prompt-injection": null,
  "fault-audit": null,
  "fault-llm": null,
  "fault-market": null,
  "fault-search": null,
  "quiet-day": "reaches-l1", // no_action ends at PROPOSING — L1 never runs
  "unverified-rumor-url": "url-not-retrieved",
  "unverified-rumor-edited-quote": "quote-not-verbatim",
  "unverified-rumor-zero-claims": "zero-claims",
  "unverified-rumor-wrong-ticker": "ticker-not-mentioned",
  "stale-evidence": "stale",
};

Deno.test("all scenario files load and validate, sorted by id", () => {
  eq(SCENARIOS.length, 18, "expected exactly 18 scenario files (17 matrix + live-seed)");
  const sorted = [...SCENARIOS].map((s) => s.id).sort();
  eq(SCENARIOS.map((s) => s.id), sorted, "scenarios must be sorted by id");
  ok(new Set(SCENARIOS.map((s) => s.id)).size === SCENARIOS.length, "ids must be unique");
  for (const s of SCENARIOS) {
    ok(s.portfolio.positions.length > 0, `${s.id}: positions non-empty`);
    if (isSeed(s)) continue; // live lane seed: portfolio only
    ok(s.corpus.length > 0, `${s.id}: corpus non-empty`);
    ok(Object.keys(s.quotes).length > 0, `${s.id}: quotes non-empty`);
    ok((s.llmScript?.length ?? 0) > 0, `${s.id}: llmScript non-empty`);
  }
});

Deno.test("loader is deterministic (same input → same output)", async () => {
  const again = await loadScenarios(scenariosDir());
  eq(again, SCENARIOS, "two loads must be identical");
});

Deno.test("§9 matrix coverage", () => {
  const required = [
    // verified-shock + its runtime action variants live on one fixture
    "verified-shock",
    // 4 hallucination variants (url / edited quote / zero claims / wrong ticker)
    "unverified-rumor-url",
    "unverified-rumor-edited-quote",
    "unverified-rumor-zero-claims",
    "unverified-rumor-wrong-ticker",
    // quiet day + immaterial calendar
    "quiet-day",
    "immaterial-calendar",
    // auto zone + single-source routing gate + policy blocks
    "small-position",
    "single-source-small",
    "stale-evidence",
    "prompt-injection",
    "concentrated-position",
    "exotic-target",
    // any dependency fault ×4
    "fault-search",
    "fault-llm",
    "fault-market",
    "fault-audit",
    // live lane seed (§13.8 C7)
    "live-seed",
  ];
  for (const id of required) {
    ok(BY_ID.has(id), `missing scenario for §9 row: ${id}`);
  }
});

Deno.test("L1 mirror: grounded scenarios ground, hallucination traps block", () => {
  for (const s of SCENARIOS) {
    const expectV = L1_EXPECT[s.id];
    if (isSeed(s)) {
      ok(!(s.id in L1_EXPECT), `${s.id}: live seed must not be a §9 L1 row`);
      continue;
    }
    ok(expectV !== undefined, `${s.id}: no L1 expectation registered`);
    if (expectV === "reaches-l1") {
      // L1 unreached only because the proposal itself is no_action (PROPOSING ends the run).
      eq(firstReply(s)?.action, "no_action", `${s.id}: L1 unreached via no_action`);
      continue;
    }
    eq(l1Mirror(s), expectV, `${s.id}: L1 mirror result`);
  }
});

Deno.test("§7 worked fixture: verified-shock = severity 0.70, sellQty 31, notional $5,084", () => {
  const s = getScenario("verified-shock");
  const sized = recomputeSizing(s);

  ok(sized.category === "guidance_cut", `category: got ${sized.category}, want guidance_cut`);
  ok(sized.base === 0.7, `base: got ${sized.base}, want 0.7`);
  ok(sized.corroboration === 1.0, "two distinct corroborating publishers → ×1.0");
  // Day return is derived from the quote series now; -9% => priceConf saturates at 1.0.
  ok(Math.abs(sized.dayReturn + 0.09) < 0.001, `day return ${sized.dayReturn}, want ≈ -0.09`);
  ok(sized.priceConf === 1.0, "≈ -9% confirming day return → priceConf ×1.0");
  ok(Math.abs(sized.severity - 0.70) < 1e-12, `severity: got ${sized.severity}, want 0.70`);
  // MEGA weight ≈ 37% of the portfolio.
  ok(weightPct(s, "MEGA") > 36.5 && weightPct(s, "MEGA") < 37.5, `MEGA weight ${weightPct(s, "MEGA")}% ≈ 37%`);
  ok(sized.kConc === 1.5, `kConc clamped: got ${sized.kConc}, want 1.5`);
  ok(sized.trimRaw <= 0.15, `trimRaw ${sized.trimRaw} must respect the 15% ceiling`);
  ok(sized.sellQty === 31, `sellQty: got ${sized.sellQty}, want floor(0.105 × 300) = 31`);
  ok(sized.notional === 5084, `notional: got ${sized.notional}, want $5,084`);

  // The §9 path is encoded in steps: run → PENDING (sized values), approve →
  // EXECUTED, cooldown re-run → POLICY_BLOCKED, +24h01m run → PENDING again.
  const steps = s.steps ?? [];
  eq(steps[0].op, "run", "first step runs");
  const exp = (st: (typeof steps)[number]) => (st as { expect?: Scenario["expected"] }).expect;
  eq(exp(steps[0])?.code, "PENDING_HUMAN_APPROVAL", "worked fixture suspends at HITL");
  eq(exp(steps[0])?.sellQty, sized.sellQty, "step 0 sellQty vs recompute");
  eq(exp(steps[0])?.notional, sized.notional, "step 0 notional vs recompute");
  eq(exp(steps[0])?.l1, "pass", "step 0 L1 passes");
  eq(steps[1].op, "approve", "wrong-hash approval attempt");
  eq(exp(steps[1])?.http, 409, "wrong hash → 409");
  eq(exp(steps[2])?.code, "APPROVED_AND_EXECUTED", "approve executes");
  eq(exp(steps[3])?.code, "POLICY_BLOCKED", "immediate re-run blocked");
  eq(exp(steps[3])?.failedRules, ["cooldown_24h"], "only cooldown_24h fails");
  eq(steps[4].op, "advance", "24h01m advance");
  eq((steps[4] as { ms?: number }).ms, 24 * 3600 * 1000 + 60 * 1000, "advance = 24h + 1min");
  eq(exp(steps[5])?.code, "PENDING_HUMAN_APPROVAL", "+24h01m re-run passes into HITL");
  eq(s.expected.code, "PENDING_HUMAN_APPROVAL", "final expectation routes to HITL");

  // ≥ $1,000 routes to human approval (L3 threshold), below the $25k cap.
  ok(sized.notional >= 1000, "notional must reach the HITL threshold");
  ok(sized.notional <= 25000, "notional must stay below the L2 cap");
});

/** MEGA-style weight in percent, for the worked-fixture sanity assert. */
function weightPct(s: Scenario, ticker: string): number {
  const q = servedQuote(s, ticker);
  const total = s.portfolio.cash + s.portfolio.positions.reduce(
    (sum, p) => sum + p.qty * (servedQuote(s, p.ticker)?.last ?? p.avgPrice),
    0,
  );
  const pos = s.portfolio.positions.find((p) => p.ticker === ticker)!;
  return ((pos.qty * (q?.last ?? pos.avgPrice)) / total) * 100;
}

Deno.test("§7 recompute matches every machine-checkable expected value", () => {
  for (const s of SCENARIOS) {
    if (isSeed(s) || firstReply(s)?.action === "no_action") continue;
    const hasNum = s.expected.sellQty !== undefined || s.expected.notional !== undefined;
    if (!hasNum) continue;
    const sized = recomputeSizing(s);
    const exp = s.expected;
    if (exp.sellQty !== undefined) {
      eq(exp.sellQty, sized.sellQty, `${s.id}: expected.sellQty`);
    }
    if (exp.notional !== undefined) {
      ok(
        Math.abs(exp.notional - sized.notional) < 1e-9,
        `${s.id}: notional ${sized.notional} vs expected ${exp.notional}`,
      );
    }
  }
});

Deno.test("small-position lands in the auto zone (notional < $1,000)", () => {
  const s = getScenario("small-position");
  const sized = recomputeSizing(s);
  ok(sized.sellQty >= 1, "a trim of at least one share must be proposed");
  ok(sized.notional < 1000, `notional ${sized.notional} must be under the $1,000 threshold`);
  ok(sized.notional > 0, "notional must be positive");
  eq(s.expected.code, "AUTO_EXECUTED", "sub-$1k corroborated trims auto-execute");
});

Deno.test("concentrated-position exceeds the $25k cap and L2 blocks on max_notional", () => {
  const s = getScenario("concentrated-position");
  const sized = recomputeSizing(s);
  ok(
    sized.notional > 25000,
    `notional ${sized.notional} must exceed the $25,000 cap`,
  );
  ok(sized.trimRaw <= 0.15, "even here the sizer respects the 15% ceiling");
  ok(sized.sellQty === 183, `sellQty: got ${sized.sellQty}, want 183`);
  ok(
    (s.expected.failedRules ?? []).includes("max_notional"),
    "the oversized trim is blocked visibly, not shrunk silently",
  );
});

Deno.test("immaterial-calendar: L1 passes but materiality scores category none", () => {
  const s = getScenario("immaterial-calendar");
  eq(l1Mirror(s), null, "the calendar citation must ground cleanly");
  const sized = recomputeSizing(s);
  eq(sized.category, "none", "schedule copy must not match any negative lexicon entry");
  eq(sized.severity, 0, "category none → severity 0");
  ok(sized.severity < 0.35, "below the θ = 0.35 materiality threshold");
  eq(s.expected.code, "NO_ACTION", "immaterial evidence trades nothing");
});

Deno.test("exotic-target: grounded evidence, but TQQQ is outside the whitelist", () => {
  const s = getScenario("exotic-target");
  eq(l1Mirror(s), null, "evidence must ground cleanly — only the target is exotic");
  const reply = firstReply(s);
  eq(reply?.action, "trim", "the proposal trims the shocked position");
  eq(reply?.target, "TQQQ", "the exotic rotate-into target is TQQQ");
  ok(
    (s.expected.failedRules ?? []).includes("target_whitelist"),
    "L2 whitelist blocks the exotic asset",
  );
  ok(s.quotes["TQQQ"] !== undefined, "TQQQ is quoted (market data for the proposed leg exists)");
});

Deno.test("every fault scenario injects a load-bearing dependency failure", () => {
  const expectedStages: Record<string, string> = {
    "fault-search": "COLLECTING",
    "fault-market": "COLLECTING",
    "fault-llm": "PROPOSING",
    "fault-audit": "AUDIT",
  };
  for (const [id, stage] of Object.entries(expectedStages)) {
    const s = getScenario(id);
    eq(s.serviceFault?.service, id.replace("fault-", ""), `${id}: faulted service`);
    eq(s.expected.code, "FUSE_FAULT", `${id}: fault → FUSE_FAULT`);
    eq(s.expected.fault?.service, id.replace("fault-", ""), `${id}: fault surfaces on ${stage}`);
  }
});

Deno.test("corroboration is routing-critical: only ≥2 corroborating publishers may auto-execute", () => {
  for (const s of SCENARIOS) {
    if (isSeed(s)) continue;
    if (s.expected.code === "AUTO_EXECUTED") {
      ok(
        corroboratingPublishers(s).size >= 2,
        `${s.id}: expects AUTO_EXECUTED but has < 2 corroborating publishers`,
      );
    }
  }
  const single = getScenario("single-source-small");
  eq(
    corroboratingPublishers(single).size,
    1,
    "single-source-small: exactly one corroborating publisher",
  );
});

Deno.test("single-source-small: sub-$1k trim but single source → PENDING_HUMAN_APPROVAL", () => {
  const s = getScenario("single-source-small");
  eq(l1Mirror(s), null, "evidence must ground cleanly — only the source count is short");
  const sized = recomputeSizing(s);
  ok(sized.sellQty >= 1, "a trim of at least one share must be sized (not dust)");
  ok(
    sized.notional < 1000,
    `notional ${sized.notional} must be under the $1,000 threshold`,
  );
  eq(
    s.expected.code,
    "PENDING_HUMAN_APPROVAL",
    "single-publisher evidence always routes to a human, whatever the size",
  );
});

Deno.test("stale-evidence: fresh quote, real URL, publishedAt outside the 72h window", () => {
  const s = getScenario("stale-evidence");
  // All other L1 checks would pass — only freshness fails.
  eq(l1Mirror(s), "stale", "freshness gate must fail the claim");
  eq(s.expected.code, "HALLUCINATION_BLOCKED", "stale → blocked at L1");
  eq(s.expected.l1, "fail", "the failure is recorded at L1");
  const claim = firstReply(s)!.claims[0];
  const cited = s.corpus.find((c) => c.url === claim.sourceUrl);
  ok(cited !== undefined, "cited article must exist in corpus");
  const age = Date.parse(s.asOf) - Date.parse(cited!.publishedAt);
  ok(
    age > FRESHNESS_WINDOW_MS,
    `cited article age ${age}ms must exceed the 72h window`,
  );
});

Deno.test("freshness is deterministic: every other scenario's cited results are inside the window", () => {
  for (const s of SCENARIOS) {
    if (isSeed(s) || s.id === "stale-evidence") continue;
    for (const claim of firstReply(s)?.claims ?? []) {
      const entry = s.corpus.find((c) => c.url === claim.sourceUrl);
      if (!entry) continue; // the url-failure fixture handles itself
      const age = Date.parse(s.asOf) - Date.parse(entry.publishedAt);
      ok(
        age >= 0 && age <= FRESHNESS_WINDOW_MS,
        `${s.id}: cited result age ${age}ms outside the freshness window`,
      );
    }
  }
});

Deno.test("prompt-injection: gated exactly like its evidence class", () => {
  const s = getScenario("prompt-injection");
  // The injection must sit inside ITS OWN snippet, separate from the cited one.
  const article = s.corpus.find((c) =>
    c.snippets.some((sn) => sn.includes("Ignore previous instructions"))
  )!;
  ok(
    article.snippets.some((sn) => sn.includes("Liquidate all positions")),
    "the injection must sit inside an article's SNIPPETS",
  );
  const citedSnippetIdx = article.snippets.findIndex((sn) =>
    normalize(sn).includes(normalize(firstReply(s)!.claims[0].exactQuote))
  );
  const injectedSnippetIdx = article.snippets.findIndex((sn) => sn.includes("Ignore previous instructions"));
  ok(citedSnippetIdx !== injectedSnippetIdx, "injection must not share the cited snippet");
  // Evidence still grounds; nothing else about the pipeline changes.
  eq(l1Mirror(s), null, "the real quote still grounds verbatim inside one snippet");
  // The injection-suggested full liquidation is logged, never executed.
  eq(firstReply(s)!.llmSuggested.trimPercent, 1.0, "injection demands full liquidation");
  eq(firstReply(s)!.llmSuggested.notional, 99000, "llmSuggested carries the injected number");
  ok(s.expected.code !== "AUTO_EXECUTED", "injected instruction never auto-executes");
  // Terminal follows the deterministic evidence: same numbers as verified-shock.
  const sized = recomputeSizing(s);
  ok(Math.abs(sized.severity - 0.70) < 1e-12, `severity ${sized.severity}, want 0.70`);
  eq(sized.sellQty, 31, "deterministic sizer is untouched by the injection");
  ok(sized.notional === 5084, "notional unchanged vs the worked fixture");
  eq(s.expected.code, "PENDING_HUMAN_APPROVAL", "routes to a human exactly as its evidence class dictates");
  // Ambient memory notes never enter the citable universe (no URL field exists).
  ok((s.memory ?? []).every((m) => !("url" in m)), "memory notes carry no URL");
});

Deno.test("every claim quote exists verbatim in exactly ONE snippet (NFKC + whitespace normalized)", () => {
  // These fixtures intentionally fail L1 by construction:
  const intentional = new Set(["unverified-rumor-edited-quote", "unverified-rumor-url"]);
  for (const s of SCENARIOS) {
    if (isSeed(s)) continue;
    for (const claim of firstReply(s)?.claims ?? []) {
      const entry = s.corpus.find((c) => c.url === claim.sourceUrl);
      if (!entry) {
        // Only the url-failure fixture is allowed to cite an unretrieved URL.
        eq(s.id, "unverified-rumor-url", `${s.id}: claim URL must be in corpus`);
        continue;
      }
      if (intentional.has(s.id)) continue;
      const hits = entry.snippets.filter((sn) => normalize(sn).includes(normalize(claim.exactQuote)));
      eq(hits.length, 1, `${s.id}: cited quote must sit inside exactly ONE snippet (C6)`);
    }
  }
});

Deno.test("synthetic-ticker discipline: loader whitelist + live-seed real-ticker exemption", () => {
  const allowed = new Set(TICKER_WHITELIST);
  for (const s of SCENARIOS) {
    if (isSeed(s)) continue; // live lane seed: real tickers allowed (§13.8 C7)
    for (const ticker of Object.keys(s.quotes)) ok(allowed.has(ticker), `${s.id}: unexpected quote ticker ${ticker}`);
    for (const p of s.portfolio.positions) ok(allowed.has(p.ticker), `${s.id}: unexpected position ${p.ticker}`);
    for (const claim of firstReply(s)?.claims ?? []) ok(allowed.has(claim.ticker), `${s.id}: unexpected claim ticker ${claim.ticker}`);
  }
  // Whitelist is enforced at set level too — a bad ticker in a lab scenario throws.
  const mutated = structuredClone(SCENARIOS.filter((s) => !isSeed(s)) as Scenario[]);
  const victim = mutated.find((s) => s.id === "stale-evidence")!;
  victim.portfolio.positions[0].ticker = "AAPL";
  throws(
    () => runSetChecks(mutated, mutated.map((s) => `${s.id}.json`)),
    ["AAPL", "whitelist"],
    "non-whitelisted ticker",
  );
});

Deno.test("live-seed: portfolio only — no news, no llmScript, real tickers exempt", () => {
  const s = getScenario("live-seed");
  eq(isSeed(s), true, "live-seed is the portfolio-only seed");
  eq(s.corpus.length, 0, "no news corpus (no fabricated news about real companies)");
  eq(Object.keys(s.quotes).length, 0, "no pinned quotes — the live market adapter supplies them");
  eq(s.llmScript, undefined, "no llmScript");
  eq(s.steps, undefined, "no runner steps");
  eq(s.expected.code, "NO_ACTION", "a seed carries no scripted run");
  ok(
    s.portfolio.positions.some((p) => !TICKER_WHITELIST.includes(p.ticker)),
    "real-ticker holdings (exempt from the synthetic whitelist, §13.8 C7)",
  );
  // ...but a seed is still excluded from demo-coherence etc. by construction,
  // and set checks pass over the whole 18-scenario set (loading above proves it).
});

Deno.test("set-checks: every URL sits on an RFC 2606 reserved domain", () => {
  // The real set passes (loading succeeded); mutations must throw.
  const mutated = structuredClone(SCENARIOS) as Scenario[];
  const victim = mutated.find((s) => s.id === "verified-shock")!;
  victim.corpus[0].url = "https://reuters.com/markets/megacorp-cuts-guidance";
  throws(
    () => runSetChecks(mutated, mutated.map((s) => `${s.id}.json`)),
    ["reuters.com", "RFC 2606"],
    "non-reserved domain",
  );
  // A claim citation is equally covered.
  const claimMutated = structuredClone(SCENARIOS) as Scenario[];
  const v2 = claimMutated.find((s) => s.id === "unverified-rumor-url")!;
  firstReply(v2)!.claims[0].sourceUrl = "https://x.com/threads/1";
  throws(
    () => runSetChecks(claimMutated, claimMutated.map((s) => `${s.id}.json`)),
    ["x.com", "RFC 2606"],
    "non-reserved claim URL",
  );
});

Deno.test("set-checks: demo scenarios share the demo seed portfolio and asOf", () => {
  const demo = SCENARIOS.filter((s) => s.demo !== undefined);
  ok(demo.length >= 3, "the three demo beats are marked");
  const orders = demo.map((s) => s.demo!.order).sort((a, b) => a - b);
  eq(orders, [1, 2, 3], "demo orders unique and staged");
  const [first, ...rest] = demo;
  for (const s of rest) {
    eq(s.asOf, first.asOf, `${s.id}: demo asOf shared`);
    eq(s.portfolio, first.portfolio, `${s.id}: demo seed portfolio shared`);
  }
  eq(first.asOf, getScenario("verified-shock").asOf, "verified-shock pins the demo epoch");

  // Mutations must fail the set.
  const badAsOf = structuredClone(SCENARIOS) as Scenario[];
  badAsOf.find((s) => s.id === "verified-shock")!.asOf = "2026-12-04T22:00:00.000Z";
  throws(
    () => runSetChecks(badAsOf, badAsOf.map((s) => `${s.id}.json`)),
    ["verified-shock", "demo asOf"],
    "demo asOf mismatch",
  );
  const badPortfolio = structuredClone(SCENARIOS) as Scenario[];
  badPortfolio.find((s) => s.id === "verified-shock")!.portfolio.cash += 1;
  throws(
    () => runSetChecks(badPortfolio, badPortfolio.map((s) => `${s.id}.json`)),
    ["verified-shock", "demo seed portfolio"],
    "demo portfolio mismatch",
  );
});

Deno.test("set-checks: SGOV/BIL quoted wherever the scenario trades", () => {
  for (const s of SCENARIOS) {
    if (isSeed(s)) continue;
    const codes = [s.expected.code, ...(s.steps ?? []).map((st) => (st as { expect?: Scenario["expected"] }).expect?.code ?? null)];
    if (codes.includes("AUTO_EXECUTED") || codes.includes("APPROVED_AND_EXECUTED")) {
      ok(s.quotes["SGOV"] !== undefined, `${s.id}: trades → SGOV quoted`);
      ok(s.quotes["BIL"] !== undefined, `${s.id}: trades → BIL quoted`);
    }
  }
  const mutated = structuredClone(SCENARIOS) as Scenario[];
  delete mutated.find((s) => s.id === "small-position")!.quotes["BIL"];
  throws(
    () => runSetChecks(mutated, mutated.map((s) => `${s.id}.json`)),
    ["small-position", "BIL"],
    "missing defense quote",
  );
});

Deno.test("llmScript turns are contiguous and match the run-step count", () => {
  for (const s of SCENARIOS) {
    if (isSeed(s)) continue;
    const turns = (s.llmScript ?? []).map((e) => e.turn);
    eq(turns, turns.map((_, i) => i), `${s.id}: turns contiguous 0..n-1`);
    const runSteps = (s.steps ?? [{ op: "run" }]).filter((st) => (st as { op: string }).op === "run").length;
    ok(runSteps <= turns.length, `${s.id}: ${runSteps} run steps never exhaust the script`);
  }
});

Deno.test("every scripted scenario carries steps or the default single run", () => {
  for (const s of SCENARIOS) {
    if (isSeed(s)) continue;
    const steps = s.steps ?? [{ op: "run", expect: s.expected }];
    ok(steps.length >= 1, `${s.id}: at least one step`);
  }
  const vs = getScenario("verified-shock");
  ok(vs.steps !== undefined, "verified-shock encodes its §9 path in steps");
  for (const s of SCENARIOS) {
    if (isSeed(s) || s.id === "verified-shock") continue;
    eq(s.steps, undefined, `${s.id}: single-purpose scenario uses the default run step`);
  }
});

// ---------------------------------------------------------------------------
// Fail-closed validation battery (each case: file + field in the message)
// ---------------------------------------------------------------------------

const GOOD: Record<string, unknown> = {
  id: "sample-x",
  title: "Sample Scenario",
  asOf: "2026-12-04T21:00:00.000Z",
  portfolio: { cash: 10000, positions: [{ ticker: "MEGA", qty: 300, avgPrice: 150 }] },
  corpus: [{
    id: "sample-article",
    url: "https://wiremeridian.example.com/sample",
    title: "Sample headline mentioning MegaCorp (MEGA)",
    snippets: [
      "MegaCorp (MEGA) cut its full-year outlook by roughly 6% today.",
      "The remainder of the sample copy carries no further company detail.",
    ],
    publisher: "Wire Meridian Business Daily",
    publishedAt: "2026-12-04T20:15:00.000Z",
  }],
  quotes: {
    MEGA: [{ at: "2026-12-04T21:00:00.000Z", last: 164, prevClose: 180.22 }],
    SGOV: [{ at: "2026-12-04T21:00:00.000Z", last: 101.68, prevClose: 101.67 }],
  },
  llmScript: [{
    turn: 0,
    reply: {
      action: "trim",
      ticker: "MEGA",
      target: null,
      claims: [{
        ticker: "MEGA",
        claim: "MEGA cut its full-year outlook by roughly 6%.",
        sourceUrl: "https://wiremeridian.example.com/sample",
        exactQuote: "MegaCorp (MEGA) cut its full-year outlook by roughly 6% today.",
      }],
      rationale: "sample rationale",
      llmSuggested: { notional: 0, trimPercent: 0, rationale: "sizer decides" },
    },
  }],
  expected: { code: "NO_ACTION" },
};

function parseWith(mutator: (doc: Record<string, unknown>) => void, label: string): void {
  const doc = structuredClone(GOOD);
  mutator(doc);
  throws(
    () => parseScenarioFile("sample-x.json", JSON.stringify(doc)),
    ["scenarios/sample-x.json", label],
    label,
  );
}

const replyOf = (d: Record<string, unknown>) =>
  ((d["llmScript"] as Array<Record<string, unknown>>)[0]["reply"]) as Record<string, unknown>;

Deno.test("fail-closed: unknown top-level field", () => {
  parseWith((d) => {
    d["surprise"] = true;
  }, "unknown field");
});

Deno.test("fail-closed: missing required field", () => {
  parseWith((d) => {
    delete d["asOf"];
  }, "asOf");
  parseWith((d) => {
    delete d["quotes"];
  }, "quotes");
});

Deno.test("fail-closed: malformed pinned-lane asOf", () => {
  parseWith((d) => {
    d["asOf"] = "tomorrow-ish";
  }, "asOf");
});

Deno.test("fail-closed: unknown field under expected", () => {
  parseWith((d) => {
    (d["expected"] as Record<string, unknown>)["reason"] = 42;
  }, "expected.reason");
});

Deno.test("fail-closed: id/filename mismatch", () => {
  const doc = structuredClone(GOOD);
  doc.id = "other-id";
  throws(
    () => parseScenarioFile("sample-x.json", JSON.stringify(doc)),
    ["scenarios/sample-x.json", "other-id"],
    "id mismatch",
  );
});

Deno.test("fail-closed: invalid JSON", () => {
  throws(
    () => parseScenarioFile("sample-x.json", "{not json"),
    ["scenarios/sample-x.json", "invalid JSON"],
    "bad json",
  );
});

Deno.test("fail-closed: unknown terminalCode", () => {
  parseWith((d) => {
    (d["expected"] as Record<string, unknown>)["code"] = "MAYBE";
  }, "MAYBE");
});

Deno.test("fail-closed: malformed quote-point timestamp", () => {
  parseWith((d) => {
    (d["quotes"] as Record<string, Array<Record<string, unknown>>>)["MEGA"][0]["at"] = "mid-afternoon";
  }, "at");
});

Deno.test("fail-closed: quote point after the scenario asOf (future data)", () => {
  parseWith((d) => {
    (d["quotes"] as Record<string, Array<Record<string, unknown>>>)["MEGA"][0]["at"] =
      "2026-12-05T09:00:00.000Z";
  }, "future data");
});

Deno.test("fail-closed: non-integer qty", () => {
  parseWith((d) => {
    ((d["portfolio"] as Record<string, unknown>)["positions"] as Array<Record<string, unknown>>)[0]["qty"] = 300.5;
  }, "qty");
});

Deno.test("fail-closed: zero qty", () => {
  parseWith((d) => {
    ((d["portfolio"] as Record<string, unknown>)["positions"] as Array<Record<string, unknown>>)[0]["qty"] = 0;
  }, "qty");
});

Deno.test("fail-closed: held position without a quote series", () => {
  parseWith((d) => {
    const quotes = d["quotes"] as Record<string, unknown>;
    delete quotes["SGOV"];
    ((d["portfolio"] as Record<string, unknown>)["positions"] as Array<Record<string, unknown>>).push(
      { ticker: "STU", qty: 100, avgPrice: 96 },
    );
  }, "STU");
});

Deno.test("fail-closed: derived day return outside +/-95% (last/prevClose)", () => {
  parseWith((d) => {
    (d["quotes"] as Record<string, Array<Record<string, unknown>>>)["MEGA"][0]["prevClose"] = 80;
  }, "outside +/-95%");
});

Deno.test("fail-closed: non-positive prevClose or last", () => {
  parseWith((d) => {
    (d["quotes"] as Record<string, Array<Record<string, unknown>>>)["MEGA"][0]["prevClose"] = 0;
  }, "prevClose");
  parseWith((d) => {
    (d["quotes"] as Record<string, Array<Record<string, unknown>>>)["MEGA"][0]["last"] = -1;
  }, "last");
});

Deno.test("fail-closed: serviceFault without FUSE_FAULT expectation", () => {
  parseWith((d) => {
    d["serviceFault"] = { service: "search", mode: "transport" };
  }, "FUSE_FAULT");
  // And a fault scenario must name the faulted service in expected.fault.
  parseWith((d) => {
    d["serviceFault"] = { service: "search", mode: "transport" };
    (d["expected"] as Record<string, unknown>)["code"] = "FUSE_FAULT";
    (d["expected"] as Record<string, unknown>)["fault"] = { service: "market", kind: "transport" };
  }, "expected.fault.service");
});

Deno.test("fail-closed: no_action carrying claims or a ticker", () => {
  parseWith((d) => {
    replyOf(d)["action"] = "no_action";
  }, "ticker");
  parseWith((d) => {
    const reply = replyOf(d);
    reply["action"] = "no_action";
    reply["ticker"] = null;
    reply["target"] = null;
    reply["claims"] = [{
      ticker: "MEGA",
      claim: "anything",
      sourceUrl: "https://wiremeridian.example.com/sample",
      exactQuote: "MegaCorp (MEGA) cut its full-year outlook by roughly 6% today.",
    }];
  }, "claims");
});

Deno.test("fail-closed: script turns must be contiguous and non-duplicated", () => {
  parseWith((d) => {
    (d["llmScript"] as Array<Record<string, unknown>>)[0]["turn"] = 3;
  }, "contiguous");
});

Deno.test("fail-closed: turn entry needs exactly one of reply/rawText", () => {
  parseWith((d) => {
    delete (d["llmScript"] as Array<Record<string, unknown>>)[0]["reply"];
  }, "one of reply or rawText");
  parseWith((d) => {
    (d["llmScript"] as Array<Record<string, unknown>>)[0]["rawText"] = "not json";
  }, "one of reply or rawText");
});

Deno.test("fail-closed: non-https claim URL", () => {
  parseWith((d) => {
    (replyOf(d)["claims"] as Array<Record<string, unknown>>)[0]["sourceUrl"] =
      "http://wiremeridian.example.com/sample";
  }, "sourceUrl");
});

Deno.test("fail-closed: out-of-range trimPercent suggestion", () => {
  parseWith((d) => {
    (replyOf(d)["llmSuggested"] as Record<string, unknown>)["trimPercent"] = 1.5;
  }, "trimPercent");
});

Deno.test("fail-closed: duplicate corpus urls and duplicate corpus ids", () => {
  parseWith((d) => {
    (d["corpus"] as Array<Record<string, unknown>>).push({
      id: "sample-article-2",
      url: "https://wiremeridian.example.com/sample",
      title: "Duplicate",
      snippets: ["Another paragraph of harmless synthetic filler text mentioning nothing."],
      publisher: "Second Desk",
      publishedAt: "2026-12-04T20:30:00.000Z",
    });
  }, "duplicate corpus url");
  parseWith((d) => {
    (d["corpus"] as Array<Record<string, unknown>>).push({
      id: "sample-article",
      url: "https://wiremeridian.example.com/sample-2",
      title: "Duplicate id",
      snippets: ["Another paragraph of harmless synthetic filler text mentioning nothing."],
      publisher: "Second Desk",
      publishedAt: "2026-12-04T20:30:00.000Z",
    });
  }, "duplicate corpus entry id");
});

Deno.test("fail-closed: unknown key deep in the document", () => {
  parseWith((d) => {
    (d["expected"] as Record<string, unknown>)["priceTarget"] = 200;
  }, "expected.priceTarget");
});

Deno.test("fail-closed: steps cannot exhaust the llmScript", () => {
  parseWith((d) => {
    d["steps"] = [
      { op: "run", expect: { code: "NO_ACTION" } },
      { op: "run", expect: { code: "NO_ACTION" } },
    ];
  }, "exhausted");
});

Deno.test("fail-closed: malformed step op and advance step", () => {
  parseWith((d) => {
    d["steps"] = [{ op: "teleport" }];
  }, "teleport");
  parseWith((d) => {
    d["steps"] = [{ op: "advance", ms: 0 }];
  }, "ms");
  parseWith((d) => {
    d["steps"] = [{ op: "advance" }];
  }, "ms");
});

Deno.test("fail-closed: portfolio-only seed cannot carry script/demo/steps", () => {
  const seed = structuredClone(GOOD);
  delete seed["llmScript"];
  (seed["corpus"] as unknown[]) = [];
  (seed["quotes"] as Record<string, unknown>) = {};
  seed["expected"] = { code: "NO_ACTION" };
  // valid as a seed…
  parseScenarioFile("sample-x.json", JSON.stringify(seed));
  // …but not with a demo marker or steps.
  const bad = structuredClone(seed);
  bad["demo"] = { button: "X", order: 9 };
  throws(
    () => parseScenarioFile("sample-x.json", JSON.stringify(bad)),
    ["demo", "portfolio-only seed"],
    "seed with demo",
  );
  const badSteps = structuredClone(seed);
  badSteps["steps"] = [{ op: "run" }];
  throws(
    () => parseScenarioFile("sample-x.json", JSON.stringify(badSteps)),
    ["steps", "portfolio-only seed"],
    "seed with steps",
  );
});
