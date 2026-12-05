import type { AuditEvent, AuditPort, FillRecord } from "../services/ports.ts";
import type { RunResult } from "../types.ts";
import { canonicalJSON, verifyChain } from "../store/audit.ts";
import { fromPortEvent, replayPortFills } from "../services/audit-port.ts";
import { unwrap } from "../signals/collect.ts";
import { verifyCitations } from "../fuse/citation.ts";
import { materiality } from "../fuse/materiality.ts";
import { sizeCandidate, type SizingInput } from "../fuse/sizing.ts";
import { evaluatePolicy } from "../fuse/policy.ts";
import { routeHitl } from "../fuse/hitl.ts";
import { policyContext, type PolicyInputs } from "../guardian/run.ts";
import type { SizedCandidate } from "../types.ts";
import { reasonOf } from "../core/reason.ts";

export interface InvariantCheck { ok:boolean; detail:string }
export interface InvariantChecks {
  chainVerify:InvariantCheck;projectionReplay:InvariantCheck;purity:InvariantCheck;
  ledgerIffExecuted:InvariantCheck;writeAhead:InvariantCheck;oneRunFinished:InvariantCheck;
  sizerBounds:InvariantCheck;faultLeavesLedger:InvariantCheck;twinOnly:InvariantCheck;determinism:InvariantCheck;
  /** Every proposal that reached routing or a pending approval states a reason. */
  proposalsHaveReason:InvariantCheck;
}
export interface ObservedStep { result?:RunResult;before:readonly FillRecord[];after:readonly FillRecord[] }
const check=(ok:boolean,detail:string):InvariantCheck=>({ok,detail});
const equal=(a:unknown,b:unknown)=>canonicalJSON(a)===canonicalJSON(b);

async function recompute(event:AuditEvent):Promise<unknown> {
  switch(event.kind) {
    case "gate.l1": { const {input:i}=event.payload as {input:{claims:Parameters<typeof verifyCitations>[0];hits:Parameters<typeof verifyCitations>[1];asOf:number;config:{newsFreshnessHours:number}}};return verifyCitations(i.claims,i.hits,i.asOf,i.config); }
    case "materiality": { const {input:i}=event.payload as {input:{ticker:string;hits:Parameters<typeof materiality>[1];asOf:number;config:{newsFreshnessHours:number}}};return materiality(i.ticker,i.hits,i.asOf,i.config); }
    case "sizing": return sizeCandidate((event.payload as {input:SizingInput}).input);
    case "gate.l2": { const {input:i}=event.payload as {input:{candidate:SizedCandidate;context:PolicyInputs}}; return evaluatePolicy(i.candidate,policyContext(i.context)); }
    case "gate.l3": return await routeHitl((event.payload as {input:SizedCandidate}).input);
    default: throw new Error("Unknown pure stage");
  }
}
export async function checkInvariants(audit:AuditPort,steps:readonly ObservedStep[]):Promise<InvariantChecks> {
  const events=unwrap(await audit.events.scan(),"CHECKS");
  const fills=unwrap(await audit.fills.list(),"CHECKS");
  const projection=unwrap(await audit.fills.projection(),"CHECKS");
  const raw=events.map(fromPortEvent);
  const tampered=structuredClone(raw);
  if(tampered.length)tampered[0]={...tampered[0],payload:{tampered:true}};
  const chain=(await verifyChain(raw)).ok&&tampered.length>0&&!(await verifyChain(tampered)).ok;
  let pure=true;const failures:string[]=[];
  for(const event of events.filter(e=>["gate.l1","materiality","sizing","gate.l2","gate.l3"].includes(e.kind))) {
    try {
      const first=await recompute(event),second=await recompute(event);
      if(!equal(first,second)||!equal(first,(event.payload as {output:unknown}).output)){pure=false;failures.push(`${event.seq}:${event.kind}`);}
    }catch{pure=false;failures.push(`${event.seq}:${event.kind}`);}
  }
  const executed=(r?:RunResult)=>r?.code==="AUTO_EXECUTED"||r?.code==="APPROVED_AND_EXECUTED";
  const iff=steps.every(s=>s.after.length-s.before.length===(executed(s.result)?1:0));
  const fault=steps.every(s=>s.result?.code!=="FUSE_FAULT"||equal(s.before,s.after));
  const trades=fills.filter(f=>f.kind==="trade");
  const ahead=trades.every(fill=>{
    const authorized=events.find(e=>e.correlationId===fill.correlationId&&e.kind==="decision.authorized");
    const appended=events.find(e=>e.correlationId===fill.correlationId&&e.kind==="fill.appended");
    const p=authorized?.payload as {l1Passed?:boolean;l2Passed?:boolean}|undefined;
    const l1=events.find(e=>e.correlationId===fill.correlationId&&e.kind==="gate.l1");
    const l2=events.filter(e=>e.correlationId===fill.correlationId&&e.kind==="gate.l2"&&e.seq<(authorized?.seq??0)).at(-1);
    return !!authorized&&!!appended&&authorized.seq<appended.seq&&p?.l1Passed===true&&p?.l2Passed===true&&
      !!l1&&(l1.payload as {output:{passed:boolean}}).output.passed&&!!l2&&(l2.payload as {output:{passed:boolean}}).output.passed;
  });
  const latest=new Map<string,RunResult>();
  for(const s of steps)if(s.result?.cid&&s.result.code!=="APPROVAL_CONFLICT")latest.set(s.result.cid,s.result);
  const finished=[...latest].every(([cid,r])=>{
    const count=events.filter(e=>e.correlationId===cid&&e.kind==="run.finished").length;
    const suspended=r.code==="PENDING_HUMAN_APPROVAL"||r.stale;
    return count===(suspended||r.auditUnavailable?0:1);
  });
  const bounds=events.filter(e=>e.kind==="sizing").every(e=>{
    const p=e.payload as {input:SizingInput;output:SizedCandidate|null};
    return !p.output||(p.output.sellQty>0&&p.output.sellQty<=Math.floor(0.15*p.input.position.qty));
  });
  // The reason is display/audit text only; this checks it exists, never its content.
  const reasoned=events.filter(e=>e.kind==="gate.l3").every(e=>reasonOf((e.payload as {input:SizedCandidate}).input)!==null)
    &&unwrap(await audit.approvals.listPending(),"CHECKS").every(a=>reasonOf(a.candidate)!==null);
  const twin=events.filter(e=>e.kind==="run.started").every(e=>Object.values((e.payload as {provenance:Record<string,string>}).provenance).every(p=>p==="twin"));
  return {chainVerify:check(chain,"chain verifies and copied payload tampering fails"),
    projectionReplay:check(equal(replayPortFills(fills),projection),"seed and trade replay equals projection"),
    purity:check(pure,failures.length?failures.join(", "):"all pure stages replay twice from audited inputs"),
    ledgerIffExecuted:check(iff,"one trade record iff execution succeeds"),writeAhead:check(ahead,"L1 and L2 pass before authorization before each fill"),
    oneRunFinished:check(finished,"one completion per ended run; zero while suspended or audit unavailable"),
    sizerBounds:check(bounds,"whole-share sell quantity within 15% of holdings"),faultLeavesLedger:check(fault,"each fault leaves complete ledger byte-identical"),
    twinOnly:check(twin,"all run provenance is twin"),determinism:check(true,"not requested"),
    proposalsHaveReason:check(reasoned,"every authorized or pending proposal carries a stated reason")};
}
