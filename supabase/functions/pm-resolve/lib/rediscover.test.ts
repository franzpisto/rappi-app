import { test } from "node:test";
import { deepEqual as assertEquals } from "node:assert/strict";
import { decide, gtinSet, type ProductState, type RediscoverCandidate } from "./rediscover.ts";

const EMPTY: ProductState = {
  trackerGtins: new Set(),
  trackedUrls: new Set(),
  dismissedUrls: new Set(),
  proposalUrls: new Set(),
};
const base: RediscoverCandidate = {
  shop: "custom_shop_b",
  url: "https://shop-b.example/p/1000627",
  title: "Mac mini M6 16GB 256GB",
  price: 699,
  currency: "EUR",
  gtin: null,
  pageConfirmed: false,
};

test("unconfirmed name match is only proposed", () => {
  assertEquals(decide(base, EMPTY).kind, "propose");
});

test("page-confirmed exact variant is added", () => {
  assertEquals(decide({ ...base, pageConfirmed: true }, EMPTY).kind, "add");
});

test("same GTIN as an existing tracker is added even without page check", () => {
  const gtin = "04006381333931"; // canonical 14-digit form of a valid EAN-13
  const state = { ...EMPTY, trackerGtins: gtinSet(["4006381333931"]) };
  assertEquals(decide({ ...base, shop: "custom_shop_h", gtin }, state).kind, "add");
});

test("GTIN that matches no tracker is only proposed", () => {
  const state = { ...EMPTY, trackerGtins: gtinSet(["4006381333931"]) };
  assertEquals(decide({ ...base, gtin: "00000000000000" }, state).kind, "propose");
});

test("already tracked, dismissed and already proposed URLs are skipped", () => {
  assertEquals(decide({ ...base, pageConfirmed: true }, { ...EMPTY, trackedUrls: new Set([base.url]) }).kind, "skip");
  assertEquals(decide({ ...base, pageConfirmed: true }, { ...EMPTY, dismissedUrls: new Set([base.url]) }).kind, "skip");
  assertEquals(decide(base, { ...EMPTY, proposalUrls: new Set([base.url]) }).kind, "skip");
});

test("skip wins over add", () => {
  const state = { ...EMPTY, dismissedUrls: new Set([base.url]) };
  assertEquals(decide({ ...base, pageConfirmed: true }, state).kind, "skip");
});

test("gtinSet drops invalid values and canonicalises the rest", () => {
  assertEquals([...gtinSet(["4006381333931", "123", null, "abc"])], ["04006381333931"]);
});
