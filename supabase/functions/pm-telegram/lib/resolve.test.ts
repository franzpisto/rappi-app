import { test } from "node:test";
import assert from "node:assert/strict";
import {
  bestPerSource,
  callbackData,
  cleanProductName,
  flattenCandidates,
  followedText,
  parseCallback,
  searchKeyboard,
  searchText,
  shortTitle,
  understoodLine,
} from "./resolve.ts";

const ID = "3f1c2b7e-9a4d-4e8b-8c1a-0d2e5f6a7b8c";

const RESULT = {
  query: "Mac mini M4 16GB 256GB",
  attributes: { words: ["mac", "mini"], capacities: ["16 GB", "256 GB"], chips: ["M4"], models: [], years: [] },
  sources: {
    custom_shop_a: [
      { title: "Apple Mac Mini M4 10-Core 16GB/256GB Silver", url: "https://shop-a.example/p/1000676", external_id: "1000676", price: null, currency: null, score: 1 },
    ],
    custom_shop_b: [
      { title: "Apple Mac mini Desktop-Computer mit M4 Chip mit 10 Core CPU und 10 Core GPU: 16 GB gemeinsamer Arbeitsspeicher", url: "https://shop-b.example/p/1000676", external_id: "1000676", price: 765.23, currency: "CHF", score: 1 },
      { title: "Second", url: "https://shop-b.example/p/1000818", external_id: "1000818", price: 1094.04, currency: "CHF", score: 0.6 },
    ],
    custom_shop_c: [],
    custom_shop_d: [],
  },
  notes: ["custom_shop_c:search_unavailable", "custom_shop_d:search_unavailable"],
};

test("flatten: fixed shop order, stable indexes", () => {
  const flat = flattenCandidates(RESULT);
  assert.deepEqual(flat.map((f) => [f.index, f.source]), [[0, "custom_shop_a"], [1, "custom_shop_b"], [2, "custom_shop_b"]]);
});

test("best: first candidate of each shop", () => {
  const best = bestPerSource(RESULT);
  assert.deepEqual(best.map((f) => f.cand.url), [
    "https://shop-a.example/p/1000676",
    "https://shop-b.example/p/1000676",
  ]);
});

test("callback data: round trip, length under 64 bytes", () => {
  for (const action of [{ kind: "pick", index: 12 } as const, { kind: "best" } as const, { kind: "cancel" } as const]) {
    const data = callbackData(ID, action);
    assert.ok(new TextEncoder().encode(data).length <= 64, data);
    assert.deepEqual(parseCallback(data), { id: ID, action });
  }
});

test("callback data: rejects anything else", () => {
  assert.equal(parseCallback("k:not-a-uuid:1"), null);
  assert.equal(parseCallback(`k:${ID}:zz`), null);
  assert.equal(parseCallback(`x:${ID}:1`), null);
  assert.equal(parseCallback(undefined), null);
});

test("product name: query as typed, collapsed spaces", () => {
  assert.equal(cleanProductName("  Mac   mini  M4 16GB 256GB "), "Mac mini M4 16GB 256GB");
});

test("short title: about 70 characters with an ellipsis", () => {
  const long = "a".repeat(100);
  const s = shortTitle(long);
  assert.equal(s.length, 70);
  assert.ok(s.endsWith("…"));
  assert.equal(shortTitle("Breve"), "Breve");
});

test("understood line: words, chip, capacities", () => {
  assert.equal(
    understoodLine({ words: ["mac", "mini"], chips: ["M6"], models: [], capacities: ["16 GB", "256 GB"], years: [] }, "x"),
    "Mac mini · M6 · 16 GB · 256 GB",
  );
  assert.equal(understoodLine({ words: [], chips: [], models: [], capacities: [], years: [] }, "fallback"), "fallback");
});

test("message text: candidates, prices, empty shops with the right wording", () => {
  const text = searchText(RESULT);
  assert.ok(text.startsWith("Ho capito: Mac mini · M4 · 16 GB · 256 GB"));
  assert.ok(text.includes("765.23 CHF"));
  assert.ok(text.includes("prezzo non visibile nella ricerca"));
  assert.ok(text.includes("ricerca non disponibile in questo momento")); // custom_shop_c, with a note
  const noMatch = searchText({ ...RESULT, sources: { ...RESULT.sources, custom_shop_a: [] }, notes: [] });
  assert.ok(noMatch.includes("nessuna variante esatta trovata"));
});

test("keyboard: one button per candidate, best and cancel", () => {
  const rows = searchKeyboard(ID, RESULT)!;
  const labels = rows.map((r) => r[0].text);
  assert.deepEqual(labels, [
    "Segui Shop a",
    "Segui Shop b 765.23 CHF",
    "Segui Shop b 1'094.04 CHF",
    "Segui i migliori",
    "Annulla",
  ]);
  for (const r of rows) for (const b of r) assert.ok(new TextEncoder().encode(b.callback_data).length <= 64);
});

test("keyboard: no candidates means no keyboard", () => {
  assert.equal(searchKeyboard(ID, { ...RESULT, sources: { custom_shop_a: [], custom_shop_b: [], custom_shop_c: [], custom_shop_d: [] } }), null);
});

test("followed text: added and already followed shops", () => {
  const flat = flattenCandidates(RESULT);
  const text = followedText("Mac mini M4 16GB 256GB", [flat[1]], [flat[0]]);
  assert.ok(text.includes('Seguo "Mac mini M4 16GB 256GB" su Shop b'));
  assert.ok(text.includes("Gia' seguito: Shop a."));
});
