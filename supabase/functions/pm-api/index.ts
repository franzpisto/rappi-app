// pm-api: JSON API for the rappi web app (single owner). Schema pricemon is not exposed via PostgREST,
// so all data access goes through the same direct Postgres connection used by pm-telegram.
import { createClient } from "@supabase/supabase-js";
import postgres from "postgres";
import {
  candidatesBySource,
  cleanProductName,
  notesOf,
  understoodLine,
} from "./lib/resolve.ts";

const ALLOWED_ORIGINS = [Deno.env.get("APP_ORIGIN") ?? "http://localhost:5173", "http://localhost:5173"];
const INTERVALS = [15, 30, 60, 120, 360, 1440];
const KINDS = ["below_target", "drop_pct", "new_low", "back_in_stock"];
const CONDITIONS = ["new", "used"];
const CURRENCIES = ["CHF", "EUR"];

const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, {
  max: 1,
  prepare: false, // required when connected through the transaction pooler
  idle_timeout: 5,
  connect_timeout: 15,
});

class ApiError extends Error {
  constructor(public status: number, public code: string, public field?: string) {
    super(code);
  }
}
const bad = (field?: string) => new ApiError(400, "invalid_input", field);

function corsHeaders(origin: string | null): Record<string, string> {
  const h: Record<string, string> = {
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-rappi-secret",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
  if (origin && ALLOWED_ORIGINS.includes(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}

function respond(body: unknown, status: number, headers: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...headers, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

// Constant-time comparison (same helper as pm-telegram).
function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

// Reads a secret from Supabase Vault through the DB connection. Never logged.
async function vaultSecret(name: string): Promise<string | null> {
  const rows = await sql`select decrypted_secret from vault.decrypted_secrets where name = ${name}`;
  const v = rows[0]?.decrypted_secret;
  return typeof v === "string" && v.length > 0 ? v : null;
}

// Owner id from settings.owner_user_id. "pending" is a claim in progress, not an owner.
async function ownerId(): Promise<string | null> {
  const rows = await sql`select value from pricemon.settings where key = 'owner_user_id'`;
  let v: unknown = rows[0]?.value ?? null;
  if (typeof v === "string" && v.startsWith('"')) {
    try {
      v = JSON.parse(v);
    } catch {
      // keep the raw value
    }
  }
  return typeof v === "string" && v.length > 0 && v !== "pending" ? v : null;
}

async function authenticate(req: Request): Promise<string> {
  const m = (req.headers.get("authorization") ?? "").match(/^Bearer\s+(\S+)$/i);
  if (!m) throw new ApiError(401, "unauthorized");
  const client = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const { data, error } = await client.auth.getUser(m[1]);
  if (error || !data?.user) throw new ApiError(401, "unauthorized");
  const owner = await ownerId();
  if (owner === null || owner !== data.user.id) throw new ApiError(403, "forbidden");
  return data.user.id;
}

// ---------- validation helpers ----------

const num = (v: unknown): number | null => (v === null || v === undefined || v === "" ? null : Number(v));

function reqString(v: unknown, field: string, max = 200): string {
  if (typeof v !== "string") throw bad(field);
  const s = v.trim();
  if (s.length < 1 || s.length > max) throw bad(field);
  return s;
}

function uuid(v: unknown, field: string): string {
  if (typeof v !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) throw bad(field);
  return v;
}

function optPrice(v: unknown, field: string): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || n < 0 || n > 1_000_000) throw bad(field);
  return Math.round(n * 100) / 100;
}

function optCurrency(v: unknown, field: string): string | null {
  if (v === null || v === undefined || v === "") return null;
  if (typeof v !== "string" || !CURRENCIES.includes(v)) throw bad(field);
  return v;
}

function targetPair(price: number | null, currency: string | null): { price: number | null; currency: string | null } {
  if (price === null) return { price: null, currency: null };
  if (currency === null) throw bad("target_currency");
  return { price, currency };
}

function oneOf(v: unknown, list: readonly (string | number)[], field: string): any {
  if (!list.includes(v as string | number)) throw bad(field);
  return v;
}

// Only https links to a product page. Credentials and odd hosts are refused.
function parseShopUrl(raw: unknown): URL {
  if (typeof raw !== "string") throw bad("url");
  const s = raw.trim();
  if (s.length < 10 || s.length > 2000) throw bad("url");
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw bad("url");
  }
  if (u.protocol !== "https:" || u.username || u.password || !u.hostname.includes(".")) throw bad("url");
  return u;
}

// Shop key from the shops table: the row whose host the URL is on (longest host wins). Unknown hosts: generic.
async function sourceFromUrl(u: URL): Promise<string> {
  const h = u.hostname.toLowerCase().replace(/\.$/, "");
  const within = (d: string) => h === d || h.endsWith("." + d);
  const rows = await sql`select key, host from pricemon.shops where host is not null`;
  const hit = rows
    .filter((r: any) => within(String(r.host)))
    .sort((a: any, b: any) => String(b.host).length - String(a.host).length)[0];
  return hit ? String(hit.key) : "generic";
}

// Enabled shops, by label.
async function shopList(): Promise<{ key: string; label: string }[]> {
  const rows = await sql`select key, label from pricemon.shops where enabled and kind = 'custom'`;
  return rows
    .map((r: any) => ({ key: String(r.key), label: String(r.label) }))
    .sort((a: any, b: any) => a.label.localeCompare(b.label));
}

async function productRow(id: string): Promise<any> {
  const rows = await sql`select id, name, target_price, target_currency, image_url from pricemon.products where id = ${id} and active`;
  if (rows.length === 0) throw new ApiError(404, "not_found");
  return rows[0];
}

// Global check interval (pricemon.settings, key check_interval_minutes). Falls back to 120 when unset or invalid.
async function checkIntervalMinutes(): Promise<number> {
  const rows = await sql`select value from pricemon.settings where key = 'check_interval_minutes'`;
  let v: unknown = rows[0]?.value ?? null;
  if (typeof v === "string") v = Number(v);
  return typeof v === "number" && INTERVALS.includes(v) ? v : 120;
}

async function trackerRow(id: string): Promise<any> {
  const rows = await sql`select id, product_id, active from pricemon.trackers where id = ${id}`;
  if (rows.length === 0) throw new ApiError(404, "not_found");
  return rows[0];
}

// ---------- currency ----------
// ECB reference rates from pricemon.fx_rates: 1 EUR = rate CHF. Loaded once per request.

type FxDay = { d: string; rate: number };
type Fx = { days: FxDay[]; latest: FxDay | null; source: string };

async function loadFx(): Promise<Fx> {
  const rows = await sql`
    select rate_date::text as d, rate::float8 as rate, source
    from pricemon.fx_rates where base = 'EUR' and quote = 'CHF' order by rate_date`;
  const days = rows.map((r: any) => ({ d: String(r.d), rate: Number(r.rate) }));
  const last = rows[rows.length - 1];
  return {
    days,
    latest: days.length > 0 ? days[days.length - 1] : null,
    source: last ? String(last.source) : "BCE",
  };
}

// Latest rate on or before day (YYYY-MM-DD, Europe/Zurich). day null means the current rate.
function rateOn(fx: Fx, day: string | null): FxDay | null {
  if (day === null) return fx.latest;
  let found: FxDay | null = null;
  for (const r of fx.days) {
    if (r.d > day) break;
    found = r;
  }
  return found;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

// Both currencies of one amount. Without a rate the other currency is null: nothing is guessed.
function bothCurrencies(
  amount: number | null,
  currency: string | null,
  r: FxDay | null,
): { chf: number | null; eur: number | null } {
  if (amount === null || !currency) return { chf: null, eur: null };
  if (currency === "CHF") return { chf: amount, eur: r ? round2(amount / r.rate) : null };
  return { chf: r ? round2(amount * r.rate) : null, eur: amount };
}

function fxField(fx: Fx) {
  return fx.latest ? { rate: fx.latest.rate, date: fx.latest.d, source: fx.source } : null;
}

// ---------- serialization ----------

function serializeTracker(t: any, fx: Fx) {
  const np = bothCurrencies(num(t.last_price), t.last_currency ?? null, fx.latest);
  const up = bothCurrencies(num(t.last_used_price), t.last_used_currency ?? null, fx.latest);
  return {
    id: t.id,
    source: t.source,
    url: t.url,
    title: t.title ?? null,
    interval_minutes: Number(t.interval_minutes),
    active: t.active !== false,
    last_status: t.last_status ?? null,
    last_checked_at: t.last_checked_at ?? null,
    next_check_at: t.next_check_at ?? null,
    consecutive_failures: Number(t.consecutive_failures ?? 0),
    last_price: num(t.last_price),
    last_currency: t.last_currency ?? null,
    last_price_chf: np.chf,
    last_price_eur: np.eur,
    last_availability: t.last_availability ?? null,
    last_used_price: num(t.last_used_price),
    last_used_currency: t.last_used_currency ?? null,
    last_used_price_chf: up.chf,
    last_used_price_eur: up.eur,
    last_used_seller: t.last_used_seller ?? null,
  };
}

// Best offer across CHF and EUR, compared in CHF. An offer without a CHF amount (no rate) is not compared.
function bestInChf(trackers: any[], priceKey: string, curKey: string, sellerKey: string | null, fx: Fx) {
  let best: any = null;
  for (const t of trackers) {
    const price = num(t[priceKey]);
    const cur = t[curKey];
    if (price === null || !cur || t.last_status !== "ok" || !t.active) continue;
    const both = bothCurrencies(price, cur, fx.latest);
    if (both.chf === null) continue;
    if (best === null || both.chf < best.price_chf) {
      best = {
        currency: cur,
        price,
        price_chf: both.chf,
        price_eur: both.eur,
        tracker_id: t.id,
        source: t.source,
        seller: sellerKey ? t[sellerKey] ?? null : null,
      };
    }
  }
  return best;
}

// Lowest new price per currency over the stored history. Each amount is converted with the rate of the day it was seen.
function lowestPerCurrency(rows: any[], fx: Fx) {
  const best = new Map<string, { currency: string; price: number; day: string }>();
  for (const r of rows) {
    const price = num(r.price);
    if (price === null) continue;
    const prev = best.get(r.currency);
    if (!prev || price < prev.price) best.set(r.currency, { currency: r.currency, price, day: String(r.day) });
  }
  return [...best.values()].map((b) => {
    const both = bothCurrencies(b.price, b.currency, rateOn(fx, b.day));
    return { currency: b.currency, price: b.price, day: b.day, price_chf: both.chf, price_eur: both.eur };
  });
}

// ---------- actions ----------

async function listAction() {
  const fx = await loadFx();
  const products = await sql`
    select id, name, target_price, target_currency, created_at, image_url
    from pricemon.products where active order by name`;
  const trackers = await sql`
    select t.id, t.product_id, t.source, t.url, t.title, t.interval_minutes, t.active, t.last_status,
           t.last_checked_at, t.next_check_at, t.consecutive_failures, t.last_price, t.last_currency,
           t.last_availability, t.last_used_price, t.last_used_currency, t.last_used_seller
    from pricemon.trackers t join pricemon.products p on p.id = t.product_id
    where p.active order by t.source`;
  const lowestRows = await sql`
    select t.product_id, pp.currency, pp.price,
           to_char(pp.ts at time zone 'Europe/Zurich', 'YYYY-MM-DD') as day
    from pricemon.price_points pp
    join pricemon.trackers t on t.id = pp.tracker_id
    join pricemon.products p on p.id = t.product_id
    where p.active and pp.condition = 'new'`;
  const spark = await sql`
    select t.product_id, pp.currency,
           to_char(date_trunc('day', pp.ts at time zone 'Europe/Zurich'), 'YYYY-MM-DD') as day,
           min(pp.price) as price
    from pricemon.price_points pp
    join pricemon.trackers t on t.id = pp.tracker_id
    join pricemon.products p on p.id = t.product_id
    where p.active and pp.condition = 'new' and pp.ts >= now() - interval '30 days'
    group by t.product_id, pp.currency, 3
    order by t.product_id, 3`;

  const byProduct = new Map<string, any[]>();
  for (const t of trackers) {
    const list = byProduct.get(t.product_id) ?? [];
    list.push(t);
    byProduct.set(t.product_id, list);
  }

  return {
    fx: fxField(fx),
    products: products.map((p: any) => {
      const ts = byProduct.get(p.id) ?? [];
      const target = bothCurrencies(num(p.target_price), p.target_currency ?? null, fx.latest);
      return {
        id: p.id,
        name: p.name,
        target_price: num(p.target_price),
        target_currency: p.target_currency ?? null,
        target_price_chf: target.chf,
        target_price_eur: target.eur,
        image_url: p.image_url ?? null,
        created_at: p.created_at,
        trackers: ts.map((t: any) => serializeTracker(t, fx)),
        best_new: bestInChf(ts, "last_price", "last_currency", null, fx),
        best_used: bestInChf(ts, "last_used_price", "last_used_currency", "last_used_seller", fx),
        lowest_new: lowestPerCurrency(lowestRows.filter((r: any) => r.product_id === p.id), fx),
        spark_new: spark
          .filter((r: any) => r.product_id === p.id)
          .map((r: any) => {
            const price = num(r.price);
            const both = bothCurrencies(price, r.currency, rateOn(fx, r.day));
            return { currency: r.currency, day: r.day, price, price_chf: both.chf, price_eur: both.eur };
          }),
      };
    }),
  };
}

async function productAction(body: any) {
  const id = uuid(body.id, "id");
  const rawDays = Number(body.days ?? 90);
  const days = Number.isFinite(rawDays) ? Math.min(365, Math.max(1, Math.floor(rawDays))) : 90;
  const fx = await loadFx();
  const p = await productRow(id);
  const trackers = await sql`
    select id, source, url, title, interval_minutes, active, last_status, last_checked_at, next_check_at,
           consecutive_failures, last_price, last_currency, last_availability, last_used_price,
           last_used_currency, last_used_seller
    from pricemon.trackers where product_id = ${id} order by source`;
  const alerts = await sql`
    select id, kind, condition, threshold, active from pricemon.alert_rules
    where product_id = ${id} order by condition, kind`;
  const points = await sql`
    select pp.tracker_id, pp.condition, pp.ts, pp.price, pp.currency,
           to_char(pp.ts at time zone 'Europe/Zurich', 'YYYY-MM-DD') as day
    from pricemon.price_points pp join pricemon.trackers t on t.id = pp.tracker_id
    where t.product_id = ${id} and pp.ts >= now() - (${days}::int * interval '1 day')
    order by pp.ts`;
  const target = bothCurrencies(num(p.target_price), p.target_currency ?? null, fx.latest);
  return {
    fx: fxField(fx),
    product: {
      id: p.id,
      name: p.name,
      target_price: num(p.target_price),
      target_currency: p.target_currency ?? null,
      target_price_chf: target.chf,
      target_price_eur: target.eur,
      image_url: p.image_url ?? null,
    },
    days,
    trackers: trackers.map((t: any) => serializeTracker(t, fx)),
    alerts: alerts.map((a: any) => ({
      id: a.id,
      kind: a.kind,
      condition: a.condition,
      threshold: num(a.threshold),
      active: a.active !== false,
    })),
    // Each history point is converted with the rate of its own day.
    points: points.map((r: any) => {
      const price = num(r.price);
      const both = bothCurrencies(price, r.currency, rateOn(fx, r.day));
      return {
        tracker_id: r.tracker_id,
        condition: r.condition,
        ts: r.ts,
        price,
        currency: r.currency,
        price_chf: both.chf,
        price_eur: both.eur,
      };
    }),
  };
}

async function addProduct(body: any) {
  const name = reqString(body.name, "name");
  const pair = targetPair(optPrice(body.target_price, "target_price"), optCurrency(body.target_currency, "target_currency"));
  const [row] = await sql`
    insert into pricemon.products (name, target_price, target_currency)
    values (${name}, ${pair.price}, ${pair.currency}) returning id`;
  return { id: row.id };
}

async function updateProduct(body: any) {
  const id = uuid(body.id, "id");
  const cur = await productRow(id);
  const name = body.name !== undefined ? reqString(body.name, "name") : cur.name;
  const price = body.target_price !== undefined ? optPrice(body.target_price, "target_price") : num(cur.target_price);
  const currency =
    body.target_currency !== undefined ? optCurrency(body.target_currency, "target_currency") : cur.target_currency ?? null;
  const pair = targetPair(price, currency);
  await sql`
    update pricemon.products set name = ${name}, target_price = ${pair.price}, target_currency = ${pair.currency}
    where id = ${id}`;
  return { ok: true };
}

async function deleteProduct(body: any) {
  const id = uuid(body.id, "id");
  const rows = await sql`delete from pricemon.products where id = ${id} returning id`;
  if (rows.length === 0) throw new ApiError(404, "not_found");
  return { ok: true };
}

async function addTracker(body: any) {
  const productId = uuid(body.product_id, "product_id");
  await productRow(productId);
  const u = parseShopUrl(body.url);
  const source = await sourceFromUrl(u);
  const interval = body.interval_minutes === undefined
    ? await checkIntervalMinutes()
    : Number(oneOf(Number(body.interval_minutes), INTERVALS, "interval_minutes"));
  const externalId = null;
  try {
    const [row] = await sql`
      insert into pricemon.trackers (product_id, source, url, external_id, interval_minutes, next_check_at)
      values (${productId}, ${source}, ${u.href}, ${externalId}, ${interval}, now())
      returning id`;
    return { id: row.id, source };
  } catch (e: any) {
    if (e?.code === "23505") throw new ApiError(409, "duplicate");
    throw e;
  }
}

async function updateTracker(body: any) {
  const id = uuid(body.id, "id");
  const cur = await trackerRow(id);
  const interval =
    body.interval_minutes !== undefined ? Number(oneOf(Number(body.interval_minutes), INTERVALS, "interval_minutes")) : null;
  let active: boolean | null = null;
  if (body.active !== undefined) {
    if (typeof body.active !== "boolean") throw bad("active");
    active = body.active;
  }
  if (interval === null && active === null) throw bad("interval_minutes");
  await sql`
    update pricemon.trackers
    set interval_minutes = coalesce(${interval}, interval_minutes),
        active = coalesce(${active}, active)
    where id = ${cur.id}`;
  return { ok: true };
}

async function deleteTracker(body: any) {
  const id = uuid(body.id, "id");
  // The removed URL is dismissed for this product, so rediscovery does not add it again.
  const rows = await sql.begin(async (tx) => {
    const removed = await tx`delete from pricemon.trackers where id = ${id} returning id, product_id, url`;
    for (const r of removed) {
      await tx`insert into pricemon.dismissed_urls (product_id, url) values (${r.product_id}, ${r.url}) on conflict do nothing`;
    }
    return removed;
  });
  if (rows.length === 0) throw new ApiError(404, "not_found");
  return { ok: true };
}

// Rediscovery: pm-resolve searches the enabled shops and answers with what it added and what it proposed.
// Always a real run. Stops at pm-resolve's time budget and returns `remaining` product ids to resume with product_ids.
async function rediscoverAction(body: any) {
  const productId = body.product_id === undefined || body.product_id === null ? null : uuid(body.product_id, "product_id");
  if (productId) await productRow(productId);
  let productIds: string[] | undefined;
  if (body.product_ids !== undefined) {
    if (!Array.isArray(body.product_ids) || body.product_ids.length > 50) throw bad("product_ids");
    productIds = body.product_ids.map((v: unknown) => uuid(v, "product_ids"));
  }
  const secret = (await vaultSecret("rappi_cron_secret")) ?? "";
  if (!secret) throw new Error("rappi_cron_secret missing");
  let res: Response;
  try {
    res = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/pm-resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-rappi-secret": secret },
      body: JSON.stringify({ action: "rediscover", dry_run: false, product_id: productId ?? undefined, product_ids: productIds }),
      signal: AbortSignal.timeout(150_000),
    });
  } catch {
    throw new ApiError(502, "rediscover_failed");
  }
  const result = res.ok ? await res.json().catch(() => null) : null;
  if (!result || typeof result !== "object") throw new ApiError(502, "rediscover_failed");
  return result;
}

async function listProposals(body: any) {
  const productId = body.product_id === undefined || body.product_id === null ? null : uuid(body.product_id, "product_id");
  const rows = productId
    ? await sql`select p.id, p.product_id, p.shop, p.url, p.title, p.price, p.currency, p.reason, p.created_at, pr.name as product
                from pricemon.proposals p join pricemon.products pr on pr.id = p.product_id
                where p.status = 'pending' and p.product_id = ${productId} order by p.created_at desc`
    : await sql`select p.id, p.product_id, p.shop, p.url, p.title, p.price, p.currency, p.reason, p.created_at, pr.name as product
                from pricemon.proposals p join pricemon.products pr on pr.id = p.product_id
                where p.status = 'pending' order by p.created_at desc`;
  // Prices are current offers, so both amounts use the current rate (same as search).
  const fx = await loadFx();
  return {
    proposals: rows.map((r: any) => {
      const both = bothCurrencies(r.price === null ? null : Number(r.price), r.currency, fx.latest);
      return { ...r, price: r.price === null ? null : Number(r.price), price_chf: both.chf, price_eur: both.eur };
    }),
  };
}

// Accepting a proposal adds its tracker, under the same URL and interval rules as follow.
async function acceptProposal(body: any) {
  const id = uuid(body.id, "id");
  const interval = await checkIntervalMinutes();
  return sql.begin(async (tx) => {
    const [p] = await tx`select id, product_id, shop, url from pricemon.proposals where id = ${id} and status = 'pending' for update`;
    if (!p) throw new ApiError(404, "not_found");
    const dup = await tx`select 1 from pricemon.trackers where url = ${p.url} limit 1`;
    if (dup.length > 0) throw new ApiError(409, "duplicate");
    const [row] = await tx`
      insert into pricemon.trackers (product_id, source, url, external_id, interval_minutes, next_check_at)
      values (${p.product_id}, ${p.shop}, ${p.url}, ${null}, ${interval}, now())
      returning id`;
    await tx`update pricemon.proposals set status = 'accepted' where id = ${id}`;
    return { id: row.id, product_id: p.product_id };
  });
}

// Ignoring a proposal: its URL is dismissed for the product, so rediscovery does not propose it again.
async function dismissProposal(body: any) {
  const id = uuid(body.id, "id");
  return sql.begin(async (tx) => {
    const [p] = await tx`update pricemon.proposals set status = 'dismissed' where id = ${id} and status = 'pending' returning product_id, url`;
    if (!p) throw new ApiError(404, "not_found");
    await tx`insert into pricemon.dismissed_urls (product_id, url) values (${p.product_id}, ${p.url}) on conflict do nothing`;
    return { ok: true };
  });
}

async function setAlert(body: any) {
  const productId = uuid(body.product_id, "product_id");
  await productRow(productId);
  const kind = oneOf(body.kind, KINDS, "kind");
  const condition = oneOf(body.condition, CONDITIONS, "condition");
  let threshold: number | null = null;
  if (kind === "below_target") {
    threshold = optPrice(body.threshold, "threshold");
    if (threshold === null || threshold <= 0) throw bad("threshold");
  } else if (kind === "drop_pct") {
    threshold = body.threshold === undefined || body.threshold === null ? null : Number(body.threshold);
    if (threshold === null || !Number.isFinite(threshold) || threshold <= 0 || threshold > 100) throw bad("threshold");
  }
  if (typeof body.active !== "boolean") throw bad("active");
  await sql`
    insert into pricemon.alert_rules (product_id, kind, condition, threshold, active)
    values (${productId}, ${kind}, ${condition}, ${threshold}, ${body.active})
    on conflict (product_id, kind, condition)
    do update set threshold = excluded.threshold, active = excluded.active`;
  return { ok: true };
}

// Search by name: pm-resolve is called here with the Vault secret, so the browser never sees it.
// The result is stored in pricemon.resolutions exactly like the Telegram bot does; follow() reads it back.
async function searchAction(body: any) {
  const query = cleanProductName(typeof body.query === "string" ? body.query : "");
  if (query.length < 2) throw bad("query");
  const secret = (await vaultSecret("rappi_cron_secret")) ?? "";
  if (!secret) throw new Error("rappi_cron_secret missing");

  let res: Response;
  try {
    res = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/pm-resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-rappi-secret": secret },
      body: JSON.stringify({ query }),
      signal: AbortSignal.timeout(65_000), // pm-resolve queries its shops in parallel, about 20 s each at most
    });
  } catch {
    throw new ApiError(502, "search_failed");
  }
  const result = res.ok ? await res.json().catch(() => null) : null;
  if (!result || typeof result !== "object") throw new ApiError(502, "search_failed");

  const [row] = await sql`
    insert into pricemon.resolutions (query, result) values (${query}, ${sql.json(result)}) returning id`;
  // Candidates are current offers, so both amounts use the current rate.
  const fx = await loadFx();
  const shops = await shopList();
  const bySource = candidatesBySource(result, shops.map((x) => x.key));
  const sources = Object.fromEntries(
    Object.entries(bySource).map(([shop, list]) => [
      shop,
      list.map((c) => {
        const both = bothCurrencies(c.price, c.currency, fx.latest);
        return { ...c, price_chf: both.chf, price_eur: both.eur };
      }),
    ]),
  );
  return {
    resolution_id: row.id,
    understood: understoodLine(result.attributes, query),
    sources,
    notes: notesOf(result),
    shops,
    fx: fxField(fx),
  };
}

// Follow the picked candidates. One product per resolution (reused on later calls), one tracker per URL.
// Same rules as the bot's buttons: a URL already tracked anywhere is skipped, and calling twice adds nothing new.
async function followAction(body: any) {
  const resolutionId = uuid(body.resolution_id, "resolution_id");
  if (!Array.isArray(body.picks) || body.picks.length < 1 || body.picks.length > 20) throw bad("picks");
  const keys = (await shopList()).map((x) => x.key);
  const picks: { source: string; index: number }[] = body.picks.map((p: any) => {
    if (!p || typeof p !== "object" || !keys.includes(p.source)) throw bad("picks");
    if (!Number.isInteger(p.index) || p.index < 0 || p.index > 50) throw bad("picks");
    return { source: p.source as string, index: p.index as number };
  });
  const givenName = body.name === undefined || body.name === null || body.name === ""
    ? null
    : cleanProductName(reqString(body.name, "name"));
  const interval = await checkIntervalMinutes();

  return sql.begin(async (tx) => {
    // Row lock: two presses at once cannot create two products or two trackers.
    const [locked] = await tx`select id, query, result, product_id from pricemon.resolutions where id = ${resolutionId} for update`;
    if (!locked) throw new ApiError(404, "not_found");
    const cands = candidatesBySource(locked.result, keys);

    const chosen: { source: string; url: string; externalId: string | null }[] = [];
    const seen = new Set<string>();
    for (const p of picks) {
      const c = (cands[p.source] ?? [])[p.index];
      if (!c) throw bad("picks");
      const key = `${p.source}:${p.index}`;
      if (seen.has(key)) continue;
      seen.add(key);
      chosen.push({ source: p.source, url: c.url, externalId: null });
    }

    let productId: string = locked.product_id;
    if (!productId) {
      const [p] = await tx`insert into pricemon.products (name) values (${givenName ?? cleanProductName(locked.query)}) returning id`;
      productId = p.id;
    }
    await tx`update pricemon.resolutions set product_id = ${productId}, used_at = coalesce(used_at, now()) where id = ${locked.id}`;

    let added = 0;
    let skipped = 0;
    for (const c of chosen) {
      const dup = await tx`select 1 from pricemon.trackers where url = ${c.url} limit 1`;
      if (dup.length > 0) {
        skipped++;
        continue;
      }
      const inserted = await tx`
        insert into pricemon.trackers (product_id, source, url, external_id, interval_minutes, next_check_at)
        values (${productId}, ${c.source}, ${c.url}, ${c.externalId}, ${interval}, now())
        on conflict do nothing returning id`;
      if (inserted.length > 0) added++;
      else skipped++;
    }
    return { product_id: productId, added, skipped };
  });
}

async function checkNow(body: any) {
  const id = uuid(body.tracker_id, "tracker_id");
  const t = await trackerRow(id);
  if (!t.active) throw new ApiError(409, "tracker_paused");
  await sql`update pricemon.trackers set next_check_at = now() where id = ${id}`;
  return { ok: true };
}

async function statusAction() {
  const runs = await sql`
    select d.status, d.start_time, d.end_time
    from cron.job_run_details d join cron.job j on j.jobid = d.jobid
    where j.jobname = 'rappi-check'
    order by d.start_time desc nulls last limit 1`;
  const trackers = await sql`
    select t.id, t.product_id, p.name as product_name, t.source, t.url, t.active, t.last_status,
           t.last_checked_at, t.consecutive_failures
    from pricemon.trackers t join pricemon.products p on p.id = t.product_id
    where p.active order by p.name, t.source`;
  const counts = await sql`
    select tracker_id,
           count(*) filter (where ok) as ok_count,
           count(*) filter (where not coalesce(ok, false) and status = 'blocked') as blocked_count,
           count(*) filter (where not coalesce(ok, false) and coalesce(status, '') <> 'blocked') as error_count
    from pricemon.fetch_log
    where ts >= now() - interval '24 hours' and tracker_id is not null
    group by tracker_id`;
  const countBy = new Map<string, any>(counts.map((c: any) => [c.tracker_id, c]));
  const run = runs[0];
  return {
    last_run: run
      ? { started_at: run.start_time, finished_at: run.end_time, ok: run.status === "succeeded" }
      : null,
    trackers: trackers.map((t: any) => {
      const c = countBy.get(t.id);
      return {
        id: t.id,
        product_id: t.product_id,
        product_name: t.product_name,
        source: t.source,
        url: t.url,
        active: t.active !== false,
        last_status: t.last_status ?? null,
        last_checked_at: t.last_checked_at ?? null,
        consecutive_failures: Number(t.consecutive_failures ?? 0),
        last_24h: {
          ok: Number(c?.ok_count ?? 0),
          blocked: Number(c?.blocked_count ?? 0),
          error: Number(c?.error_count ?? 0),
        },
      };
    }),
  };
}

// ---------- refresh and health ----------

// Active trackers of active products: all of them, or only those of one product.
async function targetTrackers(productId: string | null): Promise<{ id: string }[]> {
  return sql`
    select t.id from pricemon.trackers t join pricemon.products p on p.id = t.product_id
    where p.active and t.active and (${productId}::uuid is null or t.product_id = ${productId}::uuid)`;
}

function optProductId(v: unknown): string | null {
  return v === undefined || v === null || v === "" ? null : uuid(v, "product_id");
}

// Marks the targets due now, then runs one pm-check batch with the shared secret. pm-check picks at most
// one tracker per shop domain per run, so leftover targets stay due: the client calls again until pending is 0.
async function refreshAction(body: any) {
  const productId = optProductId(body.product_id);
  if (productId !== null) await productRow(productId);
  const targets = await targetTrackers(productId);
  if (targets.length === 0) return { requested: 0, check_run: "skipped" };
  await sql`update pricemon.trackers set next_check_at = now() where id in ${sql(targets.map((t) => t.id))}`;

  const secret = (await vaultSecret("rappi_cron_secret")) ?? "";
  if (!secret) throw new Error("rappi_cron_secret missing");
  let checkRun = "ok";
  try {
    const res = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/pm-check`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-rappi-secret": secret },
      body: JSON.stringify({ limit: 25 }),
      signal: AbortSignal.timeout(115_000), // pm-check stops starting new trackers after about 110 s
    });
    if (!res.ok) checkRun = "failed";
  } catch {
    checkRun = "failed";
  }
  return { requested: targets.length, check_run: checkRun };
}

// Global check frequency for the Stato page. Setting it updates interval_minutes of every tracker.
async function getSettingsAction() {
  return { check_interval_minutes: await checkIntervalMinutes() };
}

async function setCheckIntervalAction(body: any) {
  const minutes = Number(oneOf(Number(body.check_interval_minutes), INTERVALS, "interval_minutes"));
  await sql.begin(async (tx) => {
    await tx`
      insert into pricemon.settings (key, value) values ('check_interval_minutes', ${sql.json(minutes)})
      on conflict (key) do update set value = excluded.value`;
    await tx`update pricemon.trackers set interval_minutes = ${minutes}`;
  });
  return { check_interval_minutes: minutes };
}

// Progress of the targets since a server time: done = checked at or after since (success or failure).
async function refreshProgressAction(body: any) {
  const productId = optProductId(body.product_id);
  if (typeof body.since !== "string" || Number.isNaN(Date.parse(body.since))) throw bad("since");
  const since = body.since;
  const [row] = await sql`
    select count(*)::int as total,
           count(*) filter (where t.last_checked_at >= ${since}::timestamptz)::int as done,
           count(*) filter (where t.last_checked_at >= ${since}::timestamptz and t.last_status is distinct from 'ok')::int as failed
    from pricemon.trackers t join pricemon.products p on p.id = t.product_id
    where p.active and t.active and (${productId}::uuid is null or t.product_id = ${productId}::uuid)`;
  const total = Number(row.total);
  const done = Number(row.done);
  return { total, done, pending: total - done, failed: Number(row.failed) };
}

// Header status: the last automatic run, the newest check of any active tracker, and how many active trackers
// failed on their last check. Server time is included so the client can use it as the start of a refresh.
async function healthAction() {
  const [run] = await sql`
    select d.status, d.start_time, d.end_time
    from cron.job_run_details d join cron.job j on j.jobid = d.jobid
    where j.jobname = 'rappi-check'
    order by d.start_time desc nulls last limit 1`;
  const [row] = await sql`
    select (select now()) as now,
           max(t.last_checked_at) as last_checked_at,
           count(*) filter (where t.last_checked_at is not null and t.last_status is distinct from 'ok')::int as failing
    from pricemon.trackers t join pricemon.products p on p.id = t.product_id
    where p.active and t.active`;
  return {
    now: row.now,
    last_run: run
      ? { started_at: run.start_time, finished_at: run.end_time ?? null, ok: run.status === "succeeded" }
      : null,
    last_checked_at: row.last_checked_at ?? null,
    failing: Number(row.failing),
  };
}

// ---------- shops ----------

const SHOP_COUNTRY_CURRENCY: Record<string, string> = { CH: "CHF", IT: "EUR", DE: "EUR" };

function shopKey(v: unknown): string {
  if (typeof v !== "string" || !/^[a-z0-9_]{2,60}$/.test(v)) throw bad("key");
  return v;
}

async function listShopsAction() {
  const rows = await sql`
    select s.key, s.label, s.host, s.country, s.currency, s.kind, s.enabled, s.fetch_path,
           s.last_search_status, s.last_search_at, s.notes,
           (select count(*)::int from pricemon.trackers t where t.source = s.key) as trackers
    from pricemon.shops s order by s.kind, s.label`;
  return {
    shops: rows.map((r: any) => ({
      key: r.key,
      label: r.label,
      host: r.host ?? null,
      country: r.country ?? null,
      currency: r.currency ?? null,
      kind: r.kind,
      enabled: r.enabled === true,
      fetch_path: r.fetch_path,
      last_search_status: r.last_search_status ?? null,
      last_search_at: r.last_search_at ?? null,
      notes: r.notes ?? null,
      trackers: Number(r.trackers ?? 0),
    })),
  };
}

async function setShopEnabledAction(body: any) {
  const key = shopKey(body.key);
  if (typeof body.enabled !== "boolean") throw bad("enabled");
  const rows = await sql`update pricemon.shops set enabled = ${body.enabled} where key = ${key} returning key`;
  if (rows.length === 0) throw new ApiError(404, "not_found");
  return { ok: true };
}

// ---- custom shop onboarding ----
// add_shop and retest_shop run the four checks in pm-resolve (action onboard_check, nothing stored there),
// then write the row here. A shop is enabled only when every check passes.

const SHOP_TLD_COUNTRY: Record<string, string> = { ch: "CH", it: "IT", de: "DE" };

interface OnboardStep {
  step: number;
  name: string;
  status: "ok" | "fail" | "skipped";
  message: string;
}

interface OnboardResult {
  ok: boolean;
  enabled: boolean;
  status: "funziona" | "bloccato" | "nessun risultato leggibile";
  search_url_template: string | null;
  notes: string;
  steps: OnboardStep[];
  candidates: unknown[];
}

// Optional https address; "" and null mean none.
function optUrl(v: unknown, field: string): string | null {
  if (v === undefined || v === null || v === "") return null;
  try {
    return parseShopUrl(typeof v === "string" ? v.trim() : v).href;
  } catch {
    throw bad(field);
  }
}

async function verifyShop(homeUrl: string, example: string | null, currency: string): Promise<OnboardResult> {
  const secret = await vaultSecret("rappi_cron_secret");
  const base = Deno.env.get("SUPABASE_URL");
  if (!secret || !base) throw new ApiError(500, "internal");
  let res: Response;
  try {
    res = await fetch(`${base}/functions/v1/pm-resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-rappi-secret": secret },
      body: JSON.stringify({ action: "onboard_check", url: homeUrl, example_search_url: example, currency }),
      signal: AbortSignal.timeout(100_000),
    });
  } catch {
    throw new ApiError(502, "search_failed");
  }
  if (!res.ok) throw new ApiError(502, "search_failed");
  return (await res.json()) as OnboardResult;
}

function verificationBody(r: OnboardResult) {
  return { ok: r.ok, enabled: r.enabled, status: r.status, notes: r.notes, steps: r.steps, candidates: r.candidates };
}

// Adds a custom shop from its address after the four checks. Saved disabled unless all of them pass.
async function addShopAction(body: any) {
  const raw = reqString(body.url, "url", 300);
  let u: URL;
  try {
    u = parseShopUrl(raw.includes("://") ? raw : `https://${raw}`);
  } catch {
    throw bad("url");
  }
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(host)) throw bad("url");
  const tld = host.split(".").pop() ?? "";
  const country = body.country === undefined || body.country === ""
    ? SHOP_TLD_COUNTRY[tld] ?? ""
    : String(body.country).toUpperCase();
  if (!(country in SHOP_COUNTRY_CURRENCY)) throw bad("country");
  const currency = SHOP_COUNTRY_CURRENCY[country];
  const example = optUrl(body.example_search_url, "example_search_url");
  const key = `custom_${host.replace(/[^a-z0-9]+/g, "_")}`;

  const taken = await sql`select 1 from pricemon.shops where host = ${host} or key = ${key} limit 1`;
  if (taken.length > 0) throw new ApiError(409, "duplicate");

  const r = await verifyShop(`${u.origin}/`, example, currency);
  await sql`
    insert into pricemon.shops (key, label, host, country, currency, kind, enabled,
                                search_url_template, last_search_status, last_search_at, notes)
    values (${key}, ${host}, ${host}, ${country}, ${currency}, 'custom', ${r.enabled},
            ${r.search_url_template}, ${r.status}, now(), ${r.notes})`;
  return { key, host, ...verificationBody(r) };
}

// Runs the same four checks again for a custom shop and updates its row. A failed run disables it.
async function retestShopAction(body: any) {
  const key = shopKey(body.key);
  const [shop] = await sql`select key, kind, host, currency from pricemon.shops where key = ${key}`;
  if (!shop) throw new ApiError(404, "not_found");
  if (shop.kind !== "custom") throw new ApiError(409, "builtin_shop");
  const example = optUrl(body.example_search_url, "example_search_url");

  const r = await verifyShop(`https://${shop.host}/`, example, shop.currency);
  await sql`
    update pricemon.shops
       set enabled = ${r.enabled},
           search_url_template = coalesce(${r.search_url_template}, search_url_template),
           last_search_status = ${r.status},
           last_search_at = now(),
           notes = ${r.notes}
     where key = ${key}`;
  return { key, host: shop.host, ...verificationBody(r) };
}

async function deleteShopAction(body: any) {
  const key = shopKey(body.key);
  const [shop] = await sql`select kind from pricemon.shops where key = ${key}`;
  if (!shop) throw new ApiError(404, "not_found");
  if (shop.kind !== "custom") throw new ApiError(409, "builtin_shop");
  const [used] = await sql`select count(*)::int as n from pricemon.trackers where source = ${key}`;
  if (Number(used.n) > 0) throw new ApiError(409, "shop_in_use");
  await sql`delete from pricemon.proposals where shop = ${key}`;
  await sql`delete from pricemon.shops where key = ${key}`;
  return { ok: true };
}

async function dispatch(body: any): Promise<unknown> {
  switch (body.action) {
    case "list_shops":
      return listShopsAction();
    case "set_shop_enabled":
      return setShopEnabledAction(body);
    case "add_shop":
      return addShopAction(body);
    case "retest_shop":
      return retestShopAction(body);
    case "delete_shop":
      return deleteShopAction(body);
    case "health":
      return healthAction();
    case "refresh":
      return refreshAction(body);
    case "refresh_progress":
      return refreshProgressAction(body);
    case "list":
      return listAction();
    case "product":
      return productAction(body);
    case "add_product":
      return addProduct(body);
    case "update_product":
      return updateProduct(body);
    case "delete_product":
      return deleteProduct(body);
    case "add_tracker":
      return addTracker(body);
    case "update_tracker":
      return updateTracker(body);
    case "delete_tracker":
      return deleteTracker(body);
    case "rediscover":
      return rediscoverAction(body);
    case "list_proposals":
      return listProposals(body);
    case "accept_proposal":
      return acceptProposal(body);
    case "dismiss_proposal":
      return dismissProposal(body);
    case "set_alert":
      return setAlert(body);
    case "status":
      return statusAction();
    case "check_now":
      return checkNow(body);
    case "search":
      return searchAction(body);
    case "follow":
      return followAction(body);
    case "get_settings":
      return getSettingsAction();
    case "set_check_interval":
      return setCheckIntervalAction(body);
    default:
      throw bad("action");
  }
}

// Setup only: creates the single owner account. Claims the settings row first so two calls cannot create two owners.
async function adminCreateOwner(req: Request, body: any) {
  const provided = req.headers.get("x-rappi-secret") ?? "";
  const secret = (await vaultSecret("rappi_cron_secret")) ?? "";
  if (!secret || !timingSafeEqual(provided, secret)) throw new ApiError(401, "unauthorized");
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (email.length < 5 || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad("email");

  const claimed = await sql`
    insert into pricemon.settings (key, value) values ('owner_user_id', ${sql.json("pending")})
    on conflict (key) do nothing returning key`;
  if (claimed.length === 0) throw new ApiError(409, "owner_exists");

  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const { data, error } = await admin.auth.admin.createUser({ email, email_confirm: true });
    if (error || !data?.user?.id) throw new Error("create_user_failed");
    await sql`update pricemon.settings set value = ${sql.json(data.user.id)} where key = 'owner_user_id'`;
    return { created: true };
  } catch {
    // Never log or echo the email. Release the claim so setup can be retried.
    await sql`delete from pricemon.settings where key = 'owner_user_id' and value = '"pending"'::jsonb`;
    throw new ApiError(500, "create_failed");
  }
}

Deno.serve(async (req: Request) => {
  const headers = corsHeaders(req.headers.get("origin"));
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers });
  if (req.method !== "POST") return respond({ error: "method_not_allowed" }, 405, headers);

  let body: any;
  try {
    body = await req.json();
  } catch {
    return respond({ error: "invalid_input" }, 400, headers);
  }
  if (!body || typeof body !== "object") return respond({ error: "invalid_input" }, 400, headers);

  try {
    if (body.action === "admin_create_owner") {
      return respond(await adminCreateOwner(req, body), 200, headers);
    }
    await authenticate(req);
    return respond(await dispatch(body), 200, headers);
  } catch (e) {
    if (e instanceof ApiError) {
      return respond({ error: e.code, ...(e.field ? { field: e.field } : {}) }, e.status, headers);
    }
    console.error("pm-api failed", String(e).slice(0, 200));
    return respond({ error: "internal" }, 500, headers);
  }
});
