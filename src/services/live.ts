/** The live lane: Config → ServiceSet of sponsor adapters (§13.6, §13.7).
 *
 * Boot matrix (all fail-closed, boot-time, never a silent twin):
 *  1. no service flagged live → "LIVE_LANE_UNAVAILABLE: the API lane never runs on twins"
 *  2. ANY live flag without ALL five live → C8 mixed-lane boot error (search,
 *     llm, market must be homogeneous per lane; audit = mongodb, memory = cognee)
 *  3. all five live but required env missing → boot error listing exactly what
 *     is missing (youcom key; openai key + model; mongo uri; cognee base;
 *     stooq is zero-key)
 *  4. all five configured → adapters are constructed; the mongo boot (connect +
 *     ping + chain verify + C9 restart sweep) propagates failures as boot errors
 *
 * This is the ONLY module allowed to hold SystemClock, and it never imports
 * twins/ (physical lane separation, enforced by the boundary test). Adapter
 * dependencies (fetch, mongo client factory) are injectable for tests.
 */
import type { Config } from "../config.ts";
import type {
  Clock,
  Lane,
  ServiceName,
  ServiceSet,
} from "./ports.ts";
import { makeYoucom } from "../adapters/youcom.ts";
import { makeOpenai } from "../adapters/openai.ts";
import { makeStooq } from "../adapters/stooq.ts";
import { makeCognee } from "../adapters/cognee.ts";
import { makeMongoAudit, type MongoClientFactory } from "../adapters/mongodb.ts";

export class SystemClock implements Clock {
  now(): number {
    return Date.now();
  }
}

export interface LiveDeps {
  readonly fetchFn?: typeof fetch;           // injected into every HTTP adapter
  readonly mongoClientFactory?: MongoClientFactory;
}

const LIVE_ADAPTERS: Readonly<Record<ServiceName, string>> = Object.freeze({
  search: "youcom",
  llm: "openai",
  market: "stooq",
  audit: "mongodb",
  memory: "cognee",
});

const ALL: readonly ServiceName[] = ["search", "llm", "market", "audit", "memory"];

/** What each live adapter requires beyond its flag; stooq is zero-key. */
const REQUIRED_ENV: Readonly<Record<ServiceName, readonly { readonly key: string; readonly env: string }[]>> = Object.freeze({
  search: [{ key: "youcomApiKey", env: "ALPHAFUSE_YOUCOM_API_KEY" }],
  llm: [
    { key: "openaiApiKey", env: "ALPHAFUSE_OPENAI_API_KEY" },
    { key: "openaiModel", env: "ALPHAFUSE_OPENAI_MODEL" },
  ],
  market: [], // stooq daily CSV — zero-key sponsor integration
  audit: [{ key: "mongoUri", env: "ALPHAFUSE_MONGO_URI" }],
  memory: [{ key: "cogneeBase", env: "ALPHAFUSE_COGNEE_BASE" }],
});

const LANE: Lane = Object.freeze({
  kind: "live",
  flags: Object.freeze({ ...LIVE_ADAPTERS }) as Readonly<Record<ServiceName, string>>,
});

export async function makeLiveSet(config: Config, deps: LiveDeps = {}): Promise<ServiceSet> {
  const live = ALL.filter((s) => config.serviceFlags[s] === "live");

  // 1. Nothing live: the API lane refuses instead of ever running on twins.
  if (live.length === 0) {
    throw new Error("LIVE_LANE_UNAVAILABLE: the API lane never runs on twins");
  }

  // 2. C8: any live flag requires ALL five live — no synthetic evidence, no
  //    dead audit venue, no mixed lanes.
  if (live.length !== ALL.length) {
    const twin = ALL.filter((s) => !live.includes(s));
    throw new Error(
      `mixed live lane boot error (C8): live=[${live.join(", ")}] twin=[${twin.join(", ")}]; ` +
        `no live adapter implemented for a partial lane — set ${ALL.join(", ")} all 'live' or all 'twin'`,
    );
  }

  // 3. Missing required environment, itemized exactly (boot-time, not mid-run).
  const missing: string[] = [];
  for (const service of ALL) {
    for (const { key, env } of REQUIRED_ENV[service]) {
      if (!config.live[key as keyof Config["live"]]) missing.push(`${service}: ${env}`);
    }
  }
  if (missing.length > 0) {
    throw new Error(
      `live adapter boot error: missing required environment — ${missing.join(", ")}; ` +
        `no live adapter implemented without its configuration — set twin`,
    );
  }

  // 4. Build the venue: Mongo boot (connect, ping, chain verify, C9 sweep) is
  //    fail-closed — a failed boot is a boot error, never a silent twin store.
  const audit = await makeMongoAudit(
    {
      uri: config.live.mongoUri!,
      db: config.live.mongoDb ?? "alphafuse",
      clock: new SystemClock(),
      timeoutMs: config.dependencyTimeoutMs,
    },
    deps.mongoClientFactory ? { clientFactory: deps.mongoClientFactory } : {},
  );

  const fetchFn = deps.fetchFn ?? fetch;
  const timeoutMs = config.dependencyTimeoutMs;
  const services = {
    search: makeYoucom(
      { apiKey: config.live.youcomApiKey!, base: config.live.youcomBase, timeoutMs },
      fetchFn as (url: string, init?: RequestInit) => Promise<Response>,
    ),
    llm: makeOpenai(
      {
        apiKey: config.live.openaiApiKey!,
        base: config.live.openaiBase,
        model: config.live.openaiModel!,
        timeoutMs,
      },
      fetchFn as (url: string, init?: RequestInit) => Promise<Response>,
    ),
    market: makeStooq(
      { base: config.live.marketBase, timeoutMs },
      fetchFn as (url: string, init?: RequestInit) => Promise<Response>,
    ),
    audit,
    memory: makeCognee(
      { base: config.live.cogneeBase!, timeoutMs },
      fetchFn as (url: string, init?: RequestInit) => Promise<Response>,
    ),
  };
  return Object.freeze({
    lane: LANE,
    clock: new SystemClock(),
    ...services,
  }) satisfies ServiceSet;
}
