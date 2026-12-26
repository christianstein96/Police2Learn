-- 0007b_pruefbereiche: Prüfbereiche 'nacht' und 'bund' (Nachtrag 2026-12-26) und fehlende Normen (R10).
--
-- Bereiche: Jeder Lauf in check_runs hat einen Bereich. 'nacht' (start_norm_check, Edge Function) bewertet
-- nur Normen außerhalb von gesetze-im-internet.de, 'bund' (start_federal_check, tägliche Claude-Sitzung)
-- nur Normen mit source like 'gii:%'. Notbremse und 10-%-Regel beziehen sich auf die Normen des Bereichs.
-- Sicherheitsnetz: Der Nachtlauf blendet zusätzlich die aktiven Karten von Bundesnormen aus, deren letzte
-- Prüfung (coalesce(unchecked_since, checked_at), sonst fetched_at) mehr als 7 Tage zurückliegt
-- (stale + Vermerk 'Quelle seit 7 Tagen nicht prüfbar'). Sonst lässt er Bundesnormen unberührt und zählt
-- sie nicht.
--
-- R10 (Review-Befund F1): Ein 'changed' ohne neuen Text, aber mit Fehlertext ist eine fehlende bzw.
-- aufgehobene Norm. Sie wird 'changed' mit pending_text = '' und pending_hash = 'weggefallen'
-- (check_error behält den Grund), die Karten werden ausgeblendet. Hat die Norm bereits
-- pending_hash = 'weggefallen', ist dasselbe Ergebnis keine neue Änderung: Die Norm bleibt offen, zählt
-- nicht für die Notbremse und wird von ihr nicht ungeprüft gemacht. 'changed' ohne Text und ohne
-- Fehlertext bleibt 'unchecked' ('changed ohne neuen Text'). take_over_norm verweigert eine weggefallene
-- Norm; die Claude-Sitzung stellt solche Karten auf eine Nachfolgenorm um oder setzt auto_fix_note.
--
-- Kein DROP (eine Rückfrage des Servers wäre nicht beantwortbar): neue Funktionen per create,
-- geänderte per create or replace mit unveränderter Signatur.

alter table public.check_runs
  add column scope text not null default 'nacht' check (scope in ('nacht','bund'));

create function public.start_federal_check() returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  insert into public.check_runs(scope) values ('bund') returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.finalize_norm_check(p_run uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_finished timestamptz;
  v_federal boolean;
  v_reported int;
  v_changed int;
  v_brake boolean;
  v_ok int := 0;
  v_ch int := 0;
  v_un int := 0;
  r record;
begin
  select finished_at, scope = 'bund' into v_finished, v_federal from public.check_runs where id = p_run for update;
  if not found then raise exception 'Lauf % unbekannt', p_run; end if;
  if v_finished is not null then raise exception 'Lauf % ist bereits abgeschlossen', p_run; end if;

  drop table if exists pg_temp.norm_check_eval;
  create temp table norm_check_eval on commit drop as
  select x.norm_id, x.reported, false as braked,
         (x.gone and x.pending_hash = 'weggefallen') as gone_again,
         case
           when not x.reported then 'unchecked'
           when x.gone then 'changed'
           when x.textless then 'unchecked'
           -- I1 (0007a): Rückkehr zum geltenden Text bei offener Änderung = zweite Änderung
           when x.status = 'ok' and x.pending_hash is not null then 'changed'
           else x.status
         end as status,
         case
           when x.gone then ''
           when x.status = 'ok' and x.pending_hash is not null then x.text
           else x.new_text
         end as new_text,
         case
           when x.gone then 'weggefallen'
           when x.status = 'ok' and x.pending_hash is not null then x.text_hash
           else x.new_hash
         end as new_hash,
         case
           when not x.reported then 'kein Ergebnis'
           when x.textless and not x.gone then 'changed ohne neuen Text'
           else x.error
         end as error
    from (
      select n.id as norm_id, n.text, n.text_hash, n.pending_hash,
             (res.norm_id is not null) as reported,
             res.status, res.new_text, res.new_hash, res.error,
             coalesce(res.status = 'changed' and (res.new_hash is null or res.new_text is null), false) as textless,
             coalesce(res.status = 'changed' and (res.new_hash is null or res.new_text is null)
                      and res.error is not null, false) as gone
        from public.norms n
        left join public.norm_check_results res on res.norm_id = n.id and res.run_id = p_run
       where exists (select 1 from public.card_norms cn where cn.norm_id = n.id)
         and (n.source like 'gii:%') = v_federal
    ) x;

  select count(*) filter (where reported), count(*) filter (where status = 'changed' and not gone_again)
    into v_reported, v_changed
    from pg_temp.norm_check_eval;
  v_brake := v_changed > 10 or v_changed * 10 > v_reported;

  if v_brake then
    update pg_temp.norm_check_eval
       set status = 'unchecked', error = 'Notbremse', new_text = null, new_hash = null, braked = true
     where status = 'changed' and not gone_again;
  end if;

  for r in select * from pg_temp.norm_check_eval order by norm_id loop
    if r.status = 'ok' then
      perform public.norm_mark_ok(r.norm_id);
      v_ok := v_ok + 1;
    elsif r.status = 'changed' then
      perform public.norm_mark_changed(r.norm_id, r.new_text, r.new_hash, r.error);
      v_ch := v_ch + 1;
    else
      -- M1 (0007a): nur die von der Notbremse ungeprüften Normen blenden nichts aus
      perform public.norm_mark_unchecked(r.norm_id, r.error, not r.braked);
      v_un := v_un + 1;
    end if;
  end loop;

  -- Sicherheitsnetz für Bundesnormen im Nachtlauf: 7-Tage-Ausblendung, sonst unberührt, nicht gezählt.
  if not v_federal then
    for r in
      select n.id from public.norms n
       where n.source like 'gii:%'
         and exists (select 1 from public.card_norms cn where cn.norm_id = n.id)
         and coalesce(n.unchecked_since, n.checked_at, n.fetched_at) < now() - interval '7 days'
       order by n.id
    loop
      update public.norms set stale = true where id = r.id;
      update public.cards c
         set status = 'hidden_law_change', auto_fix_note = 'Quelle seit 7 Tagen nicht prüfbar'
       where c.status = 'active'
         and exists (select 1 from public.card_norms cn where cn.card_id = c.id and cn.norm_id = r.id);
    end loop;
  end if;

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

create or replace function public.take_over_norm(p_norm uuid, p_activate uuid[]) returns void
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
  if v_pending = 'weggefallen' then
    raise exception 'Norm % ist weggefallen: kein Text zu übernehmen. Karten auf die Nachfolgenorm umstellen oder mit auto_fix_note versehen', p_norm;
  end if;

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

revoke execute on function public.start_federal_check() from public, anon, authenticated;
grant execute on function public.start_federal_check() to service_role;
