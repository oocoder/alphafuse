import type { ServiceSet, PortResult, PortError, Quote as PortQuote, PortfolioProjection } from "../services/ports.ts";
import type { Quote, SignalBundle, PortfolioSnapshot } from "../types.ts";
import { canonicalUrl } from "../fuse/citation.ts";

export class DependencyFault extends Error {
  constructor(readonly error: PortError, readonly stage: string) { super(`${error.service}:${error.kind}:${stage}`); }
}
export function unwrap<T>(result: PortResult<T>, stage: string): T {
  if (!result.ok) throw new DependencyFault(result.error, stage);
  return result.value;
}
export async function append(set: ServiceSet, cid: string, kind: string, payload: unknown): Promise<void> {
  unwrap(await set.audit.events.append({kind, correlationId:cid, payload}), kind);
}
export function validateQuotes(raw: readonly PortQuote[], tickers: readonly string[], now: number): Quote[] {
  return [...new Set(tickers)].sort().map(ticker => {
    const matches = raw.filter(q => q.ticker === ticker);
    const q = matches[0];
    if (matches.length !== 1 || !q || !Number.isFinite(q.last) || q.last <= 0 || !Number.isFinite(q.prevClose) || q.prevClose <= 0 || Math.abs(q.last / q.prevClose - 1) >= 0.3 || !Number.isFinite(Date.parse(q.asOf)) || Date.parse(q.asOf) > now) {
      throw new DependencyFault({service:"market",kind:"malformed",detail:"invalid_value"}, "invalid_value");
    }
    return {ticker,last:q.last,dayReturn:q.last/q.prevClose-1,asOf:Date.parse(q.asOf)};
  });
}
export function valuedPortfolio(p: PortfolioProjection, quotes: readonly Quote[]): PortfolioSnapshot {
  const value = (ticker:string) => {
    const q = quotes.find(q=>q.ticker===ticker);
    if (!q) throw new DependencyFault({service:"market",kind:"malformed",detail:"invalid_value"},"invalid_value");
    return q.last;
  };
  const total = p.cash + p.positions.reduce((sum,x)=>sum+x.qty*value(x.ticker),0);
  return {cash:p.cash,version:p.version,asOfFillId:p.asOfFillSeq ? `fill_${p.asOfFillSeq}` : null,
    positions:p.positions.map(x=>({ticker:x.ticker,qty:x.qty,weight:x.qty*value(x.ticker)/total}))};
}
export async function collect(set: ServiceSet, cid: string): Promise<SignalBundle> {
  const expected = set.lane.kind === "pinned" ? "twin" : "live";
  for (const service of [set.search,set.llm,set.market]) if(service.provenance!==expected) {
    throw new DependencyFault({service:"audit",kind:"malformed",detail:"lane mismatch"},"COLLECTING");
  }
  const asOf = set.clock.now();
  const p = unwrap(await set.audit.fills.projection(),"COLLECTING");
  const held = p.positions.map(x=>x.ticker);
  const tickers = [...new Set([...held,"SGOV","BIL"])];
  const raw = unwrap(await set.market.quotes({tickers,asOf:new Date(asOf).toISOString()}),"COLLECTING");
  // Only held assets and the default defense target are required before a
  // proposal exists. An alternate target must be validated when selected.
  const required = [...new Set([...held,"SGOV",...raw.filter(q=>q.ticker==="BIL").map(q=>q.ticker)])];
  const quotes = validateQuotes(raw,required,asOf);
  const retrieved = unwrap(await set.search.search({query:held.join(" ")+" company news",tickers:held,maxResults:100,asOf:new Date(asOf).toISOString()}),"COLLECTING");
  const byUrl = new Map<string, SignalBundle["news"][number]>();
  for (const hit of [...retrieved].sort((a,b)=> {
    const x=canonicalUrl(a.url), y=canonicalUrl(b.url);
    return x<y?-1:x>y?1:a.id<b.id?-1:a.id>b.id?1:0;
  })) {
    const url = canonicalUrl(hit.url), previous = byUrl.get(url);
    if (!previous) byUrl.set(url,{...hit,snippets:[...new Set(hit.snippets)]});
    else byUrl.set(url,{...previous,
      title:[...new Set([previous.title,hit.title])].join("\n"),
      snippets:[...new Set([...previous.snippets,...hit.snippets])],
      // Conflicting/unknown dates never refresh an old canonical article.
      publishedAt:previous.publishedAt===null||hit.publishedAt===null?null:
        Date.parse(previous.publishedAt)<=Date.parse(hit.publishedAt)?previous.publishedAt:hit.publishedAt});
  }
  const news = [...byUrl.values()];
  // Memory is ambient even if a nonconforming adapter throws.
  let recalled: Awaited<ReturnType<typeof set.memory.recall>>;
  try { recalled = await set.memory.recall({tickers:held,limit:10}); }
  catch { recalled={ok:false,error:{service:"memory",kind:"transport",detail:"recall failed"}}; }
  if (!recalled.ok) await append(set,cid,"memory.degraded",{error:recalled.error});
  return {asOf,portfolio:valuedPortfolio(p,quotes),quotes,news,
    memory:recalled.ok?recalled.value.map((n,i)=>({id:`memory_${i}`,text:n.text,createdAt:asOf})):[],
    degraded:recalled.ok?[]:["memory"]};
}
