import { test } from "node:test";
import assert from "node:assert/strict";
import { candidatesBySource, candidatesOf, cleanProductName, notesOf, understoodLine } from "./resolve.ts";

const result = {
  query: "Mac mini M4 16GB 256GB",
  attributes: { words: ["mac", "mini"], capacities: ["16 GB", "256 GB"], chips: ["M4"], models: [], years: [] },
  sources: {
    custom_shop_a: [
      { title: "Apple Mac mini M4 16 GB 256 GB", url: "https://shop-a.example/p/1000676", external_id: "1000676", price: 765.23, currency: "EUR", score: 1 },
      { title: "Second", url: "https://shop-a.example/p/1000499", external_id: "1000499", price: null, currency: null, score: 0.8 },
    ],
    custom_shop_b: [{ title: "  Mac   mini  M4 ", url: "https://shop-b.example/p/1000676", price: 699, currency: "EUR" }],
    custom_shop_c: [],
    custom_shop_d: [],
  },
  notes: ["custom_shop_c:search_unavailable", "custom_shop_d:search_unavailable", "custom_shop_a:blocked", 42],
};

test("query is cleaned and capped like the bot", () => {
  assert.equal(cleanProductName("  Mac   mini  M4 16GB 256GB "), "Mac mini M4 16GB 256GB");
  assert.equal(cleanProductName("a".repeat(300)).length, 120);
});

test("understood line: words, chip, capacities", () => {
  assert.equal(understoodLine(result.attributes, "x"), "Mac mini · M4 · 16 GB · 256 GB");
  assert.equal(understoodLine(null, "fallback query"), "fallback query");
});

test("candidates keep their order and are cleaned", () => {
  const list = candidatesOf(result, "custom_shop_b");
  assert.deepEqual(list, [{ title: "Mac mini M4", url: "https://shop-b.example/p/1000676", price: 699, currency: "EUR", ean_match: false }]);
});

test("candidate without a price has no currency", () => {
  const list = candidatesOf(result, "custom_shop_a");
  assert.equal(list[1].price, null);
  assert.equal(list[1].currency, null);
});

test("malformed candidates are dropped, so indexes stay valid", () => {
  const bad = {
    sources: {
      custom_shop_a: [
        null,
        { title: "no url", url: "http://insecure.example/x", price: 1, currency: "CHF" },
        { title: 5, url: "https://shop-a.example/p/1000500" },
        { title: "ok", url: "https://shop-a.example/p/1000501", price: -4, currency: "USD" },
      ],
    },
  };
  assert.deepEqual(candidatesOf(bad, "custom_shop_a"), [
    { title: "ok", url: "https://shop-a.example/p/1000501", price: null, currency: null, ean_match: false },
  ]);
});

test("requested shops are present even when empty", () => {
  const all = candidatesBySource({}, ["custom_shop_b", "custom_shop_a"]);
  assert.deepEqual(Object.keys(all), ["custom_shop_b", "custom_shop_a"]);
  assert.deepEqual(all.custom_shop_a, []);
});

test("notes keep only strings", () => {
  assert.deepEqual(notesOf(result), ["custom_shop_c:search_unavailable", "custom_shop_d:search_unavailable", "custom_shop_a:blocked"]);
  assert.deepEqual(notesOf({}), []);
});

test("ean_match is passed through, new shops are read like the others", () => {
  const r = {
    sources: {
      custom_shop_h: [{ title: "Mac mini M6 16 256", url: "https://shop-h.example/apple-mac-mini-2232955", price: 899, currency: "CHF", ean_match: true }],
      custom_shop_f: [{ title: "x", url: "https://shop-f.example/it/product/_x-567199.html", price: 1029.49, currency: "EUR" }],
    },
  };
  assert.deepEqual(candidatesOf(r, "custom_shop_h"), [
    { title: "Mac mini M6 16 256", url: "https://shop-h.example/apple-mac-mini-2232955", price: 899, currency: "CHF", ean_match: true },
  ]);
  assert.equal(candidatesOf(r, "custom_shop_f")[0].ean_match, false);
});
