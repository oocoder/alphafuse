/** Live llm port — OpenAI chat completions (sponsor adapter).
 *
 * Wire contract (§13.6; pinned by tests/adapters_test.ts):
 *   POST {base}/chat/completions (base default https://api.openai.com/v1),
 *   Authorization: Bearer <key>, body {model, messages, temperature: 0,
 *   response_format:{type:"json_object"}}.
 *
 * Mapping: choices[0].message.content → LlmReply.text (raw — no JSON.parse
 * here, the core validator owns parsing and schema checks); finish_reason
 * "stop" → finish "stop". ANYTHING else (length, refusal, content_filter,
 * missing) maps to a malformed PortError — a reply the validator may not run.
 * The model is required configuration (ALPHAFUSE_OPENAI_MODEL), never defaulted.
 *
 * No retries: a retry would double worst-case latency and repeat a
 * non-deterministic LLM call (§13.1). detail is sanitized.
 */
import type {
  LlmPort,
  LlmReply,
  LlmRequest,
  PortError,
  PortResult,
} from "../services/ports.ts";

export interface OpenaiConfig {
  readonly apiKey: string;
  readonly base?: string;                    // default https://api.openai.com/v1
  readonly model: string;                    // required; no default in code
  readonly timeoutMs: number;
}

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

interface VendorChoice {
  readonly message?: unknown;
  readonly finish_reason?: unknown;
}

interface VendorBody {
  readonly choices?: unknown;
  readonly model?: unknown;
  readonly error?: { readonly message?: unknown };
}

const DEFAULT_BASE = "https://api.openai.com/v1";

function error(kind: PortError["kind"], detail: string): PortResult<never> {
  return { ok: false, error: { service: "llm", kind, detail } };
}

export function makeOpenai(config: OpenaiConfig, fetchFn: FetchLike = fetch): LlmPort {
  const base = config.base ?? DEFAULT_BASE;
  return Object.freeze({
    provenance: "live",
    label: "llm: openai",
    async complete(req: LlmRequest, o?: { signal?: AbortSignal }): Promise<PortResult<LlmReply>> {
      const url = `${base.replace(/\/$/, "")}/chat/completions`;
      const signal = o?.signal
        ? AbortSignal.any([AbortSignal.timeout(config.timeoutMs), o.signal])
        : AbortSignal.timeout(config.timeoutMs);
      let response: Response;
      try {
        response = await fetchFn(url, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${config.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model: config.model,
            messages: req.messages,
            temperature: 0,
            response_format: { type: req.format },
          }),
          signal,
        });
      } catch (e) {
        if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) {
          return error("timeout", "timeout");
        }
        return error("transport", "network error");
      }
      if (!response.ok) {
        // Vendor error bodies are not echoed: status only, sanitized detail.
        return error("http_status", `status ${response.status}`);
      }
      let body: VendorBody;
      try {
        body = await response.json();
      } catch {
        return error("malformed", "invalid JSON body");
      }
      const choices = body.choices;
      if (!Array.isArray(choices) || choices.length === 0) {
        return error("malformed", "missing choices");
      }
      const choice = choices[0] as VendorChoice;
      const finish = choice.finish_reason;
      if (finish !== "stop") {
        return error(
          "malformed",
          `finish_reason ${typeof finish === "string" ? finish : "missing"}`,
        );
      }
      const content = (choice.message as { readonly content?: unknown } | undefined)?.content;
      if (typeof content !== "string" || content === "") {
        return error("malformed", "missing message content");
      }
      const model = typeof body.model === "string" ? body.model : config.model;
      return { ok: true, value: { text: content, model, finish: "stop" } };
    },
  });
}
