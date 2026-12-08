-- Pawket pay-route limits, shared by every server instance. The pay routes build
-- transactions that the sponsor signs, so the limits that protect the sponsor and
-- other payers cannot live in one server's memory (a second instance, or a restart,
-- would start every count again).
--
-- One row per (key, window): fixed time windows, so a counter expires with its
-- window. Every function deletes the windows that have ended, so the table holds
-- only live windows and stays bounded by the number of keys active right now.
--
-- Nothing here is reachable from the browser: row-level security is on with no
-- policy, and the functions are granted to service_role only (the server's own key).

create table public.pay_limit_counters (
  key text not null check (char_length(key) between 1 and 300),
  window_start timestamptz not null,
  window_end timestamptz not null,
  hits integer not null check (hits >= 0),
  primary key (key, window_start)
);
create index pay_limit_counters_window_end on public.pay_limit_counters (window_end);

alter table public.pay_limit_counters enable row level security;
revoke all on public.pay_limit_counters from anon, authenticated, public;

-- Counts one more hit on `p_key` in the current window if it is under `p_max`.
-- Atomic: the conditional upsert takes the row's lock, so simultaneous calls
-- cannot take it past the maximum. Returns the seconds until the window ends when
-- the key is full, else null.
create function public.pay_hit(p_key text, p_max integer, p_window_s integer)
returns integer
language plpgsql security definer set search_path = '' as $$
declare v_start timestamptz; v_end timestamptz; v_hits integer;
begin
  if p_max < 1 or p_window_s < 1 then return coalesce(p_window_s, 1); end if;
  v_start := to_timestamp(floor(extract(epoch from now()) / p_window_s) * p_window_s);
  v_end := v_start + make_interval(secs => p_window_s);
  insert into public.pay_limit_counters as c (key, window_start, window_end, hits)
  values (p_key, v_start, v_end, 1)
  on conflict (key, window_start) do update set hits = c.hits + 1 where c.hits < p_max
  returning c.hits into v_hits;
  if v_hits is null then
    return greatest(1, ceil(extract(epoch from (v_end - now())))::integer);
  end if;
  return null;
end $$;

-- The start of every request. A full global attempt limit refuses at once and
-- writes nothing. Otherwise the attempt is counted against the client's own limit
-- first; only an attempt within that limit is counted against the global attempt
-- limit. Attempts are never given back: a request that fails later still used its
-- attempt. outcome: ok | client | global
create function public.pay_take_attempt(p_client_key text, p_client_max integer, p_global_max integer, p_window_s integer)
returns table (outcome text, retry_after integer)
language plpgsql security definer set search_path = '' as $$
declare v_wait integer;
begin
  delete from public.pay_limit_counters where window_end <= now();
  -- A full global limit refuses before the client's row is written, so a flood of new client keys adds no rows.
  select greatest(1, ceil(extract(epoch from (c.window_end - now())))::integer) into v_wait
    from public.pay_limit_counters c
    where c.key = 'attempts' and c.window_start = to_timestamp(floor(extract(epoch from now()) / p_window_s) * p_window_s)
      and c.hits >= p_global_max;
  if v_wait is not null then return query select 'global'::text, v_wait; return; end if;
  v_wait := public.pay_hit(p_client_key, p_client_max, p_window_s);
  if v_wait is not null then return query select 'client'::text, v_wait; return; end if;
  v_wait := public.pay_hit('attempts', p_global_max, p_window_s);
  if v_wait is not null then return query select 'global'::text, v_wait; return; end if;
  return query select 'ok'::text, 0;
end $$;

-- Before a sponsor-signed transaction is handed out. Counts it against the shared
-- sponsor budget (transactions handed out per window) and against each extra key,
-- all or nothing: if any of them is full, none is counted.
-- outcome: ok | budget | key
create function public.pay_take_sponsor(p_budget_max integer, p_window_s integer, p_keys text[], p_maxes integer[])
returns table (outcome text, retry_after integer)
language plpgsql security definer set search_path = '' as $$
declare
  v_start timestamptz; v_end timestamptz; v_wait integer := 0; v_out text := 'ok'; v_hits integer; i integer;
begin
  if coalesce(array_length(p_keys, 1), 0) <> coalesce(array_length(p_maxes, 1), 0) or p_window_s < 1 then
    raise exception 'bad arguments';
  end if;
  delete from public.pay_limit_counters where window_end <= now();
  -- one at a time, so the check and the count below cannot interleave with another handout
  perform pg_advisory_xact_lock(hashtext('pay-limits-sponsor'));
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

do $$
declare f text;
begin
  foreach f in array array['pay_hit(text,integer,integer)', 'pay_take_attempt(text,integer,integer,integer)', 'pay_take_sponsor(integer,integer,text[],integer[])']
  loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
