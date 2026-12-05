import fixture from "../src/scenarios/verified-shock.json" with {
  type: "json",
};
import concentrated from "../src/scenarios/concentrated-position.json" with {
  type: "json",
};
import { configFromEnv } from "../src/config.ts";
import type {
  Claim,
  LlmProposal,
  LlmReply,
  SearchHit,
  SizedCandidate,
} from "../src/types.ts";
import {
  canonicalUrl,
  mentions,
  normalizeText,
  verifyCitations,
} from "../src/fuse/citation.ts";
import { materiality } from "../src/fuse/materiality.ts";
import {
  priceConf,
  sizeCandidate,
  type SizingInput,
} from "../src/fuse/sizing.ts";
import {
  evaluatePolicy,
  POLICY_RULES,
  type PolicyContext,
} from "../src/fuse/policy.ts";
import { routeHitl } from "../src/fuse/hitl.ts";
import {
  authorize,
  authorizeDecision,
  isAuthorizedDecision,
} from "../src/fuse/authorize.ts";
import { authorizeDecision as storeAuthorize } from "../src/store/types.ts";
import { parseLlmReply } from "../src/agent/propose.ts";
import { canonicalJSON, freezeJson, sha256 } from "../src/store/audit.ts";
import { ApprovalQueue } from "../src/store/approvals.ts";
import { createExecutionContext, execute } from "../src/ledger/executor.ts";

function assert(ok: unknown, message = "Assertion failed"): asserts ok {
  if (!ok) throw new Error(message);
}
function equal(actual: unknown, expected: unknown): void {
  assert(
    canonicalJSON(actual) === canonicalJSON(expected),
    `${canonicalJSON(actual)} != ${canonicalJSON(expected)}`,
  );
}
function throws(work: () => unknown): void {
  try {
    work();
  } catch {
    return;
  }
  throw new Error("Expected rejection");
}
async function rejects(work: () => Promise<unknown>): Promise<void> {
  try {
    await work();
  } catch {
    return;
  }
  throw new Error("Expected rejection");
}
const asOf = Date.parse(fixture.asOf);
const clock = { now: () => asOf };
const scriptReply = fixture.llmScript[0].reply as {
  action: string;
  ticker: string;
  target: string;
  claims: Claim[];
  rationale: string;
  llmSuggested: Record<string, unknown>;
};
const megaPoint = fixture.quotes.MEGA.at(-1)!;
const hits: SearchHit[] = fixture.corpus.map((h, i) => ({
  id: `hit_${i}`,
  url: h.url,
  title: h.title,
  snippets: h.snippets,
  publisher: h.publisher,
  publishedAt: h.publishedAt,
}));
const claims: Claim[] = scriptReply.claims;
const proposal: LlmProposal = {
  action: "trim",
  ticker: scriptReply.ticker,
  target: scriptReply.target,
  claims,
  rationale: scriptReply.rationale,
  llmSuggested: scriptReply.llmSuggested,
};
const sizing: SizingInput = {
  position: { ticker: "MEGA", qty: 300, weight: 0.37 },
  quote: {
    ticker: "MEGA",
    last: megaPoint.last,
    dayReturn: (megaPoint.last - megaPoint.prevClose) / megaPoint.prevClose,
    asOf,
  },
  materiality: materiality("MEGA", hits, asOf),
  target: "SGOV",
  portfolioVersion: 0,
};
function candidate(overrides: Partial<SizedCandidate> = {}): SizedCandidate {
  const c = sizeCandidate(sizing);
  assert(c);
  return { ...c, ...overrides };
}
function ctx(overrides: Partial<PolicyContext> = {}): PolicyContext {
  return {
    clock,
    portfolio: { version: 0, positions: [sizing.position] },
    fills: [],
    approvals: [],
    ...overrides,
  };
}
function failed(c: SizedCandidate, context = ctx()): string[] {
  return evaluatePolicy(c, context).rules.filter((rule) => !rule.passed).map((
    rule,
  ) => rule.id);
}
function reply(value: unknown = proposal): LlmReply {
  return {
    text: JSON.stringify(value),
    model: "synthetic-test",
    finish: "stop",
  };
}

Deno.test("worked fixture: L1 + L2, severity .70, 31 MEGA, $5084, human", async () => {
  assert(verifyCitations(claims, hits, asOf).passed);
  const c = candidate();
  equal({ severity: c.severity, sellQty: c.sellQty, notional: c.notional }, {
    severity: 0.7,
    sellQty: 31,
    notional: 5084,
  });
  equal(evaluatePolicy(c, ctx()).rules.length, 7);
  assert(evaluatePolicy(c, ctx()).passed);
  equal((await routeHitl(c)).route, "human");
});
Deno.test("L1 canonical URLs and normalized quotes preserve provenance", () => {
  equal(
    canonicalUrl(
      "HTTPS://NEWS.EXAMPLE.COM:443/story/?utm_source=x&keep=1#part",
    ),
    "https://news.example.com/story?keep=1",
  );
  equal(canonicalUrl("http://NEWS.EXAMPLE.COM:80/"), "http://news.example.com");
  equal(
    normalizeText("ＭＥＧＡ’s  ‘guidance’ &amp; &#x6f;utlook\nwas cut"),
    "MEGA's 'guidance' & outlook was cut",
  );
  const h = {
    ...hits[0],
    url: "https://news.example.com/story",
    snippets: ["ＭＥＧＡ’s ‘guidance’ &amp; outlook\nwas cut sharply."],
  };
  const c = {
    ...claims[0],
    sourceUrl: "HTTPS://NEWS.EXAMPLE.COM:443/story/?utm_medium=test#x",
    exactQuote: "MEGA's 'guidance' & outlook was cut sharply.",
  };
  assert(verifyCitations([c], [h], asOf).passed);
});
for (
  const [name, inputClaims, inputHits, reason] of [
    [
      "uncited",
      [{ ...claims[0], sourceUrl: "https://other.example.com" }],
      hits,
      "url_not_retrieved",
    ],
    [
      "edited quote",
      [{
        ...claims[0],
        exactQuote: claims[0].exactQuote.replace("revenue", "profit"),
      }],
      hits,
      "quote_not_found",
    ],
    [
      "short quote",
      [{ ...claims[0], exactQuote: "MEGA" }],
      hits,
      "quote_too_short",
    ],
    [
      "three long words",
      [{ ...claims[0], exactQuote: "exceptionally substantial reduction" }],
      hits,
      "quote_too_short",
    ],
    [
      "wrong ticker",
      [{ ...claims[0], ticker: "STU" }],
      hits,
      "ticker_not_mentioned",
    ],
    ["stale", [claims[0]], [{
      ...hits[0],
      publishedAt: new Date(asOf - 72 * 3_600_000 - 1).toISOString(),
    }], "stale"],
    [
      "null publication",
      [claims[0]],
      [{ ...hits[0], publishedAt: null }],
      "stale",
    ],
    ["future", [claims[0]], [{
      ...hits[0],
      publishedAt: new Date(asOf + 1).toISOString(),
    }], "stale"],
    ["invalid publication", [claims[0]], [{
      ...hits[0],
      publishedAt: "invalid",
    }], "stale"],
    ["duplicate URL", [claims[0]], [hits[0], hits[0]], "url_not_retrieved"],
  ] as const
) {
  Deno.test(`L1 blocks ${name}`, () => {
    const result = verifyCitations(inputClaims, inputHits, asOf);
    equal(result.code, "HALLUCINATION_BLOCKED");
    assert(result.claims[0].reasons.includes(reason));
    equal(result.evidence, []);
  });
}
Deno.test("L1 rejects vacuity and one bad claim discredits the whole proposal", () => {
  equal(verifyCitations([], hits, asOf).code, "HALLUCINATION_BLOCKED");
  const result = verifyCitations(
    [...claims, { ...claims[0], ticker: "STU" }],
    hits,
    asOf,
  );
  assert(!result.passed);
  equal(result.evidence, []);
  equal(result.claims.length, 3);
});
Deno.test("L1 quote must occur inside exactly one snippet, never a title or stitched passages", () => {
  const c = { ...claims[0], exactQuote: "MEGA guidance was cut sharply today" };
  for (
    const snippets of [["MEGA guidance was", "cut sharply today"], [
      c.exactQuote,
      c.exactQuote,
    ], ["unrelated text"]]
  ) {
    assert(
      !verifyCitations(
        [c],
        [{ ...hits[0], title: c.exactQuote, snippets }],
        asOf,
      ).passed,
    );
  }
});
Deno.test("L1 freshness boundary is inclusive and configurable", () => {
  const h = {
    ...hits[0],
    publishedAt: new Date(asOf - 72 * 3_600_000).toISOString(),
  };
  assert(verifyCitations([claims[0]], [h], asOf).passed);
  assert(
    !verifyCitations([claims[0]], [h], asOf, { newsFreshnessHours: 71 }).passed,
  );
  assert(
    !verifyCitations(claims, hits, asOf, { newsFreshnessHours: NaN }).passed,
  );
});
Deno.test("L1 ticker mentions are computed from text with symbol boundaries", () => {
  assert(!mentions("OMEGA MEGATRON", "MEGA"));
  assert(mentions("(MEGA) guidance", "MEGA"));
  assert(!mentions("anything", ".*"));
  const h = {
    ...hits[0],
    title: "STU update",
    snippets: ["STU guidance was cut sharply today"],
    tickers: ["MEGA"],
  };
  assert(
    !verifyCitations([{ ...claims[0], exactQuote: h.snippets[0] }], [h], asOf)
      .passed,
  );
});
for (
  const [text, category, base] of [
    ["MEGA accounting fraud scandal", "scandal", 0.9],
    ["MEGA cut its full-year outlook", "guidance_cut", 0.7],
    ["MEGA faces a regulatory investigation", "regulatory", 0.6],
    ["MEGA downgraded by a research desk", "downgrade", 0.5],
    ["MEGA reports weaker demand", "other_negative", 0.3],
    ["MEGA investor calendar released", "none", 0],
  ] as const
) {
  Deno.test(`materiality category ${category}`, () => {
    const m = materiality(
      "MEGA",
      [{ ...hits[0], title: text, snippets: [] }],
      asOf,
    );
    equal(m.category, category);
    equal(m.base, base);
  });
}
Deno.test("materiality uses all retrieved text, counts fresh distinct negative publishers only", () => {
  const h = {
    ...hits[0],
    title: "MEGA guidance cut",
    snippets: [
      "MEGA has published an investor calendar today.",
      "MEGA fraud discovered",
    ],
  };
  const m = materiality("MEGA", [h, {
    ...hits[1],
    publisher: `  ${h.publisher.toUpperCase()} `,
  }], asOf);
  equal(m.category, "scandal");
  equal(m.publisherCount, 1);
  equal(
    materiality("MEGA", [hits[0], { ...hits[1], publishedAt: null }], asOf)
      .publisherCount,
    1,
  );
  equal(materiality("STU", hits, asOf).category, "none");
});
Deno.test("price alone and other_negative never trigger; floor never rounds up dust", () => {
  for (const text of ["MEGA calendar update", "MEGA weaker demand"]) {
    equal(
      sizeCandidate({
        ...sizing,
        materiality: materiality(
          "MEGA",
          [{ ...hits[0], title: "MEGA update", snippets: [text] }],
          asOf,
        ),
      }),
      null,
    );
  }
  equal(
    sizeCandidate({ ...sizing, position: { ...sizing.position, qty: 1 } }),
    null,
  );
  equal(priceConf(-0.09), 1);
  equal(priceConf(0.2), 0.7);
  equal(priceConf(-10), 1);
  throws(() => sizeCandidate({ ...sizing, theta: 0 }));
});
Deno.test("L2 full passing checklist and every individual rule fails when violated", () => {
  const cases: [Partial<SizedCandidate>, Partial<PolicyContext>, string][] = [
    [{ trimPercent: 0.16 }, {}, "trim_percent_max_15"],
    [{ notional: 25001 }, {}, "max_notional_25000"],
    [{ target: "TQQQ" }, {}, "target_whitelist"],
    [
      {},
      { fills: [{ kind: "trade", ts: asOf, legs: [{ ticker: "MEGA" }] }] },
      "cooldown_24h",
    ],
    [
      {},
      { approvals: [{ id: "apr_1", ticker: "MEGA", status: "pending" }] },
      "single_open_proposal",
    ],
    [{ sellQty: 301 }, {}, "position_coverage"],
    [{ sellQty: 32, notional: 32 * 164 }, {}, "sizer_ceiling"],
  ];
  for (const [change, context, rule] of cases) {
    const result = evaluatePolicy(candidate(change), ctx(context));
    assert(!result.passed);
    equal(result.rules.length, 7);
    assert(result.rules.some((r) => r.id === rule && !r.passed), rule);
  }
});
Deno.test("L2 throws and missing inputs fail without skipping later checks", () => {
  let visited = 0;
  const rules = [
    {
      id: "throws",
      description: "test",
      limit: "test",
      check: () => {
        visited++;
        throw new Error("test");
      },
    },
    {
      id: "later",
      description: "test",
      limit: "test",
      check: () => {
        visited++;
        return true;
      },
    },
  ];
  const result = evaluatePolicy(candidate(), ctx(), rules);
  equal(visited, 2);
  assert(!result.passed);
  assert(result.rules[1].passed);
  equal(
    evaluatePolicy({} as SizedCandidate, {} as PolicyContext).rules.filter((
      r,
    ) => !r.passed).length,
    7,
  );
  assert(!evaluatePolicy(candidate(), ctx(), []).passed);
});
for (
  const [age, blocked] of [[86_400_000 - 1, true], [86_400_000, false], [
    86_400_000 + 1,
    false,
  ]] as const
) {
  Deno.test(`cooldown boundary age ${age}`, () => {
    const fills = [{
      kind: "trade" as const,
      ts: asOf - age,
      legs: [{ ticker: "MEGA" }],
    }];
    equal(
      failed(candidate(), ctx({ fills })).includes("cooldown_24h"),
      blocked,
    );
  });
}
Deno.test("cooldown ignores seeds and unrelated trades, rejects missing kinds and future fills", () => {
  for (
    const fill of [
      { kind: "seed" as const, ts: asOf, legs: [{ ticker: "MEGA" }] },
      { kind: "trade" as const, ts: asOf, legs: [{ ticker: "STU" }] },
    ]
  ) assert(evaluatePolicy(candidate(), ctx({ fills: [fill] })).passed);
  for (
    const fill of [
      { kind: "trade", ts: asOf + 1, legs: [{ ticker: "MEGA" }] },
      { ts: asOf, legs: [{ ticker: "MEGA" }] },
    ]
  ) {
    assert(
      failed(candidate(), ctx({ fills: [fill] as PolicyContext["fills"] }))
        .includes("cooldown_24h"),
    );
  }
});
Deno.test("open proposal is per ticker; locked revalidation may exclude itself", () => {
  const approvals = [{
    id: "apr_1",
    ticker: "MEGA",
    status: "pending" as const,
  }];
  assert(
    evaluatePolicy(candidate(), ctx({ approvals, approvalId: "apr_1" })).passed,
  );
  assert(
    evaluatePolicy(
      candidate(),
      ctx({ approvals: [{ ...approvals[0], ticker: "STU" }] }),
    ).passed,
  );
  assert(
    !evaluatePolicy(candidate(), ctx({ approvals, approvalId: "apr_other" }))
      .passed,
  );
});
Deno.test("concentrated position exposes notional violation without shrinking", () => {
  const p = concentrated.portfolio.positions[0];
  const q = concentrated.quotes[p.ticker as keyof typeof concentrated.quotes].at(-1)!;
  const c = sizeCandidate({
    ...sizing,
    position: { ticker: p.ticker, qty: p.qty, weight: 0.9 },
    quote: {
      ticker: p.ticker,
      last: q.last,
      dayReturn: (q.last - q.prevClose) / q.prevClose,
      asOf,
    },
  });
  assert(c);
  assert(c.notional > 25_000);
  assert(
    failed(
      c,
      ctx({
        portfolio: {
          version: 0,
          positions: [{ ticker: p.ticker, qty: p.qty, weight: 0.9 }],
        },
      }),
    ).includes("max_notional_25000"),
  );
});
for (
  const [notional, publisherCount, expected] of [
    [999.99, 2, "auto"],
    [1000, 2, "human"],
    [10, 1, "human"],
    [1001, 2, "human"],
  ] as const
) {
  Deno.test(`L3 ${publisherCount} publishers / $${notional} → ${expected}`, async () => {
    equal(
      (await routeHitl(candidate({ notional, publisherCount }))).route,
      expected,
    );
  });
}
Deno.test("single-publisher sizing under $1000 still routes to a human", async () => {
  const c = sizeCandidate({
    ...sizing,
    position: { ...sizing.position, qty: 40 },
    materiality: materiality("MEGA", [hits[0]], asOf),
  });
  assert(c);
  assert(c.notional < 1_000);
  equal(c.publisherCount, 1);
  equal((await routeHitl(c)).route, "human");
});
Deno.test("L3 frozen hash binds all candidate fields and portfolio version; queue integration", async () => {
  const c = candidate();
  const routed = await routeHitl(c);
  equal(routed.candidateHash, await sha256(canonicalJSON(c)));
  assert(Object.isFrozen(routed.candidate));
  c.sellQty = 999;
  equal(routed.candidate.sellQty, 31);
  const changed = await routeHitl(candidate({ portfolioVersion: 1 }));
  assert(changed.candidateHash !== routed.candidateHash);
  const queue = new ApprovalQueue(clock);
  const doc = await queue.create({
    _id: "apr_fuse",
    correlationId: "run_fuse",
    candidate: { ...routed.candidate },
    portfolioVersion: routed.portfolioVersion,
    candidateHash: routed.approvalHash,
  });
  equal(doc.candidateHash, routed.approvalHash);
  equal(queue.approve(doc._id, routed.approvalHash), { ok: true });
});
Deno.test("LLM strict canonical schema and logging-only suggested numbers", () => {
  equal(parseLlmReply(reply()), proposal);
  const next = parseLlmReply(
    reply({
      ...proposal,
      llmSuggested: {
        notional: 1e100,
        trimPercent: -100,
        nested: { sellQty: 123 },
      },
    }),
  );
  equal(next.llmSuggested, {
    notional: 1e100,
    trimPercent: -100,
    nested: { sellQty: 123 },
  });
  equal(
    parseLlmReply(
      reply({
        action: "no_action",
        ticker: null,
        target: null,
        claims: [],
        rationale: "quiet",
      }),
    ).action,
    "no_action",
  );
});
for (
  const [name, value] of [
    ["unknown field", { ...proposal, sellQty: 999 }],
    ["unknown claim field", {
      ...proposal,
      claims: [{ ...claims[0], confidence: 1 }],
    }],
    ["legacy action", { ...proposal, action: "trim_position" }],
    ["vacuous trim", { ...proposal, claims: [] }],
    ["missing ticker", { ...proposal, ticker: undefined }],
    ["numeric ticker", { ...proposal, ticker: 123 }],
    ["wrong claim ticker", {
      ...proposal,
      claims: [{ ...claims[0], ticker: "STU" }],
    }],
    ["no_action with trade", { ...proposal, action: "no_action" }],
    ["numeric suggested is not a bag", { ...proposal, llmSuggested: 100 }],
    ["non-object", []],
  ] as const
) {
  Deno.test(`LLM rejects ${name}`, () =>
    throws(() => parseLlmReply(reply(value))));
}
Deno.test("LLM rejects non-stop finishes, malformed JSON and nonfinite numeric JSON", () => {
  for (const finish of ["length", "refusal", "other"] as const) {
    throws(() => parseLlmReply({ ...reply(), finish }));
  }
  for (
    const text of [
      "not json",
      "```json\n{}\n```",
      reply().text.replace("12000", "1e999"),
      reply().text.replace("12000", "NaN"),
    ]
  ) {
    throws(() => parseLlmReply({ ...reply(), text }));
  }
});
Deno.test("adversarial numeric and missing-field fuzz fails L2", () => {
  const values = [
    NaN,
    Infinity,
    -Infinity,
    -1,
    -1e100,
    1e100,
    undefined,
    null,
    "100",
  ];
  for (
    const field of [
      "trimPercent",
      "sellQty",
      "notional",
      "refPrice",
      "severity",
      "heldQty",
      "weight",
      "dayReturn",
      "publisherCount",
      "portfolioVersion",
    ]
  ) {
    for (const value of values) {
      assert(
        !evaluatePolicy(
          { ...candidate(), [field]: value } as SizedCandidate,
          ctx(),
        ).passed,
        `${field}: ${String(value)}`,
      );
    }
  }
  for (const value of [NaN, Infinity, -1, 1e100]) {
    throws(() =>
      sizeCandidate({ ...sizing, position: { ...sizing.position, qty: value } })
    );
  }
});
Deno.test("gate purity: identical frozen inputs yield identical canonical output", async () => {
  const c = freezeJson(candidate());
  for (let i = 0; i < 20; i++) {
    equal(
      verifyCitations(claims, hits, asOf),
      verifyCitations(claims, hits, asOf),
    );
    equal(materiality("MEGA", hits, asOf), materiality("MEGA", hits, asOf));
    equal(sizeCandidate(freezeJson(sizing)), sizeCandidate(freezeJson(sizing)));
    equal(evaluatePolicy(c, ctx()), evaluatePolicy(c, ctx()));
    equal(await routeHitl(c), await routeHitl(c));
    equal(parseLlmReply(reply()), parseLlmReply(reply()));
  }
});
Deno.test("one authorization mint; copied brands still cannot execute", async () => {
  assert(authorize === authorizeDecision && authorize === storeAuthorize);
  const input = {
    correlationId: "run_fuse",
    portfolioVersion: 0,
    legs: [
      { side: "sell" as const, ticker: "MEGA", qty: 31, price: 164 },
      { side: "buy" as const, ticker: "SGOV", qty: 50, price: 101.68 },
    ] as const,
  };
  for (
    const gates of [{ l1Passed: false, l2Passed: true }, {
      l1Passed: true,
      l2Passed: false,
    }]
  ) throws(() => authorize(input, gates));
  const decision = authorize(input, { l1Passed: true, l2Passed: true });
  assert(isAuthorizedDecision(decision));
  const execution = createExecutionContext({
    clock,
    genesis: { cash: 20053, positions: [{ ticker: "MEGA", qty: 300 }] },
    revalidate: () => {},
  });
  for (const forged of [input, { ...decision }, structuredClone(input)]) {
    assert(!isAuthorizedDecision(forged));
    await rejects(() => execute(forged as typeof decision, execution));
  }
  equal(execution.fills.all(), []);
  const fill = await execute(decision, execution);
  equal(fill.legs[0].qty, 31);
  equal(fill.legs[1].qty, 50);
});
Deno.test("freshness config defaults and theta floor fail closed", () => {
  equal(configFromEnv({}).newsFreshnessHours, 72);
  equal(
    configFromEnv({ ALPHAFUSE_NEWS_FRESHNESS_HOURS: "24" }).newsFreshnessHours,
    24,
  );
  for (const value of ["NaN", "-1", "Infinity", ""]) {
    throws(() => configFromEnv({ ALPHAFUSE_NEWS_FRESHNESS_HOURS: value }));
  }
  throws(() => configFromEnv({ ALPHAFUSE_THETA: "0.34" }));
  equal(POLICY_RULES.length, 7);
});

Deno.test("citation normalization handles named entities without corrupting query values", () => {
  equal(
    normalizeText("&Eacute; &eacute; &AMP; &NotEqualTilde; &constructor;"),
    "É é & ≂̸ &constructor;",
  );
  equal(
    canonicalUrl(
      "https://news.example.com/story/?redirect=https%3A%2F%2Fother.example.com%2F",
    ),
    "https://news.example.com/story?redirect=https%3A%2F%2Fother.example.com%2F",
  );
  equal(
    canonicalUrl("https://news.example.com/?q=some%20words&utm_source=x"),
    canonicalUrl("https://news.example.com?q=some+words"),
  );
});

Deno.test("freshness rejects ambiguous local time and impossible calendar dates", () => {
  for (
    const publishedAt of [
      "2026-12-04T20:15:00",
      "2026-11-31T20:15:00Z",
      "2026-12-04T24:00:00Z",
    ]
  ) {
    assert(
      !verifyCitations([claims[0]], [{ ...hits[0], publishedAt }], asOf).passed,
    );
  }
  assert(
    verifyCitations([claims[0]], [{
      ...hits[0],
      publishedAt: "2026-12-04T15:15:00-05:00",
    }], asOf).passed,
  );
});

Deno.test("sparse claims and missing history entries fail closed", () => {
  assert(!verifyCitations(new Array<Claim>(1), hits, asOf).passed);
  assert(
    failed(candidate(), ctx({ fills: new Array(1) })).includes("cooldown_24h"),
  );
  assert(
    failed(candidate(), ctx({ approvals: new Array(1) })).includes(
      "single_open_proposal",
    ),
  );
});
