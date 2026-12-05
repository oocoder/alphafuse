import type { AuditEvent } from "../services/ports.ts";
import type { GateTrace, RunResult, SizedCandidate, Claim } from "../types.ts";
import type { CitationResult } from "../fuse/citation.ts";
import type { PolicyResult } from "../fuse/policy.ts";
import type { RoutingResult } from "../fuse/hitl.ts";

/** No live guardian state participates in gate reconstruction. */
export function gateTrace(events:readonly AuditEvent[],cid?:string,result?:RunResult):GateTrace {
  const run=cid?events.filter(e=>e.correlationId===cid):[];
  const trace:GateTrace={L1:{status:"not_reached",claims:[]},L2:{status:"not_reached",rules:[]},
    L3:{status:"not_reached",threshold:1000},L4:{status:"pass",appended:run.length,runFinished:run.filter(e=>e.kind==="run.finished").length}};
  for(const event of run) {
    if(event.kind==="gate.l1") {
      const {input,output}=event.payload as {input:{claims:Claim[]};output:CitationResult};
      trace.L1={status:output.passed?"pass":"fail",claims:output.claims.map(c=>({url:input.claims[c.index].sourceUrl,quote:input.claims[c.index].exactQuote,ok:c.passed,...(c.reasons[0]?{reason:c.reasons[0]}:{})})),...(output.vacuous?{vacuous:true as const}:{})};
    }
    if(event.kind==="sizing") {
      const {output}=event.payload as {output:SizedCandidate|null};
      if(output)trace.sizing={category:output.category,severity:output.severity,sellQty:output.sellQty,notional:output.notional};
    }
    if(event.kind==="gate.l2") {
      const {output}=event.payload as {output:PolicyResult};
      trace.L2={status:output.passed?"pass":"fail",rules:output.rules.map(({id,passed,observed,limit})=>({id,passed,observed,limit}))};
    }
    if(event.kind==="gate.l3") {
      const {output}=event.payload as {output:RoutingResult};
      trace.L3={status:output.route,notional:output.candidate.notional,threshold:1000};
    }
    if(event.kind==="approval.created") {
      const p=event.payload as {id:string;candidateHash:string};
      trace.L3.approval={id:p.id,candidateHash:p.candidateHash,outcome:"pending"};
    }
    if(["approval.approved","approval.rejected","approval.expired","approval.hash_mismatch"].includes(event.kind)&&trace.L3.approval) {
      trace.L3.approval.outcome=event.kind.slice(9) as NonNullable<GateTrace["L3"]["approval"]>["outcome"];
    }
    if(event.kind==="run.finished") {
      const p=event.payload as RunResult;
      if(p.fault?.service==="audit")trace.L4={...trace.L4,status:"fail",fault:p.fault};
    }
  }
  // An unavailable venue cannot supply an event; C5 is the sole out-of-band L4 input.
  if(result?.auditUnavailable||result?.fault?.service==="audit")trace.L4={...trace.L4,status:"fail",...(result.fault?{fault:result.fault}:{})};
  return trace;
}
export const traceFromAudit = gateTrace;
