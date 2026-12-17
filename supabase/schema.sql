-- WhatsApp commerce: core schema (Phase 1)
-- Run in the Supabase SQL editor. All money is in paise.

create extension if not exists "pgcrypto";

create table products (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  description text,          -- what the bot may say about it (notes, longevity, mood)
  price_paise integer not null check (price_paise >= 0),
  image_urls text[] not null default '{}',   -- public URLs, sent as WhatsApp images
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- One row per sellable option: size, colour, pack.
create table variants (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products(id) on delete cascade,
  label text not null,                     -- e.g. "50 ml", "Rose / 10 ml"
  price_paise integer check (price_paise >= 0),  -- null = product price
  stock integer not null default 0 check (stock >= 0),
  low_stock_at integer not null default 3,
  sku text unique,
  active boolean not null default true
);

create table customers (
  id uuid primary key default gen_random_uuid(),
  wa_id text not null unique,              -- WhatsApp number, international format without +
  name text,
  address jsonb,                           -- {line1, line2, city, state, pincode, landmark}
  marketing_opt_in boolean not null default false,
  opt_in_at timestamptz,
  opt_in_source text,
  handover_until timestamptz,              -- bot stays silent until this time
  created_at timestamptz not null default now()
);

create table messages (
  id bigint generated always as identity primary key,
  customer_id uuid not null references customers(id) on delete cascade,
  direction text not null check (direction in ('in','out')),
  body text not null,
  wa_message_id text unique,               -- dedupes webhook retries
  created_at timestamptz not null default now()
);
create index messages_customer_time on messages (customer_id, created_at desc);

create type order_status as enum (
  'pending_payment', 'awaiting_cod_confirm', 'confirmed',
  'packed', 'shipped', 'delivered', 'cancelled'
);

create sequence order_number_seq start 1001;

create table orders (
  id uuid primary key default gen_random_uuid(),
  order_number integer not null unique default nextval('order_number_seq'),
  customer_id uuid not null references customers(id),
  status order_status not null,
  payment_method text not null check (payment_method in ('online','cod')),
  amount_paise integer not null,
  shipping_address jsonb not null,
  razorpay_link_id text unique,
  razorpay_payment_id text,
  awb text,
  tracking_url text,
  confirmed_at timestamptz,
  created_at timestamptz not null default now()
);
create index orders_status on orders (status);

create table order_items (
  id bigint generated always as identity primary key,
  order_id uuid not null references orders(id) on delete cascade,
  variant_id uuid not null references variants(id),
  product_name text not null,
  variant_label text not null,
  qty integer not null check (qty > 0),
  unit_price_paise integer not null
);

-- Confirms an order and takes its stock in one transaction.
-- Returns false (and changes nothing) if any item is short.
create or replace function confirm_order(p_order uuid) returns boolean
language plpgsql as $$
declare
  it record;
begin
  perform 1 from orders
   where id = p_order and status in ('pending_payment','awaiting_cod_confirm')
   for update;
  if not found then return false; end if;

  for it in select variant_id, qty from order_items where order_id = p_order loop
    update variants set stock = stock - it.qty
     where id = it.variant_id and stock >= it.qty;
    if not found then
      raise exception 'out_of_stock';
    end if;
  end loop;

  update orders set status = 'confirmed', confirmed_at = now() where id = p_order;
  return true;
exception when raise_exception then
  return false;
end $$;

-- Server-only access: the app uses the service role key. Block the public API.
alter table products enable row level security;
alter table variants enable row level security;
alter table customers enable row level security;
alter table messages enable row level security;
alter table orders enable row level security;
alter table order_items enable row level security;
