-- Admin: Nutzerliste inkl. E-Mail (auth.users) und Einladungs-Label. Kein Lernstand.
create function public.admin_list_users()
returns table(id uuid, display_name text, email text, created_at timestamptz, role text, invite_label text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  return query
    select p.id, p.display_name, u.email::text, u.created_at, p.role::text, i.label
    from public.profiles p
    join auth.users u on u.id = p.id
    left join public.invites i on i.used_by = p.id
    order by u.created_at;
end;
$$;
revoke execute on function public.admin_list_users() from public, anon;
grant execute on function public.admin_list_users() to authenticated;
