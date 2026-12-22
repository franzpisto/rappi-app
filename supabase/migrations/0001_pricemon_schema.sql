create extension if not exists pg_cron;

create schema if not exists pricemon;

create table pricemon.products (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  name text not null,
  image_url text,
  notes text,
  target_price numeric,
  target_currency text check (target_currency in ('CHF','EUR')),
  active boolean not null default true,
  is_test boolean not null default false
);

create table pricemon.trackers (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  product_id uuid not null references pricemon.products(id) on delete cascade,
  source text not null,
  url text not null,
  external_id text,
  interval_minutes int not null default 120 check (interval_minutes in (15,30,60,120,360,1440)),
  next_check_at timestamptz default now(),
  active boolean default true,
  last_status text,
  last_checked_at timestamptz,
  consecutive_failures int default 0,
  last_price numeric,
  last_currency text,
  last_availability text,
  gtin text,
  mpn text,
  title text,
  unique (product_id, url)
);
create index trackers_due_idx on pricemon.trackers (next_check_at) where active;

create table pricemon.price_points (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  tracker_id uuid not null references pricemon.trackers(id) on delete cascade,
  ts timestamptz default now(),
  price numeric not null,
  currency text not null,
  availability text,
  seller text,
  shipping numeric
);
create index price_points_tracker_ts_idx on pricemon.price_points (tracker_id, ts desc);

create table pricemon.alert_rules (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  product_id uuid not null references pricemon.products(id) on delete cascade,
  kind text not null check (kind in ('below_target','drop_pct','new_low','back_in_stock')),
  threshold numeric,
  active boolean default true,
  unique (product_id, kind)
);

create table pricemon.notifications (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  product_id uuid references pricemon.products(id) on delete set null,
  tracker_id uuid references pricemon.trackers(id) on delete set null,
  kind text,
  message text,
  sent_at timestamptz,
  ok boolean,
  error text
);
create index notifications_dedupe_idx on pricemon.notifications (tracker_id, kind, ok);

create table pricemon.fetch_log (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  tracker_id uuid references pricemon.trackers(id) on delete cascade,
  ts timestamptz default now(),
  http_status int,
  ok boolean,
  status text,
  duration_ms int,
  bytes int,
  note text
);
create index fetch_log_ts_idx on pricemon.fetch_log (ts);

create table pricemon.settings (
  key text primary key,
  value jsonb,
  created_at timestamptz not null default now()
);

-- RLS on every table, no policies: only service role / owner access.
alter table pricemon.products enable row level security;
alter table pricemon.trackers enable row level security;
alter table pricemon.price_points enable row level security;
alter table pricemon.alert_rules enable row level security;
alter table pricemon.notifications enable row level security;
alter table pricemon.fetch_log enable row level security;
alter table pricemon.settings enable row level security;

-- Keep the schema away from anon / authenticated; grant service_role only.
revoke all on schema pricemon from anon, authenticated;
revoke all on all tables in schema pricemon from anon, authenticated;
grant usage on schema pricemon to service_role;
grant all on all tables in schema pricemon to service_role;
alter default privileges in schema pricemon grant all on tables to service_role;
