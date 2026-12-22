-- Shops as data: pricemon.shops holds the shops the user adds by hand.
-- trackers.source now references shops.key (FK), so a custom shop is custom_<slug>.
create table pricemon.shops (
  key text primary key,
  label text not null,
  host text,
  country text check (country in ('CH','IT','DE')),
  currency text check (currency in ('CHF','EUR')),
  kind text not null check (kind in ('builtin','custom')),
  enabled boolean not null default true,
  fetch_path text not null default 'A' check (fetch_path in ('A','B')),
  search_url_template text,
  supports_ean boolean not null default false,
  last_search_status text check (last_search_status in ('funziona','bloccato','nessun risultato leggibile')),
  last_search_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  check (key ~ '^[a-z0-9_]+$'),
  check ((kind = 'custom') = (key like 'custom\_%'))
);

-- Any link without a shop of its own. Shops to search are added from the app.
insert into pricemon.shops (key, label, kind, enabled) values ('generic', 'Generico', 'builtin', false);

-- Every existing tracker source is a shop key before the FK is added.
alter table pricemon.trackers add constraint trackers_source_fkey
  foreign key (source) references pricemon.shops(key) on update cascade;

-- Candidates found by rediscovery that are not added automatically.
create table pricemon.proposals (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references pricemon.products(id) on delete cascade,
  shop text not null references pricemon.shops(key) on update cascade,
  url text not null,
  title text,
  price numeric,
  currency text,
  reason text,
  status text not null default 'pending' check (status in ('pending','accepted','dismissed')),
  created_at timestamptz not null default now(),
  unique (product_id, url)
);

-- URLs the user removed or dismissed: rediscovery never adds them again.
create table pricemon.dismissed_urls (
  product_id uuid not null references pricemon.products(id) on delete cascade,
  url text not null,
  created_at timestamptz not null default now(),
  primary key (product_id, url)
);

alter table pricemon.shops enable row level security;
alter table pricemon.proposals enable row level security;
alter table pricemon.dismissed_urls enable row level security;
