import { sql } from "./db.ts";
import { sendTelegram } from "./telegram.ts";
import { formatPrice } from "./format.ts";

export type Condition = "new" | "used";

export interface TrackerRow {
  id: string;
  product_id: string;
  url: string;
}

export interface PointRow {
  id: string;
  price: number;
  currency: string;
  availability: string | null;
}

export interface PrevPoint {
  price: number;
  currency: string;
  availability: string | null;
}

// Latest ECB rate on or before today: 1 EUR = rate CHF. Null when no rate is stored.
async function currentRate(): Promise<number | null> {
  const [row] = await sql`select pricemon.fx_eur_chf() as rate`;
  return row?.rate === null || row?.rate === undefined ? null : Number(row.rate);
}

// The amount in another currency, rounded to cents. Null when no rate is available.
export function convert(amount: number, from: string, to: string, rate: number | null): number | null {
  if (from === to) return amount;
  if (rate === null || !(rate > 0)) return null;
  if (from === "EUR" && to === "CHF") return Math.round(amount * rate * 100) / 100;
  if (from === "CHF" && to === "EUR") return Math.round((amount / rate) * 100) / 100;
  return null;
}

// Evaluates the active rules of the given condition after a NEW point of that condition was stored.
// A used point is checked only against 'used' rules, a new point only against 'new' rules.
export async function evaluateAlerts(
  tracker: TrackerRow,
  point: PointRow,
  prev: PrevPoint | null,
  condition: Condition,
): Promise<string[]> {
  const sent: string[] = [];
  const [product] = await sql`
    select name, target_price, target_currency from pricemon.products where id = ${tracker.product_id}`;
  if (!product) return sent;
  const rules = await sql`
    select kind, threshold from pricemon.alert_rules
    where product_id = ${tracker.product_id} and active and condition = ${condition}`;

  // "usato " is inserted in the message for used prices, so the two conditions never look alike.
  const tag = condition === "used" ? "usato " : "";
  const price = formatPrice(point.price, point.currency);
  const name = product.name;
  // Only below_target compares across currencies; it needs the current ECB rate (null when none is stored).
  const rate = rules.some((r: any) => r.kind === "below_target") ? await currentRate() : null;

  for (const rule of rules) {
    let message: string | null = null;

    if (rule.kind === "below_target") {
      if (product.target_price !== null && product.target_currency) {
        // Compare in the target's currency. No rate and a different currency: no alert, as before.
        const inTarget = convert(point.price, point.currency, product.target_currency, rate);
        if (inTarget !== null && inTarget <= Number(product.target_price)) {
          const other = point.currency === "CHF" ? "EUR" : "CHF";
          const alt = convert(point.price, point.currency, other, rate);
          const shown = alt === null ? price : `${price} (≈ ${formatPrice(alt, other)})`;
          message = `Prezzo ${tag}sotto il target: ${name} a ${shown} (target ${formatPrice(Number(product.target_price), product.target_currency)}).\n${tracker.url}`;
        }
      }
    } else if (rule.kind === "drop_pct") {
      if (prev && prev.currency === point.currency && Number(prev.price) > 0 && rule.threshold !== null) {
        const drop = ((Number(prev.price) - point.price) / Number(prev.price)) * 100;
        if (drop >= Number(rule.threshold)) {
          message = `Ribasso ${tag}del ${drop.toFixed(1)}%: ${name} da ${formatPrice(Number(prev.price), prev.currency)} a ${price}.\n${tracker.url}`;
        }
      }
    } else if (rule.kind === "new_low") {
      const [earlier] = await sql`
        select count(*)::int as n, min(price) as min_price
        from pricemon.price_points
        where tracker_id = ${tracker.id} and id <> ${point.id} and currency = ${point.currency} and condition = ${condition}`;
      if (earlier && earlier.n >= 3 && point.price < Number(earlier.min_price)) {
        message = `Minimo storico ${tag}: ${name} a ${price}.\n${tracker.url}`;
      }
    } else if (rule.kind === "back_in_stock") {
      if (prev && prev.availability === "out_of_stock" && point.availability === "in_stock") {
        message = `Di nuovo disponibile ${tag}: ${name} a ${price}.\n${tracker.url}`;
      }
    }

    if (!message) continue;

    // Dedupe: same kind, tracker, condition and price already sent successfully.
    const already = await sql`
      select 1 from pricemon.notifications
      where tracker_id = ${tracker.id} and kind = ${rule.kind} and condition = ${condition}
        and price = ${point.price} and ok`;
    if (already.length > 0) continue;

    const res = await sendTelegram(message);
    await sql`
      insert into pricemon.notifications (product_id, tracker_id, kind, condition, message, sent_at, ok, error, price)
      values (${tracker.product_id}, ${tracker.id}, ${rule.kind}, ${condition}, ${message},
              ${res.ok ? new Date().toISOString() : null}, ${res.ok}, ${res.error ?? null}, ${point.price})`;
    if (res.ok) sent.push(`${condition}:${rule.kind}`);
  }
  return sent;
}
