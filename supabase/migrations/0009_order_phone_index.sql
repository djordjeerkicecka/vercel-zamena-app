begin;

-- Server-side lookup only. No phone numbers, addresses or product details.
create table if not exists public.order_phone_index (
  shop text not null,
  order_id text not null,
  phone_keys text[] not null,
  updated_at timestamptz not null,
  primary key (shop, order_id)
);

create index if not exists order_phone_index_keys on public.order_phone_index using gin (phone_keys);
create table if not exists public.order_phone_sync (
  shop text primary key,
  since timestamptz,
  after_cursor text
);

alter table public.order_phone_index enable row level security;
alter table public.order_phone_sync enable row level security;
revoke all on public.order_phone_index, public.order_phone_sync from public, anon, authenticated;
grant select, insert, update on public.order_phone_index, public.order_phone_sync to service_role;

commit;
