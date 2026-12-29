-- 0012_nachabruf: Nachabruf ungeprüfter Normen im selben Wochenlauf.
--
-- Anlass: Beim ersten Wochenlauf blieben 45 Normen (BtMG, StPO, StVG; gesetze-im-internet.de ohne Verbindung,
-- keine Ersatzquelle) ungeprüft. Bei nur einem Lauf pro Woche würde ein zweiter Ausfall das 8-Tage-Netz auslösen.
-- Deshalb ruft die Claude-Sitzung am Ende desselben Laufs (frühestens 15 Minuten nach dem ersten Abruf) genau
-- einmal die Normen erneut ab, die dieser Lauf als ungeprüft bewertet hat.
--
-- norm_check_eval(run, retry): Einordnung der Ergebniszeilen eines Laufs, unverändert aus finalize_norm_check
--   (0007a/0007b/0010/0011): fehlende Zeile = 'kein Ergebnis', Wegfall = changed/'weggefallen', changed ohne Text
--   = ungeprüft, Rückkehr zum geltenden Text bei offener Änderung = changed, Wiederholung einer offenen Änderung
--   (repeated, M3) zählt nicht für die Notbremse. retry = false: alle Normen des Bereichs (bund = alle Quellen,
--   nacht = ohne gii). retry = true: nur die Normen, die genau dieser Lauf als ungeprüft gesetzt hat
--   (check_status 'unchecked' und checked_at = finished_at des Laufs), ohne die Notbremse-Normen (die prüft
--   Schritt 3 der Sitzung).
-- norm_check_apply(rows, brake): wendet die Einordnung an (norm_mark_ok / _changed / _unchecked wie bisher);
--   bei brake werden nicht wiederholte Änderungen 'unchecked'/'Notbremse' (R15: mit 7-Tage-Regel).
-- finalize_norm_check: unverändertes Verhalten, jetzt über die beiden Hilfsfunktionen und ohne temporäre Tabelle
--   (Review M4: kein löschendes Schlüsselwort mehr im Funktionsrumpf).
-- finalize_norm_retry(run): nur für den abgeschlossenen Claude-Lauf (bund). Wertet die per Nachabruf
--   überschriebenen Ergebniszeilen der ungeprüften Normen mit denselben Regeln aus. Notbremse über den ganzen Lauf:
--   (changed des Laufs + neue Änderungen) > 10 oder > 10 % von (ok + changed des Laufs + neu gemeldete Normen);
--   war der Lauf schon gebremst, bremst jede neue Änderung. Die Zähler des Laufs werden fortgeschrieben, damit
--   der Kasten „Letzte Prüfung“ den Endstand zeigt. Genau einmal: Danach hat keine Norm mehr checked_at =
--   finished_at, ein zweiter Aufruf bricht ab.
--
-- Nur create / create or replace (keine Rückfrage des Servers).

create or replace function public.norm_check_eval(p_run uuid, p_retry boolean)
returns table (norm_id uuid, reported boolean, repeated boolean, status text, new_text text, new_hash text, error text)
language sql stable set search_path = ''
as $$
  select y.norm_id, y.reported,
         coalesce(y.status = 'changed' and y.new_hash = y.pending_hash, false) as repeated,
         y.status, y.new_text, y.new_hash, y.error
    from (
      select x.norm_id, x.reported, x.pending_hash,
             case
               when not x.reported then 'unchecked'
               when x.gone then 'changed'
               when x.textless then 'unchecked'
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
            from public.check_runs cr
            join public.norms n on true
            left join public.norm_check_results res on res.norm_id = n.id and res.run_id = cr.id
           where cr.id = p_run
             and exists (select 1 from public.card_norms cn where cn.norm_id = n.id)
             and case when p_retry
                      then n.check_status = 'unchecked' and n.checked_at = cr.finished_at
                           and n.check_error is distinct from 'Notbremse'
                      else cr.scope = 'bund' or n.source not like 'gii:%'
                 end
        ) x
    ) y
$$;

create or replace function public.norm_check_apply(p_rows jsonb, p_brake boolean)
returns int[]
language plpgsql set search_path = ''
as $$
declare
  v_ok int := 0;
  v_ch int := 0;
  v_un int := 0;
  r record;
begin
  for r in
    select * from jsonb_to_recordset(coalesce(p_rows, '[]'::jsonb))
      as t(norm_id uuid, reported boolean, repeated boolean, status text, new_text text, new_hash text, error text)
     order by norm_id
  loop
    if p_brake and r.status = 'changed' and not r.repeated then
      -- R15: gebremste Normen fallen unter die 7-Tage-Regel; frisch gebremst blendet nichts aus
      perform public.norm_mark_unchecked(r.norm_id, 'Notbremse', true);
      v_un := v_un + 1;
    elsif r.status = 'ok' then
      perform public.norm_mark_ok(r.norm_id);
      v_ok := v_ok + 1;
    elsif r.status = 'changed' then
      perform public.norm_mark_changed(r.norm_id, r.new_text, r.new_hash, r.error);
      v_ch := v_ch + 1;
    else
      perform public.norm_mark_unchecked(r.norm_id, r.error, true);
      v_un := v_un + 1;
    end if;
  end loop;
  return array[v_ok, v_ch, v_un];
end;
$$;

create or replace function public.finalize_norm_check(p_run uuid) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_finished timestamptz;
  v_rows jsonb;
  v_reported int;
  v_changed int;
  v_brake boolean;
  v_n int[];
begin
  select finished_at into v_finished from public.check_runs where id = p_run for update;
  if not found then raise exception 'Lauf % unbekannt', p_run; end if;
  if v_finished is not null then raise exception 'Lauf % ist bereits abgeschlossen', p_run; end if;

  select coalesce(jsonb_agg(to_jsonb(e) order by e.norm_id), '[]'::jsonb) into v_rows
    from public.norm_check_eval(p_run, false) e;
  select count(*) filter (where (r ->> 'reported')::boolean),
         count(*) filter (where r ->> 'status' = 'changed' and not (r ->> 'repeated')::boolean)
    into v_reported, v_changed
    from jsonb_array_elements(v_rows) r;
  v_brake := v_changed > 10 or v_changed * 10 > v_reported;

  v_n := public.norm_check_apply(v_rows, v_brake);

  update public.check_runs
     set finished_at = now(), ok = v_n[1], changed = v_n[2], unchecked = v_n[3],
         failed = v_brake,
         error = case when v_brake
                      then format('Notbremse: %s von %s geprüften Normen geändert', v_changed, v_reported)
                 end
   where id = p_run;
end;
$$;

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

  update public.check_runs
     set ok = coalesce(ok, 0) + v_n[1],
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

revoke execute on function public.norm_check_eval(uuid, boolean) from public, anon, authenticated, service_role;
revoke execute on function public.norm_check_apply(jsonb, boolean) from public, anon, authenticated, service_role;
revoke execute on function public.finalize_norm_check(uuid) from public, anon, authenticated;
grant execute on function public.finalize_norm_check(uuid) to service_role;
revoke execute on function public.finalize_norm_retry(uuid) from public, anon, authenticated;
grant execute on function public.finalize_norm_retry(uuid) to service_role;
