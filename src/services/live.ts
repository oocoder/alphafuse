import type { Config } from "../config.ts";
import type { ServiceSet, Clock, ServiceName } from "./ports.ts";
export class SystemClock implements Clock { now():number{return Date.now();} }
export function makeLiveSet(config:Config):ServiceSet { const live=Object.entries(config.serviceFlags).filter(([,v])=>v==="live").map(([k])=>k); if(live.length)throw new Error("no live adapter implemented; set twin"); throw new Error("LIVE_LANE_UNAVAILABLE: the API lane never runs on twins"); }
