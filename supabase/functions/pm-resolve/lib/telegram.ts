// Plain-text Telegram message to the stored chat (same pattern as pm-check). Never logs or returns the bot token.
import { sql } from "./db.ts";

export async function sendTelegram(text: string): Promise<{ ok: boolean; error?: string }> {
  const token = Deno.env.get("TELEGRAM_BOT_TOKEN");
  const rows = await sql`select value from pricemon.settings where key = 'telegram_chat_id'`;
  const chatId = rows[0]?.value ?? null;
  if (!token || chatId === null || chatId === "") return { ok: false, error: "telegram_not_configured" };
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
    const msg = String(e).split(token).join("[redacted]").slice(0, 200);
    return { ok: false, error: `telegram_send_failed: ${msg}` };
  }
}
