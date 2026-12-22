-- ECB reference rates (EUR base, CHF quote) for the CHF / EUR display.
-- Fetched in SQL with the http extension; the cron job runs weekdays at 14:30, 15:30, 16:30 and 17:30 UTC,
-- which is 16:30 and 18:30 Europe/Zurich in both winter and summer time. The fetch is idempotent.

create extension if not exists http with schema extensions;

create table if not exists pricemon.fx_rates (
  rate_date date not null,
  base text not null,
  quote text not null,
  rate numeric not null check (rate > 0),
  source text not null,
  fetched_at timestamptz not null default now(),
  primary key (rate_date, base, quote)
);

alter table pricemon.fx_rates enable row level security;

-- Parses an ECB XML file (daily or 90-day history; single or double quotes) and stores EUR->CHF per date.
create or replace function pricemon.fx_fetch_ecb(
  p_url text default 'https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml'
) returns integer
language plpgsql
set search_path = pricemon, extensions, pg_temp
as $$
declare
  resp extensions.http_response;
  n integer;
begin
  resp := extensions.http_get(p_url);
  if resp.status <> 200 then
    raise exception 'ecb_http_status_%', resp.status;
  end if;

  with blocks as (
    select substring(b from '^[''"](\d{4}-\d{2}-\d{2})[''"]')::date as d, b as body
    from regexp_split_to_table(resp.content, '<Cube time=') as b
    where b ~ '^[''"]\d{4}-\d{2}-\d{2}[''"]'
  ),
  chf as (
    select d, substring(body from 'currency=[''"]CHF[''"]\s+rate=[''"]([0-9]+(?:\.[0-9]+)?)[''"]')::numeric as rate
    from blocks
  ),
  ins as (
    insert into fx_rates (rate_date, base, quote, rate, source)
    select d, 'EUR', 'CHF', rate, 'BCE' from chf where rate is not null and rate > 0
    on conflict (rate_date, base, quote)
      do update set rate = excluded.rate, fetched_at = now()
    returning 1
  )
  select count(*) into n from ins;

  if n = 0 then
    raise exception 'ecb_no_chf_rate_parsed';
  end if;
  return n;
end;
$$;

-- Latest stored rate on or before d (CHF per 1 EUR). Null when none exists: callers never guess a rate.
create or replace function pricemon.fx_eur_chf(d date default current_date)
returns numeric
language sql
stable
set search_path = pricemon, pg_temp
as $$
  select rate from pricemon.fx_rates
  where base = 'EUR' and quote = 'CHF' and rate_date <= d
  order by rate_date desc
  limit 1
$$;

-- Backfill (90 days) and the latest daily file.
select pricemon.fx_fetch_ecb('https://www.ecb.europa.eu/stats/eurofxref/eurofxref-hist-90d.xml');
select pricemon.fx_fetch_ecb();

select cron.schedule('rappi-fx-ecb', '30 14,15,16,17 * * 1-5', $$select pricemon.fx_fetch_ecb()$$);
