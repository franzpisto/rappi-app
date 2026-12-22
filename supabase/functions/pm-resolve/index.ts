import { timingSafeEqual, vaultSecret } from "./lib/secrets.ts";
import { extractAttributes } from "./lib/attributes.ts";
import type { ShopCandidate } from "./lib/html.ts";
import { searchCustomShop } from "./lib/generic.ts";
import { onboardShop } from "./lib/onboard.ts";
import { sql } from "./lib/db.ts";
import { decide, gtinSet, type ProductState, type RediscoverCandidate } from "./lib/rediscover.ts";
import { sendTelegram } from "./lib/telegram.ts";

// Finds the exact variant of a product name on each shop. Read-only: stores nothing.
// Auth: header x-rappi-secret equal to the Vault secret rappi_cron_secret (constant-time compare).

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// Rediscovery (action rediscover): searches the enabled shops where a product has no tracker, and either
// adds a tracker (certain match) or stores a pending proposal. dry_run writes nothing and returns the plan.
// A run starts no new product after REDISCOVER_START_LIMIT_MS, so it stays inside the function time limit;
// the products not reached are returned as `remaining`.
const REDISCOVER_START_LIMIT_MS = 60_000;
const INTERVALS = [15, 30, 60, 120, 360, 1440];

interface PlanRow {
  shop: string;
  title: string;
  price: number | null;
  currency: string | null;
  url: string;
  reason: string;
}

async function rediscoverProduct(
  p: { id: string; name: string },
  customShops: { key: string; currency: "CHF" | "EUR"; template: string }[],
  interval: number,
  dryRun: boolean,
) {
  const q = await sql`select query from pricemon.resolutions where product_id = ${p.id} order by created_at desc limit 1`;
  const query = String(q[0]?.query ?? p.name).replace(/\s+/g, " ").trim();
  const trackers = await sql`select source, url, gtin from pricemon.trackers where product_id = ${p.id}`;
  const allUrls = await sql`select url from pricemon.trackers`;
  const dismissed = await sql`select url from pricemon.dismissed_urls where product_id = ${p.id}`;
  const proposals = await sql`select url from pricemon.proposals where product_id = ${p.id}`;
  const state: ProductState = {
    trackerGtins: gtinSet(trackers.map((t: any) => t.gtin)),
    trackedUrls: new Set(allUrls.map((r: any) => String(r.url))),
    dismissedUrls: new Set(dismissed.map((r: any) => String(r.url))),
    proposalUrls: new Set(proposals.map((r: any) => String(r.url))),
  };
  // Shops where the product already has a tracker are not searched again.
  const withTracker = new Set(trackers.map((t: any) => String(t.source)));
  const customOn = customShops.filter((c) => !withTracker.has(c.key));

  const notes: string[] = [];
  const customRes = await Promise.all(customOn.map((c) => searchCustomShop(c, query, notes)));

  const cands: RediscoverCandidate[] = [];
  customOn.forEach((c, i) => {
    for (const x of customRes[i].cands) {
      cands.push({ shop: c.key, url: x.url, title: x.title, price: x.price, currency: x.currency, gtin: x.gtin, pageConfirmed: false });
    }
  });

  const wouldAdd: PlanRow[] = [];
  const wouldPropose: PlanRow[] = [];
  let skipped = 0;
  const seen = new Set<string>();
  for (const c of cands) {
    if (seen.has(c.url)) continue;
    seen.add(c.url);
    const d = decide(c, state);
    if (d.kind === "skip") {
      skipped++;
      continue;
    }
    const row: PlanRow = { shop: c.shop, title: c.title, price: c.price, currency: c.currency, url: c.url, reason: d.reason };
    if (d.kind === "add") {
      wouldAdd.push(row);
      state.trackedUrls.add(c.url);
      if (c.gtin) state.trackerGtins.add(c.gtin);
      if (!dryRun) {
        await sql`
          insert into pricemon.trackers (product_id, source, url, external_id, interval_minutes, next_check_at)
          values (${p.id}, ${c.shop}, ${c.url}, ${null}, ${interval}, now())
          on conflict do nothing`;
      }
    } else {
      wouldPropose.push(row);
      state.proposalUrls.add(c.url);
      if (!dryRun) {
        await sql`
          insert into pricemon.proposals (product_id, shop, url, title, price, currency, reason)
          values (${p.id}, ${c.shop}, ${c.url}, ${c.title}, ${c.price}, ${c.currency}, ${d.reason})
          on conflict (product_id, url) do nothing`;
      }
    }
  }
  return {
    product_id: p.id,
    product: p.name,
    query,
    searched: customOn.map((c) => c.key),
    would_add: wouldAdd,
    would_propose: wouldPropose,
    skipped,
  };
}

async function rediscoverAction(body: any) {
  const started = Date.now();
  const dryRun = body.dry_run === true;
  const productId = typeof body.product_id === "string" ? body.product_id : null;
  const productIds: string[] | null = Array.isArray(body.product_ids)
    ? body.product_ids.filter((x: unknown): x is string => typeof x === "string")
    : null;
  const products = productId
    ? await sql`select id, name from pricemon.products where id = ${productId} and active`
    : productIds
    ? await sql`select id, name from pricemon.products where active and id = any(${productIds}::uuid[]) order by created_at`
    : await sql`select id, name from pricemon.products where active order by created_at`;

  const rows = await sql`select key, kind, currency, search_url_template from pricemon.shops where enabled`;
  const customShops = rows
    .filter((r: any) => r.kind === "custom" && typeof r.search_url_template === "string")
    .map((r: any) => ({ key: r.key as string, currency: r.currency as "CHF" | "EUR", template: r.search_url_template as string }));
  const iv = await sql`select value from pricemon.settings where key = 'check_interval_minutes'`;
  let ivValue: unknown = iv[0]?.value ?? null;
  if (typeof ivValue === "string") ivValue = Number(ivValue);
  const interval = typeof ivValue === "number" && INTERVALS.includes(ivValue) ? ivValue : 120;

  const results: any[] = [];
  const remaining: string[] = [];
  for (const p of products) {
    if (Date.now() - started > REDISCOVER_START_LIMIT_MS) {
      remaining.push(p.id);
      continue;
    }
    try {
      results.push(await rediscoverProduct({ id: String(p.id), name: String(p.name) }, customShops, interval, dryRun));
    } catch (e) {
      console.error("rediscover failed", String(e).slice(0, 160));
      results.push({ product_id: p.id, product: p.name, error: "search_failed" });
    }
  }

  // One message per run: only for a real run that added trackers or stored proposals.
  let telegram: { ok: boolean; error?: string } | null = null;
  if (!dryRun) {
    const lines: string[] = [];
    for (const r of results) {
      if (!r.would_add || (r.would_add.length === 0 && r.would_propose.length === 0)) continue;
      for (const a of r.would_add) {
        const price = a.price !== null ? ` ${a.price} ${a.currency ?? ""}`.trimEnd() : "";
        lines.push(`${r.product} → aggiunto ${a.shop}${price}`);
      }
      if (r.would_propose.length > 0) lines.push(`${r.product}: ${r.would_propose.length} proposte da confermare nell'app`);
    }
    if (lines.length > 0) telegram = await sendTelegram(`rappi ha trovato nuovi negozi:\n${lines.join("\n")}`);
  }
  return { dry_run: dryRun, results, remaining, telegram };
}

Deno.serve(async (req: Request) => {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const secret = (await vaultSecret("rappi_cron_secret")) ?? "";
  if (!secret || !timingSafeEqual(req.headers.get("x-rappi-secret") ?? "", secret)) {
    return json({ error: "unauthorized" }, 401);
  }

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: "bad_request" }, 400);
  }
  // Custom shop onboarding (pm-api add_shop / retest_shop): checks steps 1-4 and returns them. Stores nothing.
  if (body?.action === "onboard_check") {
    const url = typeof body.url === "string" ? body.url.trim() : "";
    const example = typeof body.example_search_url === "string" && body.example_search_url.trim() !== ""
      ? body.example_search_url.trim()
      : null;
    if (!/^https:\/\/[^/\s]+\/?$/.test(url) || (example !== null && example.length > 2000)) return json({ error: "bad_request" }, 400);
    if (body.currency !== "CHF" && body.currency !== "EUR") return json({ error: "bad_request" }, 400);
    return json(await onboardShop({ url: new URL(url).origin + "/", example_search_url: example, currency: body.currency }));
  }

  if (body?.action === "rediscover") return json(await rediscoverAction(body));

  const query = typeof body?.query === "string" ? body.query.replace(/\s+/g, " ").trim() : "";
  if (query.length < 2 || query.length > 200) return json({ error: "bad_query" }, 400);

  const notes: string[] = [];
  const attributes = extractAttributes(query);

  // Which shops to search comes from pricemon.shops: disabled shops are skipped.
  const rows = await sql`select key, kind, currency, search_url_template from pricemon.shops where enabled`;
  const custom = rows
    .filter((r: any) => r.kind === "custom" && typeof r.search_url_template === "string")
    .map((r: any) => ({ key: r.key as string, currency: r.currency as "CHF" | "EUR", template: r.search_url_template as string }));

  const customRes = await Promise.all(custom.map((c) => searchCustomShop(c, query, notes)));

  const sources: Record<string, ShopCandidate[]> = {};
  const diagnostics: Record<string, unknown> = {};
  custom.forEach((c, i) => {
    sources[c.key] = customRes[i].cands;
    diagnostics[c.key] = customRes[i].diag;
  });

  // Search status per searched shop, shown on the Negozi page.
  const searched = custom.map((c) => c.key);
  try {
    await Promise.all(searched.map((key) => {
      const own = notes.filter((n) => n.startsWith(`${key}:`));
      const count = (sources[key] as unknown[] | undefined)?.length ?? 0;
      // Values allowed by shops_last_search_status_check: funziona | bloccato | nessun risultato leggibile.
      const status = own.some((n) => n.endsWith("blocked")) ? "bloccato"
        : count > 0 ? "funziona" : "nessun risultato leggibile";
      return sql`update pricemon.shops set last_search_status = ${status}, last_search_at = now() where key = ${key}`;
    }));
  } catch (e) {
    console.error("status write failed", String(e).slice(0, 120));
  }

  return json({ query, attributes, sources, diagnostics, notes });
});
