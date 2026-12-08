-- Pawket test dollars, round 2 (devnet only). Applied on top of 20261207110000_test_dollar_grants.sql, which is
-- already live on staging and is not edited.
--
-- What changes:
--   * Every grant now carries the address of its on-chain "once-only marker": a 1-byte account the mint
--     transaction itself creates (allocate fails when it already has data), so a second transaction for the same
--     entitlement always fails atomically. The server gives a reservation back only on proof from the chain
--     about that marker (see grant.ts), never from signature history.
--   * confirmed_at: confirmed grants count toward the daily limits from the moment they were confirmed;
--     unconfirmed grants count toward every limit however old they are.
--   * checked_at: the sweep rotates through stale reservations, oldest checked first, so a few unresolved
--     reservations cannot hide the others.
--   * Sign-up grants share a cap of 300 per rolling 24 hours across everyone.
--   * The claim functions lock the wallet row and the invoice row they check (FOR SHARE) until they commit, so
--     neither can change between the check and the reservation. They are VOLATILE (a STABLE function cannot take
--     row locks); stale_grants() is VOLATILE too because it records checked_at.

alter table public.test_dollar_grants
  -- the marker account's address (a base58 text); null only on a row reserved before this migration, which has no
  -- marker to ask the chain about: such a row stays reserved (and counted) and is never settled by the sweep.
  add column marker text,
  add column confirmed_at timestamptz,
  add column checked_at timestamptz not null default now();

update public.test_dollar_grants set confirmed_at = created_at where status = 'confirmed' and confirmed_at is null;
alter table public.test_dollar_grants
  add constraint test_dollar_grants_confirmed_has_time check (status <> 'confirmed' or confirmed_at is not null),
  add constraint test_dollar_grants_marker_len check (marker is null or char_length(marker) between 32 and 44);

-- One grant per marker. Every entitlement has exactly one marker address, so this is the database's copy of the
-- chain's once-only rule.
create unique index test_dollar_grants_marker on public.test_dollar_grants (marker) where marker is not null;
-- The sweep reads stale reservations in this order (oldest checked first).
create index test_dollar_grants_rotation on public.test_dollar_grants (checked_at, created_at) where status = 'claimed';
-- The day limits read confirmed grants by confirmation time.
create index test_dollar_grants_wallet_confirmed on public.test_dollar_grants (wallet, confirmed_at) where kind = 'pay' and status = 'confirmed';
create index test_dollar_grants_confirmed_day on public.test_dollar_grants (confirmed_at) where status = 'confirmed';

-- The unique index on signature stays. Distinct grants can no longer share a signature, because every transaction
-- includes its own marker (so a sign-up and a pay grant for one wallet, amount and blockhash differ). What the index
-- still guards is recording one transaction twice, which no legitimate path does, so a violation is a real error.
comment on index public.test_dollar_grants_signature is
  'One row per transaction. Grants for different entitlements always have different signatures (each includes its own once-only marker), so a clash is a genuine duplicate, never a second eligible grant.';

-- Release records are kept indefinitely, by decision: a delayed reservation must never be able to reappear after
-- its request gave up, and no safe time limit on database delay exists. One small row per released request.
comment on table public.test_dollar_released is
  'Requests that gave their reservation back. Kept indefinitely by decision (round 2): deleting a record could let a late reservation from that request be written after all. One small row per release.';

drop function public.claim_signup_grant(uuid, text, bigint, text, uuid, bigint);
drop function public.claim_pay_grant(uuid, text, bigint, text, bigint, bigint, uuid, bigint);
drop function public.stale_grants();

-- Reserve the one sign-up grant.
-- outcome: ok | no_wallet | wallet_changed | no_email | already_granted | pending | held | bad_amount | released | signup_cap
-- (pending: this account's own grant is not confirmed on chain yet, so it may still land or be given back;
--  held: another account's unconfirmed grant holds this wallet or email)
-- (signup_cap: 300 sign-up grants already count in the last 24 hours; retry_seconds is when the count next drops
--  below 300, or null when unconfirmed grants make that uncertain, since they may land or be given back)
create function public.claim_signup_grant(p_user_id uuid, p_wallet text, p_amount bigint, p_signature text, p_marker text, p_request uuid,
  p_last_valid bigint default 9007199254740991)
returns table (outcome text, grant_id uuid, retry_seconds integer)
language plpgsql volatile security definer set search_path = '' as $$
declare v_id uuid; v_email text; v_address text; v_claimed bigint; v_recent bigint; v_total bigint; v_next timestamptz;
begin
  if p_amount <> 50000000 then return query select 'bad_amount'::text, null::uuid, null::integer; return; end if;
  -- The wallet row is locked until this transaction ends: it cannot be changed between this check and the reservation.
  select w.address into v_address from public.wallets w where w.user_id = p_user_id for share;
  if not found then return query select 'no_wallet'::text, null::uuid, null::integer; return; end if;
  if v_address <> p_wallet then return query select 'wallet_changed'::text, null::uuid, null::integer; return; end if;
  -- a request that already gave up gets nothing, so its late reservation cannot be orphaned
  perform pg_advisory_xact_lock(hashtext('test-dollars-request:' || p_request::text));
  if exists (select 1 from public.test_dollar_released where request_id = p_request) then
    return query select 'released'::text, null::uuid, null::integer; return;
  end if;
  select md5(public.test_dollar_inbox(u.email)) into v_email from auth.users u where u.id = p_user_id;
  -- once per email needs an email: an account without one (an anonymous sign-in) gets nothing
  if v_email is null then return query select 'no_email'::text, null::uuid, null::integer; return; end if;
  -- the shared sign-up cap is counted one request at a time
  perform pg_advisory_xact_lock(hashtext('test-dollars-signup-cap'));
  -- someone who already has (or is waiting on) a grant hears that, not the cap
  if exists (select 1 from public.test_dollar_grants where kind = 'signup' and status = 'confirmed'
             and (user_key = p_user_id or wallet = p_wallet or email_key = v_email)) then
    return query select 'already_granted'::text, null::uuid, null::integer; return;
  end if;
  if exists (select 1 from public.test_dollar_grants where kind = 'signup' and user_key = p_user_id) then
    return query select 'pending'::text, null::uuid, null::integer; return;
  end if;
  if exists (select 1 from public.test_dollar_grants where kind = 'signup' and (wallet = p_wallet or email_key = v_email)) then
    return query select 'held'::text, null::uuid, null::integer; return;
  end if;
  -- unconfirmed sign-up grants count however old they are; confirmed ones by when they were confirmed
  select count(*) filter (where status = 'claimed'), count(*) filter (where status = 'confirmed' and confirmed_at > now() - interval '24 hours')
    into v_claimed, v_recent from public.test_dollar_grants where kind = 'signup';
  v_total := v_claimed + v_recent;
  if v_total >= 300 then
    if v_claimed > 0 then return query select 'signup_cap'::text, null::uuid, null::integer; return; end if;
    -- only confirmed grants count: the cap frees up when enough of the oldest pass 24 hours
    select g.confirmed_at into v_next from public.test_dollar_grants g
      where g.kind = 'signup' and g.status = 'confirmed' and g.confirmed_at > now() - interval '24 hours'
      order by g.confirmed_at offset (v_total - 300) limit 1;
    return query select 'signup_cap'::text, null::uuid, greatest(1, ceil(extract(epoch from (v_next + interval '24 hours' - now()))))::integer;
    return;
  end if;
  -- once per account, per wallet and per email: any of the three unique indexes says no
  insert into public.test_dollar_grants (kind, user_id, user_key, email_key, wallet, amount, signature, marker, request_id, last_valid_height)
  values ('signup', p_user_id, p_user_id, v_email, p_wallet, p_amount, p_signature, p_marker, p_request, p_last_valid)
  on conflict do nothing
  returning id into v_id;
  if v_id is null then
    -- the same transaction recorded twice is a real error (see the signature index), never "pending"
    if exists (select 1 from public.test_dollar_grants where signature = p_signature) then
      raise exception 'test dollar grant: signature already recorded' using errcode = 'unique_violation';
    end if;
    return query select 'pending'::text, null::uuid, null::integer; return;
  end if;
  return query select 'ok'::text, v_id, null::integer;
end $$;

-- Reserve a pay-page grant. The amount is recomputed here and must equal p_amount.
-- outcome: ok | invoice_not_open | invoice_not_dollars | invoice_amount_invalid | over_cap |
--          invoice_changed | already_granted | pending | wallet_limit | global_cap | cap_pending | released
--
-- Accepted residual (devnet, valueless dollars): the invoice's one grant goes to whoever opens the pay page first,
-- for any wallet they name; the public invoice link is the only credential. An invoice's client cannot be told
-- apart from someone else who has the link.
create function public.claim_pay_grant(
  p_invoice_id uuid, p_wallet text, p_amount bigint, p_signature text, p_marker text, p_cap bigint, p_global_cap bigint, p_request uuid,
  p_last_valid bigint default 9007199254740991)
returns table (outcome text, grant_id uuid, retry_seconds integer)
language plpgsql volatile security definer set search_path = '' as $$
declare v_out text; v_amt bigint; v_id uuid; v_used numeric; v_sent numeric; v_used_n bigint; v_sent_n bigint;
begin
  -- one at a time per wallet and overall, so the day limits cannot be raced
  perform pg_advisory_xact_lock(hashtext('test-dollars-global'));
  perform pg_advisory_xact_lock(hashtext('test-dollars-wallet:' || p_wallet));
  perform pg_advisory_xact_lock(hashtext('test-dollars-request:' || p_request::text));
  if exists (select 1 from public.test_dollar_released where request_id = p_request) then
    return query select 'released'::text, null::uuid, null::integer; return;
  end if;
  -- The invoice row is locked until this transaction ends: its status, currency and total cannot change between
  -- the check below and the reservation. (A change after the reservation commits cannot undo a sent grant.)
  perform 1 from public.invoices i where i.id = p_invoice_id for share;
  select a.outcome, a.amount into v_out, v_amt from public.pay_grant_amount(p_invoice_id, p_cap) a;
  if v_out <> 'ok' then return query select v_out, null::uuid, null::integer; return; end if;
  if v_amt <> p_amount then return query select 'invoice_changed'::text, null::uuid, null::integer; return; end if;
  if exists (select 1 from public.test_dollar_grants where kind = 'pay' and invoice_id = p_invoice_id and status = 'confirmed') then
    return query select 'already_granted'::text, null::uuid, null::integer; return;
  end if;
  if exists (select 1 from public.test_dollar_grants where kind = 'pay' and invoice_id = p_invoice_id) then
    return query select 'pending'::text, null::uuid, null::integer; return;
  end if;
  -- Unconfirmed reservations count toward every limit however old they are (they may still land), but only
  -- confirmed grants are reported as sent: a limit reached by reservations alone answers pending (this wallet)
  -- or cap_pending (overall). Confirmed grants count by when they were confirmed.
  if exists (select 1 from public.test_dollar_grants
             where kind = 'pay' and wallet = p_wallet and status = 'confirmed' and confirmed_at > now() - interval '24 hours') then
    return query select 'wallet_limit'::text, null::uuid, null::integer; return;
  end if;
  if exists (select 1 from public.test_dollar_grants where kind = 'pay' and wallet = p_wallet and status = 'claimed') then
    return query select 'pending'::text, null::uuid, null::integer; return;
  end if;
  -- and at most 500 pay-page grants a day, however small: each new wallet costs the authority account rent
  select coalesce(sum(amount) filter (where status = 'confirmed' and confirmed_at > now() - interval '24 hours'), 0),
         coalesce(sum(amount) filter (where status = 'claimed' or confirmed_at > now() - interval '24 hours'), 0),
         count(*) filter (where status = 'confirmed' and confirmed_at > now() - interval '24 hours'),
         count(*) filter (where status = 'claimed' or confirmed_at > now() - interval '24 hours')
    into v_sent, v_used, v_sent_n, v_used_n
    from public.test_dollar_grants where kind = 'pay';
  if v_sent + p_amount > p_global_cap or v_sent_n >= 500 then return query select 'global_cap'::text, null::uuid, null::integer; return; end if;
  if v_used + p_amount > p_global_cap or v_used_n >= 500 then return query select 'cap_pending'::text, null::uuid, null::integer; return; end if;
  insert into public.test_dollar_grants (kind, invoice_id, wallet, amount, signature, marker, request_id, last_valid_height)
  values ('pay', p_invoice_id, p_wallet, p_amount, p_signature, p_marker, p_request, p_last_valid)
  returning id into v_id;
  return query select 'ok'::text, v_id, null::integer;
end $$;

-- Mark a grant as confirmed (its marker is final on chain). Only the first confirmation sets the time.
create or replace function public.confirm_grant(p_id uuid) returns void
language sql volatile security definer set search_path = '' as $$
  update public.test_dollar_grants set status = 'confirmed', confirmed_at = now() where id = p_id and status = 'claimed'
$$;

-- Up to 5 reservations still unconfirmed 5 minutes after they were made, the ones checked longest ago first, and
-- each is stamped checked_at = now() as it is handed out: the next call looks at others, so a few reservations the
-- network cannot settle never hide the rest. skip locked: two requests at once get different rows.
-- The server settles each from the chain (see sweep in grant.ts). A row without a marker is never returned.
create function public.stale_grants()
returns table (grant_id uuid, request_id uuid, signature text, marker text, last_valid_height bigint)
language sql volatile security definer set search_path = '' as $$
  update public.test_dollar_grants g set checked_at = now()
  where g.id in (
    select s.id from public.test_dollar_grants s
    where s.status = 'claimed' and s.marker is not null and s.created_at < now() - interval '5 minutes'
    order by s.checked_at, s.created_at limit 5 for update skip locked)
  returning g.id, g.request_id, g.signature, g.marker, g.last_valid_height
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'claim_signup_grant(uuid,text,bigint,text,text,uuid,bigint)',
    'claim_pay_grant(uuid,text,bigint,text,text,bigint,bigint,uuid,bigint)', 'confirm_grant(uuid)', 'stale_grants()']
  loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
