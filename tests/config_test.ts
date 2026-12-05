import { configFromEnv } from "../src/config.ts";

Deno.test("config provides the specified defaults", () => {
  const config = configFromEnv({});
  if (config.hitlThreshold !== 1_000 || config.maxNotional !== 25_000) {
    throw new Error("bad money defaults");
  }
  if (config.maxTrimPercent !== 15 || config.cooldownMs !== 86_400_000) {
    throw new Error("bad policy defaults");
  }
  if (config.theta !== 0.35 || config.dependencyTimeoutMs !== 5_000) {
    throw new Error("bad signal defaults");
  }
  if (config.autoguardIntervalMs < 15_000) {
    throw new Error("autoguard interval below minimum");
  }
  if (config.targetWhitelist.join(",") !== "SGOV,BIL") {
    throw new Error("bad target whitelist");
  }
  if (Object.values(config.serviceFlags).some((value) => value !== "twin")) {
    throw new Error("services default to twins");
  }
});

Deno.test("malformed env values throw instead of silently defaulting", () => {
  for (
    const env of [
      { ALPHAFUSE_THETA: "nan" },
      { ALPHAFUSE_SEARCH: "sometimes" },
      { ALPHAFUSE_AUTOGUARD_INTERVAL_MS: "14999" },
      { ALPHAFUSE_MAX_NOTIONAL: "" },
    ]
  ) {
    let threw = false;
    try {
      configFromEnv(env);
    } catch {
      threw = true;
    }
    if (!threw) {
      throw new Error(
        `expected malformed env to throw: ${JSON.stringify(env)}`,
      );
    }
  }
});
