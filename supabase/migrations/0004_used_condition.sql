-- Used / refurbished prices, strictly separate from new prices.
alter table pricemon.price_points add column condition text not null default 'new' check (condition in ('new','used'));
create index price_points_tracker_condition_ts_idx on pricemon.price_points (tracker_id, condition, ts desc);

alter table pricemon.trackers add column last_used_price numeric, add column last_used_currency text, add column last_used_seller text;

alter table pricemon.alert_rules add column condition text not null default 'new' check (condition in ('new','used'));
alter table pricemon.alert_rules drop constraint alert_rules_product_id_kind_key;
alter table pricemon.alert_rules add constraint alert_rules_product_id_kind_condition_key unique (product_id, kind, condition);

alter table pricemon.notifications add column condition text not null default 'new' check (condition in ('new','used'));
