-- Demo accounts, round 3 (Codex sign-in r1): recording a user on its slot answers the same when asked again for the
-- same user, so a request whose first answer was lost can ask once more and learn for certain whether the slot
-- records its user (true) or not (null), instead of withholding the credentials of an account its slot records,
-- which the reaper would then never remove. Another user is still never recorded on a slot that has one.
create or replace function public.demo_set_user(p_slot bigint, p_user uuid)
returns boolean
language sql security definer set search_path = '' as $$
  update public.demo_accounts set user_id = p_user where id = p_slot and (user_id is null or user_id = p_user) returning true;
$$;

revoke all on function public.demo_set_user(bigint, uuid) from public, anon, authenticated;
grant execute on function public.demo_set_user(bigint, uuid) to service_role;
