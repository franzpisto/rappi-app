// Custom shops (added on the Negozi page): search_url_template with {q}.
// Candidates come from the search page's JSON-LD (Product, e.g. an ItemList) or, when it has none, from
// same-host product links that print a price. Strict variant match; a hit counts only
// when its product page names the same variant (and gives its price, when the page shows one). Read-only.
import { parseHTML } from "linkedom";
import { matchTitle } from "./attributes.ts";
import { parsePriceNumber } from "./number.ts";
import { normalizeGtin } from "./gtin.ts";
import { REQUEST_HEADERS, jsonldNodes, type Hit, type ShopCandidate, type ShopDiag } from "./html.ts";

const SEARCH_TIMEOUT_MS = 12_000;
const PAGE_TIMEOUT_MS = 10_000;
const MAX_PER_SHOP = 3;
const MAX_PAGE_CHECKS = 3;
const MAX_DIAG = 5;
const MAX_LINKS = 60;

export interface CustomShop {
  key: string;
  currency: "CHF" | "EUR";
  template: string; // https URL with {q}
}

// Price printed in link text: "CHF 715.00", "Fr. 715.–", "715,00 €", "715 EUR".
const PRICE_RE = /(CHF|Fr\.|€|EUR)\s*([\d'’.,]+)|([\d'’.,]+)\s*(CHF|€|EUR)/;

function absolute(href: string, base: string): string | null {
  try {
    const u = new URL(href.replace(/&amp;/g, "&"), base);
    return u.protocol === "https:" || u.protocol === "http:" ? u.href : null;
  } catch {
    return null;
  }
}

// schema.org Product, written either as "Product" or as the full URL form "http://schema.org/Product".
const PRODUCT_TYPE_RE = /(^|[/#])Product$/;
export const isProductNode = (n: Record<string, unknown>) => {
  const t = n["@type"];
  return (Array.isArray(t) ? t : [t]).some((x) => typeof x === "string" && PRODUCT_TYPE_RE.test(x));
};

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();
const CHROME_TAGS = new Set(["NAV", "HEADER", "FOOTER"]);
// Anchors inside site chrome (navigation, header, footer) are never product cards.
function inChrome(el: any): boolean {
  for (let e = el; e && e.tagName; e = e.parentNode) {
    if (CHROME_TAGS.has(String(e.tagName).toUpperCase()) || e.getAttribute?.("role") === "navigation") return true;
  }
  return false;
}
// Category, cart, login and similar pages are not products.
const NON_PRODUCT_SEG_RE = /\/(search|suche|cerca|recherche|cart|warenkorb|carrello|panier|login|account|konto|kontakt|impressum|agb|datenschutz)(\/|$)/i;
function productLike(url: string): boolean {
  const u = new URL(url);
  return u.pathname.length >= 2 && !NON_PRODUCT_SEG_RE.test(u.pathname);
}
const CARD_NAME_RE = /(^|[\s_-])(name|title)([\s_-]|$)|product-name|product-title/i;
const beforePrice = (t: string) => {
  const m = PRICE_RE.exec(t);
  return m && m.index !== undefined ? t.slice(0, m.index).trim() : t;
};

// Title of a product card: heading, then a name/title element, then the image alt, then the link text before its price.
function cardTitle(card: any, anchorText: string): string {
  const pieces: string[] = [];
  for (const h of Array.from(card.querySelectorAll("h1, h2, h3, h4")) as any[]) pieces.push(clean(h.textContent));
  for (const el of Array.from(card.querySelectorAll("[class]")) as any[]) {
    if (CARD_NAME_RE.test(el.getAttribute("class") ?? "")) pieces.push(clean(el.textContent));
  }
  const img = card.querySelector("img[alt]");
  if (img) pieces.push(clean(img.getAttribute("alt")));
  pieces.push(beforePrice(anchorText));
  for (const p of pieces) {
    if (p.length >= 10 && !PRICE_RE.test(p) && !/^[\d\s.,'’]+$/.test(p)) return p;
  }
  return "";
}

// Candidate links of a search page. JSON-LD Product entries first; product cards only when there are none.
export function genericHits(html: string, base: string, currency: "CHF" | "EUR"): Hit[] {
  const out: Hit[] = [];
  const seen = new Set<string>();
  const add = (url: string, title: string, price: number | null) => {
    const id = new URL(url).pathname;
    if (id.length < 2 || seen.has(id) || title.length < 4) return;
    seen.add(id);
    out.push({
      id,
      title: title.slice(0, 200),
      url,
      price,
      currency: price !== null ? currency : null,
      refurbished: /refurb|generalüberholt|gebraucht|occasion/i.test(title),
    });
  };

  for (const n of jsonldNodes(html)) {
    if (!isProductNode(n)) continue;
    const url = typeof n.url === "string" ? absolute(n.url, base) : null;
    const title = typeof n.name === "string" ? n.name.replace(/\s+/g, " ").trim() : "";
    if (!url || !title) continue;
    const offer = (Array.isArray(n.offers) ? n.offers[0] : n.offers) as Record<string, unknown> | undefined;
    const price = offer && (typeof offer.price === "number" || typeof offer.price === "string")
      ? parsePriceNumber(offer.price as any)
      : null;
    add(url, title, price);
  }
  if (out.length > 0) return out;

  // Product cards: for each same-host product link, the nearest ancestor that prints a price and holds no other product link.
  const host = new URL(base).hostname.replace(/^www\./, "");
  const { document } = parseHTML(html) as any;
  const seenUrls = new Set<string>();
  let examined = 0;
  for (const a of Array.from(document.querySelectorAll("a[href]")) as any[]) {
    if (out.length >= MAX_LINKS || examined >= MAX_LINKS * 6) break;
    const url = absolute(a.getAttribute("href") ?? "", base);
    if (!url || seenUrls.has(url)) continue;
    const h = new URL(url).hostname.replace(/^www\./, "");
    if (h !== host && !h.endsWith("." + host)) continue;
    if (!productLike(url) || inChrome(a)) continue;
    seenUrls.add(url);
    examined++;

    let card: any = null;
    let price: number | null = null;
    let node: any = a;
    for (let depth = 0; node && node.tagName && depth < 7; depth++, node = node.parentNode) {
      const text = clean(node.textContent);
      if (text.length > 1500) break;
      const linked = new Set<string>();
      for (const x of Array.from(node.querySelectorAll("a[href]")) as any[]) {
        const u = absolute(x.getAttribute("href") ?? "", base);
        if (u && productLike(u)) linked.add(u);
      }
      if (linked.size > 1) break;
      const pm = PRICE_RE.exec(text);
      if (pm && pm.index !== undefined) {
        const p = parsePriceNumber(pm[2] ?? pm[3]);
        if (p !== null && p > 0) {
          card = node;
          price = p;
          break;
        }
      }
    }
    if (!card || price === null) continue;
    const title = cardTitle(card, clean(a.textContent));
    if (title.length < 10) continue;
    add(url, title, price);
  }
  return out;
}

// Name, GTIN and price of a product page: JSON-LD Product first, then the Open Graph and product meta tags.
export function genericPage(html: string): { name: string | null; gtin: string | null; price: number | null } {
  let name: string | null = null;
  let gtin: string | null = null;
  let price: number | null = null;
  for (const n of jsonldNodes(html)) {
    if (!isProductNode(n)) continue;
    if (!name && typeof n.name === "string") name = n.name.replace(/\s+/g, " ").trim() || null;
    gtin ??= normalizeGtin(n.gtin13 ?? n.gtin12 ?? n.gtin14 ?? n.gtin8 ?? n.gtin);
    const offer = (Array.isArray(n.offers) ? n.offers[0] : n.offers) as Record<string, unknown> | undefined;
    if (price === null && offer && (typeof offer.price === "number" || typeof offer.price === "string")) {
      price = parsePriceNumber(offer.price as any);
    }
  }
  const { document } = parseHTML(html) as any;
  const meta = (sel: string) => document.querySelector(sel)?.getAttribute("content")?.trim() || null;
  name ??= meta('meta[property="og:title"]');
  if (price === null) {
    const p = meta('meta[property="product:price:amount"]');
    price = p ? parsePriceNumber(p) : null;
  }
  return { name, gtin, price };
}

// One GET, path A. Blocked pages and failures become note codes prefixed by the shop key; null on failure.
async function fetchPlain(url: string, timeoutMs: number, key: string, notes: string[], tag: string): Promise<string | null> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: REQUEST_HEADERS, redirect: "follow", signal: ctrl.signal });
    const html = await res.text();
    if ([403, 429, 503].includes(res.status) || /<title[^>]*>\s*(Just a moment|Attention Required|Access denied)/i.test(html)) {
      notes.push(`${key}:${tag}blocked`);
      return null;
    }
    if (res.status < 200 || res.status > 299) {
      notes.push(`${key}:${tag}http_${res.status}`);
      return null;
    }
    return html;
  } catch {
    notes.push(`${key}:${tag}${ctrl.signal.aborted ? "timeout" : "fetch_error"}`);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

// Name search on one custom shop. Each hit that passes the title match is opened; its page must name the
// same variant (and carries the price and GTIN, when present).
export async function searchCustomShop(shop: CustomShop, query: string, notes: string[]): Promise<{
  cands: ShopCandidate[];
  diag: ShopDiag;
}> {
  const diag: ShopDiag = { cards_parsed: 0, accepted: 0, page_checks: 0, page_gtin: 0, rejected_total: 0, rejected: [], ean_search: null };
  const reject = (hit: Hit, reason: string, conflicts: string[]) => {
    diag.rejected_total++;
    if (diag.rejected.length < MAX_DIAG) diag.rejected.push({ id: hit.id, title: hit.title, reason, conflicts });
  };
  if (!shop.template.includes("{q}")) {
    notes.push(`${shop.key}:bad_template`);
    return { cands: [], diag };
  }
  const searchUrl = shop.template.replace("{q}", encodeURIComponent(query));
  const html = await fetchPlain(searchUrl, SEARCH_TIMEOUT_MS, shop.key, notes, "");
  if (html === null) return { cands: [], diag };

  const hits = genericHits(html, new URL(searchUrl).origin + "/", shop.currency);
  diag.cards_parsed = hits.length;
  const toVerify: { hit: Hit; score: number; matched: string[] }[] = [];
  for (const hit of hits) {
    if (hit.refurbished) {
      reject(hit, "refurbished", []);
      continue;
    }
    const m = matchTitle(query, hit.title);
    if (m.accepted) toVerify.push({ hit, score: m.score, matched: m.matched });
    else reject(hit, m.rejected ?? "rejected", m.conflicts.slice(0, 4));
  }
  const checks = toVerify.slice(0, MAX_PAGE_CHECKS);
  for (const c of toVerify.slice(MAX_PAGE_CHECKS)) reject(c.hit, "page_check_limit", []);
  diag.page_checks = checks.length;

  const pages = await Promise.all(checks.map((c) => fetchPlain(c.hit.url, PAGE_TIMEOUT_MS, shop.key, notes, "page_")));
  const cands: ShopCandidate[] = [];
  checks.forEach((c, i) => {
    const page = pages[i];
    if (page === null) return reject(c.hit, "page_unavailable", []);
    const info = genericPage(page);
    if (!info.name) return reject(c.hit, "page_no_name", []);
    const pm = matchTitle(query, info.name);
    if (!pm.accepted) return reject(c.hit, `page_${pm.rejected ?? "rejected"}`, pm.conflicts.slice(0, 4));
    if (info.gtin) diag.page_gtin++;
    const price = info.price ?? c.hit.price;
    cands.push({
      title: info.name,
      url: c.hit.url,
      external_id: c.hit.id,
      price,
      currency: price !== null ? shop.currency : null,
      score: pm.score,
      matched: pm.matched,
      conflicts: [],
      gtin: info.gtin,
      ean_match: false,
      via: "name",
    });
  });
  diag.accepted = cands.length;
  return { cands: cands.sort((a, b) => b.score - a.score).slice(0, MAX_PER_SHOP), diag };
}
