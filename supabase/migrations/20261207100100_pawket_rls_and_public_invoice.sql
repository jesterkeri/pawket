-- Row-level security: a signed-in user sees and changes only their own rows.
-- The anon role gets nothing on any table.

do $$
declare t text;
begin
  foreach t in array array['profiles', 'wallets', 'hidden_tokens', 'bills', 'goals', 'invoices',
                           'activity_tags', 'book_limits', 'digest_notes']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, public', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format(
      'create policy %I on public.%I for all to authenticated
         using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))',
      t || '_own_rows', t);
  end loop;
end $$;

-- The public pay page: one invoice by its id, no account. Returns only what the page shows.
-- Never the client's email, the user id, drafts or any other invoice.
create function public.public_invoice(p_id uuid)
returns table (
  id uuid, number text, client_name text, line_items jsonb, currency text, total numeric,
  due_date date, issued_at timestamptz, note text, status text,
  from_name text, from_city text, from_wallet text
)
language sql stable security definer set search_path = '' as $$
  select i.id, i.number, i.client_name, i.line_items, i.currency, i.total,
         i.due_date, i.issued_at, i.note, i.status,
         p.display_name, p.city, w.address
  from public.invoices i
  left join public.profiles p on p.user_id = i.user_id
  left join public.wallets w on w.user_id = i.user_id
  where i.id = p_id and i.status in ('waiting', 'cancelled')
$$;
revoke all on function public.public_invoice(uuid) from public;
grant execute on function public.public_invoice(uuid) to anon, authenticated;
