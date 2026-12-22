-- Rediscovery, daily. 05:41 UTC = 06:41 Zurich in winter (CET), 07:41 in summer (CEST).
-- One pm-resolve call per active product, 60 s apart, so each call keeps its own time budget.
-- The call is a real run (no dry_run): a certain match is added as a tracker, anything else becomes a
-- pending proposal, and pm-resolve sends one Telegram message per product that found something.
-- The secret is read from Vault at run time and never written here.
select cron.unschedule('rappi-rediscover') where exists (select 1 from cron.job where jobname = 'rappi-rediscover');

select cron.schedule(
  'rappi-rediscover',
  '41 5 * * *',
  $cron$
  do $body$
  declare
    pid uuid;
  begin
    for pid in select id from pricemon.products where active order by created_at loop
      perform net.http_post(
        url := 'https://YOUR-PROJECT-REF.supabase.co/functions/v1/pm-resolve',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-rappi-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'rappi_cron_secret')
        ),
        body := jsonb_build_object('action', 'rediscover', 'product_id', pid),
        timeout_milliseconds := 150000
      );
      perform pg_sleep(60);
    end loop;
  end
  $body$;
  $cron$
);
