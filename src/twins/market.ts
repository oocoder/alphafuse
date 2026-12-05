import type { MarketPort, QuoteRequest, Quote, PortResult } from "../services/ports.ts";
import type { Scenario } from "../lab/scenario.ts";
export function makeMarketTwin(s:Scenario):MarketPort{return Object.freeze({provenance:"twin",label:"market: twin",async quotes(req:QuoteRequest):Promise<PortResult<readonly Quote[]>>{const out:Quote[]=[];for(const ticker of req.tickers){const p=(s.quotes[ticker]??[]).filter(x=>x.at<=req.asOf).sort((a,b)=>a.at.localeCompare(b.at)).at(-1);if(p)out.push({ticker,last:p.last,prevClose:p.prevClose,asOf:p.at});}return {ok:true,value:Object.freeze(out)};}})}
