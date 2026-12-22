// GTIN / EAN helpers. Pure functions, no imports.
// Shops print the same product with different digit counts (EAN-13 with a leading 0, UPC-A without it),
// so comparisons use one canonical 14-digit form. A GTIN mismatch alone is never a rejection: country
// editions can carry different codes.

// Digits only, left-padded to 14. Returns null unless the length is 8, 12, 13 or 14 and the check digit is valid.
export function normalizeGtin(raw: unknown): string | null {
  if (typeof raw === "number") raw = String(raw);
  if (typeof raw !== "string") return null;
  const d = raw.replace(/\D/g, "");
  if (![8, 12, 13, 14].includes(d.length)) return null;
  let sum = 0;
  for (let i = 0; i < d.length - 1; i++) {
    const n = Number(d[d.length - 2 - i]);
    sum += i % 2 === 0 ? n * 3 : n;
  }
  if ((10 - (sum % 10)) % 10 !== Number(d[d.length - 1])) return null;
  return d.padStart(14, "0");
}

// Form stored in pricemon.trackers.gtin: digits only, a 12-digit UPC-A left-padded to 13 (EAN-13 form),
// 8, 13 and 14 digits kept as they are. Any other length is not stored (null).
export function storageGtin(raw: unknown): string | null {
  if (typeof raw === "number") raw = String(raw);
  if (typeof raw !== "string") return null;
  const d = raw.replace(/\D/g, "");
  if (d.length === 12) return "0" + d;
  if ([8, 13, 14].includes(d.length)) return d;
  return null;
}
