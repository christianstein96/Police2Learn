-- 0007a_normabgleich_fixes: Korrekturen zu 0007 (Review Fix-Runde 1)
-- I1: Kehrt eine Quelle bei offener Änderung zum geltenden Text zurück (Ergebnis = text_hash, pending_hash
--     gesetzt), ist das eine zweite Änderung: pending_* := text/text_hash, Norm bleibt 'changed',
--     Karten bleiben ausgeblendet. Gilt in finalize_norm_check und apply_manual_check.
-- I2: Wird eine Norm sauber (ok bzw. apply_manual_check mit gleichem Hash), werden alle verknüpften
--     hidden_law_change-Karten ohne Vermerk oder mit 7-Tage-Vermerk frei, sofern keine ihrer Normen
--     pending_hash hat oder stale ist. Karten mit eigenem Vermerk der Claude-Sitzung bleiben aus.
--     (take_over_norm unverändert: dort zählen nur Karten aus p_activate.)
-- M1: Die 7-Tage-Regel gilt auch im Notbremse-Lauf, nur nicht für Normen, die die Notbremse ungeprüft macht.
-- M2: Interne Hilfsfunktionen auch für service_role nicht ausführbar (nur Owner).

-- norm_release_stale_cards(uuid) aus 0007 bleibt bestehen, wird aber nicht mehr aufgerufen
-- (kein DROP, damit die Migration ohne Rückfrage eingespielt werden kann).

create function public.norm_release_cards(p_norm uuid) returns void
language plpgsql set search_path = ''
as $$
begin
  update public.cards c
     set status = 'active', auto_fix_note = null
   where c.status = 'hidden_law_change'
     and (c.auto_fix_note is null or c.auto_fix_note = 'Quelle seit 7 Tagen nicht prüfbar')
     and exists (select 1 from public.card_norms cn where cn.card_id = c.id and cn.norm_id = p_norm)
     and not exists (
       select 1 from public.card_norms cn join public.norms n on n.id = cn.norm_id
        where cn.card_id = c.id and (n.pending_hash is not null or n.stale));
end;
$$;

create or replace function public.norm_mark_ok(p_norm uuid) returns void
language plpgsql set search_path = ''
as $$
begin
  update public.norms
     set check_status = 'ok', checked_at = now(), check_error = null,
         unchecked_since = null, stale = false
   where id = p_norm;
  perform public.norm_release_cards(p_norm);
end;
$$;

create or replace function public.finalize_norm_check(p_run uuid) returns void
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
         false as braked,
         case
           when res.norm_id is null then 'unchecked'
           when res.status = 'changed' and (res.new_hash is null or res.new_text is null) then 'unchecked'
           -- I1: Rückkehr zum geltenden Text bei offener Änderung = zweite Änderung
           when res.status = 'ok' and n.pending_hash is not null then 'changed'
           else res.status
         end as status,
         case when res.status = 'ok' and n.pending_hash is not null then n.text else res.new_text end as new_text,
         case when res.status = 'ok' and n.pending_hash is not null then n.text_hash else res.new_hash end as new_hash,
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
       set status = 'unchecked', error = 'Notbremse', new_text = null, new_hash = null, braked = true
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
      -- M1: nur die von der Notbremse ungeprüften Normen blenden nichts aus
      perform public.norm_mark_unchecked(r.norm_id, r.error, not r.braked);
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

create or replace function public.apply_manual_check(p_norm uuid, p_hash text, p_text text) returns text
language plpgsql security definer set search_path = ''
as $$
declare
  v_hash text;
  v_text text;
  v_pending text;
begin
  if p_hash is null or p_text is null then raise exception 'Hash und Text erforderlich'; end if;
  select text_hash, text, pending_hash into v_hash, v_text, v_pending from public.norms where id = p_norm for update;
  if not found then raise exception 'Norm % unbekannt', p_norm; end if;
  if p_hash = v_hash and v_pending is null then
    perform public.norm_mark_ok(p_norm);
    return 'ok';
  end if;
  if p_hash = v_hash then
    -- I1: Rückkehr zum geltenden Text bei offener Änderung
    perform public.norm_mark_changed(p_norm, v_text, v_hash, null);
  else
    perform public.norm_mark_changed(p_norm, p_text, p_hash, null);
  end if;
  return 'changed';
end;
$$;

revoke execute on function public.norm_release_cards(uuid) from public, anon, authenticated, service_role;
revoke execute on function public.norm_mark_ok(uuid) from public, anon, authenticated, service_role;
revoke execute on function public.norm_mark_changed(uuid, text, text, text) from public, anon, authenticated, service_role;
revoke execute on function public.norm_mark_unchecked(uuid, text, boolean) from public, anon, authenticated, service_role;
