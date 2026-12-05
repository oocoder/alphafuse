export { canonicalJSON as canonicalJson, sha256 } from "../store/audit.ts";
export function canonicalUrl(raw: string): string {
  try { const u = new URL(raw); u.protocol = u.protocol.toLowerCase(); u.hostname = u.hostname.toLowerCase(); if ((u.protocol === "https:" && u.port === "443") || (u.protocol === "http:" && u.port === "80")) u.port = ""; u.hash = ""; for (const k of [...u.searchParams.keys()]) if (k.toLowerCase().startsWith("utm_")) u.searchParams.delete(k); u.pathname = u.pathname.replace(/\/$/, "") || "/"; return u.toString(); } catch { return raw; }
}
export function mentions(text: string, ticker: string): boolean { return new RegExp(`(^|[^A-Z0-9])${ticker.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")}([^A-Z0-9]|$)`,"i").test(text); }
