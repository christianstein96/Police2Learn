-- 0012a_nachabruf_einmal: Review des Live-Tests zu 0012.
--
-- finalize_norm_retry erkannte „schon nachgeholt“ nur daran, dass checked_at der Normen nach dem Nachabruf vom
-- finished_at des Laufs abweicht. Läuft der Nachabruf in derselben Transaktion wie der Abschluss (Test), sind
-- beide now() gleich, und ein zweiter Aufruf würde erneut auswerten. Jetzt setzt der Nachabruf finished_at auf
-- clock_timestamp(): Der Kasten „Letzte Prüfung“ zeigt damit den Zeitpunkt des Endstands, und keine Norm hat
-- danach checked_at = finished_at, ein zweiter Aufruf bricht sicher ab.
--
-- Nur create or replace mit unveränderter Signatur.

create or replace function public.finalize_norm_retry(p_run uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  cr public.check_runs;
  v_rows jsonb;
  v_elig int;
  v_reported int;
  v_changed int;
  v_brake boolean;
  v_n int[];
begin
  select * into cr from public.check_runs where id = p_run for update;
  if not found then raise exception 'Lauf % unbekannt', p_run; end if;
  if cr.scope <> 'bund' then raise exception 'Nachabruf nur für den Claude-Lauf (Bereich bund), nicht für Lauf %', p_run; end if;
  if cr.finished_at is null then raise exception 'Lauf % ist noch nicht abgeschlossen: zuerst finalize_norm_check', p_run; end if;

  select coalesce(jsonb_agg(to_jsonb(e) order by e.norm_id), '[]'::jsonb) into v_rows
    from public.norm_check_eval(p_run, true) e;
  select count(*),
         count(*) filter (where r ->> 'status' <> 'unchecked'),
         count(*) filter (where r ->> 'status' = 'changed' and not (r ->> 'repeated')::boolean)
    into v_elig, v_reported, v_changed
    from jsonb_array_elements(v_rows) r;
  if v_elig = 0 then
    raise exception 'Nachabruf: Lauf % hat keine ungeprüften Normen (mehr); der Nachabruf läuft genau einmal', p_run;
  end if;
  v_brake := v_changed > 0 and (
    cr.failed
    or coalesce(cr.changed, 0) + v_changed > 10
    or (coalesce(cr.changed, 0) + v_changed) * 10 > coalesce(cr.ok, 0) + coalesce(cr.changed, 0) + v_reported);

  v_n := public.norm_check_apply(v_rows, v_brake);

  -- Genau einmal: finished_at rückt auf den Nachabruf (clock_timestamp() liegt nach dem now(), das
  -- norm_mark_* als checked_at setzen). Danach hat keine Norm mehr checked_at = finished_at.
  update public.check_runs
     set finished_at = clock_timestamp(),
         ok = coalesce(ok, 0) + v_n[1],
         changed = coalesce(changed, 0) + v_n[2],
         unchecked = coalesce(unchecked, 0) - v_elig + v_n[3],
         failed = failed or v_brake,
         error = case when v_brake
                      then concat_ws('; ', error, format('Notbremse im Nachabruf: %s weitere Normen geändert', v_changed))
                      else error
                 end
   where id = p_run;
end;
$$;
