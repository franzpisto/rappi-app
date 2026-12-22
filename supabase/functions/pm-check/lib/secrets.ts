import { sql } from "./db.ts";

// Reads a secret from Supabase Vault through the existing DB connection.
// Callers fetch it once per request and pass it on; values are never logged.
export async function vaultSecret(name: string): Promise<string | null> {
  const rows = await sql`select decrypted_secret from vault.decrypted_secrets where name = ${name}`;
  const v = rows[0]?.decrypted_secret;
  return typeof v === "string" && v.length > 0 ? v : null;
}

export function timingSafeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}
