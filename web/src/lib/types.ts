export type Currency = "CHF" | "EUR";
export type Condition = "new" | "used";
/** key of the shops table: "generic", or "custom_<name>" for a shop the user added */
export type Source = string;
export type AlertKind = "below_target" | "drop_pct" | "new_low" | "back_in_stock";

export interface Tracker {
  id: string;
  source: Source;
  url: string;
  title: string | null;
  interval_minutes: number;
  active: boolean;
  last_status: string | null;
  last_checked_at: string | null;
  next_check_at: string | null;
  consecutive_failures: number;
  last_price: number | null;
  last_currency: Currency | null;
  last_price_chf: number | null;
  last_price_eur: number | null;
  last_availability: string | null;
  last_used_price: number | null;
  last_used_currency: Currency | null;
  last_used_price_chf: number | null;
  last_used_price_eur: number | null;
  last_used_seller: string | null;
}

// ECB reference rate: 1 EUR = rate CHF. Null when no rate is stored yet.
export interface FxInfo {
  rate: number;
  date: string;
  source: string;
}

// Lowest offer across CHF and EUR, compared in CHF.
export interface Best {
  currency: Currency;
  price: number;
  price_chf: number | null;
  price_eur: number | null;
  tracker_id: string;
  source: Source;
  seller?: string | null;
}

export interface ProductSummary {
  id: string;
  name: string;
  target_price: number | null;
  target_currency: Currency | null;
  target_price_chf: number | null;
  target_price_eur: number | null;
  image_url: string | null;
  created_at: string;
  trackers: Tracker[];
  best_new: Best | null;
  best_used: Best | null;
  lowest_new: { currency: Currency; price: number; day: string; price_chf: number | null; price_eur: number | null }[];
  spark_new: { currency: Currency; day: string; price: number; price_chf: number | null; price_eur: number | null }[];
}

export interface Alert {
  id: string;
  kind: AlertKind;
  condition: Condition;
  threshold: number | null;
  active: boolean;
}

export interface PricePoint {
  tracker_id: string;
  condition: Condition;
  ts: string;
  price: number;
  currency: Currency;
  price_chf: number | null;
  price_eur: number | null;
}

export interface ProductDetail {
  fx: FxInfo | null;
  product: {
    id: string;
    name: string;
    target_price: number | null;
    target_currency: Currency | null;
    target_price_chf: number | null;
    target_price_eur: number | null;
    image_url: string | null;
  };
  days: number;
  trackers: Tracker[];
  alerts: Alert[];
  points: PricePoint[];
}

export interface StatusTracker {
  id: string;
  product_id: string;
  product_name: string;
  source: Source;
  url: string;
  active: boolean;
  last_status: string | null;
  last_checked_at: string | null;
  consecutive_failures: number;
  last_24h: { ok: number; blocked: number; error: number };
}

// Search by name. Shop keys come from the API (pricemon.shops).
export type ShopKey = string;

export interface SearchCandidate {
  title: string;
  url: string;
  price: number | null;
  currency: Currency | null;
  price_chf: number | null;
  price_eur: number | null;
  ean_match: boolean; // same GTIN as a candidate on another shop
}

export interface SearchResult {
  resolution_id: string;
  understood: string;
  sources: Record<ShopKey, SearchCandidate[]>;
  shops: { key: ShopKey; label: string }[];
  notes: string[];
  fx: FxInfo | null;
}

export interface FollowResult {
  product_id: string;
  added: number;
  skipped: number;
}

export interface StatusResponse {
  last_run: { started_at: string; finished_at: string | null; ok: boolean } | null;
  trackers: StatusTracker[];
}

// pm-api "health": server time, last automatic run, newest check and failing active trackers.
export interface HealthInfo {
  now: string;
  last_run: { started_at: string; finished_at: string | null; ok: boolean } | null;
  last_checked_at: string | null;
  failing: number;
}

// pm-api "refresh_progress": targets checked since the refresh started.
export interface RefreshProgress {
  total: number;
  done: number;
  pending: number;
  failed: number;
}

export interface ShopInfo {
  key: string;
  label: string;
  host: string | null;
  country: string | null;
  currency: string | null;
  kind: "builtin" | "custom";
  enabled: boolean;
  fetch_path: "A" | "B";
  last_search_status: "funziona" | "bloccato" | "nessun risultato leggibile" | null;
  last_search_at: string | null;
  notes: string | null;
  trackers: number;
}

export interface ShopsResponse {
  shops: ShopInfo[];
}

// Result of add_shop / retest_shop: the four checks, each with its plain-Italian message.
export interface ShopCheckStep {
  step: number;
  name: string;
  status: "ok" | "fail" | "skipped";
  message: string;
}

export interface ShopCheck {
  key: string;
  host: string;
  ok: boolean;
  enabled: boolean;
  status: "funziona" | "bloccato" | "nessun risultato leggibile";
  notes: string;
  steps: ShopCheckStep[];
}

// A candidate found by rediscovery, waiting for the user (list_proposals). Prices are as the shop shows them.
export interface Proposal {
  id: string;
  product_id: string;
  product: string;
  shop: string;
  url: string;
  title: string | null;
  price: number | null;
  currency: Currency | null;
  reason: string | null;
  price_chf: number | null;
  price_eur: number | null;
}
