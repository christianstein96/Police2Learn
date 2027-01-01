-- 0014_einstellungen_reihenfolge: Reihenfolge der Darstellungs-Wahl nach Serverzeit statt Geräteuhr.
-- updated_at setzt immer die Datenbank; set_user_settings schreibt nur, wenn das Gerät den aktuellen
-- Stand kannte (Compare-and-set auf updated_at). Nur create/create or replace/grant.

create or replace function public.user_settings_touch() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

create trigger user_settings_touch before insert or update on public.user_settings
  for each row execute function public.user_settings_touch();

-- p_base: updated_at, das das Gerät zuletzt vom Server kannte (null = Gerät kannte keinen Stand).
-- applied = false: inzwischen hat ein anderes Gerät gespeichert; zurück kommt der aktuelle Stand.
create or replace function public.set_user_settings(p_palette text, p_mode text, p_base timestamptz)
returns table (palette text, mode text, updated_at timestamptz, applied boolean)
language plpgsql security invoker set search_path = ''
as $$
#variable_conflict use_column
declare
  uid uuid := auth.uid();
  r public.user_settings%rowtype;
begin
  if uid is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  insert into public.user_settings as s (user_id, palette, mode) values (uid, p_palette, p_mode)
  on conflict (user_id) do update set palette = excluded.palette, mode = excluded.mode
    where p_base is null or s.updated_at = p_base
  returning s.* into r;
  if found then
    return query select r.palette, r.mode, r.updated_at, true;
    return;
  end if;
  select s.* into r from public.user_settings s where s.user_id = uid;
  return query select r.palette, r.mode, r.updated_at, false;
end;
$$;

grant execute on function public.set_user_settings(text, text, timestamptz) to authenticated;
