import { loadScenarios, scenariosDir } from "../src/lab/load.ts";
import { runLab, openSession, formatLabFailure } from "../src/lab/runner.ts";
import { canonicalJSON } from "../src/store/audit.ts";
import { unwrap } from "../src/signals/collect.ts";

const scenarios=await loadScenarios(scenariosDir());
const fixture=(id:string)=>structuredClone(scenarios.find(s=>s.id===id)!);
function assert(value:unknown,message="assertion failed"):asserts value {if(!value)throw new Error(message);}
for(const scenario of scenarios) {
  Deno.test(`lab scenario: ${scenario.id}`,async()=>{
    if(scenario.id==="live-seed") {assert(scenario.corpus.length===0&&!scenario.llmScript,"live seed is portfolio-only");return;}
    const report=await runLab(scenario);
    assert(report.ok,formatLabFailure(report));
    if(scenario.id==="verified-shock") {
      const sized=report.steps[0].gateTrace!.sizing!;
      assert(sized.severity===0.70&&sized.sellQty===31&&sized.notional===5084,JSON.stringify(sized));
      assert(report.fills.length===1&&report.fills[0].legs.length===2);
      assert(report.fills[0].legs[0].qty===31&&report.fills[0].legs[0].ticker==="MEGA");
      assert(report.fills[0].legs[1].qty===50&&report.fills[0].legs[1].ticker==="SGOV");
    }
  });
}
Deno.test("lab reject keeps ledger unchanged and closes the original cid",async()=>{
  const s=fixture("verified-shock");s.steps=[{op:"run"},{op:"reject",expect:{code:"REJECTED_BY_HUMAN",newFills:0}}];s.expected={code:"REJECTED_BY_HUMAN"};
  const r=await runLab(s);assert(r.ok,formatLabFailure(r));assert(r.steps[0].cid===r.steps[1].cid);
});
Deno.test("lab sticky audit C5 has zero run.finished",async()=>{
  const s=fixture("fault-audit");s.serviceFault!.sticky=true;
  const r=await runLab(s);assert(r.ok,formatLabFailure(r));assert(r.gateTrace.L4.runFinished===0&&r.gateTrace.L4.status==="fail");
});
Deno.test("lab revalidation market fault C10 expires approval",async()=>{
  const s=fixture("verified-shock");s.serviceFault={service:"market",mode:"transport",at:1};
  s.steps=[{op:"run",expect:{code:"PENDING_HUMAN_APPROVAL"}},{op:"approve",expect:{code:"FUSE_FAULT",fault:{service:"market",kind:"transport"},newFills:0}}];s.expected={code:"FUSE_FAULT"};
  const session=openSession(s);for(const step of s.steps)await session.step(step);
  const r=await session.report(true);assert(r.ok,formatLabFailure(r));
  const a=unwrap(await session.store.approvals.get(`apr_${r.steps[0].cid}`),"test");assert(a?.status==="expired"&&a.closeReason==="fault");
});
Deno.test("lab memory faults degrade without changing gate outcome",async()=>{
  const s=fixture("verified-shock");s.steps=[{op:"run"}];s.serviceFault={service:"memory",mode:"transport"};
  const r=await runLab(s);assert(r.ok,formatLabFailure(r));assert(r.audit.some(e=>e.kind==="memory.degraded"));
});
Deno.test("lab audit fault at every execution append leaves the ledger unchanged",async()=>{
  const original=fixture("verified-shock");original.portfolio.positions[0].qty=30;original.steps=[{op:"run"}];original.expected={code:"AUTO_EXECUTED"};
  const baseline=await runLab(original);assert(baseline.ok,formatLabFailure(baseline));
  const run=baseline.audit.filter(e=>e.correlationId===baseline.steps[0].cid);
  for(let at=0;at<run.length;at++) {
    const s=structuredClone(original);s.serviceFault={service:"audit",mode:"transport",at};s.expected={code:"FUSE_FAULT"};s.steps=[{op:"run"}];
    const r=await runLab(s);assert(r.ok,`at=${at}\n${formatLabFailure(r)}`);assert(r.fills.length===0&&r.gateTrace.L4.runFinished===1,`at=${at}`);
  }
});
Deno.test("lab wrong hash leaves frozen pending approval intact",async()=>{
  const session=openSession(fixture("verified-shock"));const first=await session.step({op:"run"});
  const before=unwrap(await session.store.approvals.listPending(),"test");
  const wrong=await session.step({op:"approve",hash:"wrong"});
  assert(wrong.http===409&&wrong.cid===first.cid);
  assert(canonicalJSON(before)===canonicalJSON(unwrap(await session.store.approvals.listPending(),"test")));
});

Deno.test("guardian concurrent runs refuse immediately across demo runtimes",async()=>{
  const { makePinnedSet }=await import("../src/services/pinned.ts");
  const { runGuardian,GuardianRuntime }=await import("../src/guardian/run.ts");
  const session=openSession(fixture("verified-shock"));await session.checks(false);
  const set=await makePinnedSet(fixture("verified-shock"),"demo",session.clock,session.store);
  let release!:()=>void;
  const blocked=new Promise<void>(resolve=>{release=resolve;});
  const slow={...set,search:{...set.search,search:async(...args:Parameters<typeof set.search.search>)=>{await blocked;return set.search.search(...args);}}};
  const first=runGuardian(slow,{kind:"demo",scenarioId:"verified-shock"},new GuardianRuntime("demo"));
  const second=await runGuardian(set,{kind:"demo",scenarioId:"verified-shock"},new GuardianRuntime("demo"));
  assert(second.code==="RUN_BUSY"&&second.http===409&&!second.cid);
  release();assert((await first).code==="PENDING_HUMAN_APPROVAL");
});
Deno.test("guardian zero search hits skip the model and all gates",async()=>{
  const s=fixture("verified-shock");s.corpus=[];s.steps=[{op:"run"}];s.expected={code:"NO_ACTION"};
  const r=await runLab(s);assert(r.ok,formatLabFailure(r));
  assert(!r.audit.some(e=>e.kind==="proposal.received"||e.kind.startsWith("gate.")));
  assert(r.warnings.includes("unusedScriptTurns: verified-shock: 3"));
});
Deno.test("guardian malformed and missing held/target quotes fault before proposing",async()=>{
  for(const variant of ["nan","zero","up","down","held","target"]){
    const s=fixture("verified-shock");s.steps=[{op:"run"}];s.expected={code:"FUSE_FAULT"};
    if(variant==="nan")s.quotes.MEGA[0].last=NaN;
    if(variant==="zero")s.quotes.MEGA[0].last=0;
    if(variant==="up")s.quotes.MEGA[0].last=s.quotes.MEGA[0].prevClose*1.31;
    if(variant==="down")s.quotes.MEGA[0].last=s.quotes.MEGA[0].prevClose*.69;
    if(variant==="held")delete s.quotes.MEGA;
    if(variant==="target")delete s.quotes.SGOV;
    // NaN is injected by the market wrapper: scenario digests remain strict JSON.
    if(variant==="nan"){s.quotes.MEGA[0].last=164;s.serviceFault={service:"market",mode:"malformed"};}
    const r=await runLab(s);assert(r.ok,`${variant}: ${formatLabFailure(r)}`);
    assert(r.steps[0].fault?.detail==="invalid_value");assert(!r.audit.some(e=>e.kind==="proposal.received"));
  }
});
Deno.test("guardian stale revalidation leaves approval pending; dependency faults expire it",async()=>{
  const s=fixture("verified-shock");
  // A valid quote changes the frozen candidate's portfolio weight, so L2 marks stale.
  s.quotes.MEGA.push({at:new Date(Date.parse(s.asOf)+60_000).toISOString(),last:170,prevClose:180.22});
  const session=openSession(s);const run=await session.step({op:"run"});await session.step({op:"advance",ms:60_000});
  const approved=await session.step({op:"approve"});assert(approved.code==="POLICY_BLOCKED");
  const doc=unwrap(await session.store.approvals.get(`apr_${run.cid}`),"test");assert(doc?.status==="pending");assert(session.runtime.stale.has(doc.id));
  assert((await session.checks(false)).faultLeavesLedger.ok);
});
Deno.test("guardian audit fault during approval closes expired with reason fault",async()=>{
  const s=fixture("verified-shock");s.steps=[{op:"run"},{op:"approve"}];s.expected={code:"APPROVED_AND_EXECUTED"};
  const baseline=await runLab(s);assert(baseline.ok,formatLabFailure(baseline));
  const runEvents=baseline.audit.filter(e=>e.correlationId===baseline.steps[0].cid);
  const at=runEvents.findIndex(e=>e.kind==="revalidation");assert(at>0);
  for(const sticky of [false,true]) {
    const copy=structuredClone(s);copy.serviceFault={service:"audit",mode:"transport",at,sticky};copy.expected={code:"FUSE_FAULT"};
    const session=openSession(copy);await session.step({op:"run"});await session.step({op:"approve"});
    const r=await session.report(true);assert(r.ok,formatLabFailure(r));
    const doc=unwrap(await session.store.approvals.get(`apr_${r.steps[0].cid}`),"test");assert(doc?.status==="expired"&&doc.closeReason==="fault");
    assert(r.gateTrace.L4.runFinished===(sticky?0:1));
  }
});
Deno.test("guardian missing pin fails closed and expires approval",async()=>{
  const s=fixture("verified-shock"),session=openSession(s);const run=await session.step({op:"run"});
  session.runtime.pins.clear();const result=await session.step({op:"approve"});assert(result.code==="FUSE_FAULT"&&result.http===409);
  const a=unwrap(await session.store.approvals.get(`apr_${run.cid}`),"test");assert(a?.status==="expired"&&a.closeReason==="restart");
  assert(unwrap(await session.store.fills.list(),"test").length===1);
});
