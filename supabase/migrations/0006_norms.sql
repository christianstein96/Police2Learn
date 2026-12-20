-- 0006_norms: amtlicher Normtext zu den Karten (nur Admin)
create table public.norms (
  id uuid primary key default gen_random_uuid(),
  law_id uuid not null references public.laws(id) on delete cascade,
  ref text not null,
  source_url text not null,
  text text not null,
  text_hash text not null,
  fetched_at timestamptz not null default now(),
  unique (law_id, ref)
);

create table public.card_norms (
  card_id uuid not null references public.cards(id) on delete cascade,
  norm_id uuid not null references public.norms(id) on delete cascade,
  primary key (card_id, norm_id)
);
create index card_norms_norm_id_idx on public.card_norms(norm_id);

alter table public.norms enable row level security;
alter table public.card_norms enable row level security;

grant select, insert, update, delete on public.norms, public.card_norms to authenticated;

create policy norms_admin on public.norms for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy card_norms_admin on public.card_norms for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
