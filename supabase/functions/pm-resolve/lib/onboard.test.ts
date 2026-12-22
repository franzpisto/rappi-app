import { deepEqual as assertEquals, ok as assert } from "node:assert/strict";
import { findFormTemplate, onboardShop, readPrice, templateFromExample, templateFromOpenSearch } from "./onboard.ts";

Deno.test("onboard: template from an example search address replaces the query value with {q}", () => {
  const r = templateFromExample("https://shop.example.ch/search?q=iphone&lang=it", "shop.example.ch");
  assertEquals(r, { template: "https://shop.example.ch/search?q={q}&lang=it" });
});

Deno.test("onboard: example address with the query in a later parameter", () => {
  const r = templateFromExample("https://www.shop.example.ch/s?lang=it&search_query=iphone&page=1", "shop.example.ch");
  assertEquals(r, { template: "https://www.shop.example.ch/s?lang=it&search_query={q}&page=1" });
});

Deno.test("onboard: example address without the test word, or on another site, is refused", () => {
  assert("error" in templateFromExample("https://shop.example.ch/search?q=notebook", "shop.example.ch"));
  assert("error" in templateFromExample("https://other.example.org/search?q=iphone", "shop.example.ch"));
  assert("error" in templateFromExample("http://shop.example.ch/search?q=iphone", "shop.example.ch"));
});

Deno.test("onboard: form detection takes the GET search form and keeps its hidden inputs in order", () => {
  const html = `<html><body>
    <form action="/login" method="post"><input type="email" name="user"></form>
    <form action="/suche" method="get" role="search">
      <input type="hidden" name="lang" value="de">
      <input type="text" name="q" placeholder="Suche">
      <input type="hidden" name="site id" value="a&amp;b">
      <button type="submit">Los</button>
    </form>
  </body></html>`;
  assertEquals(
    findFormTemplate(html, "https://shop.example.ch/"),
    "https://shop.example.ch/suche?lang=de&q={q}&site%20id=a%26b",
  );
});

Deno.test("onboard: form detection ignores POST forms and forms without a search-like input", () => {
  const html = `<form action="/cart" method="post"><input type="text" name="q"></form>
    <form action="/newsletter"><input type="text" name="email"></form>`;
  assertEquals(findFormTemplate(html, "https://shop.example.ch/"), null);
});

Deno.test("onboard: form without action posts to the page itself", () => {
  const html = `<form><input type="search" name="term"></form>`;
  assertEquals(findFormTemplate(html, "https://shop.example.ch/it/"), "https://shop.example.ch/it/?term={q}");
});

Deno.test("onboard: OpenSearch description gives the text/html template, optional placeholders dropped", () => {
  const xml = `<?xml version="1.0"?>
    <OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/">
      <Url type="application/x-suggestions+json" template="https://shop.example.ch/suggest?q={searchTerms}"/>
      <Url type="text/html" template="https://shop.example.ch/search?query={searchTerms}&amp;lang={language?}"/>
    </OpenSearchDescription>`;
  assertEquals(templateFromOpenSearch(xml, "https://shop.example.ch/"), "https://shop.example.ch/search?query={q}&lang=");
});

Deno.test("onboard: OpenSearch with an unknown required placeholder is skipped", () => {
  const xml = `<Url type="text/html" template="https://shop.example.ch/search?query={searchTerms}&amp;cat={category}"/>`;
  assertEquals(templateFromOpenSearch(xml, "https://shop.example.ch/"), null);
});

Deno.test("onboard: price from JSON-LD offer, with its currency", () => {
  const html = `<script type="application/ld+json">${JSON.stringify({
    "@type": "Product", name: "Apple iPhone 16 128GB",
    offers: { "@type": "Offer", price: "799.00", priceCurrency: "CHF" },
  })}</script>`;
  assertEquals(readPrice(html), { price: 799, currency: "CHF" });
});

Deno.test("onboard: price from product meta tags and from microdata", () => {
  const meta = `<meta property="product:price:amount" content="699.90"><meta property="product:price:currency" content="EUR">`;
  assertEquals(readPrice(meta), { price: 699.9, currency: "EUR" });
  const micro = `<div itemscope itemtype="https://schema.org/Product"><span itemprop="price" content="459">459</span>
    <meta itemprop="priceCurrency" content="CHF"></div>`;
  assertEquals(readPrice(micro), { price: 459, currency: "CHF" });
});

Deno.test("onboard: a page without a price or currency gives nulls", () => {
  assertEquals(readPrice("<html><body>nessun prezzo</body></html>"), { price: null, currency: null });
});

Deno.test("onboard: a blocked home page stops at step 1 with bloccato and the plain notes", async () => {
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (() => {
    calls++;
    return Promise.resolve(new Response("denied", { status: 403 }));
  }) as typeof fetch;
  try {
    const r = await onboardShop({ url: "https://blocked.example.ch/", currency: "CHF" });
    assertEquals(r.ok, false);
    assertEquals(r.enabled, false);
    assertEquals(r.status, "bloccato");
    assertEquals(r.notes, "Il sito blocca le richieste automatiche");
    assertEquals(r.steps.map((s) => s.status), ["fail", "skipped", "skipped", "skipped"]);
    assertEquals(r.search_url_template, null);
    assertEquals(calls, 1);
  } finally {
    globalThis.fetch = realFetch;
  }
});

Deno.test("onboard: search links on the site give the template and its parameter name (form posts to the root)", () => {
  const html = `<form class="searchbar" role="search"><input type="search" name="search" placeholder="Suche"></form>
    <a href="/search?active_search=true&amp;query=Pok%C3%A9mon">Pokémon</a>
    <a href="/search?sortProducts=newdesc&amp;query=Apple">Apple</a>`;
  assertEquals(findFormTemplate(html, "https://shop-h.example/"), "https://shop-h.example/search?query={q}");
});

Deno.test("onboard: a form to a search path wins over a root form", () => {
  const html = `<form action="/"><input type="text" name="term"></form>
    <form action="/suche"><input type="text" name="suche"></form>`;
  assertEquals(findFormTemplate(html, "https://shop.example.ch/"), "https://shop.example.ch/suche?suche={q}");
});

Deno.test("onboard: product page typed as the schema.org URL (Card-style) gives the price and currency", () => {
  const html = `<script type="application/ld+json">${JSON.stringify({
    "@context": "http://schema.org", "@type": "http://schema.org/Product", name: "Apple iPhone 17 256 GB Black",
    offers: { "@type": "http://schema.org/Offer", price: "793.35", priceCurrency: "CHF" },
  })}</script>`;
  assertEquals(readPrice(html), { price: 793.35, currency: "CHF" });
});
