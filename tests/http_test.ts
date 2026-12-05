/**
 * HTTP surface tests — spin the Hono app against a real demo session
 * (app.fetch, no port), §13.5 consumer (b) flows plus route contracts.
 * The 10 lab-scenario fixture failures currently red in tests/lab.test.ts
 * are being fixed in a sibling worktree and do not touch this surface.
 */

import { assert, assertEquals, assertExists } from "jsr:@std/assert@1";

import { createApp } from "../src/http/app.ts";
import { DEMO_EPOCH, DemoState } from "../src/http/state.ts";
import { configFromEnv } from "../src/config.ts";

const state = await DemoState.load(configFromEnv({}));
const app = createApp(state);

async function call(
  method: string,
  path: string,
  body?: unknown,
): Promise<{ status: number; json: any }> {
  const res = await app.request(path, {
    method,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    ...(body === undefined ? {} : { headers: { "content-type": "application/json" } }),
  });
  return { status: res.status, json: await res.json().catch(() => null) };
}

Deno.test("GET / serves the UI HTML", async () => {
  const res = await app.request("/");
  assertEquals(res.status, 200);
  const html = await res.text();
  assert(html.includes("<!doctype html>") || html.includes("<html"), "index.html served");
  assert(!res.headers.get("content-type")?.includes("json"));
});

Deno.test("static UI assets are served and traversal is refused", async () => {
  const js = await app.request("/ui/app.js");
  assertEquals(js.status, 200);
  assert((await js.text()).length > 0);
  const css = await app.request("/ui/style.css");
  assertEquals(css.status, 200);
  assertEquals((await app.request("/ui/..%2Fstate.ts")).status, 404);
  assertEquals((await app.request("/ui/nope.js")).status, 404);
});

Deno.test("demo run of verified-shock creates a pending approval", async () => {
  const { status, json } = await call("POST", "/api/runs", { fixture: "verified-shock" });
  assertEquals(status, 200);
  assertEquals(json.run.code, "PENDING_HUMAN_APPROVAL");
  assertEquals(json.run.http, 200);
  assertExists(json.run.cid);
  assertExists(json.run.approvalId);
  assertExists(json.run.candidateHash);
  assertEquals(json.gateTrace.L1.status, "pass");
  assertEquals(json.gateTrace.L3.status, "human");
  assertEquals(json.gateTrace.sizing.sellQty, 31);
  // The four demo-facing invariant checks accompany the response.
  for (const key of ["chainVerify", "projectionReplay", "oneRunFinished", "writeAhead"]) {
    assertEquals(json.invariants[key].ok, true, `${key} holds`);
  }
  assertEquals(json.state.fuse, "amber");
  assertEquals(json.state.pending.length, 1);
});

Deno.test("approve with the wrong hash is a 409 and the approval stays pending", async () => {
  const before = await call("GET", "/api/state");
  const pending = before.json.pending[0];
  const wrong = await call("POST", `/api/approvals/${pending.id}/approve`, {
    candidateHash: "0".repeat(64),
  });
  assertEquals(wrong.status, 409);
  assertEquals(wrong.json.run.code, "PENDING_HUMAN_APPROVAL");
  const after = await call("GET", "/api/state");
  assertEquals(after.json.pending.length, 1);
  assertEquals(after.json.pending[0].id, pending.id);
  assertEquals(after.json.fuse, "amber");
});

Deno.test("approve with the correct hash executes and updates the portfolio", async () => {
  const before = await call("GET", "/api/state");
  const pending = before.json.pending[0];
  const ok = await call("POST", `/api/approvals/${pending.id}/approve`, {
    candidateHash: pending.candidateHash,
  });
  assertEquals(ok.status, 200);
  assertEquals(ok.json.run.code, "APPROVED_AND_EXECUTED");
  for (const key of ["chainVerify", "projectionReplay", "oneRunFinished", "writeAhead"]) {
    assertEquals(ok.json.invariants[key].ok, true, `${key} holds`);
  }
  const state2 = await call("GET", "/api/state");
  assertEquals(state2.json.pending.length, 0);
  assertEquals(state2.json.fuse, "green");
  assertEquals(state2.json.fills.length, 1);
  assertEquals(state2.json.fills[0].legs.length, 2); // two-leg defense fill
});

Deno.test("a second shock after execution is cooldown-blocked", async () => {
  const { status, json } = await call("POST", "/api/runs", { fixture: "verified-shock" });
  assertEquals(status, 200);
  assertEquals(json.run.code, "POLICY_BLOCKED");
  assertEquals(json.run.failedRules, ["cooldown_24h"]);
  assertEquals(json.gateTrace.L2.status, "fail");
});

Deno.test("the reject path refuses fills without touching the ledger", async () => {
  await call("POST", "/api/reset");
  const run = await call("POST", "/api/runs", { fixture: "verified-shock" });
  assertEquals(run.json.run.code, "PENDING_HUMAN_APPROVAL");
  const rejected = await call(
    "POST",
    `/api/approvals/${run.json.run.approvalId}/reject`,
    { candidateHash: run.json.run.candidateHash },
  );
  assertEquals(rejected.status, 200);
  assertEquals(rejected.json.run.code, "REJECTED_BY_HUMAN");
  const after = await call("GET", "/api/state");
  assertEquals(after.json.pending.length, 0);
  assertEquals(after.json.fills.length, 0);
});

Deno.test("decision on an unknown approval id is 404", async () => {
  await call("POST", "/api/reset");
  const { status, json } = await call("POST", "/api/approvals/apr_nope/approve", {
    candidateHash: "x",
  });
  assertEquals(status, 404);
  assertEquals(json.error, "APPROVAL_NOT_FOUND");
});

Deno.test("reset rebuilds a fresh demo session", async () => {
  await call("POST", "/api/runs", { fixture: "verified-shock" });
  const { json } = await call("POST", "/api/reset");
  assertEquals(json.reset, true);
  assertEquals(json.state.pending.length, 0);
  assertEquals(json.state.fills.length, 0);
  assertEquals(json.state.auditTail.filter((e: any) => e.kind === "run.started").length, 0);
  assertEquals(json.state.asOf, DEMO_EPOCH);
  assertEquals(json.state.fuse, "green");
});

Deno.test("state snapshot shape is sane", async () => {
  const { json } = await call("GET", "/api/state");
  assertExists(json.portfolio.cash);
  assert(json.portfolio.positions.length >= 3);
  for (const p of json.portfolio.positions) {
    assertExists(p.ticker);
    assert(typeof p.qty === "number");
    assert(p.weight > 0 && p.weight < 1);
  }
  assert(["green", "amber", "red"].includes(json.fuse));
  for (const svc of ["search", "llm", "market", "audit", "memory"]) {
    assertEquals(json.badges[svc], "twin");
  }
  assertEquals(json.banner, null);
  assert(Array.isArray(json.auditTail));
  assert(Array.isArray(json.pending));
});

Deno.test("audit endpoints: per-cid events and chain verification", async () => {
  const run = await call("POST", "/api/runs", { fixture: "verified-shock" });
  const cid = run.json.run.cid;
  const events = await call("GET", `/api/audit?cid=${cid}`);
  assertEquals(events.status, 200);
  assert(events.json.events.length >= 2);
  assert(events.json.events.every((e: any) => e.cid === cid));
  assert(events.json.events.some((e: any) => e.kind === "run.started"));
  const verify = await call("GET", "/api/audit/verify");
  assertEquals(verify.status, 200);
  assertEquals(verify.json.ok, true);
});

Deno.test("POST /api/runs {live:true} refuses with 409 LIVE_LANE_UNAVAILABLE", async () => {
  const { status, json } = await call("POST", "/api/runs", { live: true });
  assertEquals(status, 409);
  assertEquals(json.error, "LIVE_LANE_UNAVAILABLE");
});

Deno.test("unknown fixture is 404", async () => {
  const { status, json } = await call("POST", "/api/runs", { fixture: "not-a-fixture" });
  assertEquals(status, 404);
  assertEquals(json.error, "UNKNOWN_FIXTURE");
});

Deno.test("lab endpoint lists every scenario with demo flags", async () => {
  const { status, json } = await call("GET", "/api/lab");
  assertEquals(status, 200);
  const ids = json.scenarios.map((s: any) => s.id);
  assert(ids.includes("verified-shock"));
  assert(ids.includes("quiet-day"));
  const shock = json.scenarios.find((s: any) => s.id === "verified-shock");
  assertEquals(shock.demo, true);
  assertEquals(shock.demoOrder, 1);
  assertEquals(shock.expected, "PENDING_HUMAN_APPROVAL");
});

Deno.test("lab run executes a fresh session per call (quiet-day)", async () => {
  const { status, json } = await call("POST", "/api/lab/quiet-day");
  assertEquals(status, 200);
  const report = json.report;
  assertExists(report);
  assertEquals(report.scenarioId, "quiet-day");
  assertEquals(report.ok, true);
  assertEquals(report.terminalCode, "NO_ACTION");
  for (const check of Object.values<any>(report.invariantChecks)) {
    assertEquals(check.ok, true);
  }
  // The crash lab must not have touched the demo session.
  const demo = await call("GET", "/api/state");
  assert(demo.json.auditTail.every((e: any) => !e.cid.startsWith("seed_quiet")));
});

Deno.test("lab run of an unknown scenario is 404", async () => {
  assertEquals((await call("POST", "/api/lab/ghost")).status, 404);
});

Deno.test("API routes are Cache-Control: no-store", async () => {
  const res = await app.request("/api/state");
  assertEquals(res.headers.get("Cache-Control"), "no-store");
});

Deno.test("a handler throw fails closed with 500 FUSE_FAULT", async () => {
  // A probe route on a throwaway app instance: any unexpected error must map
  // to 500 {error:"FUSE_FAULT"} without partial state leaking.
  const probe = createApp(state);
  probe.get("/api/_probe", () => {
    throw new Error("boom");
  });
  const res = await probe.request("/api/_probe");
  assertEquals(res.status, 500);
  assertEquals(await res.json(), { error: "FUSE_FAULT" });
});
