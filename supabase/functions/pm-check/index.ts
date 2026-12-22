import { sql } from "./lib/db.ts";
import { parsePage } from "./lib/parse.ts";
import { evaluateAlerts, type Condition, type PrevPoint, type TrackerRow } from "./lib/alerts.ts";
import { PLACEHOLDER_PRODUCT_NAME } from "./lib/types.ts";
import type { Availability, ParsedOffer } from "./lib/types.ts";
import { timingSafeEqual, vaultSecret } from "./lib/secrets.ts";
import { storageGtin } from "./lib/gtin.ts";
import { extractProductImage } from "./lib/image.ts";

// Requests say plainly who is asking.
const HEADERS: Record<string, string> = {
  "User-Agent": "rappi/1.0 (personal price tracker)",
  "Accept": "text/html,application/xhtml+xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "it-IT,it;q=0.9,de-CH;q=0.8,en;q=0.7",
};

const FETCH_TIMEOUT_MS = 20_000;
const PAUSE_MS = 1_500;
const RUN_BUDGET_MS = 110_000; // stop starting new trackers after this, to stay under the function wall clock
const CLAIM_MINUTES = 10;
const DAY_MS = 24 * 3600 * 1000;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function registrableDomain(url: string): string {
  const host = new URL(url).hostname.toLowerCase();
  return host.split(".").slice(-2).join(".");
}

type Summary = {
  tracker_id: string;
  url: string;
  status: string;
  price: number | null;
  currency: string | null;
  availability: string | null;
  used_price?: number | null;
  used_currency?: string | null;
  error?: string;
};

async function checkTracker(t: TrackerRow & Record<string, any>): Promise<Summary> {
  const startedAt = Date.now();
  let httpStatus: number | null = null;
  let bytes = 0;
  let html = "";
  let failure: { status: string; note: string; availability?: Availability; title?: string } | null = null;

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(t.url, { headers: HEADERS, redirect: "follow", signal: ctrl.signal });
    const status = res.status;
    html = await res.text();
    httpStatus = status;
    bytes = html.length;
    if ([403, 429, 503].includes(status)) failure = { status: "blocked", note: `http ${status}` };
    else if (status < 200 || status > 299) failure = { status: "http_error", note: `http ${status}` };
  } catch (e) {
    failure = ctrl.signal.aborted
      ? { status: "timeout", note: "timeout 20s" }
      : { status: "http_error", note: `fetch: ${String(e).slice(0, 150)}` };
  } finally {
    clearTimeout(timer);
  }
  const duration = Date.now() - startedAt;

  if (!failure) {
    const parsed = parsePage(html);
    if (!parsed.ok) {
      failure = { status: parsed.status, note: parsed.reason, availability: parsed.availability, title: parsed.title };
    } else {
      return await onSuccess(t, parsed.offer, httpStatus, bytes, duration, extractProductImage(html, t.url));
    }
  }

  // Failure path.
  const status = failure.status;
  const failures = Number(t.consecutive_failures ?? 0) + 1;
  const backoffMinutes = Math.min(Number(t.interval_minutes) * 2 ** Math.min(failures, 4), 1440);
  await sql`
    update pricemon.trackers set
      last_status = ${status},
      last_checked_at = now(),
      consecutive_failures = ${failures},
      next_check_at = now() + (${backoffMinutes}::int * interval '1 minute'),
      last_availability = coalesce(${failure.availability ?? null}, last_availability)
    where id = ${t.id}`;
  await sql`
    insert into pricemon.fetch_log (tracker_id, http_status, ok, status, duration_ms, bytes, note)
    values (${t.id}, ${httpStatus}, false, ${status}, ${duration}, ${bytes}, ${failure.note})`;
  return {
    tracker_id: t.id,
    url: t.url,
    status,
    price: null,
    currency: null,
    availability: failure.availability ?? null,
    error: failure.note,
  };
}

// Stores one condition ('new' or 'used'). A point is written only on change or after 24 h,
// and alerts are evaluated for that condition alone.
async function storeCondition(
  t: TrackerRow & Record<string, any>,
  condition: Condition,
  price: number | null,
  currency: string | null,
  availability: Availability,
  seller: string | undefined,
): Promise<"point_stored" | "unchanged" | "none"> {
  if (price === null || currency === null) return "none";
  const [prevRow] = await sql`
    select price, currency, availability, ts from pricemon.price_points
    where tracker_id = ${t.id} and condition = ${condition} order by ts desc limit 1`;
  const prev: PrevPoint | null = prevRow
    ? { price: Number(prevRow.price), currency: prevRow.currency, availability: prevRow.availability }
    : null;
  const changed =
    !prev ||
    prev.price !== price ||
    prev.currency !== currency ||
    (prev.availability ?? null) !== availability;
  const stale = !prevRow || Date.now() - new Date(prevRow.ts).getTime() > DAY_MS;
  if (!changed && !stale) return "unchanged";

  const [row] = await sql`
    insert into pricemon.price_points (tracker_id, price, currency, availability, seller, condition)
    values (${t.id}, ${price}, ${currency}, ${availability}, ${seller ?? null}, ${condition})
    returning id, price, currency, availability`;
  await evaluateAlerts(
    t as TrackerRow,
    { id: row.id, price: Number(row.price), currency: row.currency, availability: row.availability },
    prev,
    condition,
  );
  return "point_stored";
}

async function onSuccess(
  t: TrackerRow & Record<string, any>,
  offer: ParsedOffer,
  httpStatus: number | null,
  bytes: number,
  duration: number,
  image: string | null,
): Promise<Summary> {
  const newNote = await storeCondition(t, "new", offer.price, offer.currency, offer.availability, offer.seller);
  const used = offer.used ?? null;
  const usedNote = used
    ? await storeCondition(t, "used", used.price, used.currency, "unknown", used.seller)
    : "none";

  await sql`
    update pricemon.trackers set
      last_status = 'ok',
      last_checked_at = now(),
      consecutive_failures = 0,
      next_check_at = now() + (${Number(t.interval_minutes)}::int * interval '1 minute'),
      last_price = ${offer.price},
      last_currency = ${offer.currency},
      last_availability = ${offer.availability},
      last_used_price = ${used?.price ?? null},
      last_used_currency = ${used?.currency ?? null},
      last_used_seller = ${used?.seller ?? null},
      title = coalesce(${offer.title ?? null}, title),
      gtin = coalesce(${storageGtin(offer.gtin)}, gtin),
      mpn = coalesce(${offer.mpn ?? null}, mpn)
    where id = ${t.id}`;

  // Product image: filled only while the product has none, so a later page never overwrites it.
  if (image) {
    await sql`
      update pricemon.products set image_url = ${image}
      where id = ${t.product_id} and (image_url is null or image_url = '')`;
  }

  // First successful check: replace the placeholder product name with the page title.
  if (offer.title) {
    await sql`
      update pricemon.products set name = ${offer.title}
      where id = ${t.product_id} and name = ${PLACEHOLDER_PRODUCT_NAME}`;
  }

  const note = `new:${offer.price === null ? (offer.note ?? "no_new_offer") : newNote}; used:${usedNote}`;
  await sql`
    insert into pricemon.fetch_log (tracker_id, http_status, ok, status, duration_ms, bytes, note)
    values (${t.id}, ${httpStatus}, true, 'ok', ${duration}, ${bytes}, ${note})`;

  return {
    tracker_id: t.id,
    url: t.url,
    status: "ok",
    price: offer.price,
    currency: offer.currency,
    availability: offer.availability,
    used_price: used?.price ?? null,
    used_currency: used?.currency ?? null,
  };
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  // Secret comes from Vault per request; the value is never logged or returned.
  const expected = await vaultSecret("rappi_cron_secret");
  if (!expected) return json({ error: "not_configured" }, 500);
  if (!timingSafeEqual(req.headers.get("x-rappi-secret") ?? "", expected)) {
    return json({ error: "unauthorized" }, 401);
  }

  let body: Record<string, unknown> = {};
  try {
    body = (await req.json()) ?? {};
  } catch {
    body = {};
  }
  const trackerId = typeof body.tracker_id === "string" ? body.tracker_id : null;
  const limit = Math.min(Math.max(Number(body.limit ?? 10) | 0, 1), 25);
  const startedAt = Date.now();

  let picked: (TrackerRow & Record<string, any>)[] = [];
  if (trackerId) {
    // Forced single check: runs regardless of next_check_at.
    picked = await sql`select * from pricemon.trackers where id = ${trackerId}`;
  } else {
    // Candidates: due, active, oldest first. Keep at most one per registrable domain per run.
    const due: (TrackerRow & Record<string, any>)[] = await sql`
      select * from pricemon.trackers
      where active and next_check_at <= now()
      order by next_check_at asc
      limit ${limit * 5}`;
    const domains = new Set<string>();
    for (const t of due) {
      const d = registrableDomain(t.url);
      if (domains.has(d)) continue;
      domains.add(d);
      picked.push(t);
      if (picked.length >= limit) break;
    }
    // Claim: push next_check_at forward so an overlapping run does not pick the same trackers.
    if (picked.length > 0) {
      await sql`
        update pricemon.trackers
        set next_check_at = now() + (${CLAIM_MINUTES}::int * interval '1 minute')
        where id in ${sql(picked.map((t) => t.id))}`;
    }
  }

  const results: Summary[] = [];
  let i = 0;
  for (; i < picked.length; i++) {
    if (!trackerId && Date.now() - startedAt > RUN_BUDGET_MS) break;
    if (i > 0) await sleep(PAUSE_MS);
    results.push(await checkTracker(picked[i]));
  }
  // Release claims on trackers we did not reach in this run.
  const unreached = picked.slice(i).map((t) => t.id);
  if (unreached.length > 0) {
    await sql`update pricemon.trackers set next_check_at = now() where id in ${sql(unreached)}`;
  }

  return json({ count: results.length, skipped: unreached.length, results });
});
