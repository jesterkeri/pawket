-- Pay-route limits, round 2 (Codex pay-r2): the attempt count is one decision.
--
-- In round 1 two requests could both see the global attempt limit below full; one then filled it, and the other,
-- having already counted the attempt against its client, was refused by the global limit with its client's count
-- spent. Now every attempt count runs one at a time (a transaction-scoped lock, as pay_take_sponsor already does):
-- the global check, the client count and the global count cannot interleave with another request's, so a request
-- the global limit refuses never spends its client's allowance, and one the client limit refuses never spends the
-- global one. Same arguments, outcomes and grants as round 1 (create or replace keeps the grants).
create or replace function public.pay_take_attempt(p_client_key text, p_client_max integer, p_global_max integer, p_window_s integer)
returns table (outcome text, retry_after integer)
language plpgsql security definer set search_path = '' as $$
declare v_wait integer;
begin
  perform pg_advisory_xact_lock(hashtext('pay-limits-attempts'));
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
