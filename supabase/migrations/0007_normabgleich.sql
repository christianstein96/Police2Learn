-- 0007_normabgleich: Prüfstatus je Norm, Läufe des nächtlichen Abgleichs, Claude-Sitzungen
-- und die SQL-Funktionen, über die Edge Function, pg_cron und Claude-Sitzung schreiben.
--
-- Ablauf: start_norm_check() legt einen Lauf an, die Edge Function schreibt je Quelle Zeilen in
-- norm_check_results, finalize_norm_check(run) wendet danach in einem Schritt Notbremse,
-- Ausblenden und die 7-Tage-Regel an. Die Claude-Sitzung nutzt apply_manual_check,
-- take_over_norm und record_claude_run.

-- ---------------------------------------------------------------------------
-- Spalten
-- ---------------------------------------------------------------------------
alter table public.norms
  add column source text,
  add column checked_at timestamptz,
  add column check_status text check (check_status in ('ok','changed','unchecked')),
  add column check_error text,
  add column unchecked_since timestamptz,
  add column pending_text text,
  add column pending_hash text,
  add column stale boolean not null default false;

alter table public.cards add column auto_fix_note text;
alter table public.laws add column auto_fix_note text;

-- Quellkennung wie sourceForLaw in supabase/functions/_shared/norms/sources.mjs.
-- Der Tatbestandskatalog (TBNR) enthält Normen aus mehreren Quellen: Zuordnung nach Fundstelle.
update public.norms n
   set source = case
     when n.ref ~ '^TBNR \d+$'                                   then 'kba'
     when n.ref ~ '^§ \S+ StVO$'                                 then 'gii:stvo_2013'
     when n.ref ~ '^(Anlage .*BKatV|Anhang BKatV |§ \S+ BKatV$)'  then 'gii:bkatv_2013'
     when n.ref = 'Anlage 13 FeV'                                then 'gii:fev_2010'
     when n.ref ~ '^§ \S+ StVG$'                                 then 'gii:stvg'
   end
  from public.laws l
 where l.id = n.law_id and l.short_name = 'TBNR';

update public.norms n
   set source = case l.short_name
     when 'StPO'        then 'gii:stpo'
     when 'StGB'        then 'gii:stgb'
     when 'BtMG'        then 'gii:btmg_1981'
     when 'StVG'        then 'gii:stvg'
     when 'StVO'        then 'gii:stvo_2013'
     when 'BKatV'       then 'gii:bkatv_2013'
     when 'FeV'         then 'gii:fev_2010'
     when 'OWiG'        then 'gii:owig_1968'
     when 'AufenthG'    then 'gii:aufenthg_2004'
     when 'AsylG'       then 'gii:asylvfg_1992'
     when 'FreizügG/EU' then 'gii:freiz_gg_eu_2004'
     when 'LuftVG'      then 'gii:luftvg'
     when 'LuftVO'      then 'gii:luftvo_2015'
     when 'PAG'         then 'bayern:BayPAG'
     when 'BayVersG'    then 'bayern:BayVersG08'
     when 'EU 2019/947' then 'eu:02019R0947'
   end
  from public.laws l
 where l.id = n.law_id and l.short_name <> 'TBNR';

-- Schlägt fehl, falls eine Fundstelle oder ein Gesetz oben nicht erfasst ist.
alter table public.norms alter column source set not null;

-- ---------------------------------------------------------------------------
-- Tabellen
-- ---------------------------------------------------------------------------
create table public.check_runs (
  id uuid primary key default gen_random_uuid(),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok int,
  changed int,
  unchecked int,
  failed boolean not null default false,
  error text
);

create table public.norm_check_results (
  run_id uuid not null references public.check_runs(id) on delete cascade,
  norm_id uuid not null references public.norms(id) on delete cascade,
  status text not null check (status in ('ok','changed','unchecked')),
  new_text text,
  new_hash text,
  error text,
  primary key (run_id, norm_id)
);
create index norm_check_results_norm_id_idx on public.norm_check_results(norm_id);

create table public.claude_runs (
  id uuid primary key default gen_random_uuid(),
  ran_at timestamptz not null default now(),
  cards_fixed int,
  cards_released int,
  reports_unfounded int,
  cards_noted int,
  laws_built int,
  summary text
);

alter table public.check_runs enable row level security;
alter table public.norm_check_results enable row level security;
alter table public.claude_runs enable row level security;

grant select, insert, update, delete on public.check_runs, public.norm_check_results, public.claude_runs to authenticated;
grant select, insert, update, delete on public.check_runs, public.norm_check_results, public.claude_runs to service_role;

create policy check_runs_admin on public.check_runs for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy norm_check_results_admin on public.norm_check_results for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy claude_runs_admin on public.claude_runs for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));

-- ---------------------------------------------------------------------------
-- Interne Hilfsfunktionen (nur aus den security-definer-Funktionen unten aufgerufen)
-- ---------------------------------------------------------------------------

-- Karten, die an der Norm hängen, ausgeblendet sind (hidden_law_change mit 7-Tage-Vermerk)
-- und keine Norm mit pending_hash oder stale mehr haben, werden wieder aktiv.
create function public.norm_release_stale_cards(p_norm uuid) returns void
language plpgsql set search_path = ''
as $$
begin
  update public.cards c
     set status = 'active', auto_fix_note = null
   where c.status = 'hidden_law_change'
     and c.auto_fix_note = 'Quelle seit 7 Tagen nicht prüfbar'
     and exists (select 1 from public.card_norms cn where cn.card_id = c.id and cn.norm_id = p_norm)
     and not exists (
       select 1 from public.card_norms cn join public.norms n on n.id = cn.norm_id
        where cn.card_id = c.id and (n.pending_hash is not null or n.stale));
end;
$$;

-- Prüfung ohne Änderung.
create function public.norm_mark_ok(p_norm uuid) returns void
language plpgsql set search_path = ''
as $$
begin
  update public.norms
     set check_status = 'ok', checked_at = now(), check_error = null,
         unchecked_since = null, stale = false
   where id = p_norm;
  perform public.norm_release_stale_cards(p_norm);
end;
$$;

-- Geänderter Normtext: pending_* setzen (eine zweite Änderung überschreibt), aktive Karten ausblenden.
-- hidden_report bleibt. Ein 7-Tage-Vermerk passt nicht mehr und wird entfernt.
create function public.norm_mark_changed(p_norm uuid, p_text text, p_hash text, p_error text) returns void
language plpgsql set search_path = ''
as $$
begin
  update public.norms
     set check_status = 'changed', checked_at = now(), check_error = p_error,
         unchecked_since = null, stale = false,
         pending_text = p_text, pending_hash = p_hash
   where id = p_norm;
  update public.cards c
     set status = 'hidden_law_change', auto_fix_note = null
   where exists (select 1 from public.card_norms cn where cn.card_id = c.id and cn.norm_id = p_norm)
     and (c.status = 'active'
          or (c.status = 'hidden_law_change' and c.auto_fix_note = 'Quelle seit 7 Tagen nicht prüfbar'));
end;
$$;

-- Nicht prüfbar: unchecked_since setzen; nach mehr als 7 Tagen stale und aktive Karten mit Vermerk ausblenden
-- (außer p_may_hide = false, z. B. bei Notbremse).
create function public.norm_mark_unchecked(p_norm uuid, p_error text, p_may_hide boolean) returns void
language plpgsql set search_path = ''
as $$
declare
  v_since timestamptz;
begin
  update public.norms
     set check_status = 'unchecked', checked_at = now(), check_error = p_error,
         unchecked_since = coalesce(unchecked_since, now())
   where id = p_norm
  returning unchecked_since into v_since;
  if p_may_hide and v_since < now() - interval '7 days' then
    update public.norms set stale = true where id = p_norm;
    update public.cards c
       set status = 'hidden_law_change', auto_fix_note = 'Quelle seit 7 Tagen nicht prüfbar'
     where c.status = 'active'
       and exists (select 1 from public.card_norms cn where cn.card_id = c.id and cn.norm_id = p_norm);
  end if;
end;
$$;

revoke execute on function public.norm_release_stale_cards(uuid) from public, anon, authenticated;
revoke execute on function public.norm_mark_ok(uuid) from public, anon, authenticated;
revoke execute on function public.norm_mark_changed(uuid, text, text, text) from public, anon, authenticated;
revoke execute on function public.norm_mark_unchecked(uuid, text, boolean) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Öffentliche Funktionen (nur service_role)
-- ---------------------------------------------------------------------------

create function public.start_norm_check() returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into public.check_runs default values returning id into v_id;
  return v_id;
end;
$$;

-- Wertet einen Lauf aus. Betrachtet nur Normen mit mindestens einer verknüpften Karte.
-- Fehlende Ergebniszeile = unchecked 'kein Ergebnis'. Ein 'changed' ohne neuen Hash/Text gilt als unchecked.
-- Notbremse: mehr als 10 changed oder mehr als 10 % der Normen mit Ergebniszeile in diesem Lauf
-- → keine Karte wird ausgeblendet, die changed-Normen werden unchecked 'Notbremse', Lauf failed.
create function public.finalize_norm_check(p_run uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_finished timestamptz;
  v_reported int;
  v_changed int;
  v_brake boolean;
  v_ok int := 0;
  v_ch int := 0;
  v_un int := 0;
  r record;
begin
  select finished_at into v_finished from public.check_runs where id = p_run for update;
  if not found then raise exception 'Lauf % unbekannt', p_run; end if;
  if v_finished is not null then raise exception 'Lauf % ist bereits abgeschlossen', p_run; end if;

  drop table if exists pg_temp.norm_check_eval;
  create temp table norm_check_eval on commit drop as
  select n.id as norm_id,
         (res.norm_id is not null) as reported,
         case
           when res.norm_id is null then 'unchecked'
           when res.status = 'changed' and (res.new_hash is null or res.new_text is null) then 'unchecked'
           else res.status
         end as status,
         res.new_text, res.new_hash,
         case
           when res.norm_id is null then 'kein Ergebnis'
           when res.status = 'changed' and (res.new_hash is null or res.new_text is null)
             then coalesce(res.error, 'changed ohne neuen Text')
           else res.error
         end as error
    from public.norms n
    left join public.norm_check_results res on res.norm_id = n.id and res.run_id = p_run
   where exists (select 1 from public.card_norms cn where cn.norm_id = n.id);

  select count(*) filter (where reported), count(*) filter (where status = 'changed')
    into v_reported, v_changed
    from pg_temp.norm_check_eval;
  v_brake := v_changed > 10 or v_changed * 10 > v_reported;

  if v_brake then
    update pg_temp.norm_check_eval
       set status = 'unchecked', error = 'Notbremse', new_text = null, new_hash = null
     where status = 'changed';
  end if;

  for r in select * from pg_temp.norm_check_eval order by norm_id loop
    if r.status = 'ok' then
      perform public.norm_mark_ok(r.norm_id);
      v_ok := v_ok + 1;
    elsif r.status = 'changed' then
      perform public.norm_mark_changed(r.norm_id, r.new_text, r.new_hash, r.error);
      v_ch := v_ch + 1;
    else
      perform public.norm_mark_unchecked(r.norm_id, r.error, not v_brake);
      v_un := v_un + 1;
    end if;
  end loop;

  update public.check_runs
     set finished_at = now(), ok = v_ok, changed = v_ch, unchecked = v_un,
         failed = v_brake,
         error = case when v_brake
                      then format('Notbremse: %s von %s geprüften Normen geändert', v_changed, v_reported)
                 end
   where id = p_run;

  drop table pg_temp.norm_check_eval;
end;
$$;

-- Manuelle Prüfung durch die Claude-Sitzung (3-Tage-Regel). Gibt den neuen check_status zurück.
create function public.apply_manual_check(p_norm uuid, p_hash text, p_text text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_hash text;
begin
  if p_hash is null or p_text is null then raise exception 'Hash und Text erforderlich'; end if;
  select text_hash into v_hash from public.norms where id = p_norm for update;
  if not found then raise exception 'Norm % unbekannt', p_norm; end if;
  if p_hash = v_hash then
    perform public.norm_mark_ok(p_norm);
    return 'ok';
  end if;
  perform public.norm_mark_changed(p_norm, p_text, p_hash, null);
  return 'changed';
end;
$$;

-- Übernimmt den ausstehenden Normtext und schaltet die korrigierten Karten frei.
-- Jede verknüpfte ausgeblendete Karte ohne Vermerk muss in p_activate stehen.
-- Eine Karte wird nur aktiv, wenn keine ihrer Normen pending_hash hat oder stale ist.
create function public.take_over_norm(p_norm uuid, p_activate uuid[]) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_pending text;
  v_missing uuid;
  v_foreign uuid;
  v_activate uuid[] := coalesce(p_activate, '{}');
begin
  select pending_hash into v_pending from public.norms where id = p_norm for update;
  if not found then raise exception 'Norm % unbekannt', p_norm; end if;
  if v_pending is null then raise exception 'Norm % hat keinen ausstehenden Text', p_norm; end if;

  select c.id into v_missing
    from public.cards c join public.card_norms cn on cn.card_id = c.id
   where cn.norm_id = p_norm
     and c.status in ('hidden_law_change','hidden_report')
     and c.auto_fix_note is null
     and not (c.id = any(v_activate))
   limit 1;
  if v_missing is not null then
    raise exception 'Karte % ist ausgeblendet, hat keinen Vermerk und fehlt in p_activate', v_missing;
  end if;

  select a into v_foreign
    from unnest(v_activate) a
   where not exists (select 1 from public.card_norms cn where cn.card_id = a and cn.norm_id = p_norm)
   limit 1;
  if v_foreign is not null then
    raise exception 'Karte % ist nicht mit Norm % verknüpft', v_foreign, p_norm;
  end if;

  update public.norms
     set text = pending_text, text_hash = pending_hash, fetched_at = now(),
         pending_text = null, pending_hash = null
   where id = p_norm;

  update public.cards c
     set status = 'active', auto_fix_note = null
   where c.id = any(v_activate)
     and not exists (
       select 1 from public.card_norms cn join public.norms n on n.id = cn.norm_id
        where cn.card_id = c.id and (n.pending_hash is not null or n.stale));
end;
$$;

create function public.record_claude_run(
  p_cards_fixed int, p_cards_released int, p_reports_unfounded int,
  p_cards_noted int, p_laws_built int, p_summary text
) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.claude_runs(cards_fixed, cards_released, reports_unfounded, cards_noted, laws_built, summary)
  values (p_cards_fixed, p_cards_released, p_reports_unfounded, p_cards_noted, p_laws_built, p_summary);
end;
$$;

revoke execute on function public.start_norm_check() from public, anon, authenticated;
revoke execute on function public.finalize_norm_check(uuid) from public, anon, authenticated;
revoke execute on function public.apply_manual_check(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.take_over_norm(uuid, uuid[]) from public, anon, authenticated;
revoke execute on function public.record_claude_run(int, int, int, int, int, text) from public, anon, authenticated;
grant execute on function public.start_norm_check() to service_role;
grant execute on function public.finalize_norm_check(uuid) to service_role;
grant execute on function public.apply_manual_check(uuid, text, text) to service_role;
grant execute on function public.take_over_norm(uuid, uuid[]) to service_role;
grant execute on function public.record_claude_run(int, int, int, int, int, text) to service_role;
