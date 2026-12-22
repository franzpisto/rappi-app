alter table pricemon.notifications add column price numeric;
create index notifications_dedupe_price_idx on pricemon.notifications (tracker_id, kind, price) where ok;
