import { sql } from "./db.ts";

export interface TelegramResult {
  ok: boolean;
  error?: string;
}

export async function getSetting(key: string): Promise<unknown> {
  const rows = await sql`select value from pricemon.settings where key = ${key}`;
  return rows[0]?.value ?? null;
}

// Sends a plain-text message to the stored chat. Never logs or returns the bot token.
export async function sendTelegram(text: string): Promise<TelegramResult> {
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  const chatId = await getSetting("telegram_chat_id");
  if (!token || chatId === null || chatId === "") {
    return { ok: false, error: "telegram_not_configured" };
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
    });
    const body = await res.json().catch(() => null);
    if (res.ok && body?.ok) return { ok: true };
    return { ok: false, error: `telegram_http_${res.status}` };
  } catch (e) {
    // Fetch errors can echo the request URL, which contains the token: redact it.
    const msg = String(e).split(token).join("[redacted]").slice(0, 200);
    return { ok: false, error: `telegram_send_failed: ${msg}` };
  }
}
