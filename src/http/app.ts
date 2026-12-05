/**
 * HTTP routes — thin wrappers over the demo state (ARCHITECTURE.md §2, §13.8 C2).
 * Every handler returns JSON, performs no business logic, and fails closed:
 * an unexpected throw surfaces as 500 {error:"FUSE_FAULT"} via app.onError,
 * never as partial state. All API responses are Cache-Control: no-store.
 */

import { Hono, type Context } from "@hono/hono";
import type { DemoState } from "./state.ts";
import { runLab } from "../lab/runner.ts";
import { feedResponse } from "./feed.ts";

/* Cwd-first with module-relative fallback (see src/lab/load.ts for why). */
/* Lazily memoized: bundled/serverless mode never touches the disk, so
 * uiDir() must not run at module scope (it would throw under Node). */
let uiDirMemo: string | undefined;
function uiDir(): string {
  if (uiDirMemo !== undefined) return uiDirMemo;
  const fromCwd = `${Deno.cwd()}/ui/`;
  try {
    Deno.readTextFileSync(`${fromCwd}index.html`);
    return uiDirMemo = fromCwd;
  } catch {
    return uiDirMemo = new URL("../../ui/", import.meta.url).pathname;
  }
}
const STATIC_FILE_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

interface RunBody {
  fixture?: unknown;
  live?: unknown;
}
interface DecisionBody {
  candidateHash?: unknown;
}

async function readJson<T>(c: { req: { json(): Promise<unknown> } }): Promise<T> {
  return (await c.req.json().catch(() => ({}))) as T;
}

async function serveStatic(
  name: string,
  uiRead?: (name: string) => Promise<string>,
): Promise<{ body: string; type: string } | null> {
  if (!STATIC_FILE_RE.test(name)) return null;
  try {
    const body = uiRead ? await uiRead(name) : await Deno.readTextFile(`${uiDir()}${name}`);
    const dot = name.lastIndexOf(".");
    return { body, type: CONTENT_TYPES[name.slice(dot)] ?? "application/octet-stream" };
  } catch {
    return null;
  }
}

export function createApp(state: DemoState, opts: {
  /** Serverless/bundled mode: read UI files from memory instead of disk. */
  uiRead?: (name: string) => Promise<string>;
} = {}): Hono {
  const app = new Hono();

  app.onError((_error, c) => c.json({ error: "FUSE_FAULT" }, 500));

  app.use("/api/*", async (c, next) => {
    await next();
    c.header("Cache-Control", "no-store");
  });

  // ---- runs ---------------------------------------------------------------

  app.post("/api/runs", async (c) => {
    const body = await readJson<RunBody>(c);
    if (body.live === true) {
      return c.json({ error: "LIVE_LANE_UNAVAILABLE", detail: "no live lane exists; the API lane never runs on twins" }, 409);
    }
    if (typeof body.fixture !== "string" || body.fixture === "") {
      return c.json({ error: "MISSING_FIXTURE" }, 400);
    }
    if (!state.scenario(body.fixture)) {
      return c.json({ error: "UNKNOWN_FIXTURE", fixture: body.fixture }, 404);
    }
    const { run, gateTrace } = await state.run(body.fixture);
    return c.json({ run, gateTrace, state: await state.snapshot(), invariants: await state.invariants() }, run.http);
  });

  // ---- approvals ----------------------------------------------------------

  const decision = (c: Context, id: string, action: "approve" | "reject") => {
    return (async () => {
      const body = await readJson<DecisionBody>(c);
      const candidateHash = typeof body.candidateHash === "string" ? body.candidateHash : undefined;
      const run = await state.submitDecision(id, action, candidateHash);
      if (run.code === "APPROVAL_NOT_FOUND") {
        return c.json({ error: "APPROVAL_NOT_FOUND", run }, 404);
      }
      return c.json({ run, state: await state.snapshot(), invariants: await state.invariants() }, run.http);
    })();
  };
  app.post("/api/approvals/:id/approve", (c) => decision(c, c.req.param("id"), "approve"));
  app.post("/api/approvals/:id/reject", (c) => decision(c, c.req.param("id"), "reject"));

  // ---- state + audit ------------------------------------------------------

  app.get("/api/state", async (c) => c.json(await state.snapshot()));

  // ---- feed (display-only: untrusted headlines, no authority, never 500) --

  app.get("/api/feed", async (c) => {
    const ticker = c.req.query("ticker");
    try {
      return c.json(await feedResponse(state, ticker || undefined));
    } catch {
      // The feed degrades; it never becomes a fuse fault.
      return c.json({ items: [], degraded: true });
    }
  });

  app.get("/api/audit", async (c) => {
    const cid = c.req.query("cid");
    return c.json({ events: await state.auditEvents(cid || undefined) });
  });

  app.get("/api/audit/verify", async (c) => c.json(await state.verifyAudit()));

  // ---- crash lab (consumer (c): fresh session per call, never the demo state) --

  app.get("/api/lab", async (c) => c.json({ scenarios: state.scenarioList() }));

  app.post("/api/lab/:scenarioId", async (c) => {
    const scenario = state.scenario(c.req.param("scenarioId"));
    if (!scenario) return c.json({ error: "UNKNOWN_SCENARIO" }, 404);
    const report = await runLab(scenario);
    return c.json({ report });
  });

  // ---- reset --------------------------------------------------------------

  app.post("/api/reset", async (c) => {
    state.reset();
    return c.json({ reset: true, state: await state.snapshot() });
  });
  // ---- static UI ----------------------------------------------------------

  app.get("/", async (c) => {
    const index = await serveStatic("index.html", opts.uiRead);
    return index ? c.html(index.body) : c.json({ error: "UI_NOT_FOUND" }, 500);
  });
  app.get("/ui/*", async (c) => {
    const name = c.req.path.slice(4); // strip "/ui/"
    const file = await serveStatic(name, opts.uiRead);
    return file
      ? c.body(file.body, 200, { "Content-Type": file.type, "Cache-Control": "no-store" })
      : c.json({ error: "NOT_FOUND" }, 404);
  });

  return app;
}
