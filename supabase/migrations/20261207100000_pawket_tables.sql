-- Pawket off-chain data. Money balances, pocket balances and rates are NOT stored here:
-- they come from the chain and CoinGecko. Every table is owned by one user.

create table public.profiles (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  country text not null check (country in ('NG', 'IN', 'GB', 'US', 'OTHER')),
  currency text not null check (currency in ('NGN', 'INR', 'GBP', 'USD')),
  display_name text check (display_name is null or char_length(display_name) between 1 and 80),
  city text check (city is null or char_length(city) between 1 and 80),
  funding_order text[] not null default array['bills', 'tax', 'goals', 'buffer']
    check (funding_order <@ array['bills', 'tax', 'goals', 'buffer']
           and funding_order @> array['bills', 'tax', 'goals', 'buffer']
           and cardinality(funding_order) = 4),
  split_shares jsonb check (split_shares is null or jsonb_typeof(split_shares) = 'object'),
  tax_percent numeric check (tax_percent is null or (tax_percent >= 0 and tax_percent <= 100)),
  earner text not null default 'unsure' check (earner in ('self-employed', 'employed', 'business', 'unsure')),
  accountant_name text,
  accountant_email text,
  show_local boolean not null default true,
  remind_in_march boolean not null default false,
  weekly_update boolean not null default true,
  created_at timestamptz not null default now(),
  check ((accountant_name is null) = (accountant_email is null))
);

create table public.wallets (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  address text not null check (char_length(address) between 32 and 44),
  created_at timestamptz not null default now()
);

create table public.hidden_tokens (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  token_id text not null check (char_length(token_id) between 1 and 100),
  created_at timestamptz not null default now(),
  primary key (user_id, token_id)
);

create table public.bills (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  amount numeric not null check (amount >= 0),
  currency text not null check (currency in ('NGN', 'INR', 'GBP', 'USD')),
  repeat text not null check (repeat in ('monthly', 'yearly', 'one-off')),
  due_date date not null,
  priority integer not null check (priority >= 1),
  kind text not null default 'bill' check (kind in ('bill', 'subscription')),
  pay_with_card boolean not null default false,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);
create index bills_user_due_idx on public.bills (user_id, due_date);

create table public.goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(btrim(name)) between 1 and 120),
  icon text not null check (icon in ('laptop', 'gift', 'plane', 'home', 'heart', 'spark')),
  target_local numeric not null check (target_local >= 0),
  currency text not null check (currency in ('NGN', 'INR', 'GBP', 'USD')),
  due_date date not null,
  start_date date not null default current_date,
  lock text not null default 'flexible' check (lock in ('flexible', 'vault')),
  onchain_goal_id text,
  created_at timestamptz not null default now(),
  check (due_date >= start_date)
);
create index goals_user_idx on public.goals (user_id, due_date);

-- The invoice id is a uuid: exactly the 16 bytes used as the on-chain invoice id,
-- and unguessable, so it is safe in the public pay link.
create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  number text not null check (number ~ '^INV-[0-9]{4,}$'),
  client_name text not null check (char_length(btrim(client_name)) between 1 and 120),
  client_email text not null check (client_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  line_items jsonb not null check (jsonb_typeof(line_items) = 'array'),
  currency text not null check (currency in ('NGN', 'INR', 'GBP', 'USD')),
  total numeric not null check (total >= 0),
  due_date date not null,
  note text,
  reminders boolean not null default true,
  last_reminder_at timestamptz,
  -- paid and overdue are worked out from the chain and the due date, not stored
  status text not null default 'draft' check (status in ('draft', 'waiting', 'cancelled')),
  issued_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, number),
  check (status = 'draft' or issued_at is not null)
);
create index invoices_user_status_idx on public.invoices (user_id, status, due_date);

-- Next number per user: INV-0001, INV-0002, ... (the lock keeps two inserts apart).
create function public.set_invoice_number() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext(new.user_id::text));
  select 'INV-' || lpad((coalesce(max(substring(number from 5)::int), 0) + 1)::text, 4, '0')
    into new.number from public.invoices where user_id = new.user_id;
  return new;
end $$;
-- The number is always assigned by the database; any value sent is replaced.
create trigger invoices_number before insert on public.invoices
  for each row execute function public.set_invoice_number();

-- "What was it for?" tags and how a "Money arrived" payment was sorted, keyed by transaction signature.
create table public.activity_tags (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  signature text not null check (char_length(signature) between 1 and 120),
  what text check (what is null or char_length(btrim(what)) between 1 and 200),
  book_group text check (book_group in ('needs', 'wants', 'culture', 'unexpected')),
  sorted_as text check (sorted_as in ('work', 'own', 'refund', 'other')),
  updated_at timestamptz not null default now(),
  primary key (user_id, signature)
);

create table public.book_limits (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  book_group text not null check (book_group in ('needs', 'wants', 'culture', 'unexpected')),
  monthly_limit numeric not null check (monthly_limit >= 0),
  primary key (user_id, book_group)
);

create table public.digest_notes (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  week_of date not null,
  note text not null check (char_length(note) <= 1000),
  updated_at timestamptz not null default now(),
  primary key (user_id, week_of)
);
