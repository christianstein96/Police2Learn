-- 0011_wochenlauf: ein wöchentlicher Abgleich für alle Quellen (Nachtrag 2026-12-28).
--
-- Bereich 'bund' heißt ab jetzt „Claude-Lauf, alle Quellen“: start_federal_check, norm_check_results und
-- finalize_norm_check der geplanten Claude-Sitzung (sonntags 00:00 Europe/Berlin) bewerten jede Norm mit Karte,
-- gleich aus welcher Quelle (gii, bayern, eu, kba). Notbremse (10 / 10 %), Wegfall ('weggefallen'), offene
-- Änderung (M3), 7-Tage-Regel (R15) und Freigabe gelten unverändert, jetzt für alle Normen des Laufs.
-- Der Wert 'bund' bleibt, weil eine Änderung der check-Bedingung von check_runs.scope ein alter … drop verlangte.
--
-- Bereich 'nacht' (Edge Function norm-check) läuft nicht mehr: Die Cron-Aufträge norm-check-start und
-- norm-check-finalize werden deaktiviert, nicht gelöscht; die Edge Function bleibt bereitgestellt. Das
-- Sicherheitsnetz für Bundesnormen im Nachtlauf (0007b) entfällt; ein Nachtlauf bewertet weiterhin nur Normen
-- außerhalb von gesetze-im-internet.de und blendet sonst nichts aus.
--
-- Sicherung: norm_safety_net() läuft täglich per pg_cron (norm-safety-net, 30 1 * * * UTC), ohne Webabruf.
-- Jede Norm mit Karte, deren letzte Prüfung (coalesce(unchecked_since, checked_at, fetched_at)) mehr als 8 Tage
-- zurückliegt, wird stale; ihre aktiven Karten werden mit dem Vermerk 'Quelle seit 7 Tagen nicht prüfbar'
-- ausgeblendet (wie die 7-Tage-Regel). Derselbe Vermerk sorgt dafür, dass norm_release_cards bzw. der nächste
-- erfolgreiche Lauf die Karten wieder freigibt. Karten mit Vermerk 'Vom Admin ausgeblendet' bleiben unberührt.
-- Rückgabe: Anzahl der ausgeblendeten Karten.
--
-- Nur create / create or replace und cron.schedule / cron.alter_job (keine Rückfrage des Servers).

create or replace function public.finalize_norm_check(p_run uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_finished timestamptz;
  v_all boolean;
  v_reported int;
  v_changed int;
  v_brake boolean;
  v_ok int := 0;
  v_ch int := 0;
  v_un int := 0;
  r record;
begin
  -- 0011: 'bund' = Claude-Lauf über alle Quellen; 'nacht' (unbenutzt) = nur Normen außerhalb von gii
  select finished_at, scope = 'bund' into v_finished, v_all from public.check_runs where id = p_run for update;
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
             and (v_all or n.source not like 'gii:%')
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

create or replace function public.norm_safety_net() returns int
language plpgsql security definer set search_path = ''
as $$
declare
  v_cards int := 0;
  v_n int;
  r record;
begin
  for r in
    select n.id from public.norms n
     where exists (select 1 from public.card_norms cn where cn.norm_id = n.id)
       and coalesce(n.unchecked_since, n.checked_at, n.fetched_at) < now() - interval '8 days'
     order by n.id
  loop
    update public.norms set stale = true where id = r.id and not stale;
    update public.cards c
       set status = 'hidden_law_change', auto_fix_note = 'Quelle seit 7 Tagen nicht prüfbar'
     where c.status = 'active'
       and c.auto_fix_note is distinct from 'Vom Admin ausgeblendet'
       and exists (select 1 from public.card_norms cn where cn.card_id = c.id and cn.norm_id = r.id);
    get diagnostics v_n = row_count;
    v_cards := v_cards + v_n;
  end loop;
  return v_cards;
end;
$$;

revoke execute on function public.finalize_norm_check(uuid) from public, anon, authenticated;
grant execute on function public.finalize_norm_check(uuid) to service_role;
revoke execute on function public.norm_safety_net() from public, anon, authenticated;
grant execute on function public.norm_safety_net() to service_role;

select cron.alter_job(jobid, active := false)
  from cron.job where jobname in ('norm-check-start', 'norm-check-finalize');

select cron.schedule('norm-safety-net', '30 1 * * *', $cmd$select public.norm_safety_net()$cmd$);
