-- 0003: Rollen-Guard nur für API-Rollen. Owner (execute_sql/SQL-Editor) und
-- service_role (Edge Functions) haben keine auth.uid() und dürfen die Rolle ändern.
create or replace function public.profiles_guard_role() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.role is distinct from old.role
     and current_user in ('authenticated', 'anon')
     and not public.is_admin() then
    raise exception 'role change not allowed' using errcode = '42501';
  end if;
  return new;
end;
$$;
