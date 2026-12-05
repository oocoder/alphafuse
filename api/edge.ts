/**
 * Edge/serverless entrypoint for bundling (`deno bundle`): the whole app in one
 * fetch handler, zero fs, zero env. The UI files are inlined from disk at
 * bundle time (scripts/build-edge.ts regenerates the asset module); the
 * scenario set is imported (src/assets/scenarios.ts); the demo lane is
 * twin-only, offline, deterministic — the same discipline as `deno task start`.
 */
import { createApp } from "../src/http/app.ts";
import { DemoState } from "../src/http/state.ts";
import { configFromEnv } from "../src/config.ts";
import { BUNDLED_SCENARIOS } from "../src/assets/scenarios.ts";
import { UI_FILES } from "../.edge-ui.ts";

const state = await DemoState.load(configFromEnv({}), BUNDLED_SCENARIOS as never[]);
const app = createApp(state, {
  uiRead: (name) => {
    const body = UI_FILES[name];
    return body === undefined
      ? Promise.reject(new Error(`not bundled: ${name}`))
      : Promise.resolve(body);
  },
});

/** Web fetch-style handler for every method; rewrites send all paths here. */
const handler = (req: Request): Promise<Response> => app.fetch(req);

/* Vercel serverless functions: named method exports get the Web signature. */
export const GET = handler;
export const POST = handler;
export const PUT = handler;
export const DELETE = handler;
export const PATCH = handler;
export const HEAD = handler;
export const OPTIONS = handler;

/** Node-style (req, res) adapter for serverless runtimes that prefer it. */
export default async function nodeHandler(
  req: {
    method: string;
    url: string;
    headers: Record<string, string | string[] | undefined>;
    [Symbol.asyncIterator](): AsyncIterator<Uint8Array>;
  },
  res: {
    statusCode: number;
    setHeader(k: string, v: string): void;
    end(b: Uint8Array): void;
  },
): Promise<void> {
  const host = req.headers.host ?? "localhost";
  const chunks: Uint8Array[] = [];
  for await (const chunk of req) chunks.push(chunk as Uint8Array);
  const hasBody = chunks.length > 0 && !["GET", "HEAD"].includes(req.method);
  let body: BodyInit | undefined;
  if (hasBody) {
    const len = chunks.reduce((n, c) => n + c.byteLength, 0);
    const merged = new Uint8Array(len);
    let off = 0;
    for (const c of chunks) {
      merged.set(c, off);
      off += c.byteLength;
    }
    body = merged;
  }
  const request = new Request(`https://${host}${req.url}`, {
    method: req.method,
    headers: req.headers as HeadersInit,
    ...body ? { body } : {},
  });
  const response = await app.fetch(request);
  res.statusCode = response.status;
  response.headers.forEach((value, key) => res.setHeader(key, value));
  res.end(new Uint8Array(await response.arrayBuffer()));
}
