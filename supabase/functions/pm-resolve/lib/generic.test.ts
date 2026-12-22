import { equal as assertEquals, ok as assert } from "node:assert/strict";
import { genericHits, genericPage } from "./generic.ts";

const BASE = "https://shop.example.ch/";

Deno.test("generic: JSON-LD ItemList products are read with their price", () => {
  const html = `<script type="application/ld+json">${JSON.stringify({
    "@type": "ItemList",
    itemListElement: [
      { "@type": "ListItem", item: { "@type": "Product", name: "Apple Mac mini M4 16GB 256GB", url: "/p/mac-mini-m4", offers: { price: "699.00", priceCurrency: "CHF" } } },
      { "@type": "ListItem", item: { "@type": "Product", name: "Apple Mac mini M4 16GB 512GB", url: "/p/mac-mini-m4-512", offers: { price: 899, priceCurrency: "CHF" } } },
    ],
  })}</script>`;
  const hits = genericHits(html, BASE, "CHF");
  assertEquals(hits.length, 2);
  assertEquals(hits[0].url, "https://shop.example.ch/p/mac-mini-m4");
  assertEquals(hits[0].price, 699);
  assertEquals(hits[0].currency, "CHF");
});

Deno.test("generic: without JSON-LD, same-host links that print a price", () => {
  const html = `<a href="/p/mac-mini-m4">Apple Mac mini M4 16GB 256GB CHF 699.00</a>
    <a href="https://other.example.org/p/x">Apple Mac mini M4 16GB 256GB CHF 1.00</a>
    <a href="/about">Über uns</a>`;
  const hits = genericHits(html, BASE, "CHF");
  assertEquals(hits.length, 1);
  assertEquals(hits[0].title, "Apple Mac mini M4 16GB 256GB");
  assertEquals(hits[0].price, 699);
});

Deno.test("generic: product page gives name, GTIN and price", () => {
  const html = `<script type="application/ld+json">${JSON.stringify({
    "@type": "Product", name: "Apple Mac mini M4 16GB 256GB", gtin13: "4006381333931",
    offers: { "@type": "Offer", price: "699.00", priceCurrency: "CHF" },
  })}</script>`;
  const p = genericPage(html);
  assertEquals(p.name, "Apple Mac mini M4 16GB 256GB");
  assertEquals(p.price, 699);
  assertEquals(p.gtin, "04006381333931");
});

// Card-style: server-rendered cards, price in a sibling span.
const CARDS_PAGE = `<html><body>
<nav><a href="/about-us">Über uns</a> <a href="/telecom-and-navigation-en/">Telecom navigation</a></nav>
<div class="ty-grid">
  <div class="product-card">
    <div class="product-card__category">Smartphones</div>
    <h3 class="product-card__title">
      <a href="https://shop-g.example/telecom-and-navigation-en/mobile-communication-devices/smartphones/apple-iphone-17-16-cm-6-3-dual-sim-ios-26-5g-usb-type-c-256-gb-white-en/" class="product-card__title-link">Apple iPhone 17 16 cm (6.3") Dual SIM iOS 26 5G USB Type-C 256 GB White</a>
    </h3>
    <p class="product-card__specs">Apple iPhone 17 , 16 cm (6.3"), 2622 x 1206 pixels, 256...</p>
    <div class="product-card__body">
      <form action="https://shop-g.example/" method="post" name="product_form_306248">
        <div class="product-card__footer">
          <span class="product-card__price"><span>800.55</span>&nbsp;CHF</span>
          <a href="#" class="action-btn heart" aria-label="Add to favorites"></a>
        </div>
      </form>
    </div>
  </div>
  <div class="product-card">
    <h3 class="product-card__title">
      <a href="https://shop-g.example/not-categorized/apple-mac-mini-m6-2026-16gb-ram-256gb-ssd-silver-808491/" class="product-card__title-link">Apple Mac Mini M6 (2026) 16GB RAM 256GB SSD - Silver</a>
    </h3>
    <div class="product-card__body">
      <span class="product-card__price"><span>791.25</span>&nbsp;CHF</span>
    </div>
  </div>
</div>
<footer><a href="/impressum">Impressum</a></footer>
</body></html>`;

// Anchor-style: one anchor per card, price printed as "CHF 1.194,00", name in a product-name element.
const ANCHORS_PAGE = `<html><body><main><div class="grid-container listing">
<a href="/Apple/iPhone-17-Pro-Max-256GB-DEP-Handy/html/product/100157006" class="card align-content-center productBox boxCounter">
  <div class="container my-3"><div class="row">
    <img src="/p/200x200/6/0/x.jpg" alt="Apple iPhone 17 Pro Max 256GB  DEP, Handy Cosmic Orange, iOS" class="productPicture img-fluid" />
    <div class="product-name font-weight-bold"><span>Apple</span> iPhone 17 Pro Max 256GB  DEP, Handy</div>
    <span class="product-name-sub">Cosmic Orange, iOS</span>
    <ul class="product-bullet-list"><li>Display: 17,4 cm (6,9 Zoll)</li><li>Prozessor: Apple A19 Pro</li></ul>
    <span class="ratingCount pl-1">(1)</span>
    <div class="col-auto"><span class="price ">CHF 1.194,00</span></div>
  </div></div>
</a>
<a href="/Apple/iPhone-17-256GB-Handy/html/product/100157007" class="card productBox">
  <div class="product-name font-weight-bold"><span>Apple</span> iPhone 17 256GB Handy</div>
  <span class="price ">CHF 849,00</span>
</a>
</div></main></body></html>`;

// Absolute-link: JSON-LD ItemList with absolute product URLs (trimmed).
const ABSOLUTE_PAGE = `<html><head><script type="application/ld+json">${JSON.stringify({
  "@context": "https://schema.org", "@type": "ItemList",
  itemListElement: [
    { "@type": "ListItem", position: 1, item: { "@type": "Product", name: "APPLE iPhone 18 Pro 256 GB Glacier Dual SIM",
      offers: { "@type": "Offer", price: 1199, priceCurrency: "CHF" },
      url: "https://shop-e.example/de/product/_apple-iphone-18-pro-256-gb-glacier-dual-sim-2297180.html" } },
    { "@type": "ListItem", position: 2, item: { "@type": "Product", name: "APPLE iPhone 17 256 GB Black Dual SIM",
      offers: { "@type": "Offer", price: 849, priceCurrency: "CHF" },
      url: "https://shop-e.example/de/product/_apple-iphone-17-256-gb-black-dual-sim-2283853.html" } },
  ],
})}</script></head><body></body></html>`;

// Relative-link: shape described for its search page (CollectionPage -> ItemList, relative product urls).
const RELATIVE_PAGE = `<html><head><script type="application/ld+json">${JSON.stringify({
  "@context": "http://schema.org", "@type": "CollectionPage", name: "Suche",
  mainEntity: { "@type": "ItemList", itemListElement: [
    { "@type": "ListItem", position: 1, item: { "@type": "http://schema.org/Product", name: "Apple iPhone 17 256GB Schwarz",
      url: "/de/apple-iphone-17-256gb-schwarz/p/123456", offers: { "@type": "Offer", price: "849.00", priceCurrency: "CHF" } } },
    { "@type": "ListItem", position: 2, item: { "@type": "http://schema.org/Product", name: "Apple iPhone 16e 128GB Weiss",
      url: "/de/apple-iphone-16e-128gb-weiss/p/123457", offers: { "@type": "Offer", price: "649.00", priceCurrency: "CHF" } } },
  ] },
})}</script></head><body></body></html>`;

Deno.test("generic: Card-style cards without JSON-LD give the title from the heading and the price beside it", () => {
  const hits = genericHits(CARDS_PAGE, "https://shop-g.example/", "CHF");
  assertEquals(hits.length, 2);
  assertEquals(hits[0].title, 'Apple iPhone 17 16 cm (6.3") Dual SIM iOS 26 5G USB Type-C 256 GB White');
  assertEquals(hits[0].price, 800.55);
  assertEquals(hits[0].currency, "CHF");
  assertEquals(hits[1].title, "Apple Mac Mini M6 (2026) 16GB RAM 256GB SSD - Silver");
  assertEquals(hits[1].price, 791.25);
});

Deno.test("generic: Anchor-style cards take the product-name element and the CHF 1.194,00 style price", () => {
  const hits = genericHits(ANCHORS_PAGE, "https://shop-i.example/", "CHF");
  assertEquals(hits.length, 2);
  assertEquals(hits[0].url, "https://shop-i.example/Apple/iPhone-17-Pro-Max-256GB-DEP-Handy/html/product/100157006");
  assertEquals(hits[0].title, "Apple iPhone 17 Pro Max 256GB DEP, Handy");
  assertEquals(hits[0].price, 1194);
  assertEquals(hits[1].price, 849);
});

Deno.test("generic: Absolute-link JSON-LD ItemList keeps absolute product urls and prices", () => {
  const hits = genericHits(ABSOLUTE_PAGE, "https://shop-e.example/", "CHF");
  assertEquals(hits.length, 2);
  assertEquals(hits[1].url, "https://shop-e.example/de/product/_apple-iphone-17-256-gb-black-dual-sim-2283853.html");
  assertEquals(hits[1].price, 849);
});

Deno.test("generic: Relative-link-shaped JSON-LD (CollectionPage > ItemList, relative urls, schema.org/Product type)", () => {
  const hits = genericHits(RELATIVE_PAGE, "https://shop-h.example/", "CHF");
  assertEquals(hits.length, 2);
  assertEquals(hits[0].url, "https://shop-h.example/de/apple-iphone-17-256gb-schwarz/p/123456");
  assertEquals(hits[0].price, 849);
});

Deno.test("generic: navigation, footer and category links are not product candidates", () => {
  const html = `<nav><a href="/telecom-and-navigation-en/mobile/smartphones">Smartphones Telecom Navigation CHF 10.00</a></nav>
    <footer><a href="/kontakt/zentrale">Kontakt Zentrale Bern CHF 5.00</a></footer>
    <a href="/search/x">Suche nach iPhone Ergebnisse CHF 9.00</a>`;
  assertEquals(genericHits(html, "https://shop.example.ch/", "CHF").length, 0);
});
