import { configFromEnv } from "../src/config.ts";
import { servicesFor } from "../src/services/registry.ts";
import type { Scenario } from "../src/lab/scenario.ts";
import type { FixedClock } from "../src/services/ports.ts";

function fixedClock(): FixedClock {
  let t = 1_760_000_000_000;
  return { now: () => t, advance: (ms: number) => { t += ms; } };
}

const scenario: Scenario = {
  id: "reg-check",
  title: "registry contract check",
  asOf: "2026-12-04T21:05:00.000Z",
  portfolio: { cash: 10_000, positions: [] },
  corpus: [],
  quotes: {},
  llmScript: [],
  expected: { code: "NO_ACTION" },
};

Deno.test("demo triggers stay fixture-pinned despite live flags", async () => {
  const config = configFromEnv({
    ALPHAFUSE_SEARCH: "live",
    ALPHAFUSE_LLM: "live",
    ALPHAFUSE_MARKET: "live",
    ALPHAFUSE_DB: "live",
    ALPHAFUSE_MEMORY: "live",
  });
  const services = await servicesFor(
    { kind: "demo", scenarioId: "reg-check" },
    config,
    scenario,
    fixedClock(),
  );
  if (services.lane.kind !== "pinned") throw new Error("demo lane must be pinned");
  if (services.search.provenance !== "twin" || services.llm.provenance !== "twin") {
    throw new Error("demo lane must resolve twins despite live flags");
  }
  const hits = await services.search.search({
    query: "",
    tickers: [],
    maxResults: 10,
    asOf: scenario.asOf,
  });
  if (!hits.ok || hits.value.length !== 0) throw new Error("empty corpus must return ok([])");
  // no llmScript entries: the twin must fail closed, never improvise
  const reply = await services.llm.complete({ messages: [], format: "json_object" });
  if (reply.ok || reply.error.kind !== "script_exhausted") {
    throw new Error("exhausted script must return script_exhausted");
  }
});

Deno.test("api trigger with a live flag and no adapter boot-fails", async () => {
  const config = configFromEnv({ ALPHAFUSE_SEARCH: "live" });
  let message = "";
  try {
    await servicesFor({ kind: "api" }, config);
  } catch (error) {
    message = String(error);
  }
  if (!message.includes("no live adapter implemented")) {
    throw new Error(`expected live-adapter boot error, got: ${message}`);
  }
});

Deno.test("api trigger never falls back to twins (LIVE_LANE_UNAVAILABLE)", async () => {
  const config = configFromEnv({});
  let message = "";
  try {
    await servicesFor({ kind: "api" }, config);
  } catch (error) {
    message = String(error);
  }
  if (!message.includes("LIVE_LANE_UNAVAILABLE")) {
    throw new Error(`expected LIVE_LANE_UNAVAILABLE, got: ${message}`);
  }
});
