import { test } from "node:test";
import assert from "node:assert/strict";
import { availabilityLabel, formatPrice, sourceLabel, zurichTime } from "./format.ts";

test("formatPrice: CHF with apostrophe thousands and dot decimals", () => {
  assert.equal(formatPrice(1922, "CHF"), "1'922.00 CHF");
  assert.equal(formatPrice(765.23, "CHF"), "765.23 CHF");
});

test("formatPrice: EUR with comma decimals and euro sign", () => {
  assert.equal(formatPrice(749.31, "EUR"), "749,31 €");
  assert.equal(formatPrice(1234.5, "EUR"), "1.234,50 €");
});

test("sourceLabel: host of the link, or the shop key", () => {
  assert.equal(sourceLabel("generic", "https://www.example.com/p/1"), "example.com");
  assert.equal(sourceLabel("custom_shop_a", ""), "Shop a");
  assert.equal(sourceLabel("generic", ""), "Sito");
});

test("availabilityLabel: Italian words, omitted when unknown", () => {
  assert.equal(availabilityLabel("in_stock"), "disponibile");
  assert.equal(availabilityLabel("out_of_stock"), "non disponibile");
  assert.equal(availabilityLabel("unknown"), null);
  assert.equal(availabilityLabel(null), null);
});

test("zurichTime: HH:MM in Europe/Zurich (UTC+1 in November)", () => {
  assert.equal(zurichTime("2026-11-16T22:09:31Z"), "23:09");
  assert.equal(zurichTime(null), null);
});
