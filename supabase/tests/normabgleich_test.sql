-- Tests für 0007_normabgleich (finalize_norm_check, apply_manual_check, take_over_norm).
-- Ausführen per execute_sql als Ganzes. Alles läuft in einer Transaktion und wird zurückgerollt.
-- Jede Abweichung bricht mit 'FAIL: …' ab. Erfolg = Ergebniszeile 'NORMABGLEICH OK (rolled back)'.
--
-- Die Notbremse rechnet mit den Normen, die in diesem Lauf eine Ergebniszeile haben. Damit einzelne
-- 'changed' in den Testläufen nicht die 10-%-Regel auslösen, meldet jeder normale Lauf zusätzlich
-- 30 Füllnormen (§ 9xx ZZTEST) als 'ok'. Echte Normen haben in den Testläufen keine Ergebniszeile
-- und werden 'unchecked' (kein Ergebnis), ohne dass Karten ausgeblendet werden.
begin;

do $$
declare
  note constant text := 'Quelle seit 7 Tagen nicht prüfbar';
  cat uuid; law uuid;
  run uuid;
  n1 uuid; n2 uuid; n4 uuid; n5 uuid; n6 uuid; n7a uuid; n7b uuid; n8 uuid; n9 uuid;
  c1 uuid; c2 uuid; c4 uuid; c5 uuid; c6 uuid; c7 uuid; c8a uuid; c8b uuid; c9 uuid; fc uuid;
  n10 uuid; n11 uuid; n12 uuid; c10 uuid; c11a uuid; c11b uuid;
  n13 uuid; n14 uuid; n15 uuid; n16 uuid; n17 uuid; c13 uuid; c14 uuid; c15 uuid; c16 uuid; c17 uuid;
  i int; n int; v text; b boolean; nid uuid;
  cr public.check_runs;
  nr public.norms;
begin
  -- -------------------------------------------------------------------------
  -- Testdaten
  -- -------------------------------------------------------------------------
  insert into public.categories(name, sort) values ('ZZ Test', 999) returning id into cat;
  insert into public.laws(category_id, short_name, full_name, sort)
    values (cat, 'ZZTEST', 'ZZ Testgesetz', 999) returning id into law;

  -- Normen mit je einer Karte. Hilfsfunktion als temporäre Funktion (fällt mit dem Rollback weg).
  create function pg_temp.mk(p_law uuid, p_ref text, p_card_status text) returns uuid
  language plpgsql as $f$
  declare v_norm uuid; v_card uuid;
  begin
    insert into public.norms(law_id, ref, source, source_url, text, text_hash)
      values (p_law, p_ref, 'gii:zztest', 'https://example.invalid/zz', 'Text ' || p_ref, 'hash ' || p_ref)
      returning id into v_norm;
    if p_card_status is not null then
      insert into public.cards(law_id, kind, front, back, norm_ref, status)
        values (p_law, 'wissen', 'f', 'b', p_ref, p_card_status) returning id into v_card;
      insert into public.card_norms(card_id, norm_id) values (v_card, v_norm);
    end if;
    return v_norm;
  end $f$;
  create function pg_temp.card_of(p_norm uuid) returns uuid
  language sql as $f$ select card_id from public.card_norms where norm_id = p_norm order by card_id limit 1 $f$;
  create function pg_temp.card_status(p_card uuid) returns text
  language sql as $f$ select status from public.cards where id = p_card $f$;
  create function pg_temp.fill(p_run uuid) returns void
  language sql as $f$
    insert into public.norm_check_results(run_id, norm_id, status)
    select p_run, n.id, 'ok' from public.norms n join public.laws l on l.id = n.law_id
     where l.short_name = 'ZZTEST' and n.ref like '§ 9__ ZZTEST'
  $f$;
  create function pg_temp.res(p_run uuid, p_norm uuid, p_status text, p_hash text default null, p_error text default null)
  returns void language sql as $f$
    insert into public.norm_check_results(run_id, norm_id, status, new_text, new_hash, error)
    values (p_run, p_norm, p_status, case when p_hash is not null then 'Text ' || p_hash end, p_hash, p_error)
  $f$;

  -- 30 Füllnormen, alle an einer gemeinsamen Karte
  insert into public.cards(law_id, kind, front, back, norm_ref) values (law, 'wissen', 'f', 'b', 'fill') returning id into fc;
  for i in 1..30 loop
    nid := pg_temp.mk(law, format('§ %s ZZTEST', 900 + i), null);
    insert into public.card_norms(card_id, norm_id) values (fc, nid);
  end loop;

  n1 := pg_temp.mk(law, '§ 1 ZZTEST', 'active');            c1 := pg_temp.card_of(n1);
  n2 := pg_temp.mk(law, '§ 2 ZZTEST', 'hidden_report');     c2 := pg_temp.card_of(n2);
  n4 := pg_temp.mk(law, '§ 4 ZZTEST', 'active');            c4 := pg_temp.card_of(n4);
  n5 := pg_temp.mk(law, '§ 5 ZZTEST', 'active');            c5 := pg_temp.card_of(n5);
  n6 := pg_temp.mk(law, '§ 6 ZZTEST', 'active');            c6 := pg_temp.card_of(n6);
  n9 := pg_temp.mk(law, '§ 9 ZZTEST', 'active');            c9 := pg_temp.card_of(n9);
  for i in 1..12 loop
    perform pg_temp.mk(law, format('§ 3%s ZZTEST', lpad(i::text, 2, '0')), 'active');
  end loop;

  -- -------------------------------------------------------------------------
  -- Fall 1, 2, 4: changed blendet aktive Karte aus; hidden_report bleibt; fehlende Zeile = unchecked
  -- -------------------------------------------------------------------------
  run := public.start_norm_check();
  perform pg_temp.fill(run);
  perform pg_temp.res(run, n1, 'changed', 'h1b');
  perform pg_temp.res(run, n2, 'changed', 'h2b');
  perform public.finalize_norm_check(run);

  select * into cr from public.check_runs where id = run;
  if cr.finished_at is null then raise exception 'FAIL 1: run not finished'; end if;
  if cr.failed then raise exception 'FAIL 1: run failed: %', cr.error; end if;
  if cr.changed <> 2 or cr.ok <> 30 then raise exception 'FAIL 1: counters ok=% changed=%', cr.ok, cr.changed; end if;
  select count(*) into n from public.norms x where exists (select 1 from public.card_norms cn where cn.norm_id = x.id);
  if cr.ok + cr.changed + cr.unchecked <> n then
    raise exception 'FAIL 1: counters sum % <> linked norms %', cr.ok + cr.changed + cr.unchecked, n;
  end if;

  if pg_temp.card_status(c1) <> 'hidden_law_change' then raise exception 'FAIL 1: card status %', pg_temp.card_status(c1); end if;
  select * into nr from public.norms where id = n1;
  if nr.pending_hash is distinct from 'h1b' or nr.pending_text is distinct from 'Text h1b' then
    raise exception 'FAIL 1: pending % / %', nr.pending_hash, nr.pending_text; end if;
  if nr.check_status <> 'changed' or nr.checked_at is null then raise exception 'FAIL 1: check_status %', nr.check_status; end if;
  if nr.text_hash <> 'hash § 1 ZZTEST' then raise exception 'FAIL 1: text_hash changed'; end if;

  if pg_temp.card_status(c2) <> 'hidden_report' then raise exception 'FAIL 2: hidden_report card became %', pg_temp.card_status(c2); end if;
  if (select pending_hash from public.norms where id = n2) is distinct from 'h2b' then raise exception 'FAIL 2: pending not set'; end if;

  select * into nr from public.norms where id = n4;
  if nr.check_status <> 'unchecked' or nr.check_error is distinct from 'kein Ergebnis' then
    raise exception 'FAIL 4: % / %', nr.check_status, nr.check_error; end if;
  if nr.unchecked_since is null then raise exception 'FAIL 4: unchecked_since not set'; end if;
  if pg_temp.card_status(c4) <> 'active' then raise exception 'FAIL 4: card hidden'; end if;
  if (select check_status from public.norms where ref = '§ 901 ZZTEST') <> 'ok' then raise exception 'FAIL 4: filler not ok'; end if;

  -- -------------------------------------------------------------------------
  -- Fall 3: Notbremse, 11 von 12 changed
  -- -------------------------------------------------------------------------
  run := public.start_norm_check();
  for i in 1..12 loop
    select id into nid from public.norms where ref = format('§ 3%s ZZTEST', lpad(i::text, 2, '0'));
    perform pg_temp.res(run, nid, case when i <= 11 then 'changed' else 'ok' end, case when i <= 11 then 'h3-' || i end);
  end loop;
  perform public.finalize_norm_check(run);

  select * into cr from public.check_runs where id = run;
  if not cr.failed then raise exception 'FAIL 3: run not failed'; end if;
  if cr.error not like 'Notbremse%' then raise exception 'FAIL 3: run error %', cr.error; end if;
  if cr.changed <> 0 then raise exception 'FAIL 3: changed counter %', cr.changed; end if;
  select count(*) into n from public.norms x join public.card_norms cn on cn.norm_id = x.id join public.cards c on c.id = cn.card_id
   where x.ref like '§ 3__ ZZTEST' and c.status <> 'active';
  if n <> 0 then raise exception 'FAIL 3: % cards hidden despite Notbremse', n; end if;
  select count(*) into n from public.norms
   where ref like '§ 3__ ZZTEST' and check_status = 'unchecked' and check_error = 'Notbremse' and pending_hash is null;
  if n <> 11 then raise exception 'FAIL 3: % norms unchecked/Notbremse, expected 11', n; end if;
  if (select check_status from public.norms where ref = '§ 312 ZZTEST') <> 'ok' then raise exception 'FAIL 3: ok norm not ok'; end if;
  -- Fall 1 bleibt unberührt
  if pg_temp.card_status(c1) <> 'hidden_law_change' then raise exception 'FAIL 3: card of case 1 changed'; end if;

  -- -------------------------------------------------------------------------
  -- Fall 5: seit 8 Tagen ungeprüft → stale, Karten mit Vermerk ausgeblendet; danach ok → wieder aktiv
  -- -------------------------------------------------------------------------
  update public.norms set unchecked_since = now() - interval '8 days', check_status = 'unchecked' where id = n5;
  run := public.start_norm_check();
  perform pg_temp.fill(run);
  perform pg_temp.res(run, n5, 'unchecked', null, 'Quelle nicht lesbar');
  perform public.finalize_norm_check(run);

  select * into nr from public.norms where id = n5;
  if not nr.stale then raise exception 'FAIL 5: norm not stale'; end if;
  if nr.check_error is distinct from 'Quelle nicht lesbar' then raise exception 'FAIL 5: check_error %', nr.check_error; end if;
  if nr.unchecked_since > now() - interval '8 days' then raise exception 'FAIL 5: unchecked_since overwritten'; end if;
  select status into v from public.cards where id = c5;
  if v <> 'hidden_law_change' then raise exception 'FAIL 5: card status %', v; end if;
  if (select auto_fix_note from public.cards where id = c5) is distinct from note then raise exception 'FAIL 5: note missing'; end if;
  -- frische Ungeprüfte blenden nichts aus
  if pg_temp.card_status(c4) <> 'active' then raise exception 'FAIL 5: fresh unchecked card hidden'; end if;

  run := public.start_norm_check();
  perform pg_temp.fill(run);
  perform pg_temp.res(run, n5, 'ok');
  perform public.finalize_norm_check(run);
  select * into nr from public.norms where id = n5;
  if nr.stale or nr.unchecked_since is not null or nr.check_status <> 'ok' or nr.check_error is not null then
    raise exception 'FAIL 5: after ok stale=% since=% status=% error=%', nr.stale, nr.unchecked_since, nr.check_status, nr.check_error; end if;
  if pg_temp.card_status(c5) <> 'active' then raise exception 'FAIL 5: card not reactivated'; end if;
  if (select auto_fix_note from public.cards where id = c5) is not null then raise exception 'FAIL 5: note not cleared'; end if;

  -- -------------------------------------------------------------------------
  -- Fall 6: abgebrochene Sitzung – Karte aktiv, Norm noch pending; neuer Lauf changed → wieder ausgeblendet
  -- -------------------------------------------------------------------------
  update public.norms set pending_text = 'Text h6b', pending_hash = 'h6b', check_status = 'changed' where id = n6;
  update public.cards set status = 'active' where id = c6;
  run := public.start_norm_check();
  perform pg_temp.fill(run);
  perform pg_temp.res(run, n6, 'changed', 'h6b');
  perform public.finalize_norm_check(run);
  if pg_temp.card_status(c6) <> 'hidden_law_change' then raise exception 'FAIL 6: card status %', pg_temp.card_status(c6); end if;
  if (select pending_hash from public.norms where id = n6) is distinct from 'h6b' then raise exception 'FAIL 6: pending lost'; end if;

  -- -------------------------------------------------------------------------
  -- Fall 7: Karte mit zwei Normen (A pending, B stale) – Übernahme von A aktiviert nicht
  -- -------------------------------------------------------------------------
  n7a := pg_temp.mk(law, '§ 7 ZZTEST', 'hidden_law_change'); c7 := pg_temp.card_of(n7a);
  n7b := pg_temp.mk(law, '§ 7b ZZTEST', null);
  insert into public.card_norms(card_id, norm_id) values (c7, n7b);
  update public.norms set pending_text = 'Text h7', pending_hash = 'h7' where id = n7a;
  update public.norms set stale = true where id = n7b;
  perform public.take_over_norm(n7a, array[c7]);
  select * into nr from public.norms where id = n7a;
  if nr.text <> 'Text h7' or nr.text_hash <> 'h7' or nr.pending_hash is not null or nr.pending_text is not null then
    raise exception 'FAIL 7: take over not applied (% / %)', nr.text_hash, nr.pending_hash; end if;
  if nr.fetched_at <> now() then raise exception 'FAIL 7: fetched_at not set'; end if;
  if pg_temp.card_status(c7) <> 'hidden_law_change' then raise exception 'FAIL 7: card activated despite stale norm'; end if;

  -- -------------------------------------------------------------------------
  -- Fall 8: take_over_norm wirft, wenn eine ausgeblendete Karte ohne Vermerk fehlt
  -- -------------------------------------------------------------------------
  n8 := pg_temp.mk(law, '§ 8 ZZTEST', 'hidden_law_change'); c8a := pg_temp.card_of(n8);
  insert into public.cards(law_id, kind, front, back, norm_ref, status)
    values (law, 'fall', 'f', 'b', '§ 8 ZZTEST', 'hidden_law_change') returning id into c8b;
  insert into public.card_norms(card_id, norm_id) values (c8b, n8);
  update public.norms set pending_text = 'Text h8', pending_hash = 'h8' where id = n8;
  b := false;
  begin
    perform public.take_over_norm(n8, array[c8a]);
  exception when others then
    if sqlerrm not like '%fehlt in p_activate%' then raise exception 'FAIL 8: unexpected error %', sqlerrm; end if;
    b := true;
  end;
  if not b then raise exception 'FAIL 8: take_over_norm did not raise'; end if;
  if (select pending_hash from public.norms where id = n8) is distinct from 'h8' then raise exception 'FAIL 8: norm changed despite error'; end if;
  if pg_temp.card_status(c8a) <> 'hidden_law_change' then raise exception 'FAIL 8: card changed despite error'; end if;
  -- mit beiden Karten gelingt es
  perform public.take_over_norm(n8, array[c8a, c8b]);
  if pg_temp.card_status(c8a) <> 'active' or pg_temp.card_status(c8b) <> 'active' then raise exception 'FAIL 8: cards not activated'; end if;

  -- -------------------------------------------------------------------------
  -- Fall 9: apply_manual_check mit gleichem Hash → ok
  -- -------------------------------------------------------------------------
  update public.norms set check_status = 'unchecked', check_error = 'Zeitüberschreitung',
         unchecked_since = now() - interval '4 days' where id = n9;
  v := public.apply_manual_check(n9, 'hash § 9 ZZTEST', 'Text § 9 ZZTEST');
  if v <> 'ok' then raise exception 'FAIL 9: returned %', v; end if;
  select * into nr from public.norms where id = n9;
  if nr.check_status <> 'ok' or nr.unchecked_since is not null or nr.check_error is not null or nr.pending_hash is not null then
    raise exception 'FAIL 9: status=% since=% error=%', nr.check_status, nr.unchecked_since, nr.check_error; end if;
  -- anderer Hash → changed, Karte ausgeblendet
  v := public.apply_manual_check(n9, 'h9b', 'Text h9b');
  if v <> 'changed' then raise exception 'FAIL 9: returned % for other hash', v; end if;
  if (select pending_hash from public.norms where id = n9) is distinct from 'h9b' then raise exception 'FAIL 9: pending not set'; end if;
  if pg_temp.card_status(c9) <> 'hidden_law_change' then raise exception 'FAIL 9: card not hidden'; end if;

  -- =========================================================================
  -- Grenzfälle (Task 3)
  -- =========================================================================

  -- -------------------------------------------------------------------------
  -- (a) Zweite Änderung vor der Übernahme überschreibt pending_*; verglichen wird weiter gegen text_hash
  -- -------------------------------------------------------------------------
  n10 := pg_temp.mk(law, '§ 10 ZZTEST', 'active'); c10 := pg_temp.card_of(n10);
  run := public.start_norm_check();
  perform pg_temp.fill(run);
  perform pg_temp.res(run, n10, 'changed', 'h10b');
  perform public.finalize_norm_check(run);
  if (select pending_hash from public.norms where id = n10) is distinct from 'h10b' then raise exception 'FAIL a: first pending not set'; end if;
  run := public.start_norm_check();
  perform pg_temp.fill(run);
  perform pg_temp.res(run, n10, 'changed', 'h10c');
  perform public.finalize_norm_check(run);
  select * into nr from public.norms where id = n10;
  if nr.pending_hash is distinct from 'h10c' or nr.pending_text is distinct from 'Text h10c' then
    raise exception 'FAIL a: pending % / % after second change', nr.pending_hash, nr.pending_text; end if;
  if nr.text_hash <> 'hash § 10 ZZTEST' or nr.text <> 'Text § 10 ZZTEST' then raise exception 'FAIL a: text changed before take over'; end if;
  if nr.check_status <> 'changed' then raise exception 'FAIL a: check_status %', nr.check_status; end if;
  if pg_temp.card_status(c10) <> 'hidden_law_change' then raise exception 'FAIL a: card status %', pg_temp.card_status(c10); end if;
  -- Übernahme nimmt den zweiten Stand
  perform public.take_over_norm(n10, array[c10]);
  select * into nr from public.norms where id = n10;
  if nr.text_hash <> 'h10c' or nr.text <> 'Text h10c' then raise exception 'FAIL a: take over used %', nr.text_hash; end if;
  if pg_temp.card_status(c10) <> 'active' then raise exception 'FAIL a: card not activated after take over'; end if;

  -- -------------------------------------------------------------------------
  -- (b) take_over_norm mit gemeldeter Karte (hidden_report) in p_activate → active
  -- -------------------------------------------------------------------------
  n11 := pg_temp.mk(law, '§ 11 ZZTEST', 'hidden_law_change'); c11a := pg_temp.card_of(n11);
  insert into public.cards(law_id, kind, front, back, norm_ref, status)
    values (law, 'fall', 'f', 'b', '§ 11 ZZTEST', 'hidden_report') returning id into c11b;
  insert into public.card_norms(card_id, norm_id) values (c11b, n11);
  update public.norms set pending_text = 'Text h11', pending_hash = 'h11' where id = n11;
  -- ohne die gemeldete Karte: Fehler
  b := false;
  begin
    perform public.take_over_norm(n11, array[c11a]);
  exception when others then
    if sqlerrm not like '%fehlt in p_activate%' then raise exception 'FAIL b: unexpected error %', sqlerrm; end if;
    b := true;
  end;
  if not b then raise exception 'FAIL b: missing hidden_report card not detected'; end if;
  perform public.take_over_norm(n11, array[c11a, c11b]);
  if pg_temp.card_status(c11a) <> 'active' then raise exception 'FAIL b: law-change card %', pg_temp.card_status(c11a); end if;
  if pg_temp.card_status(c11b) <> 'active' then raise exception 'FAIL b: reported card %', pg_temp.card_status(c11b); end if;

  -- -------------------------------------------------------------------------
  -- (c) Norm ohne verknüpfte Karte wird ignoriert, auch in den Zählern
  -- -------------------------------------------------------------------------
  n12 := pg_temp.mk(law, '§ 12 ZZTEST', null);
  run := public.start_norm_check();
  perform pg_temp.fill(run);
  perform pg_temp.res(run, n12, 'changed', 'h12b');
  perform public.finalize_norm_check(run);
  select * into cr from public.check_runs where id = run;
  if cr.failed then raise exception 'FAIL c: run failed: %', cr.error; end if;
  if cr.changed <> 0 or cr.ok <> 30 then raise exception 'FAIL c: counters ok=% changed=%', cr.ok, cr.changed; end if;
  select count(*) into n from public.norms x where exists (select 1 from public.card_norms cn where cn.norm_id = x.id);
  if cr.ok + cr.changed + cr.unchecked <> n then
    raise exception 'FAIL c: counters sum % <> linked norms %', cr.ok + cr.changed + cr.unchecked, n; end if;
  select * into nr from public.norms where id = n12;
  if nr.check_status is not null or nr.checked_at is not null or nr.pending_hash is not null or nr.unchecked_since is not null then
    raise exception 'FAIL c: unlinked norm touched (status=% pending=%)', nr.check_status, nr.pending_hash; end if;

  -- -------------------------------------------------------------------------
  -- (d) Notbremse über die 10-%-Regel: 3 von 20 changed → greift; 2 von 20 → greift nicht
  -- -------------------------------------------------------------------------
  for i in 1..20 loop
    perform pg_temp.mk(law, format('§ 5%s ZZTEST', lpad(i::text, 2, '0')), 'active');
  end loop;
  run := public.start_norm_check();
  for i in 1..20 loop
    select id into nid from public.norms where ref = format('§ 5%s ZZTEST', lpad(i::text, 2, '0'));
    perform pg_temp.res(run, nid, case when i <= 3 then 'changed' else 'ok' end, case when i <= 3 then 'h5-' || i end);
  end loop;
  perform public.finalize_norm_check(run);
  select * into cr from public.check_runs where id = run;
  if not cr.failed or cr.error not like 'Notbremse%' then raise exception 'FAIL d: 3 of 20 did not trigger (failed=%, error=%)', cr.failed, cr.error; end if;
  if cr.changed <> 0 or cr.ok <> 17 then raise exception 'FAIL d: counters ok=% changed=%', cr.ok, cr.changed; end if;
  select count(*) into n from public.norms x join public.card_norms cn on cn.norm_id = x.id join public.cards c on c.id = cn.card_id
   where x.ref like '§ 5__ ZZTEST' and c.status <> 'active';
  if n <> 0 then raise exception 'FAIL d: % cards hidden despite Notbremse', n; end if;
  select count(*) into n from public.norms
   where ref like '§ 5__ ZZTEST' and check_status = 'unchecked' and check_error = 'Notbremse' and pending_hash is null;
  if n <> 3 then raise exception 'FAIL d: % norms Notbremse, expected 3', n; end if;

  run := public.start_norm_check();
  for i in 1..20 loop
    select id into nid from public.norms where ref = format('§ 5%s ZZTEST', lpad(i::text, 2, '0'));
    perform pg_temp.res(run, nid, case when i <= 2 then 'changed' else 'ok' end, case when i <= 2 then 'h5-' || i end);
  end loop;
  perform public.finalize_norm_check(run);
  select * into cr from public.check_runs where id = run;
  if cr.failed then raise exception 'FAIL d: 2 of 20 triggered Notbremse: %', cr.error; end if;
  if cr.changed <> 2 or cr.ok <> 18 then raise exception 'FAIL d: counters ok=% changed=%', cr.ok, cr.changed; end if;
  select count(*) into n from public.norms x join public.card_norms cn on cn.norm_id = x.id join public.cards c on c.id = cn.card_id
   where x.ref in ('§ 501 ZZTEST', '§ 502 ZZTEST') and c.status = 'hidden_law_change';
  if n <> 2 then raise exception 'FAIL d: % of 2 changed cards hidden', n; end if;
  select count(*) into n from public.norms x join public.card_norms cn on cn.norm_id = x.id join public.cards c on c.id = cn.card_id
   where x.ref like '§ 5__ ZZTEST' and x.ref not in ('§ 501 ZZTEST', '§ 502 ZZTEST') and c.status <> 'active';
  if n <> 0 then raise exception 'FAIL d: % unchanged cards hidden', n; end if;
  -- die vorige Notbremse-Norm ist wieder ok
  if (select check_status from public.norms where ref = '§ 503 ZZTEST') <> 'ok' then raise exception 'FAIL d: § 503 not ok'; end if;

  -- =========================================================================
  -- Fix-Runde 1 (0007a)
  -- =========================================================================

  -- -------------------------------------------------------------------------
  -- I1: Quelle kehrt bei offener Änderung zum alten Text zurück → zweite Änderung, pending_* = text/text_hash
  -- -------------------------------------------------------------------------
  n13 := pg_temp.mk(law, '§ 13 ZZTEST', 'active'); c13 := pg_temp.card_of(n13);
  run := public.start_norm_check();
  perform pg_temp.fill(run);
  perform pg_temp.res(run, n13, 'changed', 'h13b');
  perform public.finalize_norm_check(run);
  run := public.start_norm_check();
  perform pg_temp.fill(run);
  perform pg_temp.res(run, n13, 'ok');
  perform public.finalize_norm_check(run);
  select * into nr from public.norms where id = n13;
  if nr.check_status <> 'changed' then raise exception 'FAIL I1: revert gave check_status %', nr.check_status; end if;
  if nr.pending_hash is distinct from nr.text_hash or nr.pending_text is distinct from nr.text then
    raise exception 'FAIL I1: pending % not reset to text_hash %', nr.pending_hash, nr.text_hash; end if;
  if pg_temp.card_status(c13) <> 'hidden_law_change' then raise exception 'FAIL I1: card %', pg_temp.card_status(c13); end if;
  select * into cr from public.check_runs where id = run;
  if cr.changed <> 1 or cr.ok <> 30 then raise exception 'FAIL I1: counters ok=% changed=%', cr.ok, cr.changed; end if;
  -- Übernahme ändert den Text nicht und gibt die Karte frei
  perform public.take_over_norm(n13, array[c13]);
  select * into nr from public.norms where id = n13;
  if nr.text_hash <> 'hash § 13 ZZTEST' or nr.pending_hash is not null then raise exception 'FAIL I1: take over changed text'; end if;
  if pg_temp.card_status(c13) <> 'active' then raise exception 'FAIL I1: card not active after take over'; end if;
  -- dasselbe über apply_manual_check
  n14 := pg_temp.mk(law, '§ 14 ZZTEST', 'hidden_law_change'); c14 := pg_temp.card_of(n14);
  update public.norms set pending_text = 'Text h14b', pending_hash = 'h14b', check_status = 'changed' where id = n14;
  v := public.apply_manual_check(n14, 'hash § 14 ZZTEST', 'Text § 14 ZZTEST');
  if v <> 'changed' then raise exception 'FAIL I1: apply_manual_check revert returned %', v; end if;
  select * into nr from public.norms where id = n14;
  if nr.check_status <> 'changed' or nr.pending_hash is distinct from 'hash § 14 ZZTEST' or nr.pending_text is distinct from 'Text § 14 ZZTEST' then
    raise exception 'FAIL I1: apply_manual_check status=% pending=%', nr.check_status, nr.pending_hash; end if;
  if pg_temp.card_status(c14) <> 'hidden_law_change' then raise exception 'FAIL I1: apply_manual_check card %', pg_temp.card_status(c14); end if;

  -- -------------------------------------------------------------------------
  -- I2: Fall 7 fortgesetzt – nach take_over_norm(A) wird B ok → Karte aktiv
  -- -------------------------------------------------------------------------
  if pg_temp.card_status(c7) <> 'hidden_law_change' then raise exception 'FAIL I2: precondition card %', pg_temp.card_status(c7); end if;
  run := public.start_norm_check();
  perform pg_temp.fill(run);
  perform pg_temp.res(run, n7b, 'ok');
  perform public.finalize_norm_check(run);
  if (select stale from public.norms where id = n7b) then raise exception 'FAIL I2: B still stale'; end if;
  if pg_temp.card_status(c7) <> 'active' then raise exception 'FAIL I2: card not released (%)', pg_temp.card_status(c7); end if;
  if (select auto_fix_note from public.cards where id = c7) is not null then raise exception 'FAIL I2: note left'; end if;
  -- Karten mit eigenem Vermerk der Claude-Sitzung bleiben ausgeblendet
  update public.cards set status = 'hidden_law_change', auto_fix_note = 'konnte nicht automatisch korrigiert werden' where id = c7;
  run := public.start_norm_check();
  perform pg_temp.fill(run);
  perform pg_temp.res(run, n7b, 'ok');
  perform pg_temp.res(run, n7a, 'ok');
  perform public.finalize_norm_check(run);
  if pg_temp.card_status(c7) <> 'hidden_law_change' then raise exception 'FAIL I2: card with Claude note released'; end if;

  -- -------------------------------------------------------------------------
  -- M1: 7-Tage-Regel gilt auch im Notbremse-Lauf (für Normen, die nicht durch die Notbremse ungeprüft sind)
  -- -------------------------------------------------------------------------
  for i in 1..12 loop
    perform pg_temp.mk(law, format('§ 6%s ZZTEST', lpad(i::text, 2, '0')), 'active');
  end loop;
  n15 := pg_temp.mk(law, '§ 15 ZZTEST', 'active'); c15 := pg_temp.card_of(n15);
  update public.norms set unchecked_since = now() - interval '8 days', check_status = 'unchecked' where id = n15;
  run := public.start_norm_check();
  for i in 1..12 loop
    select id into nid from public.norms where ref = format('§ 6%s ZZTEST', lpad(i::text, 2, '0'));
    perform pg_temp.res(run, nid, case when i <= 11 then 'changed' else 'ok' end, case when i <= 11 then 'h6-' || i end);
  end loop;
  perform pg_temp.res(run, n15, 'unchecked', null, 'Quelle nicht lesbar');
  perform public.finalize_norm_check(run);
  select * into cr from public.check_runs where id = run;
  if not cr.failed then raise exception 'FAIL M1: brake did not fire'; end if;
  select count(*) into n from public.norms x join public.card_norms cn on cn.norm_id = x.id join public.cards c on c.id = cn.card_id
   where x.ref like '§ 6__ ZZTEST' and c.status <> 'active';
  if n <> 0 then raise exception 'FAIL M1: % brake cards hidden', n; end if;
  if not (select stale from public.norms where id = n15) then raise exception 'FAIL M1: 8-day norm not stale'; end if;
  if pg_temp.card_status(c15) <> 'hidden_law_change' then raise exception 'FAIL M1: 8-day card %', pg_temp.card_status(c15); end if;
  if (select auto_fix_note from public.cards where id = c15) is distinct from note then raise exception 'FAIL M1: note missing'; end if;

  -- -------------------------------------------------------------------------
  -- M4a: apply_manual_check mit gleichem Hash auf einer stale-Norm gibt die Karten frei
  -- -------------------------------------------------------------------------
  n16 := pg_temp.mk(law, '§ 16 ZZTEST', 'hidden_law_change'); c16 := pg_temp.card_of(n16);
  update public.norms set stale = true, check_status = 'unchecked', unchecked_since = now() - interval '9 days' where id = n16;
  update public.cards set auto_fix_note = note where id = c16;
  v := public.apply_manual_check(n16, 'hash § 16 ZZTEST', 'Text § 16 ZZTEST');
  if v <> 'ok' then raise exception 'FAIL M4a: returned %', v; end if;
  select * into nr from public.norms where id = n16;
  if nr.stale or nr.unchecked_since is not null then raise exception 'FAIL M4a: stale=% since=%', nr.stale, nr.unchecked_since; end if;
  if pg_temp.card_status(c16) <> 'active' then raise exception 'FAIL M4a: card %', pg_temp.card_status(c16); end if;
  if (select auto_fix_note from public.cards where id = c16) is not null then raise exception 'FAIL M4a: note left'; end if;

  -- -------------------------------------------------------------------------
  -- M4b: changed auf einer stale-Norm – stale weg, pending gesetzt, 7-Tage-Vermerk entfernt, Karte bleibt aus
  -- -------------------------------------------------------------------------
  n17 := pg_temp.mk(law, '§ 17 ZZTEST', 'hidden_law_change'); c17 := pg_temp.card_of(n17);
  update public.norms set stale = true, check_status = 'unchecked', unchecked_since = now() - interval '9 days' where id = n17;
  update public.cards set auto_fix_note = note where id = c17;
  run := public.start_norm_check();
  perform pg_temp.fill(run);
  perform pg_temp.res(run, n17, 'changed', 'h17b');
  perform public.finalize_norm_check(run);
  select * into nr from public.norms where id = n17;
  if nr.stale or nr.unchecked_since is not null or nr.check_status <> 'changed' or nr.pending_hash is distinct from 'h17b' then
    raise exception 'FAIL M4b: stale=% since=% status=% pending=%', nr.stale, nr.unchecked_since, nr.check_status, nr.pending_hash; end if;
  if pg_temp.card_status(c17) <> 'hidden_law_change' then raise exception 'FAIL M4b: card %', pg_temp.card_status(c17); end if;
  if (select auto_fix_note from public.cards where id = c17) is not null then raise exception 'FAIL M4b: 7-day note not removed'; end if;

  -- -------------------------------------------------------------------------
  -- Abschluss: ein Lauf lässt sich nicht zweimal abschließen
  -- -------------------------------------------------------------------------
  b := false;
  begin
    perform public.finalize_norm_check(run);
  exception when others then b := true;
  end;
  if not b then raise exception 'FAIL: finalize twice did not raise'; end if;
end $$;

select 'NORMABGLEICH OK (rolled back)' as result;
rollback;
