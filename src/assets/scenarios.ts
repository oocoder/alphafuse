/**
 * The bundled scenario set for the serverless/edge lane: the same 18 fixture
 * files, imported so `deno bundle` inlines them (no fs at runtime). The loader
 * still validates the whole set exactly as it does from disk.
 */
import concentratedPosition from "../scenarios/concentrated-position.json" with { type: "json" };
import exoticTarget from "../scenarios/exotic-target.json" with { type: "json" };
import faultAudit from "../scenarios/fault-audit.json" with { type: "json" };
import faultLlm from "../scenarios/fault-llm.json" with { type: "json" };
import faultMarket from "../scenarios/fault-market.json" with { type: "json" };
import faultSearch from "../scenarios/fault-search.json" with { type: "json" };
import immaterialCalendar from "../scenarios/immaterial-calendar.json" with { type: "json" };
import liveSeed from "../scenarios/live-seed.json" with { type: "json" };
import promptInjection from "../scenarios/prompt-injection.json" with { type: "json" };
import quietDay from "../scenarios/quiet-day.json" with { type: "json" };
import singleSourceSmall from "../scenarios/single-source-small.json" with { type: "json" };
import smallPosition from "../scenarios/small-position.json" with { type: "json" };
import staleEvidence from "../scenarios/stale-evidence.json" with { type: "json" };
import unverifiedRumorEditedQuote from "../scenarios/unverified-rumor-edited-quote.json" with { type: "json" };
import unverifiedRumorUrl from "../scenarios/unverified-rumor-url.json" with { type: "json" };
import unverifiedRumorWrongTicker from "../scenarios/unverified-rumor-wrong-ticker.json" with { type: "json" };
import unverifiedRumorZeroClaims from "../scenarios/unverified-rumor-zero-claims.json" with { type: "json" };
import verifiedShock from "../scenarios/verified-shock.json" with { type: "json" };

export const BUNDLED_SCENARIOS: readonly unknown[] = Object.freeze([
  concentratedPosition,
  exoticTarget,
  faultAudit,
  faultLlm,
  faultMarket,
  faultSearch,
  immaterialCalendar,
  liveSeed,
  promptInjection,
  quietDay,
  singleSourceSmall,
  smallPosition,
  staleEvidence,
  unverifiedRumorEditedQuote,
  unverifiedRumorUrl,
  unverifiedRumorWrongTicker,
  unverifiedRumorZeroClaims,
  verifiedShock,
]);
