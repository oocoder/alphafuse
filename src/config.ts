export type ServiceMode = "live" | "twin";

/** Sponsor-adapter settings; every field optional — presence is validated at boot by services/live.ts. */
export interface LiveProviderConfig {
  readonly youcomApiKey?: string;
  readonly youcomBase?: string;
  readonly openaiApiKey?: string;
  readonly openaiBase?: string;
  readonly openaiModel?: string;
  readonly marketBase?: string;
  readonly mongoUri?: string;
  readonly mongoDb?: string;
  readonly cogneeBase?: string;
}

/** A key that is unset or an empty string counts as absent (fail-closed; .env.example ships empty values). */
function textValue(env: Env, name: string): string | undefined {
  const raw = env[name];
  return raw !== undefined && raw.trim() !== "" ? raw : undefined;
}

export interface ServiceFlags {
  search: ServiceMode;
  llm: ServiceMode;
  market: ServiceMode;
  audit: ServiceMode;
  memory: ServiceMode;
}

export interface Config {
  live: LiveProviderConfig;
  hitlThreshold: number;
  maxNotional: number;
  maxTrimPercent: number;
  cooldownMs: number;
  theta: number;
  newsFreshnessHours: number;
  dependencyTimeoutMs: number;
  targetWhitelist: readonly ["SGOV", "BIL"];
  serviceFlags: ServiceFlags;
  autoguardIntervalMs: number;
}

export type Env = Readonly<Record<string, string | undefined>>;

const DEFAULTS = {
  hitlThreshold: 1_000,
  maxNotional: 25_000,
  maxTrimPercent: 15,
  cooldownMs: 24 * 60 * 60 * 1_000,
  theta: 0.35,
  newsFreshnessHours: 72,
  dependencyTimeoutMs: 5_000,
  autoguardIntervalMs: 15_000,
} as const;

function numberValue(
  env: Env,
  name: string,
  fallback: number,
  minimum: number,
  maximum = Number.POSITIVE_INFINITY,
): number {
  const raw = env[name];
  if (raw === undefined) return fallback;
  if (raw.trim() === "") throw new Error(`${name} must be a finite number`);
  const value = Number(raw);
  if (!Number.isFinite(value) || value < minimum || value > maximum) {
    throw new Error(
      `${name} must be a finite number between ${minimum} and ${maximum}`,
    );
  }
  return value;
}

function flagValue(env: Env, name: string): ServiceMode {
  const value = env[name];
  if (value === undefined) return "twin";
  if (value === "live" || value === "twin") return value;
  throw new Error(`${name} must be exactly 'live' or 'twin'`);
}

/** Convert a supplied environment snapshot into validated fail-closed config. */
export function configFromEnv(env: Env): Config {
  const autoguardIntervalMs = numberValue(
    env,
    "ALPHAFUSE_AUTOGUARD_INTERVAL_MS",
    DEFAULTS.autoguardIntervalMs,
    15_000,
  );
  return Object.freeze({
    hitlThreshold: numberValue(
      env,
      "ALPHAFUSE_HITL_THRESHOLD",
      DEFAULTS.hitlThreshold,
      0,
    ),
    maxNotional: numberValue(
      env,
      "ALPHAFUSE_MAX_NOTIONAL",
      DEFAULTS.maxNotional,
      0,
    ),
    maxTrimPercent: numberValue(
      env,
      "ALPHAFUSE_MAX_TRIM_PERCENT",
      DEFAULTS.maxTrimPercent,
      0,
      15,
    ),
    cooldownMs: numberValue(
      env,
      "ALPHAFUSE_COOLDOWN_MS",
      DEFAULTS.cooldownMs,
      0,
    ),
    theta: numberValue(env, "ALPHAFUSE_THETA", DEFAULTS.theta, 0.35, 1),
    newsFreshnessHours: numberValue(
      env,
      "ALPHAFUSE_NEWS_FRESHNESS_HOURS",
      DEFAULTS.newsFreshnessHours,
      0,
    ),
    dependencyTimeoutMs: numberValue(
      env,
      "ALPHAFUSE_DEPENDENCY_TIMEOUT_MS",
      DEFAULTS.dependencyTimeoutMs,
      1,
    ),
    targetWhitelist: Object.freeze(["SGOV", "BIL"] as const),
    live: Object.freeze({
      youcomApiKey: textValue(env, "ALPHAFUSE_YOUCOM_API_KEY"),
      youcomBase: textValue(env, "ALPHAFUSE_YOUCOM_BASE"),
      openaiApiKey: textValue(env, "ALPHAFUSE_OPENAI_API_KEY"),
      openaiBase: textValue(env, "ALPHAFUSE_OPENAI_BASE"),
      openaiModel: textValue(env, "ALPHAFUSE_OPENAI_MODEL"),
      marketBase: textValue(env, "ALPHAFUSE_MARKET_BASE"),
      mongoUri: textValue(env, "ALPHAFUSE_MONGO_URI"),
      mongoDb: textValue(env, "ALPHAFUSE_MONGO_DB"),
      cogneeBase: textValue(env, "ALPHAFUSE_COGNEE_BASE"),
    }),
    serviceFlags: Object.freeze({
      search: flagValue(env, "ALPHAFUSE_SEARCH"),
      llm: flagValue(env, "ALPHAFUSE_LLM"),
      market: flagValue(env, "ALPHAFUSE_MARKET"),
      audit: flagValue(env, "ALPHAFUSE_AUDIT"),
      memory: flagValue(env, "ALPHAFUSE_MEMORY"),
    }),
    autoguardIntervalMs,
  });
}
