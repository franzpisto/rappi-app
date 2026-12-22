// Custom shop onboarding (pm-api add_shop / retest_shop): four checks, read-only, nothing stored here.
//   1. home page fetch (blocked stops the run)
//   2. search template: from an example search address, else an HTML search form, else an OpenSearch description
//   3. test search "iphone" with the generic adapter (searchCustomShop): at least 2 named candidates
//   4. one candidate product page: a readable price and currency that match the shop currency
import { parseHTML } from "linkedom";
import { parsePriceNumber } from "./number.ts";
import { REQUEST_HEADERS, jsonldNodes } from "./html.ts";
import { isProductNode, searchCustomShop } from "./generic.ts";

export const SHOP_STATUSES = ["funziona", "bloccato", "nessun risultato leggibile"] as const;
export type ShopStatus = (typeof SHOP_STATUSES)[number];

export interface OnboardStep {
  step: 1 | 2 | 3 | 4;
  name: string;
  status: "ok" | "fail" | "skipped";
  message: string;
}

export interface OnboardCandidate {
  title: string;
  url: string;
  price: number | null;
  currency: string | null;
}

export interface OnboardResult {
  ok: boolean;
  enabled: boolean;
  status: ShopStatus;
  search_url_template: string | null;
  notes: string;
  steps: OnboardStep[];
  candidates: OnboardCandidate[];
}

const HOME_TIMEOUT_MS = 10_000;
const OPENSEARCH_TIMEOUT_MS = 8_000;
const PRODUCT_TIMEOUT_MS = 10_000;
const TEST_QUERY = "iphone";
const BLOCK_NOTE = "Il sito blocca le richieste automatiche";
const CHALLENGE_TITLE_RE = /<title[^>]*>\s*(Just a moment|Attention Required|Access denied|Robot Check)/i;
const SEARCHY_NAME_RE = /search|suche|ricerca|query|keyword/i;
const EXACT_SEARCH_NAME_RE = /^(q|s|k|term|terms|text|searchterm|search_query)$/i;

type Fetched = { kind: "ok"; html: string; url: string } | { kind: "blocked" } | { kind: "error"; code: string };

// One GET with browser headers. Blocked pages (403/429/503, challenge titles) are told apart from failures.
async function getPage(url: string, timeoutMs: number): Promise<Fetched> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { headers: REQUEST_HEADERS, redirect: "follow", signal: ctrl.signal });
    const html = await res.text();
    if ([403, 429, 503].includes(res.status) || res.headers.get("cf-mitigated") === "challenge" || CHALLENGE_TITLE_RE.test(html)) {
      return { kind: "blocked" };
    }
    if (res.status < 200 || res.status > 299) return { kind: "error", code: `http_${res.status}` };
    return { kind: "ok", html, url: res.url || url };
  } catch {
    return { kind: "error", code: ctrl.signal.aborted ? "timeout" : "fetch_error" };
  } finally {
    clearTimeout(timer);
  }
}

const enc = (s: string) => encodeURIComponent(s);

function decodeParam(raw: string): string {
  try {
    return decodeURIComponent(raw.replace(/\+/g, " "));
  } catch {
    return raw;
  }
}

// Template from an example search address: the query parameter holding "iphone" becomes {q}.
export function templateFromExample(example: string, host: string, query = TEST_QUERY): { template: string } | { error: string } {
  let u: URL;
  try {
    u = new URL(example);
  } catch {
    return { error: "L'indirizzo d'esempio non è un indirizzo valido." };
  }
  if (u.protocol !== "https:") return { error: "L'indirizzo d'esempio deve iniziare con https." };
  const h = u.hostname.toLowerCase().replace(/^www\./, "");
  if (h !== host && !h.endsWith("." + host)) return { error: "L'indirizzo d'esempio è di un altro sito." };

  const parts = u.search.replace(/^\?/, "").split("&").filter(Boolean);
  const hits = parts
    .map((seg, i) => {
      const eq = seg.indexOf("=");
      return { i, key: eq < 0 ? seg : seg.slice(0, eq), value: eq < 0 ? "" : decodeParam(seg.slice(eq + 1)) };
    })
    .filter((p) => p.value.trim().toLowerCase() === query);
  if (hits.length !== 1) {
    return { error: `Nell'indirizzo d'esempio non trovo «${query}» come valore di un solo parametro di ricerca.` };
  }
  const hit = hits[0];
  const replaced = parts.map((seg, i) => (i === hit.i ? `${hit.key}={q}` : seg));
  return { template: `${u.origin}${u.pathname}?${replaced.join("&")}` };
}

const SEARCH_PATH_RE = /search|suche|cerca|recherche/i;
const SEARCH_PARAM_ORDER = ["query", "q", "s", "search", "term", "keyword", "k"];

// Template from the site's own search links (href="/search?query=…"): the parameter name comes from the link.
export function searchLinkTemplate(html: string, baseUrl: string): string | null {
  const base = new URL(baseUrl);
  const found: URL[] = [];
  for (const m of html.matchAll(/href\s*=\s*"([^"]*\/(?:search|suche|cerca|recherche)[/?][^"]*)"/gi)) {
    try {
      const u = new URL(m[1].replace(/&amp;/g, "&"), baseUrl);
      if (u.protocol === "https:" && u.hostname === base.hostname) found.push(u);
    } catch {
      // unparsable link: skip
    }
  }
  for (const key of SEARCH_PARAM_ORDER) {
    const hit = found.find((u) => u.searchParams.has(key));
    if (hit) return `${hit.origin}${hit.pathname}?${enc(key)}={q}`;
  }
  return null;
}

// Template from the first GET search form with a text input (form action, hidden inputs, the text input as {q}).
// A form that posts to the site root takes its address from the site's own search links, when there are any.
export function findFormTemplate(html: string, baseUrl: string): string | null {
  const { document } = parseHTML(html) as any;
  const linkTemplate = searchLinkTemplate(html, baseUrl);
  let best: { score: number; template: string } | null = null;
  for (const form of Array.from(document.querySelectorAll("form")) as any[]) {
    if ((form.getAttribute("method") ?? "get").toLowerCase() === "post") continue;
    const inputs = Array.from(form.querySelectorAll("input")) as any[];
    const textInputs = inputs.filter((inp) => {
      const type = (inp.getAttribute("type") ?? "text").toLowerCase();
      const name = inp.getAttribute("name") ?? "";
      return name && ["text", "search", ""].includes(type);
    });
    const chosen = textInputs.find((inp) => (inp.getAttribute("type") ?? "").toLowerCase() === "search")
      ?? textInputs.find((inp) => EXACT_SEARCH_NAME_RE.test(inp.getAttribute("name")))
      ?? textInputs.find((inp) => SEARCHY_NAME_RE.test(inp.getAttribute("name")));
    if (!chosen) continue;

    const action = (form.getAttribute("action") ?? "").replace(/&amp;/g, "&").trim();
    let target: URL;
    try {
      target = action ? new URL(action, baseUrl) : new URL(baseUrl);
    } catch {
      continue;
    }
    if (target.protocol !== "https:") continue;

    const score = ((chosen.getAttribute("type") ?? "").toLowerCase() === "search" ? 2 : 0)
      + ((form.getAttribute("role") ?? "").toLowerCase() === "search" ? 2 : 0)
      + (EXACT_SEARCH_NAME_RE.test(chosen.getAttribute("name")) ? 1 : 0)
      + (SEARCH_PATH_RE.test(target.pathname) ? 3 : 0);

    const atRoot = target.pathname === "/" || target.pathname === "";
    if (atRoot && linkTemplate) {
      if (!best || score > best.score) best = { score, template: linkTemplate };
      continue;
    }
    const parts: string[] = [];
    for (const inp of inputs) {
      const name = inp.getAttribute("name");
      if (!name) continue;
      if (inp === chosen) parts.push(`${enc(name)}={q}`);
      else if ((inp.getAttribute("type") ?? "").toLowerCase() === "hidden") {
        parts.push(`${enc(name)}=${enc(inp.getAttribute("value") ?? "")}`);
      }
    }
    const existing = action && target.search ? [target.search.slice(1)] : [];
    const template = `${target.origin}${target.pathname}?${[...existing, ...parts].join("&")}`;
    if (!best || score > best.score) best = { score, template };
  }
  return best?.template ?? linkTemplate;
}

// Template from an OpenSearch description (text/html Url with {searchTerms}). Other optional placeholders are dropped.
export function templateFromOpenSearch(xml: string, base: string): string | null {
  for (const m of xml.matchAll(/<Url\b([^>]*)>/gi)) {
    const attrs = m[1];
    const type = /\btype\s*=\s*"([^"]*)"/i.exec(attrs)?.[1] ?? "";
    if (!/text\/html/i.test(type)) continue;
    const raw = /\btemplate\s*=\s*"([^"]*)"/i.exec(attrs)?.[1];
    if (!raw || !/\{searchTerms\??\}/.test(raw)) continue;
    let s = raw.replace(/&amp;/g, "&").replace(/\{searchTerms\??\}/g, "{q}").replace(/\{[A-Za-z:]+\?\}/g, "");
    s = s.replace(/&+$/, "");
    if (/\{[^}]*\}/.test(s.replace("{q}", ""))) continue; // a required placeholder we cannot fill
    try {
      const url = new URL(s.replace("{q}", "QPLACEHOLDER"), base);
      if (url.protocol !== "https:") continue;
      return url.href.replace("QPLACEHOLDER", "{q}");
    } catch {
      continue;
    }
  }
  return null;
}

// Price and currency of a product page: JSON-LD offer, then product meta tags, then microdata.
export function readPrice(html: string): { price: number | null; currency: string | null } {
  let price: number | null = null;
  let currency: string | null = null;
  for (const n of jsonldNodes(html)) {
    if (!isProductNode(n)) continue;
    const offers = (Array.isArray(n.offers) ? n.offers[0] : n.offers) as Record<string, unknown> | undefined;
    if (!offers || typeof offers !== "object") continue;
    const raw = offers.price ?? offers.lowPrice;
    if (price === null && (typeof raw === "number" || typeof raw === "string")) price = parsePriceNumber(raw as any);
    if (currency === null && typeof offers.priceCurrency === "string") currency = offers.priceCurrency;
  }
  const { document } = parseHTML(html) as any;
  const meta = (sel: string) => document.querySelector(sel)?.getAttribute("content")?.trim() || null;
  price ??= parsePriceNumber(meta('meta[property="product:price:amount"], meta[property="og:price:amount"]') ?? "");
  currency ??= meta('meta[property="product:price:currency"], meta[property="og:price:currency"]');
  if (price === null) {
    const el = document.querySelector('[itemprop="price"]');
    const v = el ? (el.getAttribute("content") ?? el.textContent ?? "") : "";
    price = parsePriceNumber(v.trim());
  }
  if (currency === null) {
    const el = document.querySelector('[itemprop="priceCurrency"]');
    currency = el ? (el.getAttribute("content") ?? el.textContent ?? "").trim() || null : null;
  }
  const code = currency ? currency.trim().toUpperCase() : null;
  return { price, currency: code && /^[A-Z]{3}$/.test(code) ? code : null };
}

function failureReason(code: string): string {
  if (code === "timeout") return "non risponde in tempo";
  if (code === "fetch_error") return "non è raggiungibile";
  const m = /^http_(\d+)$/.exec(code);
  return m ? `risponde con errore ${m[1]}` : "non si apre";
}

function nextStep(step: 1 | 2 | 3 | 4, name: string, status: "ok" | "fail", message: string): OnboardStep {
  return { step, name, status, message };
}

export interface OnboardInput {
  url: string; // https://host/ (the shop address)
  example_search_url?: string | null;
  currency: "CHF" | "EUR";
}

export async function onboardShop(input: OnboardInput): Promise<OnboardResult> {
  const origin = new URL(input.url);
  const host = origin.hostname.toLowerCase().replace(/^www\./, "");
  const steps: OnboardStep[] = [];
  const candidates: OnboardCandidate[] = [];
  let template: string | null = null;
  let status: ShopStatus = "nessun risultato leggibile";
  let failedAt: OnboardStep | null = null;

  // Step 1: home page. A failed direct fetch on the bare host is retried once on www.
  let home = await getPage(new URL("/", origin).href, HOME_TIMEOUT_MS);
  if (home.kind === "error" && !origin.hostname.toLowerCase().startsWith("www.")) {
    const alt = await getPage(`https://www.${host}/`, HOME_TIMEOUT_MS);
    if (alt.kind !== "error") home = alt;
  }
  if (home.kind === "blocked") {
    failedAt = nextStep(1, "Home page", "fail", BLOCK_NOTE);
    status = "bloccato";
  } else if (home.kind === "error") {
    failedAt = nextStep(1, "Home page", "fail", `La home page ${failureReason(home.code)}.`);
  }
  steps.push(failedAt ?? nextStep(1, "Home page", "ok", "Home page raggiungibile."));

  // Step 2: search template.
  if (!failedAt && home.kind === "ok") {
    let exampleError: string | null = null;
    if (input.example_search_url) {
      const r = templateFromExample(input.example_search_url, host);
      if ("template" in r) {
        template = r.template;
        steps.push(nextStep(2, "Ricerca", "ok", "Ricerca ricavata dall'indirizzo d'esempio."));
      } else exampleError = r.error;
    }
    if (!template) {
      template = findFormTemplate(home.html, home.url);
      if (template) steps.push(nextStep(2, "Ricerca", "ok", "Ricerca trovata nel modulo di ricerca della home page."));
    }
    if (!template) {
      const link = /<link\b[^>]*rel\s*=\s*["']search["'][^>]*>/i.exec(home.html)?.[0] ?? "";
      const href = /\bhref\s*=\s*"([^"]*)"/i.exec(link)?.[1]?.replace(/&amp;/g, "&");
      if (href && /opensearch/i.test(link)) {
        const xml = await getPage(new URL(href, home.url).href, OPENSEARCH_TIMEOUT_MS);
        if (xml.kind === "ok") template = templateFromOpenSearch(xml.html, home.url);
      }
      if (template) steps.push(nextStep(2, "Ricerca", "ok", "Ricerca trovata nella descrizione OpenSearch del sito."));
    }
    if (!template) {
      const hint = "Incolla in «Indirizzo di una ricerca d'esempio» la pagina dei risultati di una ricerca di iphone sul sito.";
      failedAt = nextStep(2, "Ricerca", "fail", [exampleError, "Non trovo una ricerca sulla home page.", hint]
        .filter(Boolean).join(" "));
    } else failedAt = null;
    if (failedAt) steps.push(failedAt);
  }

  // Step 3: test search through the same adapter the price search uses.
  if (!failedAt && template) {
    const notes: string[] = [];
    const res = await searchCustomShop({ key: "onboard", currency: input.currency, template }, TEST_QUERY, notes);
    candidates.push(...res.cands.map((c) => ({ title: c.title, url: c.url, price: c.price, currency: c.currency })));
    const blocked = notes.some((n) => n.includes("blocked"));
    if (res.cands.length >= 2) {
      steps.push(nextStep(3, "Ricerca di prova", "ok", `Ricerca di «${TEST_QUERY}»: ${res.cands.length} prodotti riconosciuti.`));
    } else {
      failedAt = blocked
        ? nextStep(3, "Ricerca di prova", "fail", `La ricerca di «${TEST_QUERY}» è bloccata dal sito.`)
        : nextStep(3, "Ricerca di prova", "fail",
          `La ricerca di «${TEST_QUERY}» non dà almeno 2 prodotti riconoscibili (trovati ${res.cands.length}).`);
      if (blocked) status = "bloccato";
      steps.push(failedAt);
    }
  }

  // Step 4: one candidate product page with a readable price in the shop currency.
  if (!failedAt && candidates.length > 0) {
    const first = candidates[0];
    const page = await getPage(first.url, PRODUCT_TIMEOUT_MS);
    if (page.kind === "blocked") {
      failedAt = nextStep(4, "Pagina prodotto", "fail", "La pagina del prodotto è bloccata dal sito.");
      status = "bloccato";
    } else if (page.kind === "error") {
      failedAt = nextStep(4, "Pagina prodotto", "fail", `La pagina del prodotto ${failureReason(page.code)}.`);
    } else {
      const { price, currency } = readPrice(page.html);
      if (price === null || price <= 0) {
        failedAt = nextStep(4, "Pagina prodotto", "fail", "Nella pagina del prodotto non trovo un prezzo leggibile.");
      } else if (currency === null) {
        failedAt = nextStep(4, "Pagina prodotto", "fail", "Il prezzo non indica la valuta.");
      } else if (currency !== input.currency) {
        failedAt = nextStep(4, "Pagina prodotto", "fail",
          `Il prezzo è in ${currency}, ma il negozio è impostato in ${input.currency}.`);
      } else {
        first.price = price;
        first.currency = currency;
        steps.push(nextStep(4, "Pagina prodotto", "ok", `Prezzo letto: ${price} ${currency}.`));
      }
    }
    if (failedAt) steps.push(failedAt);
  }

  // Remaining steps after a failure are reported as not run.
  for (const n of [1, 2, 3, 4] as const) {
    if (!steps.some((s) => s.step === n)) {
      steps.push({ step: n, name: ["Home page", "Ricerca", "Ricerca di prova", "Pagina prodotto"][n - 1], status: "skipped", message: "Non eseguito: un passo precedente non è riuscito." });
    }
  }
  steps.sort((a, b) => a.step - b.step);

  const ok = !failedAt && steps.every((s) => s.status === "ok");
  if (ok) status = "funziona";
  const notes = ok
    ? "Verificato: ricerca e prezzi leggibili."
    : failedAt?.message === BLOCK_NOTE && failedAt.step === 1
      ? BLOCK_NOTE
      : `Verifica non superata al passo ${failedAt?.step ?? "?"} (${failedAt?.name ?? ""}): ${failedAt?.message ?? ""}`;

  return {
    ok,
    enabled: ok,
    status,
    search_url_template: template,
    notes,
    steps,
    candidates,
  };
}
