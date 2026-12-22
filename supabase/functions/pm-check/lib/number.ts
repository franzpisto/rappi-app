// Shared price-number and currency helpers. Pure functions, no imports.

// Parses a price string such as "1.709,22", "1’699.00", "1'699.00", "1,699.00",
// "1 699,00", "CHF 1699", "1699" into a number. Returns null when no sane number is found.
export function parsePriceNumber(raw: string | number | null | undefined): number | null {
  if (typeof raw === "number") return Number.isFinite(raw) && raw > 0 ? raw : null;
  if (typeof raw !== "string") return null;

  // Keep only digits and separators; drop currency words, spaces, apostrophes (incl. ’ and ‘), nbsp.
  if (/^\s*[-−]/.test(raw)) return null; // negative prices are never valid
  // First number-like token: grouped thousands (1.709,22 / 1’699.00 / 1 699,00) or a plain number.
  const m = raw.match(/\d{1,3}(?:[’'‘.,\s  ]\d{3})+(?:[.,]\d{1,2})?(?!\d)|\d+(?:[.,]\d{1,2})?(?!\d)/);
  if (!m) return null;
  const s = m[0].replace(/[’'‘\s  ]/g, "");

  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  let normalized: string;

  if (lastDot >= 0 && lastComma >= 0) {
    // Both present: the one that appears last is the decimal separator.
    const decSep = lastDot > lastComma ? "." : ",";
    const thouSep = decSep === "." ? "," : ".";
    normalized = s.split(thouSep).join("").replace(decSep, ".");
  } else if (lastDot >= 0 || lastComma >= 0) {
    const sep = lastDot >= 0 ? "." : ",";
    const parts = s.split(sep);
    if (parts.length > 2) {
      // Repeated separator: thousands grouping, e.g. "1.699.000".
      normalized = parts.join("");
    } else {
      const frac = parts[1];
      // Exactly 3 digits after a single separator: thousands grouping ("1.699", "1’699").
      // 1 or 2 digits: decimal ("1699.00", "1699,5").
      if (frac.length === 3) normalized = parts.join("");
      else normalized = parts[0] + "." + frac;
    }
  } else {
    normalized = s;
  }

  const n = Number(normalized);
  if (!Number.isFinite(n) || n <= 0 || n > 10_000_000) return null;
  return Math.round(n * 100) / 100;
}

// Reads the currency from a symbol or code in the same text as the price.
// Returns null when the text has no recognised currency (never guess from the domain).
export function parseCurrency(text: string | null | undefined): "CHF" | "EUR" | null {
  if (!text) return null;
  if (/€|\bEUR\b/i.test(text)) return "EUR";
  if (/\bCHF\b|\bFr\.|\bSFr\b/i.test(text)) return "CHF";
  return null;
}

// Generic 3-letter ISO currency code (used for JSON-LD priceCurrency).
export function normalizeCurrencyCode(code: unknown): string | null {
  if (typeof code !== "string") return null;
  const c = code.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(c) ? c : null;
}
