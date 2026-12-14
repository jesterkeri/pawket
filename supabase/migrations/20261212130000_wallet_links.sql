-- A wallet is linked to an account only by the server, after the account's passkey has signed a challenge the server
-- issued to that account for that vault, checked against the key stored on chain (src/lib/walletlink). One vault
-- belongs to one account. The browser can no longer write a wallet row.

-- Rows saved before this rule were never proven: they are removed, and their owners link their wallet again in setup
-- (their passkey finds the same wallet). Devnet only; nothing on chain changes.
delete from public.wallets;

-- read only, whatever Supabase's default privileges granted (insert, update, delete, truncate, references, trigger)
revoke all on public.wallets from authenticated;
grant select on public.wallets to authenticated;
-- the LazorKit wallet account whose vault `address` is (the SDK's smartWallet); the grant is checked against it
alter table public.wallets add column account text not null check (char_length(account) between 32 and 44);
alter table public.wallets add constraint wallets_address_key unique (address);

-- One challenge per attempt: for one account and one vault, used once, within 5 minutes. Its times are wall-clock times
-- (clock_timestamp), read under the account's lock, so time spent waiting for a lock is not counted wrongly.
create table public.wallet_link_challenges (
  nonce uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  address text not null check (char_length(address) between 32 and 44),
  created_at timestamptz not null default clock_timestamp(),
  used boolean not null default false
);
create index wallet_link_challenges_user on public.wallet_link_challenges (user_id, created_at);
alter table public.wallet_link_challenges enable row level security;
revoke all on public.wallet_link_challenges from public, anon, authenticated;

-- A new challenge for this account and vault, or null when the account already has 5 open in the last 5 minutes.
-- Old ones of this account are cleared first, so the table holds at most 5 per account.
create function public.wallet_link_challenge(p_user_id uuid, p_address text) returns uuid
language plpgsql volatile security definer set search_path = '' as $$
declare v_nonce uuid;
begin
  perform pg_advisory_xact_lock(hashtext('wallet-link:' || p_user_id::text));
  delete from public.wallet_link_challenges c where c.user_id = p_user_id and (c.used or c.created_at < clock_timestamp() - interval '5 minutes');
  if (select count(*) from public.wallet_link_challenges c where c.user_id = p_user_id) >= 5 then return null; end if;
  insert into public.wallet_link_challenges (user_id, address, created_at) values (p_user_id, p_address, clock_timestamp()) returning nonce into v_nonce;
  return v_nonce;
end $$;

-- Link `p_address` (with its wallet account) to the account. Called only after the signature over the challenge was
-- verified. outcome: ok | bad_challenge (not this account's, not this vault's, used, or older than 5 minutes) | taken
-- (the vault is another account's) | pending (the account's current vault has a sign-up grant that may still land) |
-- vault_pending (a sign-up grant to this vault, for an account since deleted, may still land).
-- The challenge is used only when the link is made: a refused link leaves it open. A link replaces the account's
-- earlier one; the vault it leaves is free for whoever proves control of it, once no grant to it can still land.
create function public.link_wallet(p_user_id uuid, p_address text, p_account text, p_nonce uuid) returns text
language plpgsql volatile security definer set search_path = '' as $$
declare v_created timestamptz; v_current text;
begin
  perform pg_advisory_xact_lock(hashtext('wallet-link:' || p_user_id::text));
  select c.created_at into v_created from public.wallet_link_challenges c
   where c.nonce = p_nonce and c.user_id = p_user_id and c.address = p_address and not c.used
   for update;
  if not found or v_created < clock_timestamp() - interval '5 minutes' then return 'bad_challenge'; end if;
  if exists (select 1 from public.wallets w where w.address = p_address and w.user_id <> p_user_id) then return 'taken'; end if;
  -- A vault whose account was deleted keeps that account's grant row: while it may still land, nobody else links it.
  if exists (
    select 1 from public.test_dollar_grants g where g.kind = 'signup' and g.wallet = p_address and g.user_key <> p_user_id and g.status = 'claimed'
  ) then
    return 'vault_pending';
  end if;
  -- The account's current link, locked as the sign-up reservation locks it (for share there): a reservation in progress
  -- finishes first, and is then seen below.
  select w.address into v_current from public.wallets w where w.user_id = p_user_id for update;
  if v_current is not null and v_current <> p_address and exists (
    select 1 from public.test_dollar_grants g where g.kind = 'signup' and g.user_key = p_user_id and g.wallet = v_current and g.status = 'claimed'
  ) then
    return 'pending';
  end if;
  begin
    insert into public.wallets (user_id, address, account) values (p_user_id, p_address, p_account)
    on conflict (user_id) do update set address = excluded.address, account = excluded.account, created_at = now();
    -- the write may have waited on another account's insert of this vault: a challenge that ran out meanwhile links nothing
    if v_created < clock_timestamp() - interval '5 minutes' then raise exception using errcode = 'P0001', message = 'challenge expired'; end if;
  exception
    when unique_violation then
      -- another account linked this vault at the same moment
      return 'taken';
    when sqlstate 'P0001' then
      return 'bad_challenge';
  end;
  update public.wallet_link_challenges c set used = true where c.nonce = p_nonce;
  return 'ok';
end $$;

-- Whether a challenge is open for this account and vault (checked before the chain is read, so a made-up code costs
-- the server nothing). link_wallet checks it again under its lock.
create function public.wallet_link_open(p_user_id uuid, p_address text, p_nonce uuid) returns boolean
language sql volatile security definer set search_path = '' as $$
  select exists (select 1 from public.wallet_link_challenges c
    where c.nonce = p_nonce and c.user_id = p_user_id and c.address = p_address and not c.used
      and c.created_at >= clock_timestamp() - interval '5 minutes')
$$;

-- The account's linked vault and its wallet account, for the grant (no row when none is linked).
create function public.test_dollar_link(p_user_id uuid) returns table (address text, account text)
language sql stable security definer set search_path = '' as $$
  select w.address, w.account from public.wallets w where w.user_id = p_user_id
$$;

do $$
declare f text;
begin
  foreach f in array array['wallet_link_challenge(uuid,text)', 'wallet_link_open(uuid,text,uuid)', 'link_wallet(uuid,text,text,uuid)', 'test_dollar_link(uuid)']
  loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;
