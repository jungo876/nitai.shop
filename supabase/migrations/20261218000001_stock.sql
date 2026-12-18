-- Stock per pack size, counted in boxes.
--   stock_boxes NULL  = not tracked: sell without a limit (how every pack size starts).
--   Unfinished checkouts hold their boxes for the 30-minute payment window;
--   a confirmed payment subtracts them from stock_boxes; an admin cancel puts them back.
-- Additive only: the previous version of the website keeps working with this column present.

alter table public.product_variants add column if not exists stock_boxes integer;

do $$ begin
  alter table public.product_variants
    add constraint product_variants_stock_boxes_check check (stock_boxes is null or stock_boxes >= 0);
exception when duplicate_object then null;
end $$;

create index if not exists order_items_variant_id_idx on public.order_items (variant_id);

-- Which paid order lines have taken their boxes out of stock, so an admin cancel gives back
-- exactly those boxes (and orders from before stock tracking give back nothing).
alter table public.order_items add column if not exists stock_taken boolean not null default false;

-- Boxes a customer can still buy: stock minus boxes held by other customers' unfinished checkouts.
-- NULL when stock is not tracked.
create or replace function public.available_boxes(variant uuid, except_user uuid default null)
returns integer
language sql
stable
set search_path = ''
as $$
  select case when v.stock_boxes is null then null
         else greatest(v.stock_boxes - coalesce((
           select sum(oi.box_count)
           from public.order_items oi
           join public.orders o on o.id = oi.order_id
           where oi.variant_id = v.id
             and o.order_status = 'pending_payment'
             and o.payment_expires_at > now()
             and (except_user is null or o.user_id <> except_user)
         ), 0), 0)::integer
         end
  from public.product_variants v
  where v.id = variant
$$;

revoke all on function public.available_boxes(uuid, uuid) from public, anon, authenticated;
