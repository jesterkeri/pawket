-- Pay-route limits, round 2 (Codex pay-r2): the attempt count is one decision.
--
-- In round 1 two requests could both see the global attempt limit below full; one then filled it, and the other,
-- having already counted the attempt against its client, was refused by the global limit with its client's count
-- spent. Now every limit call runs one at a time: pay_take_attempt and pay_take_sponsor both take one shared
-- transaction-scoped lock before they touch any row. So the global check, the client count and the global count
-- cannot interleave with another request's (a request the global limit refuses never spends its client's allowance,
-- and one the client limit refuses never spends the global one), and two calls clearing ended windows can never hold
-- rows the other waits for (in round 1 pay_take_sponsor cleared them before its lock, so at a window's end two calls
-- could deadlock). Same arguments, outcomes and grants as round 1 (create or replace keeps the grants).
create or replace function public.pay_take_attempt(p_client_key text, p_client_max integer, p_global_max integer, p_window_s integer)
returns table (outcome text, retry_after integer)
language plpgsql security definer set search_path = '' as $$
declare v_wait integer;
begin
  perform pg_advisory_xact_lock(hashtext('pay-limits'));
  delete from public.pay_limit_counters where window_end <= now();
  -- A full global limit refuses before the client's row is written, so a flood of new client keys adds no rows.
  select greatest(1, ceil(extract(epoch from (c.window_end - now())))::integer) into v_wait
    from public.pay_limit_counters c
    where c.key = 'attempts' and c.window_start = to_timestamp(floor(extract(epoch from now()) / p_window_s) * p_window_s)
      and c.hits >= p_global_max;
  if v_wait is not null then return query select 'global'::text, v_wait; return; end if;
  v_wait := public.pay_hit(p_client_key, p_client_max, p_window_s);
  if v_wait is not null then return query select 'client'::text, v_wait; return; end if;
  -- under the lock the global count was below its limit a moment ago and nobody else counted since, so this fits
  v_wait := public.pay_hit('attempts', p_global_max, p_window_s);
  if v_wait is not null then raise exception 'global attempt count changed under the lock'; end if;
  return query select 'ok'::text, 0;
end $$;

create or replace function public.pay_take_sponsor(p_budget_max integer, p_window_s integer, p_keys text[], p_maxes integer[])
returns table (outcome text, retry_after integer)
language plpgsql security definer set search_path = '' as $$
declare
  v_start timestamptz; v_end timestamptz; v_wait integer := 0; v_out text := 'ok'; v_hits integer; i integer;
begin
  if coalesce(array_length(p_keys, 1), 0) <> coalesce(array_length(p_maxes, 1), 0) or p_window_s < 1 then
    raise exception 'bad arguments';
  end if;
  -- first, before any row is touched: one at a time with every other limit call (see the header)
  perform pg_advisory_xact_lock(hashtext('pay-limits'));
  delete from public.pay_limit_counters where window_end <= now();
  v_start := to_timestamp(floor(extract(epoch from now()) / p_window_s) * p_window_s);
  v_end := v_start + make_interval(secs => p_window_s);
  select hits into v_hits from public.pay_limit_counters where key = 'sponsor' and window_start = v_start;
  if coalesce(v_hits, 0) >= p_budget_max then v_out := 'budget'; v_wait := greatest(1, ceil(extract(epoch from (v_end - now())))::integer); end if;
  for i in 1 .. coalesce(array_length(p_keys, 1), 0) loop
    select hits into v_hits from public.pay_limit_counters where key = p_keys[i] and window_start = v_start;
    if coalesce(v_hits, 0) >= p_maxes[i] then
      if v_out = 'ok' then v_out := 'key'; end if;
      v_wait := greatest(v_wait, 1, ceil(extract(epoch from (v_end - now())))::integer);
    end if;
  end loop;
  if v_out <> 'ok' then return query select v_out, v_wait; return; end if;
  insert into public.pay_limit_counters as c (key, window_start, window_end, hits) values ('sponsor', v_start, v_end, 1)
    on conflict (key, window_start) do update set hits = c.hits + 1;
  for i in 1 .. coalesce(array_length(p_keys, 1), 0) loop
    insert into public.pay_limit_counters as c (key, window_start, window_end, hits) values (p_keys[i], v_start, v_end, 1)
      on conflict (key, window_start) do update set hits = c.hits + 1;
  end loop;
  return query select 'ok'::text, 0;
end $$;
