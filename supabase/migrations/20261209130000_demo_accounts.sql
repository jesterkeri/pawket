-- Demo accounts for hackathon judges. The sign-in page's demo button asks the server for a fresh account: the server
-- takes a slot here first, then creates a real, confirmed user with the admin API and records it on the slot. A slot
-- is never given back, even when creating the user then fails, so a failure can never be retried past the limits.
--
-- Limits (the numbers are the caller's, see apps/web/src/lib/demo/account.ts): at most p_client_max demo accounts per
-- client in p_client_window_s seconds, and at most p_day_max in any 24 hours overall, kept below the sign-up test
-- dollar cap so demo traffic leaves room for everyone else.
--
-- Nothing here is reachable from the browser: row-level security is on with no policy, and the functions are granted
-- to service_role only (the server's own key).

create table public.demo_accounts (
  id bigint generated always as identity primary key,
  client_key text not null check (char_length(client_key) between 1 and 300),
  user_id uuid unique references auth.users (id) on delete set null,
  created_at timestamptz not null default now()
);
create index demo_accounts_created_at on public.demo_accounts (created_at);
create index demo_accounts_client on public.demo_accounts (client_key, created_at);

alter table public.demo_accounts enable row level security;
revoke all on public.demo_accounts from anon, authenticated, public;

-- Takes one demo-account slot if both limits have room. One call at a time (a transaction lock taken before any row is
-- read), so simultaneous calls cannot both take the last slot. outcome: ok (slot is its id) | client | day, with
-- retry_after the seconds until the limit that refused has room again.
create function public.demo_take_slot(p_client_key text, p_client_max integer, p_client_window_s integer, p_day_max integer)
returns table (outcome text, slot bigint, retry_after integer)
language plpgsql security definer set search_path = '' as $$
declare v_oldest timestamptz; v_n integer; v_id bigint;
begin
  if p_client_max < 1 or p_client_window_s < 1 or p_day_max < 1 then raise exception 'bad arguments'; end if;
  perform pg_advisory_xact_lock(hashtext('demo-accounts'));
  select count(*), min(created_at) into v_n, v_oldest
    from public.demo_accounts where created_at > now() - interval '24 hours';
  if v_n >= p_day_max then
    -- room again when enough of the day's slots have aged out: the (n - max + 1)th oldest
    select created_at into v_oldest from public.demo_accounts where created_at > now() - interval '24 hours'
      order by created_at offset (v_n - p_day_max) limit 1;
    return query select 'day'::text, null::bigint,
      greatest(1, ceil(extract(epoch from (v_oldest + interval '24 hours' - now())))::integer);
    return;
  end if;
  select count(*) into v_n from public.demo_accounts
    where client_key = p_client_key and created_at > now() - make_interval(secs => p_client_window_s);
  if v_n >= p_client_max then
    select created_at into v_oldest from public.demo_accounts
      where client_key = p_client_key and created_at > now() - make_interval(secs => p_client_window_s)
      order by created_at offset (v_n - p_client_max) limit 1;
    return query select 'client'::text, null::bigint,
      greatest(1, ceil(extract(epoch from (v_oldest + make_interval(secs => p_client_window_s) - now())))::integer);
    return;
  end if;
  insert into public.demo_accounts (client_key) values (p_client_key) returning id into v_id;
  return query select 'ok'::text, v_id, 0;
end $$;

-- Records the user created for a slot. A slot holds one user, set once.
create function public.demo_set_user(p_slot bigint, p_user uuid)
returns boolean
language sql security definer set search_path = '' as $$
  update public.demo_accounts set user_id = p_user where id = p_slot and user_id is null returning true;
$$;

do $$
declare f text;
begin
  foreach f in array array['demo_take_slot(text,integer,integer,integer)', 'demo_set_user(bigint,uuid)']
  loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
