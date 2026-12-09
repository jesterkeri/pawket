-- Test dollars, round 3: every grant has a marker.
--
-- Round 2 added the once-only marker account and left room for rows reserved before it ("legacy" rows: no marker, and
-- a confirmation time copied from the reservation time). Such a row could neither be settled safely (a missing
-- marker proves nothing about a transaction that never created one) nor be counted by its true confirmation time.
-- No such row exists: the only database (staging) held no grants at all when round 2 was applied (checked
-- 9 Dec 2026, read-only). This migration makes that a rule. If any row without a marker is ever found, it stops
-- here and changes nothing: such a row needs a person to look at its transaction, and is never released or
-- re-dated by a guess.
do $$
declare n bigint;
begin
  select count(*) into n from public.test_dollar_grants where marker is null;
  if n > 0 then
    raise exception 'test_dollar_grants holds % row(s) reserved before round 2 (no marker). Settle each one by hand from its transaction before applying this migration.', n;
  end if;
end $$;

alter table public.test_dollar_grants alter column marker set not null;

comment on column public.test_dollar_grants.marker is
  'The once-only marker account (base58). Every grant has one (round 3): the sweep settles a reservation only from it.';

-- Round 3 (adversary): a wallet refused only because another wallet's grant for the same invoice is not confirmed yet
-- is told so (invoice_held), not that its own earlier test dollars are unconfirmed. Otherwise as in round 2; create or
-- replace keeps the function's grants.
-- outcome: ok | invoice_not_open | invoice_not_dollars | invoice_amount_invalid | over_cap |
--          invoice_changed | already_granted | pending | invoice_held | wallet_limit | global_cap | cap_pending | released
create or replace function public.claim_pay_grant(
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
  -- the invoice's one grant is reserved and not confirmed yet: pending to the wallet it went to, invoice_held to any other
  if exists (select 1 from public.test_dollar_grants where kind = 'pay' and invoice_id = p_invoice_id) then
    return query select (case when exists (select 1 from public.test_dollar_grants
                                           where kind = 'pay' and invoice_id = p_invoice_id and wallet = p_wallet)
                              then 'pending' else 'invoice_held' end)::text, null::uuid, null::integer;
    return;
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
