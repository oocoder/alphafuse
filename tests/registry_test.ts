import { configFromEnv } from "../src/config.ts";
import { servicesFor } from "../src/services/registry.ts";

Deno.test("demo and scripted triggers stay fixture-pinned despite live flags", async () => {
  const config = configFromEnv({
    ALPHAFUSE_SEARCH: "live",
    ALPHAFUSE_LLM: "live",
    ALPHAFUSE_MARKET: "live",
  });
  const services = servicesFor("demo", config);
  const results = await services.search.search("synthetic");
  if (results.length !== 0) {
    throw new Error("demo twin should have empty default corpus");
  }
  if (
    (await services.llm.propose({}) as { action: string }).action !==
      "no_action"
  ) {
    throw new Error("demo trigger did not resolve the LLM twin");
  }
});

Deno.test("API uses twins by default and throws when a live adapter is unavailable", () => {
  const defaults = servicesFor("api", configFromEnv({}));
  if (!defaults) throw new Error("expected default twin services");
  const config = configFromEnv({ ALPHAFUSE_AUDIT: "live" });
  let threw = false;
  try {
    servicesFor("api", config);
  } catch (error) {
    threw = error instanceof Error && error.message.includes("audit");
  }
  if (!threw) {
    throw new Error("enabled unimplemented live adapter must fail at boot");
  }
});
