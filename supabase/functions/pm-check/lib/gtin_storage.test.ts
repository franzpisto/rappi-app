import { test } from "node:test";
import assert from "node:assert/strict";
import { storageGtin } from "./gtin.ts";

test("storageGtin: 12-digit UPC-A is left-padded to 13 digits", () => {
  assert.equal(storageGtin("195951440873"), "0195951440873");
});

test("storageGtin: 13, 14 and 8 digits are kept as they are", () => {
  assert.equal(storageGtin("0195951440873"), "0195951440873");
  assert.equal(storageGtin("00195951440873"), "00195951440873");
  assert.equal(storageGtin("12345670"), "12345670");
});

test("storageGtin: non-digits are removed before the length check", () => {
  assert.equal(storageGtin("0195-9514-40873"), "0195951440873");
  assert.equal(storageGtin(195951440873), "0195951440873");
});

test("storageGtin: other lengths and empty input are not stored", () => {
  assert.equal(storageGtin("12345"), null);
  assert.equal(storageGtin("123456789012345"), null);
  assert.equal(storageGtin(""), null);
  assert.equal(storageGtin(undefined), null);
});
