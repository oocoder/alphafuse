/** Live search port — You.com API (sponsor adapter).
 *
 * Wire contract (§13.6; pinned by tests/adapters_test.ts):
 *   POST {base}/v1/search   (base default https://api.you.com; the GET form is
 *   deprecated and never used), header X-API-Key, JSON body {query, num_results}.
 *
 * Mapping into SearchHit: url kept verbatim (L1 compares by canonicalUrl on both
 * sides), publisher = lowercased host sans "www.", publishedAt from the vendor's
 * date field or null (never fabricated), id = yc_<sha256 of canonicalUrl>, and
 * snippets = [description, content] when both exist, else the longer one split
 * into ~2 chunks at the whitespace nearest the midpoint (L1 matches a quote
 * inside ONE element — C6).
 *
 * Keys reach this module only through the factory argument. PortError.detail is
 * sanitized (status codes / fixed strings only — never headers, keys or bodies).
 */
import type {
  PortError,
  PortResult,
  SearchHit,
  SearchPort,
  SearchRequest,
} from "../services/ports.ts";
import { sha256 } from "../store/audit.ts";
import { canonicalUrl } from "../core/canonical.ts";

export interface YoucomConfig {
  readonly apiKey: string;
  readonly base?: string;                    // default https://api.you.com
  readonly timeoutMs: number;                // config.dependencyTimeoutMs
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

interface VendorResult {
  readonly url?: unknown;
  readonly title?: unknown;
  readonly description?: unknown;
  readonly content?: unknown;
  readonly date?: unknown;
  readonly published_date?: unknown;
  readonly publishedAt?: unknown;
}

interface VendorBody {
  readonly results?: unknown;
}

const DEFAULT_BASE = "https://api.you.com";

function error(
  kind: PortError["kind"],
  detail: string,
): PortResult<never> {
  return { ok: false, error: { service: "search", kind, detail } };
}

function splitChunks(text: string): readonly string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (trimmed.length < 80) return [trimmed];
  const mid = Math.floor(trimmed.length / 2);
  let cut = -1;
  for (let d = 0; d <= mid && cut === -1; d++) {
    if (mid - d > 0 && /\s/.test(trimmed[mid - d])) cut = mid - d;
    else if (mid + d < trimmed.length && /\s/.test(trimmed[mid + d])) {
      cut = mid + d;
    }
  }
  if (cut <= 0 || cut >= trimmed.length) return [trimmed];
  const head = trimmed.slice(0, cut).trim();
  const tail = trimmed.slice(cut).trim();
  return [head, tail].filter((chunk) => chunk.length > 0);
}

function snippetsOf(result: VendorResult): readonly string[] {
  const description =
    typeof result.description === "string" ? result.description : undefined;
  const content =
    typeof result.content === "string" ? result.content : undefined;
  if (description && content) {
    return [description, content]; // both verbatim: full retrieved text stays citable/sizable
  }
  const source = description ?? content ?? "";
  return splitChunks(source);
}

function hostPublisher(url: string): string {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.startsWith("www.") ? host.slice(4) : host;
  } catch {
    return "";
  }
}

function dateField(result: VendorResult): string | null {
  for (const key of ["date", "published_date", "publishedAt"] as const) {
    const value = result[key];
    if (typeof value === "string" && value.trim() !== "") return value;
  }
  return null; // unknown freshness is passed through; L1's gate decides — never fabricated
}

export function makeYoucom(config: YoucomConfig, fetchFn: FetchLike = fetch): SearchPort {
  const base = config.base ?? DEFAULT_BASE;
  return Object.freeze({
    provenance: "live",
    label: "search: you.com",
    async search(
      req: SearchRequest,
      o?: { signal?: AbortSignal },
    ): Promise<PortResult<readonly SearchHit[]>> {
      const url = `${base.replace(/\/$/, "")}/v1/search`;
      const signal = o?.signal
        ? AbortSignal.any([AbortSignal.timeout(config.timeoutMs), o.signal])
        : AbortSignal.timeout(config.timeoutMs);
      let response: Response;
      try {
        response = await fetchFn(url, {
          method: "POST",
          headers: {
            "X-API-Key": config.apiKey,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            query: req.query,
            num_results: Math.max(0, Math.floor(req.maxResults)),
          }),
          signal,
        });
      } catch (e) {
        if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) {
          return error("timeout", "timeout");
        }
        return error("transport", "network error");
      }
      if (!response.ok) return error("http_status", `status ${response.status}`);
      let body: VendorBody;
      try {
        body = await response.json();
      } catch {
        return error("malformed", "invalid JSON body");
      }
      const results = body.results;
      if (!Array.isArray(results)) return error("malformed", "missing results array");
      const hits: SearchHit[] = [];
      for (const raw of results) {
        if (typeof raw !== "object" || raw === null) {
          return error("malformed", "result is not an object");
        }
        const result = raw as VendorResult;
        const url = result.url;
        if (typeof url !== "string" || url.trim() === "") {
          return error("malformed", "result missing url");
        }
        if (typeof result.title !== "string") {
          return error("malformed", "result missing title");
        }
        hits.push(Object.freeze({
          id: `yc_${await sha256(canonicalUrl(url))}`,
          url,
          title: result.title,
          snippets: Object.freeze(snippetsOf(result)),
          publisher: hostPublisher(url),
          publishedAt: dateField(result),
        }));
      }
      return { ok: true, value: Object.freeze(hits.slice(0, Math.max(0, req.maxResults))) };
    },
  });
}
