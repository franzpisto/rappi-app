// Decision rules for rediscovery (pm-resolve action rediscover). Pure functions, no imports except gtin.
// A candidate is added as a tracker only when it is certain: the same GTIN as a tracker the product already
// has, or an exact variant confirmed on the product page. Anything else becomes a pending proposal.

import { normalizeGtin } from "./gtin.ts";

export interface RediscoverCandidate {
  shop: string; // shops.key, also the tracker source
  url: string;
  title: string;
  price: number | null;
  currency: "CHF" | "EUR" | null;
  gtin: string | null; // canonical 14 digits, when the product page shows one
  pageConfirmed: boolean; // exact variant confirmed on the product page
}

export interface ProductState {
  trackerGtins: Set<string>; // canonical GTINs of the product's trackers
  trackedUrls: Set<string>; // URLs of trackers of any product: a tracked URL is never added twice
  dismissedUrls: Set<string>; // dismissed_urls for this product
  proposalUrls: Set<string>; // proposals for this product in any status (pending, accepted, dismissed)
}

export type Decision =
  | { kind: "skip"; reason: string }
  | { kind: "add"; reason: string }
  | { kind: "propose"; reason: string };

// Canonical GTIN set for a list of raw GTIN values (tracker rows). Invalid values are ignored.
export function gtinSet(raw: unknown[]): Set<string> {
  const out = new Set<string>();
  for (const v of raw) {
    const g = normalizeGtin(v);
    if (g) out.add(g);
  }
  return out;
}

export function decide(c: RediscoverCandidate, s: ProductState): Decision {
  if (s.trackedUrls.has(c.url)) return { kind: "skip", reason: "gia tracciato" };
  if (s.dismissedUrls.has(c.url)) return { kind: "skip", reason: "ignorato in precedenza" };
  if (s.proposalUrls.has(c.url)) return { kind: "skip", reason: "gia proposto" };
  if (c.gtin && s.trackerGtins.has(c.gtin)) return { kind: "add", reason: "stesso GTIN di un tracker del prodotto" };
  if (c.pageConfirmed) return { kind: "add", reason: "variante esatta confermata sulla pagina" };
  return { kind: "propose", reason: "da confermare: variante non verificata con certezza" };
}
