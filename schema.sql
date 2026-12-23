create table users (
  id uuid primary key default gen_random_uuid(),
  email text unique not null,
  password_hash text not null,
  address text, city text, lat double precision, lng double precision,
  diet text not null check (diet in ('veg','jain','eggetarian','nonveg')),
  allergens text[] not null default '{}',
  budget int not null check (budget > 0)
);
create table api_tokens (          -- store only the hash of each bearer token
  token_hash text primary key,
  user_id uuid not null references users on delete cascade,
  expires_at timestamptz not null
);
create table restaurants (
  id text primary key, name text not null, city text not null, cuisine text not null,
  rating numeric, lat double precision, lng double precision,
  open_hours text not null, is_open boolean not null, price_band int
);
create table dishes (
  id text primary key,
  restaurant_id text not null references restaurants,
  name text not null, price int not null, prep_min int not null,
  diet text not null check (diet in ('veg','egg','nonveg')),
  jain boolean not null default false,
  allergens text[],                -- NULL = unknown, treated as unsafe
  spice int, rating numeric
);
create table cart_items (          -- one restaurant per cart, enforced in code
  user_id uuid not null references users on delete cascade,
  dish_id text not null references dishes,
  qty int not null check (qty between 1 and 20),
  primary key (user_id, dish_id)
);
create table confirmations (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users on delete cascade,
  cart_hash text not null, total int not null,
  expires_at timestamptz not null, used_at timestamptz
);
-- place_order claims a confirmation atomically, so it cannot be used twice:
--   update confirmations set used_at = now()
--   where id = $1 and user_id = $2 and used_at is null and expires_at > now()
--   returning cart_hash, total;
create table orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users,
  restaurant_id text not null references restaurants,
  items jsonb not null, total int not null,
  placed_at timestamptz not null default now(),
  cancelled_at timestamptz
);

-- Read-only chat history. Never store bearer tokens, confirmation state or tool payloads.
create table genie_conversations (
  user_id uuid not null references users on delete cascade,
  conversation_id uuid not null,
  title text not null,
  messages jsonb not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, conversation_id)
);
create index if not exists genie_conversations_user_recent_idx
  on genie_conversations (user_id, updated_at desc, conversation_id desc);
