-- Pawket test dollars (devnet only). One row per grant. The server records a
-- grant BEFORE it sends it, with the transaction signature, so "at most once"
-- is decided here by unique indexes, never in server memory.
--
-- Nothing here is reachable from the browser: the table has row-level security
-- with no policy, and the functions are granted to service_role only (the
-- server's own key). Amounts are integers in base units (6 decimals).

create table public.test_dollar_grants (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('signup', 'pay')),
  user_id uuid references auth.users (id) on delete set null,
  -- kept even if the account is deleted, so deleting and re-creating cannot earn a second grant
  user_key uuid,
  -- md5 of the account's inbox at grant time (test_dollar_inbox): a new account for the same
  -- inbox cannot earn a second sign-up grant either
  email_key text,
  invoice_id uuid,
  wallet text not null check (char_length(wallet) between 32 and 44),
  amount bigint not null check (amount > 0),
  signature text not null check (char_length(signature) between 64 and 100),
  -- a random id per request: only the request that made a reservation can give it back
  request_id uuid not null,
  -- the last block height the signed blockhash is valid at: past it, a transaction with no trace can never land
  last_valid_height bigint not null,
  status text not null default 'claimed' check (status in ('claimed', 'confirmed')),
  created_at timestamptz not null default now(),
  check (kind <> 'signup' or (user_key is not null and invoice_id is null and amount = 50000000)),
  check (kind <> 'pay' or (invoice_id is not null and user_key is null and amount <= 1000000000))
);
create unique index test_dollar_grants_one_signup on public.test_dollar_grants (user_key) where kind = 'signup';
create unique index test_dollar_grants_one_signup_wallet on public.test_dollar_grants (wallet) where kind = 'signup';
create unique index test_dollar_grants_one_signup_email on public.test_dollar_grants (email_key) where kind = 'signup' and email_key is not null;
create unique index test_dollar_grants_one_per_invoice on public.test_dollar_grants (invoice_id) where kind = 'pay';
create unique index test_dollar_grants_signature on public.test_dollar_grants (signature);
create index test_dollar_grants_wallet_day on public.test_dollar_grants (wallet, created_at) where kind = 'pay';
create index test_dollar_grants_day on public.test_dollar_grants (created_at) where kind = 'pay';

alter table public.test_dollar_grants enable row level security;
revoke all on public.test_dollar_grants from anon, authenticated, public;

-- Requests that gave their reservation back. A reservation that reaches the database after its
-- request already gave up (a slow database, not a dead one) is refused instead of left orphaned.
create table public.test_dollar_released (
  request_id uuid primary key,
  released_at timestamptz not null default now()
);
alter table public.test_dollar_released enable row level security;
revoke all on public.test_dollar_released from anon, authenticated, public;

-- One inbox, however it is written: lower-cased and trimmed, a +tag dropped, and for Gmail the
-- dots dropped and googlemail.com read as gmail.com. Null when there is no usable address.
create function public.test_dollar_inbox(p_email text) returns text
language plpgsql immutable set search_path = '' as $$
-- Folded providers: Gmail, Apple iCloud, Proton and Yandex, the large ones that deliver several written forms
-- to one inbox. shortcut: another provider's alias domains (Fastmail, Mail.ru, Zoho) each still earn one grant;
-- these are devnet test dollars with no value, so the residual is bounded by a provider's alias count. Add a
-- provider here if abuse shows up.
-- Only the characters a real (Google) address uses are kept, so whitespace, quotes, control or invisible
-- characters cannot make one inbox look like two. Dropping more only ever merges addresses, never splits one.
declare v text := regexp_replace(lower(coalesce(p_email, '')), '[^a-z0-9@._+-]', '', 'g'); v_local text; v_domain text;
begin
  v_domain := substring(v from '@([^@]+)$');
  if v_domain is null then return null; end if;
  v_local := split_part(left(v, length(v) - length(v_domain) - 1), '+', 1);
  -- a trailing dot names the same domain ("gmail.com." is "gmail.com")
  v_domain := rtrim(v_domain, '.');
  if v_domain = '' then return null; end if;
  if v_domain in ('gmail.com', 'googlemail.com') then
    v_local := replace(v_local, '.', '');
    v_domain := 'gmail.com';
  -- Apple delivers all three domains to one iCloud inbox
  elsif v_domain in ('icloud.com', 'me.com', 'mac.com') then
    v_domain := 'icloud.com';
  -- Proton delivers all of these to one inbox, and ignores dots, hyphens and underscores in the name
  elsif v_domain in ('proton.me', 'protonmail.com', 'protonmail.ch', 'pm.me') then
    v_local := regexp_replace(v_local, '[._-]', '', 'g');
    v_domain := 'proton.me';
  -- Yandex delivers these to one mailbox, and reads a dot and a hyphen in the login as the same
  elsif v_domain in ('yandex.ru', 'yandex.com', 'ya.ru', 'yandex.by', 'yandex.kz', 'yandex.ua', 'yandex.com.tr') then
    v_local := replace(v_local, '.', '-');
    v_domain := 'yandex.ru';
  end if;
  if v_local = '' then return null; end if;
  return v_local || '@' || v_domain;
end $$;
revoke all on function public.test_dollar_inbox(text) from public, anon, authenticated;

-- The wallet recorded for an account, or null.
create function public.test_dollar_wallet(p_user_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select address from public.wallets where user_id = p_user_id
$$;

-- Reserve the one sign-up grant. outcome: ok | no_wallet | wallet_changed | no_email | already_granted | pending | bad_amount | released
-- (pending: the grant that blocks this one is not confirmed on chain yet, so it may still land or be given back)
create function public.claim_signup_grant(p_user_id uuid, p_wallet text, p_amount bigint, p_signature text, p_request uuid,
  p_last_valid bigint default 9007199254740991)
returns table (outcome text, grant_id uuid)
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_email text;
begin
  if p_amount <> 50000000 then return query select 'bad_amount'::text, null::uuid; return; end if;
  if not exists (select 1 from public.wallets where user_id = p_user_id) then
    return query select 'no_wallet'::text, null::uuid; return;
  end if;
  if not exists (select 1 from public.wallets where user_id = p_user_id and address = p_wallet) then
    return query select 'wallet_changed'::text, null::uuid; return;
  end if;
  -- a request that already gave up gets nothing, so its late reservation cannot be orphaned
  perform pg_advisory_xact_lock(hashtext('test-dollars-request:' || p_request::text));
  if exists (select 1 from public.test_dollar_released where request_id = p_request) then
    return query select 'released'::text, null::uuid; return;
  end if;
  select md5(public.test_dollar_inbox(u.email)) into v_email from auth.users u where u.id = p_user_id;
  -- once per email needs an email: an account without one (an anonymous sign-in) gets nothing
  if v_email is null then return query select 'no_email'::text, null::uuid; return; end if;
  -- once per account, per wallet and per email: any of the three unique indexes says no
  insert into public.test_dollar_grants (kind, user_id, user_key, email_key, wallet, amount, signature, request_id, last_valid_height)
  values ('signup', p_user_id, p_user_id, v_email, p_wallet, p_amount, p_signature, p_request, p_last_valid)
  on conflict do nothing
  returning id into v_id;
  if v_id is null then
    if exists (select 1 from public.test_dollar_grants where kind = 'signup' and status = 'confirmed'
               and (user_key = p_user_id or wallet = p_wallet or email_key = v_email)) then
      return query select 'already_granted'::text, null::uuid; return;
    end if;
    return query select 'pending'::text, null::uuid; return;
  end if;
  return query select 'ok'::text, v_id;
end $$;

-- What an invoice would be granted, in base units, worked out from the stored total with
-- exact arithmetic. outcome: ok | invoice_not_open | invoice_not_dollars | invoice_amount_invalid | over_cap
create function public.pay_grant_amount(p_invoice_id uuid, p_cap bigint)
returns table (outcome text, amount bigint)
language plpgsql stable security definer set search_path = '' as $$
declare v public.invoices%rowtype; v_base numeric;
begin
  select * into v from public.invoices where id = p_invoice_id;
  if not found or v.status <> 'waiting' then return query select 'invoice_not_open'::text, null::bigint; return; end if;
  if v.currency <> 'USD' then return query select 'invoice_not_dollars'::text, null::bigint; return; end if;
  v_base := v.total * 1000000;
  if v_base <= 0 or v_base <> trunc(v_base) then return query select 'invoice_amount_invalid'::text, null::bigint; return; end if;
  if v_base > p_cap then return query select 'over_cap'::text, null::bigint; return; end if;
  return query select 'ok'::text, v_base::bigint;
end $$;

-- Reserve a pay-page grant. The amount is recomputed here and must equal p_amount.
-- outcome: ok | invoice_not_open | invoice_not_dollars | invoice_amount_invalid | over_cap |
--          invoice_changed | already_granted | pending | wallet_limit | global_cap | cap_pending | released
create function public.claim_pay_grant(
  p_invoice_id uuid, p_wallet text, p_amount bigint, p_signature text, p_cap bigint, p_global_cap bigint, p_request uuid,
  p_last_valid bigint default 9007199254740991)
returns table (outcome text, grant_id uuid)
language plpgsql security definer set search_path = '' as $$
declare v_out text; v_amt bigint; v_id uuid; v_used numeric; v_sent numeric; v_used_n bigint; v_sent_n bigint;
begin
  -- one at a time per wallet and overall, so the day limits cannot be raced
  perform pg_advisory_xact_lock(hashtext('test-dollars-global'));
  perform pg_advisory_xact_lock(hashtext('test-dollars-wallet:' || p_wallet));
  perform pg_advisory_xact_lock(hashtext('test-dollars-request:' || p_request::text));
  if exists (select 1 from public.test_dollar_released where request_id = p_request) then
    return query select 'released'::text, null::uuid; return;
  end if;
  select a.outcome, a.amount into v_out, v_amt from public.pay_grant_amount(p_invoice_id, p_cap) a;
  if v_out <> 'ok' then return query select v_out, null::uuid; return; end if;
  if v_amt <> p_amount then return query select 'invoice_changed'::text, null::uuid; return; end if;
  if exists (select 1 from public.test_dollar_grants where kind = 'pay' and invoice_id = p_invoice_id and status = 'confirmed') then
    return query select 'already_granted'::text, null::uuid; return;
  end if;
  if exists (select 1 from public.test_dollar_grants where kind = 'pay' and invoice_id = p_invoice_id) then
    return query select 'pending'::text, null::uuid; return;
  end if;
  -- Unconfirmed reservations count toward every limit (they may still land), but only confirmed grants are
  -- reported as sent: a limit reached by reservations alone answers pending (this wallet) or cap_pending (overall).
  if exists (select 1 from public.test_dollar_grants
             where kind = 'pay' and wallet = p_wallet and created_at > now() - interval '24 hours' and status = 'confirmed') then
    return query select 'wallet_limit'::text, null::uuid; return;
  end if;
  if exists (select 1 from public.test_dollar_grants
             where kind = 'pay' and wallet = p_wallet and created_at > now() - interval '24 hours') then
    return query select 'pending'::text, null::uuid; return;
  end if;
  -- and at most 500 pay-page grants a day, however small: each new wallet costs the authority account rent
  select coalesce(sum(amount) filter (where status = 'confirmed'), 0), coalesce(sum(amount), 0),
         count(*) filter (where status = 'confirmed'), count(*)
    into v_sent, v_used, v_sent_n, v_used_n
    from public.test_dollar_grants where kind = 'pay' and created_at > now() - interval '24 hours';
  if v_sent + p_amount > p_global_cap or v_sent_n >= 500 then return query select 'global_cap'::text, null::uuid; return; end if;
  if v_used + p_amount > p_global_cap or v_used_n >= 500 then return query select 'cap_pending'::text, null::uuid; return; end if;
  insert into public.test_dollar_grants (kind, invoice_id, wallet, amount, signature, request_id, last_valid_height)
  values ('pay', p_invoice_id, p_wallet, p_amount, p_signature, p_request, p_last_valid)
  returning id into v_id;
  return query select 'ok'::text, v_id;
end $$;

-- Mark a grant as confirmed on chain.
create function public.confirm_grant(p_id uuid) returns void
language sql security definer set search_path = '' as $$
  update public.test_dollar_grants set status = 'confirmed' where id = p_id
$$;

-- Give a reservation back, only when its transaction certainly minted nothing. Keyed by the
-- request's own random id, so it works even when the answer to the reservation itself was lost,
-- and a request can only ever give back its own reservation (two requests can build byte-identical
-- transactions, so the signature alone does not tell them apart).
-- It also records the request as given up, so its reservation, if it reaches the database later,
-- is refused (the claim functions take the same per-request lock, so the two never interleave).
create function public.release_grant(p_request uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('test-dollars-request:' || p_request::text));
  insert into public.test_dollar_released (request_id) values (p_request) on conflict do nothing;
  delete from public.test_dollar_grants where request_id = p_request and status = 'claimed';
end $$;

-- Reservations still unconfirmed 5 minutes after they were made: their confirm or release never
-- reached the database. The server settles each from the network (see sweep in grant.ts).
create function public.stale_grants()
returns table (grant_id uuid, request_id uuid, signature text, last_valid_height bigint)
language sql stable security definer set search_path = '' as $$
  select g.id, g.request_id, g.signature, g.last_valid_height from public.test_dollar_grants g
  where g.status = 'claimed' and g.created_at < now() - interval '5 minutes'
  order by g.created_at limit 20
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'test_dollar_wallet(uuid)', 'claim_signup_grant(uuid,text,bigint,text,uuid,bigint)', 'pay_grant_amount(uuid,bigint)',
    'claim_pay_grant(uuid,text,bigint,text,bigint,bigint,uuid,bigint)', 'confirm_grant(uuid)', 'release_grant(uuid)', 'stale_grants()']
  loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
