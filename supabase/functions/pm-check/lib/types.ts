export type Availability = "in_stock" | "out_of_stock" | "unknown";

// A used / refurbished offer. Stored separately from the new price (condition = 'used').
export interface UsedOffer {
  price: number;
  currency: string;
  seller?: string;
  note?: string; // condition text shown on the page, e.g. "Gebraucht - sehr gut"
}

export interface ParsedOffer {
  // New-condition price. null only when the page has no new offer (note "no_new_offer").
  price: number | null;
  currency: string | null;
  availability: Availability;
  seller?: string;
  title?: string;
  gtin?: string;
  mpn?: string;
  note?: string;
  used?: UsedOffer;
}

export type FailureStatus = "blocked" | "parse_error";

export interface ParseFailure {
  ok: false;
  status: FailureStatus;
  reason: string;
  // Set when the page was readable and showed availability even though no price was found.
  availability?: Availability;
  title?: string;
}

export type ParseResult = { ok: true; offer: ParsedOffer } | ParseFailure;

// Product name used by pm-telegram until the first successful check replaces it with the page title.
export const PLACEHOLDER_PRODUCT_NAME = "(in attesa del primo controllo)";

export const CHALLENGE_TITLE_RE =
  /just a moment|attention required|robot check|access denied|captcha|are you a human|pardon our interruption|verify you are human/i;
