-- 0010_gesamtpruefung: Korrekturen aus der Gesamtprüfung von Teil 3.
--
-- R15 (I3): Auch eine von der Notbremse ungeprüfte Norm fällt unter die 7-Tage-Regel, sobald ihr
--     unchecked_since mehr als 7 Tage zurückliegt (in beiden Bereichen gleich). Eine frisch gebremste Norm
--     blendet weiterhin nichts aus: norm_mark_unchecked hält unchecked_since fest und blendet erst nach 7 Tagen aus.
-- M3: Ein Ergebnis, das nur eine schon offene Änderung wiederholt (neuer Hash = pending_hash), zählt nicht für
--     die Notbremse und wird von ihr nicht ungeprüft gemacht (wie das wiederholte 'weggefallen' in 0007b).
-- R16 (I4) / M1: take_over_norm schaltet eine Karte aus p_activate nicht frei, wenn sie einen Vermerk
--     (auto_fix_note, z. B. 'Vom Admin ausgeblendet') hat oder noch eine offene Meldung. Solche Karten bleiben
--     ausgeblendet; die Norm wird trotzdem übernommen. Karten mit Vermerk verlangt die Funktion weiterhin nicht.
--     Hat die Claude-Sitzung eine Karte mit Vermerk selbst korrigiert, löscht sie den Vermerk vorher per
--     card_update (auto_fix_note: null); den Vermerk 'Vom Admin ausgeblendet' kann sie nicht löschen (sql.mjs).
--     norm_release_cards (0007a) gibt nur Karten ohne Vermerk oder mit 7-Tage-Vermerk frei und bleibt unverändert.
--
-- Nur create or replace mit unveränderter Signatur (keine Rückfrage des Servers).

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
  select y.norm_id, y.reported, false as braked,
         -- M3: wiederholt nur die offene Änderung (auch erneut 'weggefallen')
         coalesce(y.status = 'changed' and y.new_hash = y.pending_hash, false) as repeated,
         y.status, y.new_text, y.new_hash, y.error
    from (
      select x.norm_id, x.reported, x.pending_hash,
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
        ) x
    ) y;

  select count(*) filter (where reported), count(*) filter (where status = 'changed' and not repeated)
    into v_reported, v_changed
    from pg_temp.norm_check_eval;
  v_brake := v_changed > 10 or v_changed * 10 > v_reported;

  if v_brake then
    update pg_temp.norm_check_eval
       set status = 'unchecked', error = 'Notbremse', new_text = null, new_hash = null, braked = true
     where status = 'changed' and not repeated;
  end if;

  for r in select * from pg_temp.norm_check_eval order by norm_id loop
    if r.status = 'ok' then
      perform public.norm_mark_ok(r.norm_id);
      v_ok := v_ok + 1;
    elsif r.status = 'changed' then
      perform public.norm_mark_changed(r.norm_id, r.new_text, r.new_hash, r.error);
      v_ch := v_ch + 1;
    else
      -- R15: auch gebremste Normen fallen unter die 7-Tage-Regel; norm_mark_unchecked blendet erst aus,
      -- wenn unchecked_since mehr als 7 Tage zurückliegt (eine frisch gebremste Norm blendet nichts aus).
      perform public.norm_mark_unchecked(r.norm_id, r.error, true);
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

  -- R16/M1: nie eine Karte mit Vermerk oder mit offener Meldung freischalten
  update public.cards c
     set status = 'active'
   where c.id = any(v_activate)
     and c.auto_fix_note is null
     and not exists (select 1 from public.reports r where r.card_id = c.id and r.status = 'open')
     and not exists (
       select 1 from public.card_norms cn join public.norms n on n.id = cn.norm_id
        where cn.card_id = c.id and (n.pending_hash is not null or n.stale));
end;
$$;

revoke execute on function public.finalize_norm_check(uuid) from public, anon, authenticated;
revoke execute on function public.take_over_norm(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.finalize_norm_check(uuid) to service_role;
grant execute on function public.take_over_norm(uuid, uuid[]) to service_role;
