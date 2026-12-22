// Shared types and helpers for reading shop pages.

export interface Hit {
  id: string; // shop product number, as in the product URL
  title: string;
  url: string; // absolute https
  price: number | null;
  currency: "CHF" | "EUR" | null;
  refurbished: boolean;
}

export interface ShopCandidate {
  title: string;
  url: string;
  external_id: string;
  price: number | null;
  currency: "CHF" | "EUR" | null;
  score: number;
  matched: string[];
  conflicts: string[];
  gtin: string | null; // canonical 14 digits, from the product page
  ean_match: boolean; // same GTIN as a candidate on another shop
  via: "name" | "ean";
}

export interface ShopDiag {
  cards_parsed: number;
  accepted: number;
  page_checks: number;
  page_gtin: number; // product pages that gave a GTIN
  rejected_total: number;
  rejected: { id: string; title: string; reason: string; conflicts: string[] }[];
  ean_search: { query: string; hits: number; verified: number } | null;
}

// ---- JSON-LD and HTML readers ----

export function jsonldNodes(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const visit = (v: unknown, depth: number) => {
    if (depth > 10 || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const x of v) visit(x, depth + 1);
      return;
    }
    const o = v as Record<string, unknown>;
    out.push(o);
    for (const x of Object.values(o)) if (x && typeof x === "object") visit(x, depth + 1);
  };
  for (const m of html.matchAll(/<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    try {
      visit(JSON.parse(m[1].trim()), 0);
    } catch {
      // malformed block: skip
    }
  }
  return out;
}

// Requests say plainly who is asking.
export const REQUEST_HEADERS: Record<string, string> = {
  "User-Agent": "rappi/1.0 (personal price tracker)",
  "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "it-IT,it;q=0.9,de-CH;q=0.8,en;q=0.7",
};
