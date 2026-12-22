// Search-by-name helpers for the Telegram bot: candidate list, callback data, message text, keyboard.
// Pure functions; imports only the shared formatting helpers.
import { formatPrice, sourceLabel } from "./format.ts";

// Shops of a result in a fixed (alphabetical) order, so candidate indexes stay stable.
export const sourcesOf = (result: any): string[] => Object.keys(result?.sources ?? {}).sort();

// At most this many candidates per shop in a message, so the text stays under Telegram's 4096 characters.
export const MAX_PER_SHOP_IN_BOT = 2;

export interface Candidate {
  title: string;
  url: string;
  external_id: string | null;
  price: number | null;
  currency: string | null;
  score?: number;
  matched?: string[];
  conflicts?: string[];
  ean_match?: boolean;
}

export interface Flat {
  index: number; // position in the flat list; used in callback data
  source: string;
  cand: Candidate;
}

export type Action = { kind: "pick"; index: number } | { kind: "best" } | { kind: "cancel" };

export function flattenCandidates(result: any): Flat[] {
  const out: Flat[] = [];
  for (const source of sourcesOf(result)) {
    const list = Array.isArray(result?.sources?.[source]) ? result.sources[source] : [];
    let taken = 0;
    for (const c of list) {
      if (taken >= MAX_PER_SHOP_IN_BOT) break;
      if (c && typeof c.url === "string") {
        out.push({ index: out.length, source, cand: c });
        taken++;
      }
    }
  }
  return out;
}

// First candidate of each shop (lists are already best first).
export function bestPerSource(result: any): Flat[] {
  const seen = new Set<string>();
  return flattenCandidates(result).filter((f) => {
    if (seen.has(f.source)) return false;
    seen.add(f.source);
    return true;
  });
}

// "k:<uuid>:<n>" / "k:<uuid>:b" / "k:<uuid>:x": at most 42 bytes, under Telegram's 64-byte limit.
export function callbackData(resolutionId: string, action: Action): string {
  const code = action.kind === "pick" ? String(action.index) : action.kind === "best" ? "b" : "x";
  return `k:${resolutionId}:${code}`;
}

export function parseCallback(data: unknown): { id: string; action: Action } | null {
  if (typeof data !== "string") return null;
  const m = /^k:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):(\d{1,3}|b|x)$/i.exec(data);
  if (!m) return null;
  const code = m[2];
  if (code === "b") return { id: m[1], action: { kind: "best" } };
  if (code === "x") return { id: m[1], action: { kind: "cancel" } };
  return { id: m[1], action: { kind: "pick", index: Number(code) } };
}

// Product name = the query as typed, whitespace collapsed and length capped.
export function cleanProductName(query: string): string {
  return query.replace(/\s+/g, " ").trim().slice(0, 120);
}

// Title shortened for the message (about 70 characters).
export function shortTitle(title: string, max = 70): string {
  const t = title.replace(/\s+/g, " ").trim();
  return t.length <= max ? t : t.slice(0, max - 1).trimEnd() + "…";
}

// "Ho capito" line: words, chips, models, capacities, years, separated by " · ".
export function understoodLine(attrs: any, query: string): string {
  const words = Array.isArray(attrs?.words) && attrs.words.length > 0
    ? attrs.words.join(" ").replace(/^./, (c: string) => c.toUpperCase())
    : null;
  const parts = [
    words,
    ...(attrs?.chips ?? []),
    ...(attrs?.models ?? []),
    ...(attrs?.capacities ?? []),
    ...(attrs?.years ?? []),
  ].filter((p): p is string => typeof p === "string" && p.length > 0);
  return parts.length > 0 ? parts.join(" · ") : query;
}

// Sources with no candidates: "unavailable" when pm-resolve reported a problem for that shop, else no exact match.
function emptySourceText(source: string, notes: string[]): string {
  const problem = notes.some((n) => n.startsWith(`${source}:`));
  return problem ? "ricerca non disponibile in questo momento" : "nessuna variante esatta trovata";
}

export function searchText(result: any): string {
  const notes: string[] = Array.isArray(result?.notes) ? result.notes : [];
  const flat = flattenCandidates(result);
  const lines = [`Ho capito: ${understoodLine(result?.attributes, result?.query ?? "")}`];
  for (const source of sourcesOf(result)) {
    lines.push("", sourceLabel(source, ""));
    const list = flat.filter((f) => f.source === source);
    if (list.length === 0) {
      lines.push(`  ${emptySourceText(source, notes)}`);
      continue;
    }
    for (const f of list) {
      lines.push(`  ${shortTitle(f.cand.title)}${f.cand.ean_match ? " (stesso codice EAN)" : ""}`);
      const price = f.cand.price !== null && f.cand.price !== undefined && f.cand.currency
        ? formatPrice(Number(f.cand.price), f.cand.currency)
        : "prezzo non visibile nella ricerca";
      lines.push(`  ${price}`);
    }
  }
  return lines.join("\n");
}

// Inline keyboard: one button per candidate, then "Segui i migliori" and "Annulla".
// Returns null when there is no candidate (no buttons to show).
export function searchKeyboard(resolutionId: string, result: any): { text: string; callback_data: string }[][] | null {
  const flat = flattenCandidates(result);
  if (flat.length === 0) return null;
  const rows: { text: string; callback_data: string }[][] = flat.map((f) => {
    const price = f.cand.price !== null && f.cand.price !== undefined && f.cand.currency
      ? " " + formatPrice(Number(f.cand.price), f.cand.currency)
      : "";
    return [{
      text: `Segui ${sourceLabel(f.source, "")}${price}`,
      callback_data: callbackData(resolutionId, { kind: "pick", index: f.index }),
    }];
  });
  const best = bestPerSource(result);
  if (best.length > 1) {
    rows.push([{ text: "Segui i migliori", callback_data: callbackData(resolutionId, { kind: "best" }) }]);
  }
  rows.push([{ text: "Annulla", callback_data: callbackData(resolutionId, { kind: "cancel" }) }]);
  return rows;
}

export function followedText(productName: string, added: Flat[], already: Flat[]): string {
  const lines: string[] = [];
  if (added.length > 0) {
    const shops = added.map((f) => sourceLabel(f.source, "")).join(", ");
    lines.push(`Seguo "${productName}" su ${shops}. Il primo controllo parte a breve.`);
  }
  if (already.length > 0) {
    lines.push(`Gia' seguito: ${already.map((f) => sourceLabel(f.source, "")).join(", ")}.`);
  }
  return lines.join("\n");
}
