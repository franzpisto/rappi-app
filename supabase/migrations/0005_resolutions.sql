-- Search by name: one row per /cerca search. Holds the pm-resolve result until the owner picks candidates.
-- product_id is set when the first candidate is followed, so a second press reuses the same product.
create table if not exists pricemon.resolutions (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  query text not null,
  result jsonb not null,
  used_at timestamptz,
  product_id uuid references pricemon.products(id)
);

-- Server-side only (postgres connection). RLS on, no policies, same as the other tables.
alter table pricemon.resolutions enable row level security;
