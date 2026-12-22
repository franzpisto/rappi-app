import { test } from "node:test";
import assert from "node:assert/strict";
import { extractAttributes, matchTitle } from "./attributes.ts";

test("extract: capacities, chip and words from a loose query", () => {
  const a = extractAttributes("Mac mini 16gb 256gb M6");
  assert.deepEqual(a.words, ["mac", "mini"]);
  assert.deepEqual(a.capacities, ["16 GB", "256 GB"]);
  assert.deepEqual(a.chips, ["M6"]);
  assert.deepEqual(a.models, []);
  assert.deepEqual(a.years, []);
});

test("extract: 'M5 Pro' is one chip token, '16 GB' equals '16gb'", () => {
  const a = extractAttributes("MacBook Pro M5 Pro 16 GB 1 TB");
  assert.deepEqual(a.chips, ["M5 Pro"]);
  assert.deepEqual(a.capacities, ["16 GB", "1 TB"]);
});

test("extract: model with digits and a year", () => {
  const a = extractAttributes("Sony WH-1000XM5 2024");
  assert.deepEqual(a.models, ["1000XM5"]);
  assert.deepEqual(a.years, ["2024"]);
});

test("match: 'Mac mini 16gb 256gb M6' rejects an M4 title", () => {
  const r = matchTitle("Mac mini 16gb 256gb M6", "Apple Mac Mini M4 10-Core 16GB/256GB Silver");
  assert.equal(r.accepted, false);
  assert.equal(r.rejected, "missing");
  assert.ok(r.conflicts.includes("M4"));
});

test("match: 'Mac mini 16gb 256gb M6' rejects a 512GB title", () => {
  const r = matchTitle("Mac mini 16gb 256gb M6", "Apple Mac mini M6 16GB 512GB SSD");
  assert.equal(r.accepted, false);
  assert.ok(r.conflicts.includes("512 GB"));
});

test("match: 'Mac mini M4 16GB 256GB' accepts a long shop title", () => {
  const r = matchTitle("Mac mini M4 16GB 256GB", "Apple Mac Mini M4 10-Core 16GB/256GB Silver");
  assert.equal(r.accepted, true);
  assert.equal(r.score, 1);
  assert.deepEqual(r.conflicts, []);
  assert.ok(r.matched.includes("M4"));
});

test("match: chip 'M5 Pro' is not 'M5' and 'M5' is not 'M5 Pro'", () => {
  assert.equal(matchTitle("MacBook Pro M5 Pro 16GB 1TB", "MacBook Pro 14 M5 16GB 1TB").accepted, false);
  assert.equal(matchTitle("MacBook Pro M5 16GB 1TB", "MacBook Pro 14 M5 Pro 16GB 1TB").accepted, false);
  assert.equal(matchTitle("MacBook Pro M5 Pro 16GB 1TB", "MacBook Pro 14 M5 Pro 16GB 1TB").accepted, true);
});

test("match: accessories are rejected unless the query names them", () => {
  const title = "Schutzhülle für Apple Mac mini M4 16GB 256GB";
  assert.equal(matchTitle("Mac mini M4 16GB 256GB", title).rejected, "accessory");
  assert.equal(matchTitle("Mac mini M4 16GB 256GB", "Apple Mac mini M4 Hub USB-C 16GB 256GB").rejected, "accessory");
  assert.equal(matchTitle("custodia Mac mini M4 16GB 256GB", "Custodia Mac mini M4 16GB 256GB").accepted, true);
});

test("match: 1 TB equals 1000 GB or 1024 GB, and the other way round", () => {
  assert.equal(matchTitle("Mac Studio M4 Max 1TB", "Apple Mac Studio M4 Max 1000GB").accepted, true);
  assert.equal(matchTitle("Mac Studio M4 Max 1TB", "Apple Mac Studio M4 Max 1024GB").accepted, true);
  assert.equal(matchTitle("Mac Studio M4 Max 1000GB", "Apple Mac Studio M4 Max 1TB").accepted, true);
  assert.equal(matchTitle("Mac Studio M4 Max 2TB", "Apple Mac Studio M4 Max 1TB").accepted, false);
});

test("match: spacing is ignored for capacities", () => {
  assert.equal(matchTitle("Mac mini M4 16 GB 256 GB", "Apple Mac mini M4 16GB/256GB").accepted, true);
});

test("match: a model of the same line with another number is a conflict", () => {
  const ok = matchTitle("Sony WH-1000XM5", "Sony WH-1000XM5 Kabellose Kopfhörer");
  assert.equal(ok.accepted, true);
  const bad = matchTitle("Sony WH-1000XM5", "Sony WH-1000XM4 Kabellose Kopfhörer");
  assert.equal(bad.accepted, false);
  assert.ok(bad.conflicts.includes("1000XM4"));
});

test("match: a joined query model matches the spaced title", () => {
  assert.equal(matchTitle("iphone15 128gb", "Apple iPhone 15 128GB Schwarz").accepted, true);
});

test("match: a year is scored, not required", () => {
  const r = matchTitle("Mac mini 2024 M4 16GB 256GB", "Apple Mac Mini M4 16GB 256GB");
  assert.equal(r.accepted, true);
  assert.ok(r.score < 1);
});

test("match: other Apple models with the same chip and memory are rejected", () => {
  const imac = "Apple iMac Computer desktop all-in-one: Chip M4, CPU 8-core, 16GB di memoria unificata, 256GB SSD";
  const air = "Apple MacBook Air (13\", Apple M4 Chip mit 10-Core CPU, 16GB Gemeinsamer Arbeitsspeicher, 256 GB)";
  assert.equal(matchTitle("Mac mini M4 16GB 256GB", imac).accepted, false);
  assert.equal(matchTitle("Mac mini M4 16GB 256GB", air).accepted, false);
});

test("match: a year-only query is rejected", () => {
  assert.equal(matchTitle("2024", "Apple Mac mini M4 16GB 256GB 2024").rejected, "no_features");
});

test("match: words only query needs all words", () => {
  assert.equal(matchTitle("Mac mini", "Apple iPad Air").accepted, false);
  assert.equal(matchTitle("Mac mini", "Apple Mac mini").accepted, true);
});

test("extract: two bare memory/storage numbers are RAM (smaller) and storage (larger)", () => {
  const a = extractAttributes("Mac mini 24 512");
  assert.deepEqual(a.capacities, ["24 GB", "512 GB"]);
  assert.deepEqual(a.models, []);
  assert.deepEqual(extractAttributes("Mac mini 16 256").capacities, ["16 GB", "256 GB"]);
  assert.deepEqual(extractAttributes("Mac mini 32 1tb").capacities, ["32 GB", "1 TB"]);
});

test("extract: a lone 256 is storage, the number before it stays a model", () => {
  const a = extractAttributes("iPhone 17 256");
  assert.deepEqual(a.models, ["17"]);
  assert.deepEqual(a.capacities, ["256 GB"]);
});

test("extract: a model-like number alone is unchanged", () => {
  const a = extractAttributes("rtx 5070");
  assert.deepEqual(a.models, ["5070"]);
  assert.deepEqual(a.capacities, []);
});

test("extract: years are never capacities", () => {
  const a = extractAttributes("Mac mini 2026 16 256");
  assert.deepEqual(a.years, ["2026"]);
  assert.deepEqual(a.capacities, ["16 GB", "256 GB"]);
  assert.deepEqual(a.models, []);
  assert.deepEqual(extractAttributes("Mac mini 2024").capacities, []);
});

test("extract: a lone RAM-like number without storage stays a model", () => {
  const a = extractAttributes("iPhone 16");
  assert.deepEqual(a.models, ["16"]);
  assert.deepEqual(a.capacities, []);
});

test("match: 'Mac mini 24 512' accepts a card whose text states both capacities", () => {
  const r = matchTitle(
    "Mac mini 24 512",
    "Apple Mac mini with Apple M6 Chip - Silver",
    "Apple Mac mini with Apple M6 Chip - Silver 12-core CPU 12-core GPU 24 GB Unified Memory 512 GB SSD",
  );
  assert.equal(r.accepted, true);
  assert.deepEqual(r.matched, ["mac", "mini", "24 GB", "512 GB"]);
});

test("match: a short title with no capacity in its text asks for a product-page check", () => {
  const r = matchTitle("Mac mini 24 512", "Apple Mac mini with Apple M6 Chip - Silver");
  assert.equal(r.accepted, false);
  assert.equal(r.rejected, "missing");
  assert.equal(r.needsCheck, true);
  assert.deepEqual(r.conflicts, []);
});

test("match: a title that states another capacity is rejected, not checked", () => {
  const r = matchTitle("Mac mini 24 512", "Apple Mac mini M6 16GB 512GB", "Apple Mac mini M6 16GB 512GB Arbeitsspeicher");
  assert.equal(r.accepted, false);
  assert.equal(r.needsCheck, false);
  assert.ok(r.conflicts.includes("16 GB"));
});

test("match: a missing word or model is never sent to a page check", () => {
  const r = matchTitle("Mac mini 24 512", "Apple iPad Air M6 Chip");
  assert.equal(r.needsCheck, false);
});

test("match: an extra text cannot create a conflict", () => {
  // Title shows 512 GB only; the 24 GB in the spec text is a match, and no conflict is read from it.
  const r = matchTitle("Mac mini 24 512", "Apple Mac mini M6 512GB", "Apple Mac mini M6 512GB 24 GB Arbeitsspeicher");
  assert.equal(r.accepted, true);
});

test("match: replacement remotes are accessories, unless the query names one", () => {
  // Title as on a shop for the LG G6 TV remote; exact wording to be checked against the live page.
  const remote = "Telecomando di ricambio per LG OLED65G6 65 pollici smart TV";
  assert.equal(matchTitle('LG G6 65"', remote).rejected, "accessory");
  assert.equal(matchTitle("LG OLED65G6", "Ersatz-Fernbedienung für LG OLED65G6").rejected, "accessory");
  assert.equal(matchTitle("LG OLED65G6", "Remote Control for LG OLED65G6 TV").rejected, "accessory");
  assert.equal(matchTitle("LG OLED65G6", "Télécommande pour LG OLED65G6").rejected, "accessory");
  // The query itself names the accessory: the remote title is not rejected as an accessory.
  assert.notEqual(matchTitle("telecomando LG OLED65G6", remote).rejected, "accessory");
  assert.notEqual(matchTitle("LG OLED65G6 remote control", "Remote Control for LG OLED65G6 TV").rejected, "accessory");
});

test("match: 'ersatz' alone is not an accessory", () => {
  assert.notEqual(matchTitle("LG OLED65G6", "Ersatzteil LG OLED65G6 Panel").rejected, "accessory");
});

test("manufacturer code: LG G6 65 is found in OLED65G67LW, the brand is left to the page check", () => {
  const r = matchTitle("LG G6 65", "OLED65G67LW.AEUD (163.9 cm (65 Zoll), schwarz/silber, Ultra HD/4K, Wandhalterung, 120Hz Panel)");
  assert.equal(r.accepted, false);
  assert.equal(r.needsCheck, true);
  assert.deepEqual(r.conflicts, []);
});

test("manufacturer code: a title that names the brand is accepted", () => {
  for (const t of [
    "LG OLED65G67LW TV (Flat, 65 \" / 164 cm, UHD 4K, Smart TV, webOS)",
    "LG OLED evo AI 65 Pollici, Serie G6 2026 Smart TV 4K - OLED65G64LW Plus Controller Xbox Nano",
    "LG OLED65G66LS.API Fernseher (Flat, 65 \" / 164 cm, UHD 4K, Smart TV)",
  ]) {
    assert.equal(matchTitle("LG G6 65", t).accepted, true, t);
  }
});

test("manufacturer code: another series (C6) or another family is rejected", () => {
  const c6 = matchTitle("LG G6 65", "OLED65C6ELB.AEUD (163.9 cm (65 Zoll), schwarz, UltraHD/4K, Triple Tuner, 120Hz Panel)");
  assert.equal(c6.accepted, false);
  assert.equal(c6.needsCheck, false);
  assert.ok(c6.conflicts.includes("C6"));
  for (const t of [
    "65QNED83B6A.AEUD (164 cm (65 Zoll), schwarz)",
    "LG QNED AI MiniLED 65QNED70B6C 165,1 cm (65\") Smart TV",
    "LG 27BA65QB-B.AEU monitor piatto per PC 68,6 cm (27\") Full HD",
  ]) {
    const r = matchTitle("LG G6 65", t);
    assert.equal(r.accepted, false, t);
    assert.equal(r.needsCheck, false, t);
  }
});

test("manufacturer code: the screen size must be a whole digit run of the code", () => {
  // "165" in a code is not the 65 of the query.
  assert.equal(matchTitle("LG G6 65", "LG OLED165G6X").accepted, false);
});

test("manufacturer code: Mac mini chips and capacities are unchanged by the code rules", () => {
  assert.equal(matchTitle("Mac mini M6 16GB 256GB", "Apple Mac mini M6 16GB 256GB").accepted, true);
  assert.equal(matchTitle("Mac mini M4 16GB 256GB", "Apple Mac mini M6 16GB 256GB").accepted, false);
  assert.equal(matchTitle("Mac mini M6 16GB 256GB", "Apple Mac mini M6 16GB 512GB").accepted, false);
});

test("screen size: a unit value like 65W is not a 65-inch size", () => {
  const r = matchTitle("LG G6 65", "KFD 65W 19V Alimentazione Caricabatterie per Samsung Odyssey G6 Monitor");
  assert.equal(r.accepted, false);
  assert.equal(r.needsCheck, false);
});
