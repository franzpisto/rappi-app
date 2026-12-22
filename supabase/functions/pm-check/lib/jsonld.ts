import { parsePriceNumber, normalizeCurrencyCode } from "./number.ts";
import { CHALLENGE_TITLE_RE } from "./types.ts";
import type { Availability, ParseResult, ParsedOffer, UsedOffer } from "./types.ts";

export function extractTitle(html: string): string {
  const m = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return (m?.[1] ?? "").replace(/\s+/g, " ").trim();
}

// deep: also follows every nested object (BuyAction.object, ItemList items). Used only for shops whose
// product is wrapped that way; the default walks arrays and @graph, as before.
function collectJsonLdNodes(html: string, deep = false): unknown[] {
  const nodes: unknown[] = [];
  const re = /<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  const visit = (v: unknown, depth: number) => {
    if (depth > 8 || v === null || typeof v !== "object") return;
    if (Array.isArray(v)) {
      for (const x of v) visit(x, depth + 1);
      return;
    }
    const o = v as Record<string, unknown>;
    nodes.push(o);
    if (o["@graph"]) visit(o["@graph"], depth + 1);
    if (deep) for (const [k, x] of Object.entries(o)) if (k !== "@graph" && typeof x === "object") visit(x, depth + 1);
  };
  for (const m of html.matchAll(re)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(m[1].trim());
    } catch {
      continue; // malformed block: skip, other blocks may still hold the product
    }
    visit(parsed, 0);
  }
  return nodes;
}

function isType(node: Record<string, unknown>, type: string): boolean {
  const t = node["@type"];
  return Array.isArray(t) ? t.includes(type) : t === type;
}

export function mapSchemaAvailability(value: unknown): Availability {
  if (typeof value !== "string") return "unknown";
  const v = value.toLowerCase();
  if (/outofstock|soldout|discontinued/.test(v)) return "out_of_stock";
  if (/instock|limitedavailability/.test(v)) return "in_stock";
  return "unknown";
}

function nameOf(v: unknown): string | undefined {
  if (typeof v === "string" && v.trim()) return v.trim();
  if (v && typeof v === "object" && typeof (v as any).name === "string") return ((v as any).name as string).trim();
  return undefined;
}

function str(v: unknown): string | undefined {
  if (typeof v === "string" && v.trim()) return v.trim();
  if (typeof v === "number") return String(v);
  return undefined;
}

// A Product is the page's main product only when its identifier equals the tracked external id.
// Related or recommended products carry their own mpn/sku and URL and are rejected.
function isMainProduct(p: Record<string, unknown>, productId: string): boolean {
  return str(p.mpn) === productId || str(p.sku) === productId;
}

// Reads one Offer (never an AggregateOffer's own lowPrice/highPrice). Returns null when unusable.
function readOffer(
  offer: Record<string, unknown>,
  p: Record<string, unknown>,
  title: string,
  opts: { expectedSku?: string },
): ParsedOffer | null {
  if (isType(offer, "AggregateOffer")) return null;
  const price = typeof offer.price === "number" || typeof offer.price === "string" ? parsePriceNumber(offer.price as any) : null;
  const currency = normalizeCurrencyCode(offer.priceCurrency);
  if (price === null || !currency) return null;
  if (opts.expectedSku !== undefined) {
    const sku = str(offer.sku) ?? str(offer.partNumber);
    if (sku !== opts.expectedSku) return null;
  }
  return {
    price,
    currency,
    availability: mapSchemaAvailability(offer.availability),
    seller: nameOf(offer.seller),
    title: str(p.name) ?? (title || undefined),
    gtin: str(p.gtin) ?? str(p.gtin13) ?? str(p.gtin12) ?? str(p.gtin14) ?? str(p.gtin8),
    mpn: str(p.mpn) ?? str(p.sku),
  };
}

// Finds the Offer of the page's main Product in the JSON-LD blocks.
// opts.productId: only a Product whose mpn/sku equals it is considered.
// opts.expectedSku: only an offer whose sku/partNumber equals it is accepted.
export function parseJsonLd(
  html: string,
  opts: { expectedSku?: string; productId?: string; deep?: boolean } = {},
): ParseResult {
  const title = extractTitle(html);
  if (CHALLENGE_TITLE_RE.test(title)) {
    return { ok: false, status: "blocked", reason: "challenge_title", title };
  }
  const nodes = collectJsonLdNodes(html, opts.deep === true);
  const products = (nodes as Record<string, unknown>[]).filter(
    (n) => isType(n, "Product") || (opts.deep === true && isType(n, "ProductGroup")),
  );

  for (const p of products) {
    if (opts.productId !== undefined && !isMainProduct(p, opts.productId)) continue;
    const rawOffers = p.offers;
    const offers = (Array.isArray(rawOffers) ? rawOffers : rawOffers ? [rawOffers] : []) as Record<string, unknown>[];
    // Offers nested inside an AggregateOffer are read one by one; the aggregate itself is never a price.
    const flat: Record<string, unknown>[] = [];
    for (const o of offers) {
      if (!o || typeof o !== "object") continue;
      if (Array.isArray(o.offers)) flat.push(...(o.offers as Record<string, unknown>[]));
      flat.push(o);
    }
    for (const offer of flat) {
      const parsed = readOffer(offer, p, title, opts);
      if (parsed) return { ok: true, offer: parsed };
    }
  }
  return { ok: false, status: "parse_error", reason: "no_jsonld_offer", title };
}

// Meta tags product:price:* (preferred) or og:price:*. Returns null when absent or unreadable.
export function readMetaPrice(html: string): { price: number; currency: string; title?: string } | null {
  const meta = (name: string): string | undefined => {
    const re = new RegExp(`<meta[^>]+(?:property|name)\\s*=\\s*["']${name}["'][^>]*>`, "i");
    const tag = html.match(re)?.[0];
    const content = tag?.match(/content\s*=\s*["']([^"']*)["']/i)?.[1];
    return content?.trim() || undefined;
  };
  for (const prefix of ["product:price", "og:price"]) {
    const price = parsePriceNumber(meta(`${prefix}:amount`) ?? null);
    const currency = normalizeCurrencyCode(meta(`${prefix}:currency`));
    if (price !== null && currency) return { price, currency, title: meta("og:title") };
  }
  return null;
}

// Product-page price: JSON-LD offer plus meta tags as a cross-check.
// Meta and JSON-LD must agree within 1 % (same currency), otherwise the price is refused.
// Without expectedSku, meta alone may stand in for a missing JSON-LD offer. With expectedSku
// (a specific configuration), meta is never used alone because it may describe another configuration.
export function parseProductPage(
  html: string,
  opts: { expectedSku?: string; productId?: string; deep?: boolean } = {},
): ParseResult {
  const jl = parseJsonLd(html, opts);
  if (!jl.ok && jl.status === "blocked") return jl;
  const meta = readMetaPrice(html);
  const title = extractTitle(html) || undefined;

  if (jl.ok && jl.offer.price !== null && meta) {
    const diff = Math.abs(meta.price - jl.offer.price) / jl.offer.price;
    if (meta.currency !== jl.offer.currency || diff > 0.01) {
      return { ok: false, status: "parse_error", reason: "price_mismatch", title: jl.offer.title };
    }
    return { ok: true, offer: { ...jl.offer, price: meta.price } };
  }
  if (jl.ok) return jl;
  if (meta && opts.expectedSku === undefined) {
    return {
      ok: true,
      offer: { price: meta.price, currency: meta.currency, availability: "unknown", title: meta.title ?? title },
    };
  }
  return jl;
}
