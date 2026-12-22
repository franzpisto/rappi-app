import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePriceNumber, parseCurrency } from "./number.ts";
import { parseJsonLd, parseProductPage } from "./jsonld.ts";

test("parsePriceNumber handles European, Swiss and plain formats", () => {
  assert.equal(parsePriceNumber("1.709,22"), 1709.22);
  assert.equal(parsePriceNumber("€1.709,22"), 1709.22);
  assert.equal(parsePriceNumber("1’699.00"), 1699);
  assert.equal(parsePriceNumber("1'699.00"), 1699);
  assert.equal(parsePriceNumber("CHF 1’699.00"), 1699);
  assert.equal(parsePriceNumber("1,699.00"), 1699);
  assert.equal(parsePriceNumber("1 699,00"), 1699);
  assert.equal(parsePriceNumber("1.699"), 1699);
  assert.equal(parsePriceNumber("1.699.000"), 1699000);
  assert.equal(parsePriceNumber("1699"), 1699);
  assert.equal(parsePriceNumber("1699.5"), 1699.5);
  assert.equal(parsePriceNumber("19,90 €"), 19.9);
  assert.equal(parsePriceNumber(1099), 1099);
  assert.equal(parsePriceNumber("abc"), null);
  assert.equal(parsePriceNumber(""), null);
  assert.equal(parsePriceNumber(null), null);
  assert.equal(parsePriceNumber(0), null);
  assert.equal(parsePriceNumber("-5"), null);
});

test("parseCurrency reads symbol or code, never guesses", () => {
  assert.equal(parseCurrency("€1.709,22"), "EUR");
  assert.equal(parseCurrency("EUR 10"), "EUR");
  assert.equal(parseCurrency("CHF 1’699.00"), "CHF");
  assert.equal(parseCurrency("Fr. 1699.00"), "CHF");
  assert.equal(parseCurrency("$10"), null);
  assert.equal(parseCurrency("1699"), null);
});

const jsonldPage = (json: string, title = "Apple Mac mini") =>
  `<html><head><title>${title}</title><script type="application/ld+json">${json}</script></head><body></body></html>`;

test("jsonld: Product with Offer in @graph", () => {
  const html = jsonldPage(JSON.stringify({
    "@context": "https://schema.org",
    "@graph": [
      { "@type": "WebSite", name: "x" },
      {
        "@type": ["Product"], name: "Apple Mac mini", gtin13: "0195949123456", mpn: "MHQK4ZD/A",
        offers: { "@type": "Offer", price: "899.00", priceCurrency: "CHF", availability: "https://schema.org/InStock", seller: { name: "Shop A" } },
      },
    ],
  }));
  const r = parseJsonLd(html);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.offer.price, 899);
  assert.equal(r.offer.currency, "CHF");
  assert.equal(r.offer.availability, "in_stock");
  assert.equal(r.offer.gtin, "0195949123456");
  assert.equal(r.offer.mpn, "MHQK4ZD/A");
  assert.equal(r.offer.seller, "Shop A");
});

test("jsonld: array of blocks, AggregateOffer, OutOfStock", () => {
  const html = `<script type="application/ld+json">[{"@type":"BreadcrumbList"}]</script>
  <script type="application/ld+json">{"@type":"Product","name":"P","offers":{"@type":"AggregateOffer","lowPrice":"10.5","priceCurrency":"EUR","offers":[{"@type":"Offer","price":"12","priceCurrency":"EUR","availability":"https://schema.org/OutOfStock"}]}}</script>`;
  const r = parseJsonLd(html);
  assert.equal(r.ok, true);
  if (!r.ok) return;
  assert.equal(r.offer.price, 12);
  assert.equal(r.offer.availability, "out_of_stock");
});

test("jsonld: 'captcha' word in normal body is not a block", () => {
  const html = jsonldPage(JSON.stringify({ "@type": "Product", name: "P", offers: { price: 5, priceCurrency: "CHF" } }))
    .replace("<body>", "<body>captcha accessories sold here");
  assert.equal(parseJsonLd(html).ok, true);
});

test("jsonld: challenge title is blocked, missing offer is parse_error", () => {
  const blocked = parseJsonLd(`<title>Just a moment...</title>`);
  assert.equal(blocked.ok, false);
  if (!blocked.ok) assert.equal(blocked.status, "blocked");
  const noOffer = parseJsonLd(jsonldPage(JSON.stringify({ "@type": "Product", name: "P" })));
  assert.equal(noOffer.ok, false);
  if (!noOffer.ok) assert.equal(noOffer.status, "parse_error");
});

test("meta fallback for generic pages", () => {
  const html = `<meta property="og:title" content="Thing"><meta property="product:price:amount" content="1’299.00"><meta property="product:price:currency" content="CHF">`;
  const r = parseProductPage(html);
  assert.ok(r && r.ok);
  if (r && r.ok) {
    assert.equal(r.offer.price, 1299);
    assert.equal(r.offer.currency, "CHF");
    assert.equal(r.offer.title, "Thing");
  }
});
