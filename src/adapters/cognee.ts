/** Live memory port — Cognee v1, self-hosted HTTP bridge (ambient, never citable).
 *
 * Wire contract (§13.6; pinned by tests/adapters_test.ts): self-hosted Cognee
 * v1 API, no key, base ALPHAFUSE_COGNEE_BASE.
 *   POST {base}/v1/remember  {text}       — after each run (lesson submission
 *   inside the deadline; graph building may finish later; the lesson becomes
 *   recallable eventually)
 *   POST {base}/v1/search    {query}      — recall; array results → AmbientNote
 *   {kind:"ambient", text, tickers}. Vendor ids, createdAt and graph nodes are
 *   dropped at the port: AmbientNote carries no url, so a lesson can NEVER
 *   enter the citable universe (L1 rejects it by construction — §5, C6).
 *
 * Ambient only: every failure maps to a PortError; the core degrades the run
 * (memory = [], degraded:["memory"]) and never blocks on this port.
 * detail is sanitized (status codes / fixed strings — never bodies, no keys).
 */
import type {
  AmbientNote,
  MemoryPort,
  PortError,
  PortResult,
  RecallRequest,
  Lesson,
} from "../services/ports.ts";

export interface CogneeConfig {
  readonly base: string;                     // required: self-hosted, no default
  readonly timeoutMs: number;
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

interface VendorNote {
  readonly text?: unknown;
}

const SEARCH_PATH = "/v1/search";
const REMEMBER_PATH = "/v1/remember";

function error(kind: PortError["kind"], detail: string): PortResult<never> {
  return { ok: false, error: { service: "memory", kind, detail } };
}

/** A tickers query over the ambient lesson store; no query is a valid recall. */
function queryOf(req: RecallRequest): string {
  return req.tickers.join(" ");
}

function mentions(text: string, ticker: string): boolean {
  return text.toLowerCase().includes(ticker.toLowerCase());
}

export function makeCognee(config: CogneeConfig, fetchFn: FetchLike = fetch): MemoryPort {
  const base = config.base.replace(/\/$/, "");
  const post = async (
    path: string,
    body: unknown,
    o?: { signal?: AbortSignal },
  ): Promise<PortResult<unknown>> => {
    const signal = o?.signal
      ? AbortSignal.any([AbortSignal.timeout(config.timeoutMs), o.signal])
      : AbortSignal.timeout(config.timeoutMs);
    let response: Response;
    try {
      response = await fetchFn(`${base}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal,
      });
    } catch (e) {
      if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) {
        return error("timeout", "timeout");
      }
      return error("transport", "network error");
    }
    if (!response.ok) return error("http_status", `status ${response.status}`);
    try {
      return { ok: true, value: await response.json() };
    } catch {
      return error("malformed", "invalid JSON body");
    }
  };

  return Object.freeze({
    provenance: "live",
    label: "memory: cognee",
    async recall(
      req: RecallRequest,
      o?: { signal?: AbortSignal },
    ): Promise<PortResult<readonly AmbientNote[]>> {
      const result = await post(SEARCH_PATH, { query: queryOf(req) }, o);
      if (!result.ok) return result;
      const body = result.value;
      const list = Array.isArray(body)
        ? body
        : Array.isArray((body as { results?: unknown })?.results)
        ? (body as { results: unknown[] }).results
        : null;
      if (list === null) return error("malformed", "search result is not a list");
      const notes: AmbientNote[] = [];
      for (const raw of list) {
        if (typeof raw !== "object" || raw === null) return error("malformed", "note is not an object");
        const text = (raw as VendorNote).text;
        if (typeof text !== "string" || text.trim() === "") return error("malformed", "note missing text");
        notes.push(Object.freeze({
          kind: "ambient" as const,
          text,
          tickers: Object.freeze(req.tickers.filter((t) => mentions(text, t))),
        }));
      }
      return { ok: true, value: Object.freeze(notes.slice(0, Math.max(0, req.limit))) };
    },
    async remember(
      lesson: Lesson,
      o?: { signal?: AbortSignal },
    ): Promise<PortResult<void>> {
      const result = await post(REMEMBER_PATH, { text: lesson.text }, o);
      if (!result.ok) return result;
      return { ok: true, value: undefined };
    },
  });
}
