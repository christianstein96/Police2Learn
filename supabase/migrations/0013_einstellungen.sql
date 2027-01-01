-- 0013_einstellungen: Darstellung (Farbwelt, Modus) je Nutzer, geräteübergreifend.
-- Nur create/alter add/create policy (keine destruktiven Anweisungen).

create table if not exists public.user_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  palette text not null default 'blau' check (palette in ('blau','gruen','anthrazit','bordeaux')),
  mode text not null default 'system' check (mode in ('hell','dunkel','system')),
  updated_at timestamptz not null default now()
);

alter table public.user_settings enable row level security;

grant select, insert, update on public.user_settings to authenticated;

-- Jeder liest und schreibt nur die eigene Zeile (auch Admins: Darstellung ist privat).
create policy user_settings_select on public.user_settings for select to authenticated
  using (user_id = (select auth.uid()));
create policy user_settings_insert on public.user_settings for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy user_settings_update on public.user_settings for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
