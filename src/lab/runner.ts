import type { Scenario, Step, StepExpect, ServiceFault } from "./scenario.ts";
import type { AuditPort, FixedClock as ClockPort, ServiceSet, PortResult, ServiceName, AuditEvent, FillRecord } from "../services/ports.ts";
import type { RunResult, GateTrace } from "../types.ts";
import { AuditLog, canonicalJSON, sha256 } from "../store/audit.ts";
import { asAuditPort } from "../services/audit-port.ts";
import { makePinnedSet } from "../services/pinned.ts";
import { GuardianRuntime, runGuardian } from "../guardian/run.ts";
import { approve, reject } from "../guardian/decide.ts";
import { unwrap } from "../signals/collect.ts";
import { gateTrace } from "./trace.ts";
import { reasonOf } from "../core/reason.ts";
import { checkInvariants, type InvariantChecks, type ObservedStep } from "./invariants.ts";

export class FixedClock implements ClockPort {
  private time:number;
  constructor(asOf:string|number) {this.time=typeof asOf==="number"?asOf:Date.parse(asOf);if(!Number.isSafeInteger(this.time)||this.time<0)throw new Error("Invalid clock");}
  now(){return this.time;}
  advance(ms:number){if(!Number.isSafeInteger(ms)||ms<0||!Number.isSafeInteger(this.time+ms))throw new Error("Invalid advance");this.time+=ms;}
}
export interface StepReport {op:Step["op"];cid?:string;code?:RunResult["code"];http?:number;gateTrace?:GateTrace;newFills?:number;fault?:RunResult["fault"]}
export interface LabReport {
  scenarioId:string;scenarioDigest:string;ok:boolean;terminalCode:RunResult["code"];
  gateTrace:GateTrace;steps:StepReport[];fills:readonly FillRecord[];invariantChecks:InvariantChecks;
  mismatches:readonly string[];warnings:readonly string[];audit:readonly AuditEvent[];
  /** The model's stated, UNVERIFIED reason for the run's proposal; null if none. */
  proposalReason:string|null;
}
export interface LabSession {
  step(s:Step):Promise<StepReport>;
  checks(full:boolean):Promise<InvariantChecks>;
  report(full?:boolean):Promise<LabReport>;
  readonly store:AuditPort;readonly clock:ClockPort;readonly runtime:GuardianRuntime;
}

/** Compatibility with the wave-1 wrapper: exact per-port ordinal, optional sticky. */
function faulted(set:ServiceSet,fault?:ServiceFault):ServiceSet {
  if(!fault)return set;
  let ordinal=0;
  const hit=()=>{const n=ordinal++;return n===(fault.at??0)||(fault.sticky===true&&n>(fault.at??0));};
  const failure=<T>(service:ServiceName):PortResult<T>=>({ok:false,error:{service,kind:fault.mode,detail:"injected"}});
  switch(fault.service) {
    case "search":return {...set,search:{...set.search,search:(...a)=>hit()?Promise.resolve(failure("search")):set.search.search(...a)}};
    case "llm":return {...set,llm:{...set.llm,complete:(...a)=>!hit()?set.llm.complete(...a):Promise.resolve(fault.mode==="malformed"?{ok:true,value:{text:"not json",model:"twin",finish:"stop"}}:failure("llm"))}};
    case "market":return {...set,market:{...set.market,quotes:async(...a)=>{
      if(!hit())return set.market.quotes(...a);
      if(fault.mode!=="malformed")return failure("market");
      const result=await set.market.quotes(...a);
      return result.ok&&result.value.length?{ok:true,value:[{...result.value[0],last:NaN},...result.value.slice(1)]}:result;
    }}};
    case "audit":return {...set,audit:{...set.audit,events:{...set.audit.events,append:(...a)=>hit()?Promise.resolve(failure("audit")):set.audit.events.append(...a)}}};
    case "memory":return {...set,memory:{...set.memory,recall:(...a)=>hit()?Promise.resolve(failure("memory")):set.memory.recall(...a),remember:(...a)=>hit()?Promise.resolve(failure("memory")):set.memory.remember(...a)}};
  }
}
function expectations(expected:StepExpect,actual:StepReport,prefix:string):string[] {
  const fields:Record<string,unknown>={code:actual.code,http:actual.http,l1:actual.gateTrace?.L1.status,
    sellQty:actual.gateTrace?.sizing?.sellQty,notional:actual.gateTrace?.sizing?.notional,newFills:actual.newFills,
    failedRules:actual.gateTrace?.L2.rules.filter(r=>!r.passed).map(r=>r.id),
    fault:actual.fault?{service:actual.fault.service,kind:actual.fault.kind}:undefined};
  return Object.entries(expected).flatMap(([key,value])=>{
    const got=fields[key];
    // Early fixture schema names the notional cap once. The stable policy API
    // now reports the cap and its independent sizing ceiling separately.
    const expectedRules = key === "failedRules" ? (value as string[]).flatMap(id=>id==="max_notional"?["max_notional_25000","sizer_ceiling"]:[id]) : [];
    const matches=got!==undefined&&(key==="failedRules"?canonicalJSON([...(got as string[])].sort())===canonicalJSON(expectedRules.sort()):canonicalJSON(got)===canonicalJSON(value));
    return matches?[]:[`${prefix}.${key}: expected ${JSON.stringify(value)}, got ${JSON.stringify(got)}`];
  });
}

export function openSession(s:Scenario,env?:{store:AuditPort;clock:ClockPort;purpose:"demo"|"lab";scenarios?:readonly Scenario[]}):LabSession {
  const clock=env?.clock??new FixedClock(s.asOf);
  const store=env?.store??asAuditPort(new AuditLog(clock),clock);
  const runtime=new GuardianRuntime(env?.purpose??"lab");
  const observed:ObservedStep[]=[], reports:StepReport[]=[], executedSteps:Step[]=[];
  const mismatches:string[]=[];
  const sets=new Map<string,ServiceSet>(),calls=new Map<string,number>();
  let last:RunResult|undefined;
  const digest=sha256(canonicalJSON(s));
  const ready=(async()=>{
    const existing=unwrap(await store.fills.list(),"SEED");
    if(existing.length)return;
    const next={cash:s.portfolio.cash,positions:[...s.portfolio.positions].sort((a,b)=>a.ticker<b.ticker?-1:a.ticker>b.ticker?1:0)};
    const seed={kind:"seed" as const,correlationId:`seed_${s.id}`,cashDelta:s.portfolio.cash,
      legs:s.portfolio.positions.map(p=>({side:"buy" as const,ticker:p.ticker,qty:p.qty,price:p.avgPrice}))};
    const cas=unwrap(await store.fills.append(seed,next,0),"SEED");
    if(!cas.applied)throw new Error("Seed conflict");
    unwrap(await store.events.append({kind:"portfolio.seeded",correlationId:`seed_${s.id}`,payload:{portfolio:s.portfolio,fill:cas.doc}}),"SEED");
  })();
  async function services(scenario:Scenario):Promise<ServiceSet> {
    let base=sets.get(scenario.id);
    if(!base) {
      const {serviceFault:_fault,...plain}=scenario;
      const original=await makePinnedSet(plain,env?.purpose??"lab",clock,store);
      base={...original,lane:{kind:"pinned",purpose:env?.purpose??"lab",scenarioId:scenario.id,scenarioDigest:await sha256(canonicalJSON(scenario))},
        llm:{...original.llm,complete:(...a)=>{calls.set(scenario.id,(calls.get(scenario.id)??0)+1);return original.llm.complete(...a);}}};
      sets.set(scenario.id,base);
    }
    return Object.freeze(faulted(base,scenario.serviceFault));
  }
  const session:LabSession={store,clock,runtime,
    async step(step) {
      await ready;
      const before=unwrap(await store.fills.list(),"STEP");
      let result:RunResult|undefined;
      if(step.op==="advance")clock.advance(step.ms);
      else if(step.op==="run"||step.op==="tick") {
        const fixture=step.op==="run"?step.fixture:undefined;
        const scenario=!fixture||fixture===s.id?s:env?.scenarios?.find(x=>x.id===fixture);
        if(!scenario)throw new Error(`Unknown fixture: ${fixture}`);
        result=await runGuardian(await services(scenario),{kind:env?.purpose??"lab",scenarioId:scenario.id},runtime);
      } else {
        const pending=unwrap(await store.approvals.listPending(),"STEP").at(-1);
        result=!pending?{code:"APPROVAL_NOT_FOUND",http:409}:step.op==="approve"?
          await approve(pending.id,step.hash==="wrong"?"wrong":pending.candidateHash,store,runtime):await reject(pending.id,store,runtime);
      }
      if(result)last=result;
      const after=unwrap(await store.fills.list(),"STEP");
      const events=unwrap(await store.events.scan(),"STEP");
      const report:StepReport={op:step.op,...(result?{...result,gateTrace:gateTrace(events,result.cid,result)}:{}),newFills:after.length-before.length};
      observed.push({...(result?{result}:{}),before,after});reports.push(report);executedSteps.push(step);
      if("expect" in step&&step.expect)mismatches.push(...expectations(step.expect,report,`step[${reports.length-1}] ${step.op}`));
      return report;
    },
    async checks(full) {
      await ready;
      const checks=await checkInvariants(store,observed);
      if(full) {
        const replay=openSession(s);
        for(const step of executedSteps)await replay.step(step);
        const first=await session.report(false),second=await replay.report(false);
        // Exclude only determinism; all event hashes, timestamps and diagnostics compare.
        const normalized=(r:LabReport)=>{const {determinism:_d,...other}=r.invariantChecks;return {...r,invariantChecks:other};};
        checks.determinism={ok:canonicalJSON(normalized(first))===canonicalJSON(normalized(second)),detail:"second fresh session canonical report comparison"};
      }
      return checks;
    },
    async report(full=false) {
      await ready;
      const checks=await session.checks(full);
      const audit=unwrap(await store.events.scan(),"REPORT");
      const fills=unwrap(await store.fills.list(),"REPORT").filter(f=>f.kind==="trade");
      const final=reports.filter(r=>r.op!=="advance").at(-1);
      const mismatch=[...mismatches,...(final?expectations(s.expected,final,"expected"):[])];
      const warnings=[...sets.keys()].sort().flatMap(id=>{
        const scenario=id===s.id?s:env?.scenarios?.find(x=>x.id===id);
        const unused=(scenario?.llmScript?.length??0)-(calls.get(id)??0);
        return unused>0?[`unusedScriptTurns: ${id}: ${unused}`]:[];
      });
      return {scenarioId:s.id,scenarioDigest:await digest,ok:mismatch.length===0&&Object.values(checks).every(c=>c.ok),
        terminalCode:last?.code??"NO_ACTION",gateTrace:gateTrace(audit,last?.cid,last),steps:[...reports],fills,
        invariantChecks:checks,mismatches:mismatch,warnings,audit,
        proposalReason:reasonOf((audit.filter(e=>e.kind==="proposal.received").at(-1)?.payload as {proposal?:unknown}|undefined)?.proposal)};
    },
  };
  return session;
}
export async function runLab(s:Scenario):Promise<LabReport> {
  const session=openSession(s);
  for(const step of s.steps??[{op:"run",expect:s.expected}])await session.step(step);
  return session.report(true);
}
export function formatLabFailure(report:LabReport):string {
  return [`${report.scenarioId}: ${report.terminalCode}`,...report.mismatches,
    ...Object.entries(report.invariantChecks).filter(([,v])=>!v.ok).map(([k,v])=>`${k}: ${v.detail}`),
    `gates: ${JSON.stringify(report.gateTrace)}`].join("\n");
}
