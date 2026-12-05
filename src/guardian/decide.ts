import type { AuditPort } from "../services/ports.ts";
import type { RunResult, SizedCandidate } from "../types.ts";
import { append, unwrap } from "../signals/collect.ts";
import { evaluatePolicy } from "../fuse/policy.ts";
import { GuardianRuntime, defaultRuntime, busyResult, finish, failClosed, freshState, policyInputs, policyContext, executeCandidate } from "./run.ts";

export async function decide(id:string,action:"approve"|"reject",candidateHash:string|undefined,
  audit:AuditPort,runtime:GuardianRuntime=defaultRuntime):Promise<RunResult> {
  if(!runtime.acquire())return busyResult();
  let set:import("../services/ports.ts").ServiceSet|undefined;
  let cid:string|undefined;
  try {
    const approval=unwrap(await audit.approvals.get(id),"REVALIDATING");
    if(!approval)return {code:"APPROVAL_NOT_FOUND",http:409};
    cid=approval.correlationId;
    if(approval.status!=="pending")return {cid,code:"APPROVAL_CONFLICT",http:409};
    set=runtime.pins.get(cid);
    if(!set) {
      unwrap(await audit.approvals.transition(id,"expired",{reason:"restart"}),"REVALIDATING");
      unwrap(await audit.events.append({kind:"approval.expired",correlationId:cid,payload:{id,reason:"restart"}}),"REVALIDATING");
      return {cid,code:"FUSE_FAULT",http:409,stage:"pin_missing",fault:{service:"audit",kind:"transport",detail:"pin missing"}};
    }
    if(action==="approve"&&candidateHash!==approval.candidateHash) {
      await append(set,cid,"approval.hash_mismatch",{id,candidateHash:approval.candidateHash,outcome:"hash_mismatch"});
      return {cid,code:"PENDING_HUMAN_APPROVAL",http:409,approvalId:id,candidateHash:approval.candidateHash};
    }
    if(action==="reject") {
      await append(set,cid,"approval.rejected",{id,outcome:"rejected"});
      // Log completion before changing CAS state; neither operation writes fills.
      const result=await finish(runtime,set,cid,"REJECTED_BY_HUMAN");
      const cas=unwrap(await set.audit.approvals.transition(id,"rejected",{candidateHash:approval.candidateHash}),"REJECTING");
      if(!cas.applied)throw new Error("Approval conflict");
      return result;
    }
    await append(set,cid,"revalidation",{id,portfolioVersion:approval.portfolioVersion});
    const frozen=approval.candidate as SizedCandidate;
    const fresh=await freshState(set,frozen);
    const quote=fresh.quotes.find(q=>q.ticker===frozen.ticker)!;
    // Frozen quantity/target remain bound to the hash. Current price changes only
    // execution notional; current holdings/version/weights are independently checked.
    const candidate={...frozen,refPrice:quote.last,notional:frozen.sellQty*quote.last};
    const context=await policyInputs(set,fresh.portfolio,id);
    const policy=evaluatePolicy(candidate,policyContext(context));
    await append(set,cid,"gate.l2",{input:{candidate,context},output:policy,revalidation:true});
    if(!policy.passed) {
      runtime.stale.add(id);
      const failedRules=policy.rules.filter(r=>!r.passed).map(r=>r.id);
      await append(set,cid,"approval.stale",{id,failedRules});
      // Still suspended: a rule failure keeps the original approval pending.
      return {cid,code:"POLICY_BLOCKED",http:200,stale:true,approvalId:id,failedRules};
    }
    return await executeCandidate(runtime,set,cid,candidate,fresh,context,id);
  } catch(error) {
    if(set&&cid) {
      // A dead audit venue must not leave an actionable approval behind (C10).
      await set.audit.approvals.transition(id,"expired",{reason:"fault"});
      try { await append(set,cid,"approval.expired",{id,reason:"fault",outcome:"expired"}); } catch { /* C5 */ }
      return await failClosed(runtime,set,cid,error,"REVALIDATING");
    }
    return { ...(cid?{cid}:{}),code:"FUSE_FAULT",http:200,stage:"REVALIDATING",fault:{service:"audit",kind:"transport",detail:"approval lookup failed"}};
  } finally { runtime.release(); }
}
export function approve(id:string,candidateHash:string,audit:AuditPort,runtime:GuardianRuntime=defaultRuntime) {return decide(id,"approve",candidateHash,audit,runtime);}
export function reject(id:string,audit:AuditPort,runtime:GuardianRuntime=defaultRuntime) {return decide(id,"reject",undefined,audit,runtime);}
