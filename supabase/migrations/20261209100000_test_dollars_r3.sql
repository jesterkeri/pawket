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
