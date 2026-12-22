// Search-by-name rules. Only the parts the web app needs: the Telegram text and keyboards stay in the bot.
// Pure functions, no imports.

export interface SearchCandidate {
  title: string;
  url: string;
  price: number | null;
  currency: "CHF" | "EUR" | null;
  ean_match: boolean; // same GTIN as a candidate on another shop ("stesso codice EAN")
}

// Product name = the query as typed, whitespace collapsed and length capped.
export function cleanProductName(query: string): string {
  return query.replace(/\s+/g, " ").trim().slice(0, 120);
}

// "Ho capito" line: words, chips, models, capacities, years, separated by " · ".
export function understoodLine(attrs: any, query: string): string {
  const words = Array.isArray(attrs?.words) && attrs.words.length > 0
    ? attrs.words.join(" ").replace(/^./, (c: string) => c.toUpperCase())
    : null;
  const parts = [
    words,
    ...(attrs?.chips ?? []),
    ...(attrs?.models ?? []),
    ...(attrs?.capacities ?? []),
    ...(attrs?.years ?? []),
  ].filter((p): p is string => typeof p === "string" && p.length > 0);
  return parts.length > 0 ? parts.join(" · ") : query;
}

// Candidates of one shop, read from a stored pm-resolve result. Anything malformed is dropped,
// so the index a user picks always points at a valid candidate of the same list.
export function candidatesOf(result: any, source: string): SearchCandidate[] {
  const list = Array.isArray(result?.sources?.[source]) ? result.sources[source] : [];
  const out: SearchCandidate[] = [];
  for (const c of list) {
    if (!c || typeof c.title !== "string" || typeof c.url !== "string" || !c.url.startsWith("https://")) continue;
    const price = typeof c.price === "number" && Number.isFinite(c.price) && c.price > 0 ? c.price : null;
    const currency = c.currency === "CHF" || c.currency === "EUR" ? c.currency : null;
    out.push({
      title: c.title.replace(/\s+/g, " ").trim(),
      url: c.url,
      price,
      currency: price === null ? null : currency,
      ean_match: c.ean_match === true,
    });
  }
  return out;
}

// All shops at once: keys come from the shops table (in that order).
export function candidatesBySource(result: any, keys: readonly string[]): Record<string, SearchCandidate[]> {
  return Object.fromEntries(keys.map((k) => [k, candidatesOf(result, k)]));
}

// Notes from pm-resolve: strings only, e.g. "custom_shop_a:blocked". A note with a shop prefix means that shop could not be searched.
export function notesOf(result: any): string[] {
  return Array.isArray(result?.notes) ? result.notes.filter((n: unknown): n is string => typeof n === "string") : [];
}
