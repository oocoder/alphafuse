import type { SearchHit, ShockCategory } from "../types.ts";
import {
  canonicalUrl,
  isFresh,
  mentions,
  normalizeText,
  retrievedText,
} from "./citation.ts";

export const BASE_SEVERITY: Readonly<Record<ShockCategory, number>> = Object
  .freeze({
    scandal: 0.9,
    guidance_cut: 0.7,
    regulatory: 0.6,
    downgrade: 0.5,
    other_negative: 0.3,
    none: 0,
  });
const lexicon: readonly [ShockCategory, RegExp][] = [
  [
    "scandal",
    /\b(fraud|scandal|embezzlement|accounting irregularit(?:y|ies))\b/i,
  ],
  [
    "guidance_cut",
    /\b(guidance (?:cut|reduction)|(?:cut|cuts|lowered|reduced)\b.{0,40}\b(?:guidance|outlook)|fall short of (?:prior )?guidance)\b/i,
  ],
  [
    "regulatory",
    /\b(regulatory|regulator|antitrust|probe|investigation|sanctions?)\b/i,
  ],
  [
    "downgrade",
    /\b(downgrad(?:e|ed|es)|lowered price targets?|price.target cuts?)\b/i,
  ],
  [
    "other_negative",
    /\b(layoffs?|recall|loss(?:es)?|miss(?:ed|es)?|declin(?:e|ed|es)|weaker|negative)\b/i,
  ],
];

export interface MaterialityResult {
  readonly ticker: string;
  readonly category: ShockCategory;
  readonly base: number;
  readonly publishers: readonly string[];
  readonly publisherCount: number;
  readonly urls: readonly string[];
}

/** Scan complete fresh retrieved hits, never the model's selected quotations. */
export function materiality(
  ticker: string,
  hits: readonly SearchHit[],
  asOf: string | number,
  config: { readonly newsFreshnessHours: number } = { newsFreshnessHours: 72 },
): MaterialityResult {
  let category: ShockCategory = "none";
  const publishers = new Set<string>();
  const urls = new Set<string>();
  for (const hit of hits) {
    const text = retrievedText(hit);
    if (
      !mentions(text, ticker) || !isFresh(hit, asOf, config.newsFreshnessHours)
    ) continue;
    const found = lexicon.find(([, regex]) => regex.test(text))?.[0] ?? "none";
    if (found === "none") continue;
    const publisher = normalizeText(hit.publisher).toLowerCase();
    if (!publisher) throw new Error("Missing evidence publisher");
    urls.add(canonicalUrl(hit.url));
    publishers.add(publisher);
    if (BASE_SEVERITY[found] > BASE_SEVERITY[category]) category = found;
  }
  return {
    ticker,
    category,
    base: BASE_SEVERITY[category],
    publishers: [...publishers].sort(),
    publisherCount: publishers.size,
    urls: [...urls].sort(),
  };
}
