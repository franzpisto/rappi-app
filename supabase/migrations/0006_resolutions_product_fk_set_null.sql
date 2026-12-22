-- Deleting a product failed when a name search (resolutions) pointed to it.
-- Keep the search record, drop the link.
alter table pricemon.resolutions drop constraint resolutions_product_id_fkey;
alter table pricemon.resolutions add constraint resolutions_product_id_fkey
  foreign key (product_id) references pricemon.products(id) on delete set null;
