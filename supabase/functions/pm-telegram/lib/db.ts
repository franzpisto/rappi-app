// Direct Postgres connection via the function's SUPABASE_DB_URL (provided by the Edge runtime).
// Used instead of supabase-js because schema `pricemon` is not exposed through PostgREST.
// Only server-side code uses this; the tables keep RLS on with no policies.
import postgres from "postgres";

export const sql = postgres(Deno.env.get("SUPABASE_DB_URL")!, {
  max: 1,
  prepare: false, // required when connected through the transaction pooler
  idle_timeout: 5,
  connect_timeout: 15,
});
