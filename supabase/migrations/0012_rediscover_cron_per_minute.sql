-- Rediscovery, daily, one product per minute (replaces the loop in 0011).
-- 0011 looped over all products with pg_sleep(60) in one statement. statement_timeout is 120 s, so the
-- statement was cancelled after the first products, and pg_net sent nothing because the transaction rolled back.
-- Here each minute posts one pm-resolve call for the Nth active product: N = minute - 40, so minutes 41..59
-- of the 05 hour (05:41 to 05:59 UTC) cover products 1..19. At most 19 products are covered per day.
-- The secret is read from Vault at run time and never written here.
select cron.unschedule('rappi-rediscover') where exists (select 1 from cron.job where jobname = 'rappi-rediscover');

select cron.schedule(
  'rappi-rediscover',
  '41-59 5 * * *',
  $cron$
  select net.http_post(
    url := 'https://YOUR-PROJECT-REF.supabase.co/functions/v1/pm-resolve',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-rappi-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'rappi_cron_secret')
    ),
    body := jsonb_build_object('action', 'rediscover', 'product_id', nth.id),
    timeout_milliseconds := 150000
  )
  from (
    select id, row_number() over (order by created_at, id) as rn
    from pricemon.products
    where active
  ) nth
  where nth.rn = extract(minute from now())::int - 40;
  $cron$
);
