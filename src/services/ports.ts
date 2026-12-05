export type ServiceName = "search" | "llm" | "market" | "audit" | "memory";
export type Provenance = "twin" | "live" | "off";
export const PORT_DEADLINE_MS = 5_000;
export interface Clock { now(): number }
export interface FixedClock extends Clock { advance(ms: number): void }
export type PortResult<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: PortError };
export interface PortError { readonly service: ServiceName; readonly kind: "timeout" | "transport" | "http_status" | "malformed" | "script_exhausted" | "script_mismatch"; readonly detail: string }
export interface CallOpts { readonly signal?: AbortSignal }
interface PortBase { readonly provenance: Provenance; readonly label: string }
export interface SearchRequest { readonly query: string; readonly tickers: readonly string[]; readonly maxResults: number; readonly asOf: string }
export interface SearchHit { readonly id: string; readonly url: string; readonly title: string; readonly snippets: readonly string[]; readonly publisher: string; readonly publishedAt: string | null }
export interface SearchPort extends PortBase { search(req: SearchRequest, o?: CallOpts): Promise<PortResult<readonly SearchHit[]>> }
export interface LlmMessage { readonly role: "system" | "user"; readonly content: string }
export interface LlmRequest { readonly messages: readonly LlmMessage[]; readonly format: "json_object" }
export interface LlmReply { readonly text: string; readonly model: string; readonly finish: "stop" | "length" | "refusal" | "other" }
export interface LlmPort extends PortBase { complete(req: LlmRequest, o?: CallOpts): Promise<PortResult<LlmReply>> }
export interface QuoteRequest { readonly tickers: readonly string[]; readonly asOf: string }
export interface Quote { readonly ticker: string; readonly last: number; readonly prevClose: number; readonly asOf: string }
export interface MarketPort extends PortBase { quotes(req: QuoteRequest, o?: CallOpts): Promise<PortResult<readonly Quote[]>> }
export interface AmbientNote { readonly kind: "ambient"; readonly text: string; readonly tickers: readonly string[] }
export interface RecallRequest { readonly tickers: readonly string[]; readonly limit: number }
export interface Lesson { readonly correlationId: string; readonly text: string; readonly tickers: readonly string[] }
export interface MemoryPort extends PortBase { recall(req: RecallRequest, o?: CallOpts): Promise<PortResult<readonly AmbientNote[]>>; remember(lesson: Lesson, o?: CallOpts): Promise<PortResult<void>> }
export interface AuditAppend { readonly kind: string; readonly correlationId: string; readonly payload: unknown }
export interface AuditEvent extends AuditAppend { readonly _id: number; readonly seq: number; readonly ts: string; readonly prevHash: string; readonly hash: string }
export interface FillLeg { readonly side: "sell" | "buy"; readonly ticker: string; readonly qty: number; readonly price: number }
export interface FillRecord { readonly seq: number; readonly ts: string; readonly kind: "seed" | "trade"; readonly correlationId: string; readonly approvalId?: string; readonly legs: readonly FillLeg[]; readonly cashDelta: number }
export interface PortfolioProjection { readonly cash: number; readonly positions: readonly { ticker: string; qty: number; avgPrice: number }[]; readonly version: number; readonly asOfFillSeq: number }
export type ApprovalStatus = "pending" | "approved" | "rejected" | "expired";
export interface ApprovalDoc { readonly id: string; readonly correlationId: string; readonly candidate: unknown; readonly candidateHash: string; readonly portfolioVersion: number; readonly status: ApprovalStatus; readonly createdAt: string; readonly decidedAt?: string; readonly closeReason?: "human" | "ttl" | "restart" | "fault" }
export type Cas<T> = { readonly applied: true; readonly doc: T } | { readonly applied: false; readonly reason: "not_found" | "status_conflict" | "hash_mismatch" | "version_conflict" };
export interface AuditPort extends PortBase {
 readonly events: { append(e: AuditAppend, o?: CallOpts): Promise<PortResult<AuditEvent>>; byCorrelation(cid: string, o?: CallOpts): Promise<PortResult<readonly AuditEvent[]>>; scan(o?: CallOpts): Promise<PortResult<readonly AuditEvent[]>> };
 readonly fills: { append(fill: Omit<FillRecord,"seq"|"ts">, next: Omit<PortfolioProjection,"version"|"asOfFillSeq">, expectedVersion: number, o?: CallOpts): Promise<PortResult<Cas<FillRecord>>>; list(o?: CallOpts): Promise<PortResult<readonly FillRecord[]>>; projection(o?: CallOpts): Promise<PortResult<PortfolioProjection>> };
 readonly approvals: { create(a: Pick<ApprovalDoc,"id"|"correlationId"|"candidate"|"candidateHash"|"portfolioVersion">, o?: CallOpts): Promise<PortResult<ApprovalDoc>>; get(id: string, o?: CallOpts): Promise<PortResult<ApprovalDoc|null>>; listPending(o?: CallOpts): Promise<PortResult<readonly ApprovalDoc[]>>; transition(id: string, to: Exclude<ApprovalStatus,"pending">, guard: {candidateHash:string}|{reason:"ttl"|"restart"|"fault"}, o?: CallOpts): Promise<PortResult<Cas<ApprovalDoc>>> };
}
export type Lane = { readonly kind:"pinned"; readonly purpose:"demo"|"lab"; readonly scenarioId:string; readonly scenarioDigest:string } | { readonly kind:"live"; readonly flags:Readonly<Record<ServiceName,string>> };
export interface ServiceSet { readonly lane:Lane; readonly clock:Clock; readonly search:SearchPort; readonly llm:LlmPort; readonly market:MarketPort; readonly audit:AuditPort; readonly memory:MemoryPort }
export type Trigger = {readonly kind:"demo"|"lab"; readonly scenarioId:string} | {readonly kind:"api"|"autoguard"};
