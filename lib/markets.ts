// Target-market / language taxonomy for the CRM.
//
// - `target_market` is the go-to-market bucket the lead belongs to: 'fr' for
//   France-first campaigns, 'us' for the Anglophone tier-1 bucket (US/CA/GB/AU),
//   and 'row' for everything else that we don't segment individually yet.
// - `language` is the outreach language used when contacting the lead.
//
// These two fields intentionally live on the lead record (not derived from
// country at query-time) so a human can override them — e.g. a FR-based creator
// producing English content should be moved to target_market='us' manually.

export type TargetMarket = 'fr' | 'us' | 'row';
export type Language = 'fr' | 'en' | 'es';

export const TARGET_MARKETS: TargetMarket[] = ['fr', 'us', 'row'];
export const LANGUAGES: Language[] = ['fr', 'en', 'es'];

export const MARKET_LABELS: Record<TargetMarket, string> = {
  fr: 'France',
  us: 'United States',
  row: 'Rest of World',
};

export const LANGUAGE_LABELS: Record<Language, string> = {
  fr: 'Français',
  en: 'English',
  es: 'Español',
};

// Mapping YouTube `country` ISO code -> default target_market.
// Tier-1 English-speaking countries are bucketed with the US so we can target
// them with the same English copy.
// NOTE: when new countries are added to the US bucket, the change applies to
// future-scraped leads only. Existing leads are not re-classified automatically
// (would require a separate migration) — see scripts/audit-market-isolation.ts
// for the drift report between stored target_market and this function.
const US_BUCKET: ReadonlySet<string> = new Set([
  'US',
  'CA',
  'GB',
  'AU',
  'IE',
  'NZ',
]);

export function inferMarketFromCountry(
  country: string | null | undefined,
): TargetMarket {
  if (!country) return 'row';
  const c = country.toUpperCase();
  if (c === 'FR') return 'fr';
  if (US_BUCKET.has(c)) return 'us';
  return 'row';
}

export function inferLanguageFromMarket(market: TargetMarket): Language {
  if (market === 'fr') return 'fr';
  return 'en';
}
