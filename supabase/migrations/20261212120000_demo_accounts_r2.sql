-- Demo accounts, round 2.
--
-- 1. One time for each admission. now() is the transaction's start, which can be earlier than the moment the lock is
--    taken; a request that waited for the lock would judge the windows, and date its slot, by that earlier time. The
--    windows, the wait it answers and the new slot's time are now one clock reading taken after the lock.
-- 2. Users made but never recorded are removed later. Each slot keeps the address its user is made with (an address
--    is not a secret; no password is ever stored), so a user whose creation answer was lost, or whose recording and
--    removal both failed, is found by demo_reap and removed. Its slot stays taken.

alter table public.demo_accounts add column email text check (email is null or char_length(email) between 3 and 320);

drop function public.demo_take_slot(text, integer, integer, integer);

-- Takes one demo-account slot if both limits have room, keeping the address the user will be made with. One call at a
-- time (a transaction lock taken before any row is read), so simultaneous calls cannot both take the last slot.
-- outcome: ok (slot is its id) | client | day, with retry_after the seconds until the limit that refused has room again.
create function public.demo_take_slot(p_client_key text, p_client_max integer, p_client_window_s integer, p_day_max integer, p_email text default null)
returns table (outcome text, slot bigint, retry_after integer)
language plpgsql security definer set search_path = '' as $$
declare v_now timestamptz; v_oldest timestamptz; v_n integer; v_id bigint;
begin
  if p_client_max < 1 or p_client_window_s < 1 or p_day_max < 1 then raise exception 'bad arguments'; end if;
  perform pg_advisory_xact_lock(hashtext('demo-accounts'));
  v_now := clock_timestamp();
  select count(*), min(created_at) into v_n, v_oldest
    from public.demo_accounts where created_at > v_now - interval '24 hours';
  if v_n >= p_day_max then
    -- room again when enough of the day's slots have aged out: the (n - max + 1)th oldest
    select created_at into v_oldest from public.demo_accounts where created_at > v_now - interval '24 hours'
      order by created_at offset (v_n - p_day_max) limit 1;
    return query select 'day'::text, null::bigint,
      greatest(1, ceil(extract(epoch from (v_oldest + interval '24 hours' - v_now)))::integer);
    return;
  end if;
  select count(*) into v_n from public.demo_accounts
    where client_key = p_client_key and created_at > v_now - make_interval(secs => p_client_window_s);
  if v_n >= p_client_max then
    select created_at into v_oldest from public.demo_accounts
      where client_key = p_client_key and created_at > v_now - make_interval(secs => p_client_window_s)
      order by created_at offset (v_n - p_client_max) limit 1;
    return query select 'client'::text, null::bigint,
      greatest(1, ceil(extract(epoch from (v_oldest + make_interval(secs => p_client_window_s) - v_now)))::integer);
    return;
  end if;
  insert into public.demo_accounts (client_key, email, created_at) values (p_client_key, p_email, v_now) returning id into v_id;
  return query select 'ok'::text, v_id, 0;
end $$;

-- Removes the demo users that a slot older than p_after_s seconds was taken for but never recorded (by then no request
-- is still making them). Only users marked as demo accounts, at the slot's own address. Answers how many it removed.
-- Safe to run any number of times, at the same time as anything else.
create function public.demo_reap(p_after_s integer)
returns integer
language plpgsql security definer set search_path = '' as $$
declare v_n integer;
begin
  if p_after_s < 60 then raise exception 'bad arguments'; end if;
  delete from auth.users u using public.demo_accounts d
    where d.user_id is null and d.email is not null and d.created_at < clock_timestamp() - make_interval(secs => p_after_s)
      and u.email = d.email and u.raw_app_meta_data->>'demo' = 'true';
  get diagnostics v_n = row_count;
  return v_n;
end $$;

do $$
declare f text;
begin
  foreach f in array array['demo_take_slot(text,integer,integer,integer,text)', 'demo_reap(integer)']
  loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
