// Product image of a shop page: JSON-LD Product.image first, then og:image.
// Placeholders, data: URIs and SVG logos are ignored. Pure functions, no imports.

const PLACEHOLDER_RE = /placeholder/i;

// Every Product or ProductGroup node in the JSON-LD tree (arrays, @graph and nested objects).
function productNodes(v: unknown, out: Record<string, unknown>[], depth = 0): void {
  if (depth > 8 || v === null || typeof v !== "object") return;
  if (Array.isArray(v)) {
    for (const x of v) productNodes(x, out, depth + 1);
    return;
  }
  const o = v as Record<string, unknown>;
  const t = o["@type"];
  const types = Array.isArray(t) ? t : [t];
  if (types.some((x) => typeof x === "string" && (x === "Product" || x === "ProductGroup" || x.endsWith("/Product") || x.endsWith("/ProductGroup")))) {
    out.push(o);
  }
  for (const [k, x] of Object.entries(o)) if (k !== "image" && typeof x === "object") productNodes(x, out, depth + 1);
}

// The URL strings of an image value: a string, an ImageObject (url / contentUrl) or an array of either.
function imageUrlsOf(v: unknown, out: string[] = [], depth = 0): string[] {
  if (depth > 3 || v === null || v === undefined) return out;
  if (typeof v === "string") {
    if (v.trim()) out.push(v.trim());
  } else if (Array.isArray(v)) {
    for (const x of v) imageUrlsOf(x, out, depth + 1);
  } else if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    imageUrlsOf(o.url ?? o.contentUrl ?? null, out, depth + 1);
  }
  return out;
}

// Absolute http(s) URL of the candidate, or null when it is not a usable product photo.
function usableImage(raw: string, pageUrl: string): string | null {
  if (raw.length > 2000 || raw.toLowerCase().startsWith("data:")) return null;
  let u: URL;
  try {
    u = new URL(raw, pageUrl);
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  if (PLACEHOLDER_RE.test(u.href)) return null;
  if (/\.svg$/i.test(u.pathname)) return null;
  return u.href;
}

export function extractProductImage(html: string, pageUrl: string): string | null {
  for (const m of html.matchAll(/<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(m[1].trim());
    } catch {
      continue; // malformed block: skip
    }
    const nodes: Record<string, unknown>[] = [];
    productNodes(parsed, nodes);
    for (const node of nodes) {
      for (const raw of imageUrlsOf(node.image)) {
        const ok = usableImage(raw, pageUrl);
        if (ok) return ok;
      }
    }
  }
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    if (!/(?:property|name)\s*=\s*["']og:image(?::secure_url)?["']/i.test(tag)) continue;
    const content = tag.match(/content\s*=\s*["']([^"']*)["']/i)?.[1];
    if (!content) continue;
    const ok = usableImage(content.replace(/&amp;/g, "&").trim(), pageUrl);
    if (ok) return ok;
  }
  return null;
}
