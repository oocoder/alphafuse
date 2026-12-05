import type { Config } from "../config.ts";
import type { AuditEvent, MemoryItem, NewsResult, Quote } from "../types.ts";

export interface SearchService {
  search(query: string): Promise<NewsResult[]>;
}
export interface LlmService {
  propose(input: unknown): Promise<unknown>;
}
export interface MarketService {
  quote(ticker: string): Promise<Quote>;
}
export interface AuditService {
  append(event: AuditEvent): Promise<void>;
  list(): Promise<AuditEvent[]>;
}
export interface MemoryService {
  recall(query: string): Promise<MemoryItem[]>;
  remember(item: MemoryItem): Promise<void>;
}

export interface ServiceSet {
  search: SearchService;
  llm: LlmService;
  market: MarketService;
  audit: AuditService;
  memory: MemoryService;
}

export type Trigger = "demo" | "scripted" | "api" | "autoguard";

/** In-memory doubles used by scripted runs and as the default API venue. */
export function createTwinServices(): ServiceSet {
  const auditEvents: AuditEvent[] = [];
  const memories: MemoryItem[] = [];
  return {
    search: {
      async search() {
        return [];
      },
    },
    llm: {
      async propose() {
        return { action: "no_action", target: "SGOV", claims: [] };
      },
    },
    market: {
      async quote(ticker) {
        if (!/^(MEGA|STU|ANCH|SGOV|BIL)$/.test(ticker)) {
          throw new Error(`No synthetic twin quote for ${ticker}`);
        }
        return { ticker, last: 100, dayReturn: 0, asOf: 0 };
      },
    },
    audit: {
      async append(event) {
        auditEvents.push(structuredClone(event));
      },
      async list() {
        return structuredClone(auditEvents);
      },
    },
    memory: {
      async recall() {
        return structuredClone(memories);
      },
      async remember(item) {
        memories.push(structuredClone(item));
      },
    },
  };
}

const SERVICE_NAMES = ["search", "llm", "market", "audit", "memory"] as const;

function enabledLive(flags: Config["serviceFlags"]): string[] {
  return SERVICE_NAMES.filter((name) => flags[name] === "live");
}

/**
 * Resolve all services at run start. Demo/scripted paths are pinned to twins;
 * API paths with a live flag fail at boot until that adapter is implemented.
 */
export function servicesFor(trigger: Trigger, config: Config): ServiceSet {
  const twins = createTwinServices();
  if (trigger === "demo" || trigger === "scripted") return twins;
  const live = enabledLive(config.serviceFlags);
  if (live.length > 0) {
    throw new Error(`Live adapter(s) not implemented: ${live.join(", ")}`);
  }
  return twins;
}
