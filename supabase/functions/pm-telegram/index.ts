import { sql } from "./lib/db.ts";
import { getSetting } from "./lib/telegram.ts";
import { PLACEHOLDER_PRODUCT_NAME } from "./lib/types.ts";
import { timingSafeEqual, vaultSecret } from "./lib/secrets.ts";
import { availabilityLabel, formatPrice, sourceLabel, zurichTime } from "./lib/format.ts";
import {
  bestPerSource,
  cleanProductName,
  type Flat,
  flattenCandidates,
  followedText,
  parseCallback,
  searchKeyboard,
  searchText,
} from "./lib/resolve.ts";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const token = () => Deno.env.get("TELEGRAM_BOT_TOKEN") ?? "";

// Telegram API call. Errors are redacted so the token never reaches logs or responses.
async function tg(method: string, payload: Record<string, unknown>): Promise<any> {
  const t = token();
  const res = await fetch(`https://api.telegram.org/bot${t}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  return await res.json().catch(() => ({ ok: false, description: `http_${res.status}` }));
}

async function reply(chatId: number | string, text: string): Promise<void> {
  try {
    await tg("sendMessage", { chat_id: chatId, text, disable_web_page_preview: true });
  } catch (e) {
    console.error("telegram reply failed", String(e).split(token()).join("[redacted]").slice(0, 200));
  }
}

// Calls pm-check with the cron secret read from Vault. The value is never logged.
async function pmCheckRequest(payload: Record<string, unknown>): Promise<Response> {
  const secret = (await vaultSecret("rappi_cron_secret")) ?? "";
  return fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/pm-check`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-rappi-secret": secret },
    body: JSON.stringify(payload),
  });
}

// Message with an inline keyboard (search results).
async function replyWithKeyboard(chatId: number | string, text: string, rows: unknown[][]): Promise<void> {
  try {
    await tg("sendMessage", {
      chat_id: chatId,
      text,
      disable_web_page_preview: true,
      reply_markup: { inline_keyboard: rows },
    });
  } catch (e) {
    console.error("telegram keyboard reply failed", String(e).split(token()).join("[redacted]").slice(0, 200));
  }
}

// Closes the loading state of a pressed button. Text is optional and short.
async function answerCallback(callbackId: string, text: string): Promise<void> {
  try {
    await tg("answerCallbackQuery", { callback_query_id: callbackId, text: text.slice(0, 180) });
  } catch (e) {
    console.error("answerCallbackQuery failed", String(e).split(token()).join("[redacted]").slice(0, 200));
  }
}

// Name search through pm-resolve (cron secret from Vault, never logged). null when the search failed.
async function pmResolveRequest(query: string): Promise<any | null> {
  const secret = (await vaultSecret("rappi_cron_secret")) ?? "";
  try {
    const res = await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/pm-resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-rappi-secret": secret },
      body: JSON.stringify({ query }),
      signal: AbortSignal.timeout(65_000),
    });
    if (!res.ok) return null;
    return await res.json();
  } catch (e) {
    console.error("pm-resolve failed", String(e).slice(0, 120));
    return null;
  }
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

// Italian status text. Internal codes (blocked, parse_error, ...) never reach the user.
function statusText(status: string | null | undefined): string {
  if (status === null || status === undefined) return "in attesa del primo controllo";
  if (status === "blocked") return "bloccato";
  return "errore di lettura";
}

// ECB rate on or before today (1 EUR = rate CHF), or null when none is stored.
async function currentRate(): Promise<number | null> {
  const [row] = await sql`select pricemon.fx_eur_chf() as rate`;
  return row?.rate === null || row?.rate === undefined ? null : Number(row.rate);
}

// The amount in the other currency, rounded to cents. Null without a rate.
function otherAmount(amount: number, currency: string, rate: number | null): { value: number; currency: string } | null {
  if (rate === null || !(rate > 0)) return null;
  if (currency === "EUR") return { value: Math.round(amount * rate * 100) / 100, currency: "CHF" };
  if (currency === "CHF") return { value: Math.round((amount / rate) * 100) / 100, currency: "EUR" };
  return null;
}

// "749,31 € · ≈ 702.10 CHF": the original amount, then the converted one marked with ≈. Only the original without a rate.
function priceWithOther(amount: number, currency: string, rate: number | null): string {
  const base = formatPrice(amount, currency);
  const alt = otherAmount(amount, currency, rate);
  return alt ? `${base} · ≈ ${formatPrice(alt.value, alt.currency)}` : base;
}

// New price of one tracker, or its status when there is no usable new price.
function newPriceText(r: any, rate: number | null = null): string {
  if (r.last_status === null || r.last_status === undefined) return "in attesa del primo controllo";
  if (r.last_status !== "ok") return statusText(r.last_status);
  if (r.last_price === null || r.last_price === undefined) return "nessuna offerta nuova";
  const a = availabilityLabel(r.last_availability);
  return `${priceWithOther(Number(r.last_price), r.last_currency, rate)}${a ? ", " + a : ""}`;
}

// Grouped listing: product name, then one line per shop with its new price, used price and last check time.
function formatList(rows: any[], rate: number | null): string {
  const groups = new Map<string, any[]>();
  for (const r of rows) {
    const list = groups.get(r.product) ?? [];
    list.push(r);
    groups.set(r.product, list);
  }
  const out: string[] = [];
  for (const [product, list] of groups) {
    out.push(product);
    // Trackers of one product that store different GTIN codes may follow different variants.
    if (Number(list[0].gtin_count ?? 0) > 1) out.push("  attenzione: codici prodotto diversi tra le fonti, verifica la variante");
    for (const r of list) {
      out.push(`  ${sourceLabel(r.source, r.url)}: ${newPriceText(r, rate)}`);
      if (r.last_used_price !== null && r.last_used_price !== undefined) {
        out.push(`    usato: ${priceWithOther(Number(r.last_used_price), r.last_used_currency, rate)}`);
      }
      out.push(`    ultimo controllo: ${zurichTime(r.last_checked_at) ?? "mai"}`);
    }
    out.push("");
  }
  return out.join("\n").trim();
}

// One result of a check (from pm-check): price line plus the used line when present.
function resultLine(r: any): string {
  if (r.status !== "ok") return statusText(r.status);
  const lines: string[] = [];
  if (r.price === null || r.price === undefined) {
    lines.push("nessuna offerta nuova");
  } else {
    const a = availabilityLabel(r.availability);
    lines.push(`${formatPrice(Number(r.price), r.currency)}${a ? ", " + a : ""}`);
  }
  if (r.used_price !== null && r.used_price !== undefined) {
    lines.push(`usato: ${formatPrice(Number(r.used_price), r.used_currency)}`);
  }
  return lines.join("\n");
}

async function handleCommand(chatId: number, text: string): Promise<void> {
  if (text.startsWith("/lista")) {
    const rows = await sql`
      select p.name as product, t.source, t.url, t.last_price, t.last_currency, t.last_availability,
             t.last_status, t.last_used_price, t.last_used_currency, t.last_checked_at,
             (select count(distinct case when length(t2.gtin) = 12 then '0' || t2.gtin else t2.gtin end)
               from pricemon.trackers t2
               where t2.product_id = p.id and t2.active and t2.gtin is not null)::int as gtin_count
      from pricemon.trackers t join pricemon.products p on p.id = t.product_id
      where t.active and p.active
      order by p.name, t.source`;
    if (rows.length === 0) return void (await reply(chatId, "Nessun prodotto monitorato."));
    const rate = await currentRate();
    return void (await reply(chatId, formatList(rows, rate)));
  }

  if (text.startsWith("/controlla")) {
    await reply(chatId, "Controllo in corso...");
    const res = await pmCheckRequest({ limit: 10 });
    if (!res.ok) return void (await reply(chatId, "Controllo non riuscito."));
    const body = await res.json();
    if (!body.results?.length) return void (await reply(chatId, "Nessun prodotto da controllare adesso."));
    const lines = body.results.map((r: any) => resultLine(r));
    return void (await reply(chatId, lines.join("\n")));
  }

  if (text === "/cerca" || text.startsWith("/cerca ")) {
    const q = cleanProductName(text.slice("/cerca".length));
    if (q.length < 2) {
      return void (await reply(chatId, "Scrivi il prodotto con la variante, ad esempio: /cerca Mac mini M4 16GB 256GB"));
    }
    return handleSearch(chatId, q);
  }

  // Any other text: if it contains a URL, add it as a new product.
  const m = text.match(/https?:\/\/[^\s]+/);
  if (!m) {
    // Plain text that is not a command: search by name. Other slash commands are ignored.
    if (!text || text.startsWith("/")) return;
    return handleSearch(chatId, cleanProductName(text));
  }
  const rawUrl = m[0].replace(/[),.;]+$/, "");
  let u: URL;
  try {
    u = new URL(rawUrl);
  } catch {
    return void (await reply(chatId, "Link non valido."));
  }
  const source = await sourceFromUrl(u);

  const existing = await sql`select id from pricemon.trackers where url = ${u.href} limit 1`;
  if (existing.length > 0) return void (await reply(chatId, "Gia' monitorato."));

  const externalId = null;
  const [product] = await sql`
    insert into pricemon.products (name) values (${PLACEHOLDER_PRODUCT_NAME}) returning id`;
  const [tracker] = await sql`
    insert into pricemon.trackers (product_id, source, url, external_id)
    values (${product.id}, ${source}, ${u.href}, ${externalId})
    returning id`;

  // Run the check now and answer with what was found.
  const res = await pmCheckRequest({ tracker_id: tracker.id });
  if (!res.ok) return void (await reply(chatId, "Prodotto aggiunto, ma il controllo non e' riuscito. Ripartira' automaticamente."));
  const body = await res.json();
  const r = body.results?.[0];
  const [p] = await sql`select name from pricemon.products where id = ${product.id}`;
  if (!r) return void (await reply(chatId, "Prodotto aggiunto. Nessun risultato dal controllo."));
  if (r.status === "ok") {
    return void (await reply(chatId, `Trovato: ${p.name}\n${resultLine(r)}`));
  }
  return void (await reply(
    chatId,
    `Prodotto aggiunto, ma nessun prezzo (${statusText(r.status)}). Riprovero' automaticamente.`,
  ));
}

// Search by name: ask pm-resolve, keep the result for the buttons, answer with candidates.
async function handleSearch(chatId: number, query: string): Promise<void> {
  const body = await pmResolveRequest(query);
  if (!body) return void (await reply(chatId, "Ricerca non riuscita, riprova tra poco."));
  const [row] = await sql`
    insert into pricemon.resolutions (query, result) values (${query}, ${sql.json(body)}) returning id`;
  const rows = searchKeyboard(row.id, body);
  const text = searchText(body);
  if (!rows) return void (await reply(chatId, text));
  return void (await replyWithKeyboard(chatId, text, rows));
}

// Button press. Only the stored chat can act; pressing twice never creates duplicates.
async function handleCallback(cq: any): Promise<void> {
  const chatId = cq.message?.chat?.id;
  const stored = await getSetting("telegram_chat_id");
  if (stored === null || chatId === undefined || String(stored) !== String(chatId)) return;

  const parsed = parseCallback(cq.data);
  if (!parsed) return void (await answerCallback(cq.id, "Operazione non valida."));

  const [res] = await sql`select id, query, result from pricemon.resolutions where id = ${parsed.id}`;
  if (!res) return void (await answerCallback(cq.id, "Ricerca non trovata."));

  const action = parsed.action;
  if (action.kind === "cancel") {
    await sql`update pricemon.resolutions set used_at = coalesce(used_at, now()) where id = ${res.id}`;
    await answerCallback(cq.id, "Annullato.");
    return void (await reply(chatId, "Ricerca annullata."));
  }

  const flat = flattenCandidates(res.result);
  const chosen: Flat[] = action.kind === "best"
    ? bestPerSource(res.result)
    : flat.filter((f) => f.index === action.index);
  if (chosen.length === 0) return void (await answerCallback(cq.id, "Scelta non piu' disponibile."));

  const { added, already, productName } = await sql.begin(async (tx) => {
    // Row lock: two presses at once cannot create two products or two trackers.
    const [locked] = await tx`select id, query, product_id from pricemon.resolutions where id = ${res.id} for update`;
    const productName = cleanProductName(locked.query);
    let productId: string = locked.product_id;
    if (!productId) {
      const [p] = await tx`insert into pricemon.products (name) values (${productName}) returning id`;
      productId = p.id;
      await tx`update pricemon.resolutions set product_id = ${productId}, used_at = now() where id = ${locked.id}`;
    }
    const added: Flat[] = [];
    const already: Flat[] = [];
    for (const f of chosen) {
      // Same URL tracked anywhere is already followed (same rule as a pasted link).
      const dup = await tx`select 1 from pricemon.trackers where url = ${f.cand.url} limit 1`;
      if (dup.length > 0) {
        already.push(f);
        continue;
      }
      await tx`
        insert into pricemon.trackers (product_id, source, url, external_id, next_check_at)
        values (${productId}, ${f.source}, ${f.cand.url}, ${f.cand.external_id}, now())`;
      added.push(f);
    }
    return { added, already, productName };
  });

  await answerCallback(cq.id, added.length > 0 ? "Seguito." : "Gia' seguito.");
  await reply(chatId, followedText(productName, added, already));
}

Deno.serve(async (req: Request) => {
  const url = new URL(req.url);

  // Admin: register the webhook with Telegram. Uses the cron secret from Vault, not the webhook secret.
  if (req.method === "POST" && url.searchParams.get("action") === "setup") {
    const adminSecret = (await vaultSecret("rappi_cron_secret")) ?? "";
    if (!adminSecret || !timingSafeEqual(req.headers.get("x-rappi-secret") ?? "", adminSecret)) {
      return json({ error: "unauthorized" }, 401);
    }
    if (!token()) return json({ configured: false });
    const webhookSecret = (await vaultSecret("rappi_tg_webhook_secret")) ?? "";
    if (!webhookSecret) return json({ error: "not_configured" }, 500);
    const hookUrl = `${Deno.env.get("SUPABASE_URL")}/functions/v1/pm-telegram`;
    try {
      const answer = await tg("setWebhook", {
        url: hookUrl,
        secret_token: webhookSecret,
        allowed_updates: ["message", "callback_query"],
        drop_pending_updates: true,
      });
      return json({ configured: true, telegram: answer });
    } catch (e) {
      return json({ configured: true, error: String(e).split(token()).join("[redacted]").slice(0, 200) }, 502);
    }
  }

  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  // Webhook calls from Telegram carry the secret token set during setup (read from Vault).
  const webhookSecret = (await vaultSecret("rappi_tg_webhook_secret")) ?? "";
  if (!webhookSecret || !timingSafeEqual(req.headers.get("X-Telegram-Bot-Api-Secret-Token") ?? "", webhookSecret)) {
    return json({ error: "unauthorized" }, 401);
  }

  let update: any;
  try {
    update = await req.json();
  } catch {
    return json({ ok: true });
  }
  if (update?.callback_query) {
    try {
      await handleCallback(update.callback_query);
    } catch (e) {
      console.error("callback failed", String(e).slice(0, 200));
    }
    return json({ ok: true });
  }

  const msg = update?.message;
  if (!msg?.chat?.id) return json({ ok: true });

  const chatId: number = msg.chat.id;
  const text: string = (msg.text ?? "").trim();
  const stored = await getSetting("telegram_chat_id");

  if (text.startsWith("/start")) {
    if (stored === null) {
      await sql`
        insert into pricemon.settings (key, value) values ('telegram_chat_id', ${sql.json(chatId)})
        on conflict (key) do update set value = excluded.value`;
      await sql`
        insert into pricemon.settings (key, value) values ('telegram_username', ${sql.json(msg.chat.username ?? null)})
        on conflict (key) do update set value = excluded.value`;
      await reply(chatId, "rappi collegato");
    } else if (String(stored) === String(chatId)) {
      await reply(chatId, "rappi e' gia' collegato");
    }
    return json({ ok: true });
  }

  // Everything else only from the stored chat; other chats are ignored silently.
  if (stored === null || String(stored) !== String(chatId)) return json({ ok: true });

  try {
    await handleCommand(chatId, text);
  } catch (e) {
    console.error("command failed", String(e).slice(0, 200));
    await reply(chatId, "Errore interno.");
  }
  return json({ ok: true });
});
