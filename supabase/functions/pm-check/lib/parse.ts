import { parseProductPage } from "./jsonld.ts";
import type { ParseResult } from "./types.ts";

// Every shop is read the same way: JSON-LD product data, cross-checked with the price meta tags.
export function parsePage(html: string): ParseResult {
  return parseProductPage(html);
}
