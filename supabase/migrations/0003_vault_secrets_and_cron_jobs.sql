-- Random secrets generated in-database and kept in Vault only (never printed).
do $$
begin
  if not exists (select 1 from vault.decrypted_secrets where name = 'rappi_cron_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'rappi_cron_secret', 'x-rappi-secret for pm-check and admin setup; copy to env RAPPI_CRON_SECRET');
  end if;
  if not exists (select 1 from vault.decrypted_secrets where name = 'rappi_tg_webhook_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'rappi_tg_webhook_secret', 'Telegram webhook secret token; copy to env RAPPI_TG_WEBHOOK_SECRET');
  end if;
end $$;

-- Every 5 minutes: pm-check with the secret read from Vault at run time.
select cron.schedule(
  'rappi-check',
  '*/5 * * * *',
  $cron$
  select net.http_post(
    url := 'https://YOUR-PROJECT-REF.supabase.co/functions/v1/pm-check',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-rappi-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'rappi_cron_secret')
    ),
    body := '{"limit": 10}'::jsonb
  );
  $cron$
);

-- Daily: drop fetch_log rows older than 30 days.
select cron.schedule(
  'rappi-fetch-log-cleanup',
  '17 3 * * *',
  $cron$ delete from pricemon.fetch_log where ts < now() - interval '30 days' $cron$
);
