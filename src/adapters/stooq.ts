/** Live market port — Stooq daily CSV (zero-key; not a sponsor).
 *
 * Wire contract (§13.6; pinned by tests/adapters_test.ts):
 *   GET {base}/q/l/?s={ticker}.us&f=sd2t2ohlcv&h&e=csv  (last quote row)
 *   GET {base}/q/d/l/?s={ticker}.us&d1={start}&d2={date}&i=d  (daily history for
 *   the prior session close — Stooq ships no prevClose in the light quote).
 *
 * Mapping: Close of the light-quote row → Quote.last; prevClose = the close on
 * the history row immediately BEFORE the quote date. When prevClose cannot be
 * determined (empty history, single row) the quote reports prevClose = last
 * (dayReturn 0) with an honest note on quote.note — never a fabricated price.
 *
 * Boundary rules: values pass through HONESTLY — collect.ts rejects NaN/≤0 and
 * |dayReturn| ≥ 0.3 upstream; this adapter never pre-filters (C7: synthetic
 * tickers simply have no live quote and are omitted). asOf carries the CSV date
 * at UTC midnight (daily granularity is what the source provides).
 */
import type {
  MarketPort,
  PortError,
  PortResult,
  Quote,
  QuoteRequest,
} from "../services/ports.ts";

export interface StooqConfig {
  readonly base?: string;                    // default https://stooq.com (override for testing)
  readonly timeoutMs: number;
}

/** Quote with an optional honest note (e.g. why prevClose is unavailable). */
export type MarketQuote = Quote & { readonly note?: string };

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

const DEFAULT_BASE = "https://stooq.com";

function error(kind: PortError["kind"], detail: string): PortResult<never> {
  return { ok: false, error: { service: "market", kind, detail } };
}

/** CSV lines → array of field arrays (quotes-safe split). */
function parseCsv(text: string): readonly (readonly string[])[] {
  return text
    .split(/\r?\n/)
    .map((row) => row.trim())
    .filter((row) => row.length > 0)
    .map((row) => row.split(",").map((field) => field.trim()));
}

function columnOf(header: readonly string[], name: string): number {
  return header.indexOf(name);
}

function yyyymmdd(date: string): string {
  return date.replaceAll("-", "");
}

function historyStart(date: string): string {
  // ~45 calendar days back is ample for one prior session without a fabricated clock.
  const parsed = new Date(`${date}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return yyyymmdd(date);
  parsed.setUTCDate(parsed.getUTCDate() - 45);
  return parsed.toISOString().slice(0, 10).replaceAll("-", "");
}

export function makeStooq(config: StooqConfig, fetchFn: FetchLike = fetch): MarketPort {
  const base = config.base ?? DEFAULT_BASE;
  const get = async (
    path: string,
    o?: { signal?: AbortSignal },
  ): Promise<PortResult<readonly (readonly string[])[]>> => {
    const signal = o?.signal
      ? AbortSignal.any([AbortSignal.timeout(config.timeoutMs), o.signal])
      : AbortSignal.timeout(config.timeoutMs);
    let response: Response;
    try {
      response = await fetchFn(`${base.replace(/\/$/, "")}${path}`, {
        method: "GET",
        signal,
      });
    } catch (e) {
      if (e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError")) {
        return error("timeout", "timeout");
      }
      return error("transport", "network error");
    }
    if (!response.ok) return error("http_status", `status ${response.status}`);
    const text = await response.text(); // CSV is a text format
    if (/no data/i.test(text)) return error("malformed", "no data for ticker");
    const rows = parseCsv(text);
    if (rows.length < 2) return error("malformed", "missing CSV rows");
    return { ok: true, value: rows };
  };

  const quoteFor = async (
    ticker: string,
    o?: { signal?: AbortSignal },
  ): Promise<PortResult<MarketQuote>> => {
    const symbol = `${ticker.toLowerCase()}.us`;
    const light = await get(
      `/q/l/?s=${symbol}&f=sd2t2ohlcv&h&e=csv`,
      o,
    );
    if (!light.ok) return light;
    const header = light.value[0], row = light.value[1];
    const closeColumn = columnOf(header, "Close");
    const dateColumn = columnOf(header, "Date");
    if (closeColumn === -1 || dateColumn === -1) {
      return error("malformed", "unexpected CSV columns");
    }
    const last = Number(row[closeColumn]);
    if (!Number.isFinite(last)) return error("malformed", "unparseable close");
    const date = row[dateColumn];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return error("malformed", "unparseable quote date");

    // Prior session close: from the SAME source's daily history, never invented.
    const history = await get(
      `/q/d/l/?s=${symbol}&d1=${historyStart(date)}&d2=${yyyymmdd(date)}&i=d`,
      o,
    );
    const note = (why: string): MarketQuote =>
      Object.freeze({
        ticker,
        last,
        prevClose: last,
        asOf: `${date}T00:00:00.000Z`,
        note: `prevClose unavailable (${why}); dayReturn 0`,
      });
    if (!history.ok) {
      // The light quote is good; degrade prevClose honestly rather than fail the port.
      return { ok: true, value: note("history unavailable") };
    }
    const hHeader = history.value[0];
    const hDateColumn = columnOf(hHeader, "Date");
    const hCloseColumn = columnOf(hHeader, "Close");
    if (hDateColumn === -1 || hCloseColumn === -1) return { ok: true, value: note("history columns") };
    const sessions = history.value.slice(1);
    const index = sessions.findIndex((r) => r[hDateColumn] === date);
    const prior = index >= 1 ? sessions[index - 1] : index === -1 && sessions.length >= 2
      ? sessions[sessions.length - 2]
      : undefined;
    if (!prior) return { ok: true, value: note("no prior session") };
    const prevClose = Number(prior[hCloseColumn]);
    if (!Number.isFinite(prevClose)) return { ok: true, value: note("unparseable prior close") };
    return {
      ok: true,
      value: Object.freeze({ ticker, last, prevClose, asOf: `${date}T00:00:00.000Z` }),
    };
  };

  return Object.freeze({
    provenance: "live",
    label: "market: stooq",
    async quotes(req: QuoteRequest, o?: { signal?: AbortSignal }): Promise<PortResult<readonly Quote[]>> {
      const quotes: Quote[] = [];
      for (const ticker of req.tickers) {
        const result = await quoteFor(ticker, o);
        if (!result.ok) return result;
        quotes.push(result.value);
      }
      return { ok: true, value: Object.freeze(quotes) };
    },
  });
}
