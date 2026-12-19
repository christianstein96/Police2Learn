-- 0001_schema: Tabellen, RLS, Trigger, Grants

-- Keine automatische API-Freigabe: erst alles entziehen, dann gezielt vergeben.
revoke all on all tables in schema public from anon, authenticated;
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke execute on functions from public, anon;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  role text not null default 'learner' check (role in ('admin','learner'))
);

create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  sort int not null default 0
);

create table public.laws (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.categories(id) on delete cascade,
  short_name text not null unique,
  full_name text not null default '',
  status text not null default 'active' check (status in ('active','pending_generation')),
  sort int not null default 0
);

create table public.cards (
  id uuid primary key default gen_random_uuid(),
  law_id uuid not null references public.laws(id) on delete cascade,
  kind text not null check (kind in ('wissen','fall')),
  front text not null,
  back text not null,
  explanation text not null default '',
  norm_ref text not null default '',
  status text not null default 'active' check (status in ('active','hidden_report','hidden_law_change')),
  updated_at timestamptz not null default now()
);

create table public.progress (
  user_id uuid not null references auth.users(id) on delete cascade,
  card_id uuid not null references public.cards(id) on delete cascade,
  box int not null check (box between 1 and 5),
  due_on date not null,
  last_reviewed_at timestamptz not null,
  primary key (user_id, card_id)
);

create table public.review_log (
  client_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  card_id uuid not null references public.cards(id) on delete cascade,
  known boolean not null,
  reviewed_at timestamptz not null
);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  card_id uuid not null references public.cards(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  text text not null,
  status text not null default 'open' check (status in ('open','fixed','rejected')),
  resolution text,
  seen_by_admin boolean not null default false,
  created_at timestamptz not null default now()
);

create table public.invites (
  token uuid primary key default gen_random_uuid(),
  label text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  used_by uuid references auth.users(id) on delete set null,
  used_at timestamptz
);

create table public.password_resets (
  token uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '7 days',
  used_at timestamptz
);

-- Indizes für FK-Spalten (RLS / Sync)
create index laws_category_id_idx on public.laws(category_id);
create index cards_law_id_idx on public.cards(law_id);
create index cards_updated_at_idx on public.cards(updated_at);
create index progress_card_id_idx on public.progress(card_id);
create index review_log_user_id_idx on public.review_log(user_id);
create index review_log_card_id_idx on public.review_log(card_id);
create index reports_card_id_idx on public.reports(card_id);
create index reports_user_id_idx on public.reports(user_id);
create index invites_created_by_idx on public.invites(created_by);
create index invites_used_by_idx on public.invites(used_by);
create index password_resets_user_id_idx on public.password_resets(user_id);

-- Hilfsfunktion: Admin?
create function public.is_admin() returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce((select p.role = 'admin' from public.profiles p where p.id = auth.uid()), false);
$$;
revoke execute on function public.is_admin() from public, anon;
grant execute on function public.is_admin() to authenticated;

-- Trigger: updated_at bei jedem Update (auch Statuswechsel)
create function public.cards_touch_updated_at() returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;
revoke execute on function public.cards_touch_updated_at() from public, anon, authenticated;
create trigger cards_touch_updated_at before update on public.cards
  for each row execute function public.cards_touch_updated_at();

-- Trigger: Meldung blendet Karte aus (SECURITY DEFINER, Melder haben kein Schreibrecht auf cards)
create function public.reports_hide_card() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.cards set status = 'hidden_report', updated_at = now() where id = new.card_id;
  return new;
end;
$$;
revoke execute on function public.reports_hide_card() from public, anon, authenticated;
create trigger reports_hide_card after insert on public.reports
  for each row execute function public.reports_hide_card();

-- Trigger: Nicht-Admins dürfen profiles.role nicht ändern
create function public.profiles_guard_role() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.role is distinct from old.role and not public.is_admin() then
    raise exception 'role change not allowed' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function public.profiles_guard_role() from public, anon, authenticated;
create trigger profiles_guard_role before update on public.profiles
  for each row execute function public.profiles_guard_role();

-- RLS
alter table public.profiles enable row level security;
alter table public.categories enable row level security;
alter table public.laws enable row level security;
alter table public.cards enable row level security;
alter table public.progress enable row level security;
alter table public.review_log enable row level security;
alter table public.reports enable row level security;
alter table public.invites enable row level security;
alter table public.password_resets enable row level security;

-- Grants (nur authenticated, nie anon)
grant select, update on public.profiles to authenticated;
grant select, insert, update, delete on public.categories, public.laws, public.cards to authenticated;
grant select, insert, update, delete on public.progress, public.review_log to authenticated;
grant select, insert, update on public.reports to authenticated;
grant select, insert, update, delete on public.invites, public.password_resets to authenticated;

-- Policies (auth.uid() in select-Unterabfrage für Planer-Caching)
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()));
create policy profiles_update on public.profiles for update to authenticated
  using (id = (select auth.uid()) or (select public.is_admin()))
  with check (id = (select auth.uid()) or (select public.is_admin()));

create policy categories_select on public.categories for select to authenticated using (true);
create policy categories_ins on public.categories for insert to authenticated with check ((select public.is_admin()));
create policy categories_upd on public.categories for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy categories_del on public.categories for delete to authenticated using ((select public.is_admin()));

create policy laws_select on public.laws for select to authenticated using (true);
create policy laws_ins on public.laws for insert to authenticated with check ((select public.is_admin()));
create policy laws_upd on public.laws for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy laws_del on public.laws for delete to authenticated using ((select public.is_admin()));

create policy cards_select on public.cards for select to authenticated
  using (status = 'active' or (select public.is_admin()));
create policy cards_ins on public.cards for insert to authenticated with check ((select public.is_admin()));
create policy cards_upd on public.cards for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
create policy cards_del on public.cards for delete to authenticated using ((select public.is_admin()));

create policy progress_own on public.progress for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy review_log_own on public.review_log for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

create policy reports_ins on public.reports for insert to authenticated with check (user_id = (select auth.uid()));
create policy reports_select on public.reports for select to authenticated using ((select public.is_admin()));
create policy reports_upd on public.reports for update to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));

create policy invites_admin on public.invites for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy password_resets_admin on public.password_resets for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
