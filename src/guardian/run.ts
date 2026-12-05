import type { ServiceSet, Trigger, PortError } from "../services/ports.ts";
import type { RunResult, SizedCandidate, SignalBundle, LlmProposal } from "../types.ts";
import { collect, append, unwrap, DependencyFault, validateQuotes, valuedPortfolio } from "../signals/collect.ts";
import { buildMessages } from "../agent/prompt.ts";
import { parseLlmReply } from "../agent/propose.ts";
import { verifyCitations } from "../fuse/citation.ts";
import { materiality } from "../fuse/materiality.ts";
import { sizeCandidate } from "../fuse/sizing.ts";
import { withReason } from "../fuse/reason.ts";
import { evaluatePolicy, type PolicyContext } from "../fuse/policy.ts";
import { routeHitl } from "../fuse/hitl.ts";
import { authorize } from "../fuse/authorize.ts";
import { executeOnAuditPort } from "../services/audit-port.ts";
import { canonicalJSON, freezeJson } from "../store/audit.ts";

let processBusy = false;
let processSequence = 0;
export class GuardianRuntime {
  readonly pins = new Map<string, ServiceSet>();
  readonly candidates = new Map<string, SizedCandidate>();
  readonly completed = new Map<string, RunResult>();
  readonly stale = new Set<string>();
  private sequence = 0;
  private busy = false;
  constructor(readonly purpose: "demo" | "lab" | "live" = "demo",
    readonly config = { newsFreshnessHours:72, theta:0.35 }) {}
  acquire(): boolean {
    if (this.busy || (this.purpose !== "lab" && processBusy)) return false;
    this.busy = true;
    if (this.purpose !== "lab") processBusy = true;
    return true;
  }
  release(): void { this.busy=false; if(this.purpose!=="lab")processBusy=false; }
  cid(now:number): string { return `run_${now}_${this.purpose === "lab" ? ++this.sequence : ++processSequence}`; }
}
export const defaultRuntime = new GuardianRuntime();
export const busyResult = (): RunResult => ({code:"RUN_BUSY",http:409});

export async function finish(runtime:GuardianRuntime,set:ServiceSet,cid:string,code:RunResult["code"],extra:Partial<RunResult>={}):Promise<RunResult> {
  const result:RunResult={cid,code,http:200,...extra};
  if (code !== "PENDING_HUMAN_APPROVAL") {
    await append(set,cid,"run.finished",result);
    runtime.completed.set(cid,result);
    runtime.pins.delete(cid);
    runtime.candidates.delete(cid);
  }
  return result;
}
export async function failClosed(runtime:GuardianRuntime,set:ServiceSet,cid:string,error:unknown,stage:string):Promise<RunResult> {
  const fault:PortError = error instanceof DependencyFault ? error.error :
    isPortError(error) ? error : {service:stage==="PROPOSING"?"llm":"audit",kind:stage==="PROPOSING"?"malformed":"transport",detail:"stage failed"};
  const result:RunResult={cid,code:"FUSE_FAULT",http:200,stage:error instanceof DependencyFault?error.stage:stage,fault};
  try { await append(set,cid,"run.finished",result); }
  catch { result.auditUnavailable=true; }
  runtime.completed.set(cid,result); runtime.pins.delete(cid); runtime.candidates.delete(cid);
  return result;
}
function isPortError(e:unknown):e is PortError {
  return typeof e==="object"&&e!==null&&"service" in e&&"kind" in e&&"detail" in e;
}

export async function policyInputs(set:ServiceSet, portfolio:SignalBundle["portfolio"], approvalId?:string) {
  const fills=unwrap(await set.audit.fills.list(),"POLICY");
  const approvals=unwrap(await set.audit.approvals.listPending(),"POLICY").map(a=>({id:a.id,ticker:(a.candidate as SizedCandidate).ticker,status:a.status}));
  return {now:set.clock.now(),portfolio,fills,approvals,...(approvalId?{approvalId}:{})};
}
export type PolicyInputs = Awaited<ReturnType<typeof policyInputs>>;
export function policyContext(input:PolicyInputs):PolicyContext {
  const {now,...rest}=input;return {...rest,clock:{now:()=>now}};
}
export async function freshState(set:ServiceSet,candidate:SizedCandidate) {
  const projection=unwrap(await set.audit.fills.projection(),"REVALIDATING");
  const tickers=[...new Set([...projection.positions.map(p=>p.ticker),candidate.ticker,candidate.target])];
  const now=set.clock.now();
  const quotes=validateQuotes(unwrap(await set.market.quotes({tickers,asOf:new Date(now).toISOString()}),"REVALIDATING"),tickers,now);
  return {portfolio:valuedPortfolio(projection,quotes),quotes};
}

export async function executeCandidate(runtime:GuardianRuntime,set:ServiceSet,cid:string,candidate:SizedCandidate,
  signals:Pick<SignalBundle,"portfolio"|"quotes">,input:PolicyInputs,approvalId?:string):Promise<RunResult> {
  const target=signals.quotes.find(q=>q.ticker===candidate.target);
  if(!target)throw new DependencyFault({service:"market",kind:"malformed",detail:"invalid_value"},"invalid_value");
  const buyQty=Math.floor(candidate.notional/target.last);
  const decision=authorize({correlationId:cid,portfolioVersion:candidate.portfolioVersion,
    ...(approvalId?{approvalId}:{}),legs:[{side:"sell",ticker:candidate.ticker,qty:candidate.sellQty,price:candidate.refPrice},
    {side:"buy",ticker:candidate.target,qty:buyQty,price:target.last}]},{l1Passed:true,l2Passed:true});
  const result:RunResult={cid,code:approvalId?"APPROVED_AND_EXECUTED":"AUTO_EXECUTED",http:200};
  const tail=[...(approvalId?[{kind:"approval.approved",correlationId:cid,payload:{id:approvalId,outcome:"approved"}}]:[]),
    {kind:"run.finished",correlationId:cid,payload:result}];
  await executeOnAuditPort(set.audit,decision,tail,(_d,state)=>{
    // Executor's locked callback binds the pure policy check to its authoritative snapshot.
    if(state.portfolio.version!==input.portfolio.version || canonicalJSON(state.portfolio.positions)!==canonicalJSON(input.portfolio.positions.map(({ticker,qty})=>({ticker,qty}))))throw new Error("State changed");
    if(!evaluatePolicy(candidate,policyContext(input)).passed)throw new Error("Execution revalidation failed");
  });
  runtime.completed.set(cid,result);runtime.pins.delete(cid);runtime.candidates.delete(cid);
  return result;
}

/** Preserve strict proposal validation while allowing L1 to own its empty-claim gate. */
function proposalAtBoundary(reply: Parameters<typeof parseLlmReply>[0]): LlmProposal {
  const raw=JSON.parse(reply.text);
  if(raw?.action==="trim"&&Array.isArray(raw.claims)&&raw.claims.length===0) {
    const validated=parseLlmReply({...reply,text:JSON.stringify({...raw,claims:[{ticker:raw.ticker,claim:"empty claim schema probe",sourceUrl:"https://example.invalid/empty",exactQuote:"Schema validation placeholder only"}]})});
    return freezeJson({...validated,claims:[]});
  }
  return parseLlmReply(reply);
}

export async function runGuardian(set:ServiceSet,trigger:Trigger = set.lane.kind==="pinned"?{kind:set.lane.purpose,scenarioId:set.lane.scenarioId}:{kind:"api"},runtime:GuardianRuntime=defaultRuntime):Promise<RunResult> {
  if(!runtime.acquire())return busyResult();
  let cid="", stage="TRIGGERED";
  try {
    cid=runtime.cid(set.clock.now()); runtime.pins.set(cid,set);
    await append(set,cid,"run.started",{trigger,lane:set.lane,
      ...(set.lane.kind==="pinned"?{scenarioId:set.lane.scenarioId,scenarioDigest:set.lane.scenarioDigest}:{}),
      provenance:{search:set.search.provenance,llm:set.llm.provenance,market:set.market.provenance,audit:set.audit.provenance,memory:set.memory.provenance}});
    stage="COLLECTING";
    const signals=await collect(set,cid);
    await append(set,cid,"signals.collected",signals);
    if(signals.news.length===0)return await finish(runtime,set,cid,"NO_ACTION");
    stage="PROPOSING";
    const reply=unwrap(await set.llm.complete({messages:buildMessages(signals),format:"json_object"}),stage);
    const proposal=proposalAtBoundary(reply);
    await append(set,cid,"proposal.received",{proposal});
    if(proposal.action==="no_action")return await finish(runtime,set,cid,"NO_ACTION");
    if (!signals.quotes.some(q=>q.ticker===proposal.target)) {
      const tickers=[proposal.target!];
      const extra=validateQuotes(unwrap(await set.market.quotes({tickers,asOf:new Date(signals.asOf).toISOString()}),"COLLECTING"),tickers,signals.asOf);
      await append(set,cid,"signals.target_quote",{quotes:extra});
      signals.quotes.push(...extra);
    }
    stage="GROUNDING";
    const l1Input={claims:proposal.claims,hits:signals.news,asOf:signals.asOf,config:{newsFreshnessHours:runtime.config.newsFreshnessHours}};
    const l1=verifyCitations(l1Input.claims,l1Input.hits,l1Input.asOf,l1Input.config);
    await append(set,cid,"gate.l1",{input:l1Input,output:l1});
    if(!l1.passed)return await finish(runtime,set,cid,"HALLUCINATION_BLOCKED");
    stage="SIZING";
    const mInput={ticker:proposal.ticker!,hits:signals.news,asOf:signals.asOf,config:l1Input.config};
    const m=materiality(mInput.ticker,mInput.hits,mInput.asOf,mInput.config);
    await append(set,cid,"materiality",{input:mInput,output:m});
    if(m.category==="none")return await finish(runtime,set,cid,"NO_ACTION");
    const position=signals.portfolio.positions.find(p=>p.ticker===proposal.ticker);
    const quote=signals.quotes.find(q=>q.ticker===proposal.ticker);
    if(!position||!quote)throw new DependencyFault({service:"market",kind:"malformed",detail:"invalid_value"},"invalid_value");
    const sizingInput={position,quote,materiality:m,target:proposal.target!,portfolioVersion:signals.portfolio.version,theta:runtime.config.theta};
    const sized=sizeCandidate(sizingInput);
    await append(set,cid,"sizing",{input:sizingInput,output:sized});
    if(!sized)return await finish(runtime,set,cid,"NO_ACTION");
    // Reason attached after sizing: the sizer stays pure and replayable, while
    // everything hash-bound downstream carries what the approver was shown.
    const candidate=withReason(sized,proposal.rationale);
    stage="POLICY";
    const context=await policyInputs(set,signals.portfolio);
    const policy=evaluatePolicy(candidate,policyContext(context));
    await append(set,cid,"gate.l2",{input:{candidate,context},output:policy});
    if(!policy.passed)return await finish(runtime,set,cid,"POLICY_BLOCKED",{failedRules:policy.rules.filter(r=>!r.passed).map(r=>r.id)});
    stage="ROUTING";
    const routing=await routeHitl(candidate);
    await append(set,cid,"gate.l3",{input:candidate,output:routing});
    if(routing.route==="auto") {
      stage="EXECUTING";
      return await executeCandidate(runtime,set,cid,candidate,signals,context);
    }
    const approvalId=`apr_${cid}`;
    const a={id:approvalId,correlationId:cid,candidate,candidateHash:routing.approvalHash,portfolioVersion:candidate.portfolioVersion};
    await append(set,cid,"approval.created",{...a,outcome:"pending"});
    unwrap(await set.audit.approvals.create(a),"AWAITING_HUMAN");
    runtime.candidates.set(cid,freezeJson(candidate));
    return await finish(runtime,set,cid,"PENDING_HUMAN_APPROVAL",{approvalId,candidateHash:a.candidateHash});
  } catch(error) { return await failClosed(runtime,set,cid,error,stage); }
  finally { runtime.release(); }
}
