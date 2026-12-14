-- Test dollars, round 4 (adversary walletlink r11): the once-per-inbox key no longer merges distinct mailboxes.
-- Before, every character outside [a-z0-9@._+-] was dropped, so "o'brien@acme.example" and "obrien@acme.example",
-- two inboxes, shared one key and the second person was refused as "already sent". Now:
-- - the providers folded below (Gmail, iCloud, Proton, Yandex) keep that strict reading, since their addresses use
--   only those characters and they deliver several written forms to one inbox;
-- - any other domain reads a +tag as the same inbox (most providers deliver it there) and otherwise keeps every
--   character of the address except whitespace, control and invisible characters and quotes (a quoted name is the
--   same mailbox), so one inbox still cannot be made to look like two, and a name in another script is kept.
-- A key already stored under the old reading stays as it is: an address that had characters dropped may get a key
-- that differs from its old one, a bounded residual for devnet test dollars (its account and wallet still hold).
create or replace function public.test_dollar_inbox(p_email text) returns text
language plpgsql immutable set search_path = '' as $$
declare
  v text := regexp_replace(lower(coalesce(p_email, '')), '[^a-z0-9@._+-]', '', 'g');
  v_loose text := regexp_replace(lower(coalesce(p_email, '')), '[[:space:][:cntrl:]"­؜᠎​-‏‪-‮⁠-⁤⁦-⁩﻿]', '', 'g');
  v_local text;
  v_domain text;
begin
  v_domain := rtrim(substring(v from '@([^@]+)$'), '.');
  if v_domain in ('gmail.com', 'googlemail.com', 'icloud.com', 'me.com', 'mac.com', 'proton.me', 'protonmail.com',
      'protonmail.ch', 'pm.me', 'yandex.ru', 'yandex.com', 'ya.ru', 'yandex.by', 'yandex.kz', 'yandex.ua', 'yandex.com.tr') then
    v_local := split_part(left(v, length(v) - length(substring(v from '@([^@]+)$')) - 1), '+', 1);
    if v_domain in ('gmail.com', 'googlemail.com') then
      v_local := replace(v_local, '.', '');
      v_domain := 'gmail.com';
    elsif v_domain in ('icloud.com', 'me.com', 'mac.com') then
      v_domain := 'icloud.com';
    elsif v_domain in ('proton.me', 'protonmail.com', 'protonmail.ch', 'pm.me') then
      v_local := regexp_replace(v_local, '[._-]', '', 'g');
      v_domain := 'proton.me';
    else
      v_local := replace(v_local, '.', '-');
      v_domain := 'yandex.ru';
    end if;
  else
    v_domain := substring(v_loose from '@([^@]+)$');
    if v_domain is null then return null; end if;
    v_local := split_part(left(v_loose, length(v_loose) - length(v_domain) - 1), '+', 1);
    v_domain := rtrim(v_domain, '.');
    if v_domain = '' then return null; end if;
  end if;
  if v_local = '' then return null; end if;
  return v_local || '@' || v_domain;
end $$;

revoke all on function public.test_dollar_inbox(text) from public, anon, authenticated;
