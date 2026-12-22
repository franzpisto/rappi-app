// Attribute extraction and exact-variant matching for pm-resolve. Pure functions, no imports.
//
// A query like "Mac mini 16gb 256gb M6" becomes features: words (mac, mini), capacities (16gb, 256gb),
// a chip (m6). A title matches only if every capacity, chip and model token of the query is present
// and no conflicting value of the same kind is shown. Words and years only affect the score.

export interface Attributes {
  words: string[]; // product words in lower case, e.g. ["mac", "mini"]
  capacities: string[]; // display, e.g. ["16 GB", "256 GB"]
  chips: string[]; // display, e.g. ["M6", "M5 Pro"]
  models: string[]; // display, e.g. ["WH-1000XM5"]
  years: string[]; // e.g. ["2024"]
}

export interface MatchResult {
  accepted: boolean;
  score: number; // share of query features present in the title (and extra text), 0..1
  matched: string[]; // display labels of the query features found in the title
  conflicts: string[]; // title values that contradict the query
  rejected?: "missing" | "conflict" | "accessory" | "no_features";
  // True when the title has no conflict and only capacities or chips are absent from it:
  // the caller should open the product page and confirm them there.
  needsCheck: boolean;
}

type Kind = "cap" | "chip" | "model" | "year" | "word";

interface Feature {
  kind: Kind;
  token: string;
  label: string;
  gb?: number[]; // capacities only: accepted values in GB
}

const CAP_RE = /^(\d+)(gb|tb)$/;
const CHIP_RE = /^m\d+(pro|max|ultra)?$/;
const YEAR_RE = /^(19|20)\d{2}$/;

// Bare numbers (no unit) that read as capacities in GB. RAM-like and storage-like sizes are kept apart:
// a lone 5070 is a model ("rtx 5070"), a lone 256 or 512 is storage.
const RAM_GB = new Set([4, 6, 8, 12, 16, 18, 24, 32, 36, 48, 64, 96, 128]);
const STORAGE_GB = new Set([256, 512]);
const LONE_STORAGE_GB = new Set([256, 512, 1024, 2048]);

// Title words that mark an accessory. Ignored when the query itself contains the word.
const ACCESSORY = new Set([
  "custodia", "cover", "case", "adapter", "hub", "dock", "supporto", "cavo", "kabel",
  // Replacement remotes: "LG G6 65"" must not match the remote control of a TV.
  "telecomando", "telecommande", "fernbedienung",
]);
// German compounds end in the accessory word ("Schutzhülle", "Tischständer", "Ersatzfernbedienung"); matched as a suffix.
const ACCESSORY_SUFFIX = ["hulle", "huelle", "hullen", "huellen", "folie", "stander", "tasche", "kabel", "fernbedienung"];
// Two-word accessory names, matched on consecutive tokens.
const ACCESSORY_PHRASES: [string, string][] = [["remote", "control"]];

function isAccessoryToken(t: string): boolean {
  return ACCESSORY.has(t) || ACCESSORY_SUFFIX.some((s) => t.length > s.length && t.endsWith(s));
}

// True when an ordered token list names an accessory, by one word or by an accessory phrase.
function namesAccessory(tokens: string[]): boolean {
  return tokens.some(isAccessoryToken) || tokens.some((t, i) => ACCESSORY_PHRASES.some(([a, b]) => t === a && tokens[i + 1] === b));
}

const STOP = new Set(["di", "da", "con", "per", "und", "mit", "fur", "the", "for", "of", "and", "il", "la", "e", "en", "de", "a"]);

// Lower case, accents removed, ß as ss, "16 GB" written as "16gb", "M5 Pro" written as "m5pro".
export function normalizeText(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/(\d+)\s*(gb|tb)\b/g, "$1$2")
    .replace(/\b(m\d+)\s+(pro|max|ultra)\b/g, "$1$2");
}

export function tokenize(raw: string): string[] {
  return normalizeText(raw).split(/[^a-z0-9]+/).filter(Boolean);
}

// Accepted GB values for a capacity token. 1 TB matches 1000 GB (decimal) or 1024 GB (binary).
function capValues(token: string): number[] | null {
  const m = token.match(CAP_RE);
  if (!m) return null;
  const n = Number(m[1]);
  return m[2] === "gb" ? [n] : [n * 1000, n * 1024];
}

function classify(token: string): Kind {
  if (CAP_RE.test(token)) return "cap";
  if (CHIP_RE.test(token)) return "chip";
  if (YEAR_RE.test(token)) return "year";
  if (/\d/.test(token)) return "model";
  return "word";
}

function chipLabel(token: string): string {
  const m = token.match(/^m(\d+)(pro|max|ultra)?$/);
  if (!m) return token.toUpperCase();
  const suffix = m[2] ? " " + m[2][0].toUpperCase() + m[2].slice(1) : "";
  return `M${m[1]}${suffix}`;
}

function displayLabel(kind: Kind, token: string): string {
  switch (kind) {
    case "cap": {
      const m = token.match(CAP_RE)!;
      return `${m[1]} ${m[2].toUpperCase()}`;
    }
    case "chip":
      return chipLabel(token);
    case "model":
      return token.toUpperCase();
    default:
      return token;
  }
}

// Reads bare numbers in a query as memory / storage sizes. Returns bare token -> "<n>gb".
//  - Two bare numbers that are both RAM-like or storage-like: the smaller is RAM, the larger is storage
//    ("Mac mini 24 512" -> 24 GB + 512 GB, "Mac mini 2026 16 256" -> 16 GB + 256 GB).
//  - A lone RAM-like number next to a storage capacity ("32 1tb") is RAM.
//  - A lone 256, 512, 1024 or 2048 is storage ("iPhone 17 256" -> model 17 + 256 GB).
// Years (2020-2035 and other 19xx/20xx) are never capacities.
function promoteBareCapacities(tokens: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const bare = [...new Set(tokens.filter((t) => /^\d+$/.test(t) && !YEAR_RE.test(t)))];
  const isRamOrStorage = (t: string) => RAM_GB.has(Number(t)) || STORAGE_GB.has(Number(t));
  if (bare.length === 2 && bare.every(isRamOrStorage)) {
    const [a, b] = bare.map(Number).sort((x, y) => x - y);
    if (a !== b) {
      out.set(String(a), `${a}gb`);
      out.set(String(b), `${b}gb`);
    }
    return out;
  }
  const hasStorageCap = tokens.some((t) => {
    const m = t.match(CAP_RE);
    return m !== null && (m[2] === "tb" || Number(m[1]) >= 256);
  });
  for (const t of bare) {
    const v = Number(t);
    if (LONE_STORAGE_GB.has(v)) out.set(t, `${v}gb`);
    else if (RAM_GB.has(v) && hasStorageCap) out.set(t, `${v}gb`);
  }
  return out;
}

function queryFeatures(query: string): Feature[] {
  const seen = new Set<string>();
  const out: Feature[] = [];
  const tokens = tokenize(query);
  const promoted = promoteBareCapacities(tokens);
  for (const raw of tokens) {
    if (STOP.has(raw)) continue;
    const token = promoted.get(raw) ?? raw;
    if (seen.has(token)) continue;
    seen.add(token);
    const kind = classify(token);
    out.push({ kind, token, label: displayLabel(kind, token), gb: kind === "cap" ? capValues(token)! : undefined });
  }
  return out;
}

export function extractAttributes(query: string): Attributes {
  const feats = queryFeatures(query);
  const pick = (kind: Kind) => feats.filter((f) => f.kind === kind).map((f) => f.label);
  return {
    words: feats.filter((f) => f.kind === "word").map((f) => f.token),
    capacities: pick("cap"),
    chips: pick("chip"),
    models: pick("model"),
    years: pick("year"),
  };
}

// Screen sizes that may stand alone as a model token ("65" in "LG G6 65") and sit inside a manufacturer code ("OLED65G67LW").
// Units only: single letters like "g" are left out because they are also series letters ("65G6").
const UNIT_RUNS = new Set(["w", "kw", "v", "hz", "mah", "wh", "mm", "cm", "gb", "tb", "kg", "db"]);
const SCREEN_SIZES = new Set(["42", "48", "50", "55", "65", "75", "77", "83", "85", "98"]);
// A query model token made of one letter run and one digit run, e.g. "g6", "rtx5070".
const CODE_RE = /^([a-z]+)(\d+)$/;

// Letter and digit runs of a token: "oled65g67lw" -> ["oled", "65", "g", "67", "lw"].
function runsOf(token: string): string[] {
  return token.match(/[a-z]+|\d+/g) ?? [];
}

// True when a code in the title has the query's letters followed by digits that start with the query's digits,
// and the letter run is the first of the code or follows a digit run (the screen size): "G6" in "OLED65G67LW".
function codeMatches(token: string, codes: string[][]): boolean {
  const m = token.match(CODE_RE);
  if (!m) return false;
  const [, letters, digits] = m;
  return codes.some((runs) =>
    runs.some((r, i) => {
      const next = runs[i + 1];
      if (r !== letters || next === undefined || !/^\d+$/.test(next) || !next.startsWith(digits)) return false;
      return i === 0 || /^\d+$/.test(runs[i - 1]);
    }),
  );
}

// Series codes of a title: a digit run, one letter, a digit run, e.g. 65 C 6 in "OLED65C6ELB". Returns [letter, digits].
function seriesCodes(codes: string[][]): [string, string][] {
  const out: [string, string][] = [];
  for (const runs of codes) {
    runs.forEach((r, i) => {
      const next = runs[i + 1];
      if (i > 0 && /^\d+$/.test(runs[i - 1]) && /^[a-z]$/.test(r) && next !== undefined && /^\d+$/.test(next)) out.push([r, next]);
    });
  }
  return out;
}

interface TitleIndex {
  tokens: Set<string>;
  codes: string[][]; // letter and digit runs of each title token
  compact: string; // all letters and digits, no separators
  capTokens: string[];
  caps: number[][];
  chips: string[];
  models: string[];
}

function indexTitle(title: string): TitleIndex {
  const tokens = tokenize(title);
  const capTokens = tokens.filter((t) => CAP_RE.test(t));
  return {
    tokens: new Set(tokens),
    codes: tokens.map(runsOf),
    compact: normalizeText(title).replace(/[^a-z0-9]/g, ""),
    capTokens,
    caps: capTokens.map((t) => capValues(t)!),
    chips: tokens.filter((t) => CHIP_RE.test(t)),
    models: tokens.filter((t) => classify(t) === "model"),
  };
}

function present(f: Feature, idx: TitleIndex): boolean {
  switch (f.kind) {
    case "cap":
      return idx.caps.some((vals) => vals.some((v) => f.gb!.includes(v)));
    case "chip":
      return idx.chips.includes(f.token);
    case "model":
      if (idx.tokens.has(f.token)) return true;
      // "iphone15" in the query also matches "iPhone 15" in the title.
      if (/[a-z]/.test(f.token) && idx.compact.includes(f.token)) return true;
      // "65" matches inside a code ("OLED65G67LW"); "g6" matches the code's letter and digits ("G67").
      // ...but not when the number is a unit value ("65W" charger, "65Hz").
      if (SCREEN_SIZES.has(f.token)) {
        return idx.codes.some((runs) => runs.some((r, i) => r === f.token && !UNIT_RUNS.has(runs[i + 1] ?? "")));
      }
      return codeMatches(f.token, idx.codes);
    default:
      return idx.tokens.has(f.token);
  }
}

// Letters of a model token, used to spot another model of the same line, e.g. "1000xm4" for "1000xm5".
function skeleton(token: string): string {
  return token.replace(/[^a-z]/g, "");
}

// `title` is the product title. `extra` is other card or page text (spec line, variation text):
// a feature may be found in either, but conflicts are read from the title alone.
export function matchTitle(query: string, title: string, extra = ""): MatchResult {
  const features = queryFeatures(query);
  const titleIdx = indexTitle(title);
  const idx = extra ? indexTitle(`${title} ${extra}`) : titleIdx;

  // A query that itself names an accessory ("custodia Mac mini") accepts accessory titles.
  const queryNamesAccessory = namesAccessory(tokenize(query));
  if (!queryNamesAccessory && namesAccessory(tokenize(title))) {
    return { accepted: false, score: 0, matched: [], conflicts: [], rejected: "accessory", needsCheck: false };
  }
  // Years only add to the score. Everything else (words, capacities, chips, models) must be in the text:
  // without the product words, "Mac mini M4 16GB 256GB" would also accept an iMac or MacBook Air.
  const required = features.filter((f) => f.kind !== "year");
  if (required.length === 0) {
    return { accepted: false, score: 0, matched: [], conflicts: [], rejected: "no_features", needsCheck: false };
  }

  const conflicts: string[] = [];
  const missing = required.filter((f) => !present(f, idx));

  // Chip: the title shows a different chip than the query asks for.
  const queryChips = features.filter((f) => f.kind === "chip").map((f) => f.token);
  if (queryChips.length > 0) {
    for (const c of titleIdx.chips) if (!queryChips.includes(c)) conflicts.push(chipLabel(c));
  }

  // Capacity: the query value is absent and the title shows other values.
  const capFeats = features.filter((f) => f.kind === "cap");
  if (capFeats.some((f) => !present(f, idx))) {
    titleIdx.capTokens.forEach((t, i) => {
      const vals = titleIdx.caps[i];
      if (!capFeats.some((f) => vals.some((v) => f.gb!.includes(v)))) conflicts.push(displayLabel("cap", t));
    });
  }

  // Series: the title's code gives another letter for the query's series ("OLED65C6" for "G6").
  for (const f of required.filter((f) => f.kind === "model")) {
    const sm = f.token.match(/^([a-z])(\d+)$/);
    if (!sm) continue;
    for (const [l, d] of seriesCodes(titleIdx.codes)) {
      if (l !== sm[1] && d.startsWith(sm[2])) conflicts.push(`${l.toUpperCase()}${d}`);
    }
  }

  // Model: the title shows another model of the same line for a model the query lacks.
  for (const f of required.filter((f) => f.kind === "model" && !present(f, idx))) {
    const sk = skeleton(f.token);
    if (!sk) continue;
    for (const m of titleIdx.models) {
      if (m !== f.token && skeleton(m) === sk && /[a-z]/.test(m)) conflicts.push(displayLabel("model", m));
    }
  }

  const matched = features.filter((f) => present(f, idx)).map((f) => f.label);
  const score = matched.length / features.length;

  let rejected: MatchResult["rejected"];
  if (missing.length > 0) rejected = "missing";
  else if (conflicts.length > 0) rejected = "conflict";

  // Only capacities or chips absent, and the title says nothing against them: worth a product-page check.
  // Or only product words absent (the brand, e.g. "lg") while a model matched inside a manufacturer code:
  // the product page must name the brand before the title is accepted.
  const brandOnly =
    missing.length > 0 &&
    missing.every((f) => f.kind === "word") &&
    required.some((f) => f.kind === "model" && present(f, titleIdx) && !titleIdx.tokens.has(f.token));
  const needsCheck =
    missing.length > 0 &&
    conflicts.length === 0 &&
    (missing.every((f) => f.kind === "cap" || f.kind === "chip") || brandOnly);

  return {
    accepted: rejected === undefined,
    score: Math.round(score * 1000) / 1000,
    matched,
    conflicts: rejected === undefined ? [] : [...new Set(conflicts)],
    rejected,
    needsCheck,
  };
}
