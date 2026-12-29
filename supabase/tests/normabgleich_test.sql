-- Tests für 0007_normabgleich, 0007a, 0007b, 0010, 0011 und 0012 (finalize_norm_check, apply_manual_check,
-- take_over_norm, start_federal_check, norm_safety_net, finalize_norm_retry) sowie 0008 (run_norm_check).
-- Ausführen per execute_sql als Ganzes. Alles läuft in einer Transaktion und wird zurückgerollt.
-- Jede Abweichung bricht mit 'FAIL: …' ab. Erfolg = Ergebniszeile 'NORMABGLEICH OK (rolled back)'.
--
-- Die Notbremse rechnet mit den Normen, die in diesem Lauf eine Ergebniszeile haben. Damit einzelne
-- 'changed' in den Testläufen nicht die 10-%-Regel auslösen, meldet jeder normale Lauf zusätzlich
-- 30 Füllnormen (§ 9xx ZZTEST) als 'ok'. Echte Normen haben in den Testläufen keine Ergebniszeile
-- und werden 'unchecked' (kein Ergebnis), ohne dass Karten ausgeblendet werden.
--
-- 0007b: Die Testnormen des Gesetzes ZZTEST haben eine Quelle außerhalb von gesetze-im-internet.de
-- (Bereich 'nacht'). Die Bundesnormen (source 'gii:*') liegen im Gesetz ZZBUND mit eigenen 30 Füllnormen
-- (§ 9xx ZZBUND). 0011: Der Bereich 'bund' ist der wöchentliche Claude-Lauf und bewertet alle Quellen.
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
  lawb uuid; fb uuid; nb1 uuid; nb2 uuid; nb3 uuid; nb4 uuid; nb5 uuid; cb1 uuid; cb2 uuid; cb3 uuid; cb4 uuid; cb5 uuid;
  n18 uuid; n19 uuid; c18 uuid; c19 uuid;
  nw1 uuid; nw2 uuid; cw1 uuid; cw2 uuid; nb6 uuid; cb6 uuid; ns1 uuid; cs1 uuid; na1 uuid; ca1 uuid; ca2 uuid;
  i int; n int; v text; b boolean; nid uuid;
  qmax bigint; rid uuid;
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
  create function pg_temp.mk(p_law uuid, p_ref text, p_card_status text, p_source text default 'bayern:ZZTEST') returns uuid
  language plpgsql as $f$
  declare v_norm uuid; v_card uuid;
  begin
    insert into public.norms(law_id, ref, source, source_url, text, text_hash)
      values (p_law, p_ref, p_source, 'https://example.invalid/zz', 'Text ' || p_ref, 'hash ' || p_ref)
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
  select count(*) into n from public.norms x
   where exists (select 1 from public.card_norms cn where cn.norm_id = x.id) and x.source not like 'gii:%';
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
  select count(*) into n from public.norms x
   where exists (select 1 from public.card_norms cn where cn.norm_id = x.id) and x.source not like 'gii:%';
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

  -- =========================================================================
  -- 0007b: Prüfbereiche 'nacht' und 'bund'
  -- =========================================================================
  insert into public.laws(category_id, short_name, full_name, sort)
    values (cat, 'ZZBUND', 'ZZ Bundestestgesetz', 999) returning id into lawb;
  create function pg_temp.fill_bund(p_run uuid) returns void
  language sql as $f$
    insert into public.norm_check_results(run_id, norm_id, status)
    select p_run, n.id, 'ok' from public.norms n join public.laws l on l.id = n.law_id
     where l.short_name = 'ZZBUND' and n.ref like '§ 9__ ZZBUND'
  $f$;
  insert into public.cards(law_id, kind, front, back, norm_ref) values (lawb, 'wissen', 'f', 'b', 'fill') returning id into fb;
  for i in 1..30 loop
    nid := pg_temp.mk(lawb, format('§ %s ZZBUND', 900 + i), null, 'gii:zzbund');
    insert into public.card_norms(card_id, norm_id) values (fb, nid);
  end loop;

  -- -------------------------------------------------------------------------
  -- B-a: Nachtlauf lässt gii-Normen unberührt und zählt sie nicht (auch wenn Ergebniszeilen vorliegen)
  -- -------------------------------------------------------------------------
  nb1 := pg_temp.mk(lawb, '§ 1 ZZBUND', 'active', 'gii:zzbund'); cb1 := pg_temp.card_of(nb1);
  run := public.start_norm_check();
  if (select scope from public.check_runs where id = run) is distinct from 'nacht' then raise exception 'FAIL B-a: scope not nacht'; end if;
  perform pg_temp.fill(run);
  perform pg_temp.fill_bund(run);
  perform pg_temp.res(run, nb1, 'changed', 'hb1');
  perform public.finalize_norm_check(run);
  select * into cr from public.check_runs where id = run;
  if cr.failed or cr.ok <> 30 or cr.changed <> 0 then
    raise exception 'FAIL B-a: counters ok=% changed=% failed=%', cr.ok, cr.changed, cr.failed; end if;
  select count(*) into n from public.norms x
   where exists (select 1 from public.card_norms cn where cn.norm_id = x.id) and x.source not like 'gii:%';
  if cr.ok + cr.changed + cr.unchecked <> n then
    raise exception 'FAIL B-a: counters sum % <> linked non-federal norms %', cr.ok + cr.changed + cr.unchecked, n; end if;
  select * into nr from public.norms where id = nb1;
  if nr.check_status is not null or nr.checked_at is not null or nr.pending_hash is not null or nr.stale then
    raise exception 'FAIL B-a: federal norm touched (status=% pending=%)', nr.check_status, nr.pending_hash; end if;
  if pg_temp.card_status(cb1) <> 'active' then raise exception 'FAIL B-a: federal card %', pg_temp.card_status(cb1); end if;
  if (select check_status from public.norms where ref = '§ 901 ZZBUND') is not null then raise exception 'FAIL B-a: federal filler touched'; end if;

  -- -------------------------------------------------------------------------
  -- B-b (0011): Der Claude-Lauf (Bereich 'bund') bewertet alle Quellen, auch bayern/eu/kba.
  -- Für Normen außerhalb von gesetze-im-internet.de gelten dieselben Regeln: changed, Wegfall, 7-Tage-Regel.
  -- -------------------------------------------------------------------------
  nw1 := pg_temp.mk(law, '§ 81 ZZTEST', 'active'); cw1 := pg_temp.card_of(nw1);
  nw2 := pg_temp.mk(law, '§ 82 ZZTEST', 'active'); cw2 := pg_temp.card_of(nw2);
  update public.norms set check_status = 'unchecked', unchecked_since = now() - interval '8 days',
         checked_at = now() - interval '1 day' where id = nw2;
  run := public.start_federal_check();
  if (select scope from public.check_runs where id = run) is distinct from 'bund' then raise exception 'FAIL B-b: scope not bund'; end if;
  perform pg_temp.fill(run);
  perform pg_temp.fill_bund(run);
  perform pg_temp.res(run, nb1, 'changed', 'hb1');
  perform pg_temp.res(run, n4, 'changed', 'h4x');
  perform pg_temp.res(run, nw1, 'changed', null, 'Artikel im Dokument nicht gefunden');
  perform pg_temp.res(run, nw2, 'unchecked', null, 'Quelle nicht lesbar');
  perform public.finalize_norm_check(run);
  select * into cr from public.check_runs where id = run;
  if cr.failed or cr.ok <> 60 or cr.changed <> 3 then
    raise exception 'FAIL B-b: counters ok=% changed=% failed=% (%)', cr.ok, cr.changed, cr.failed, cr.error; end if;
  select count(*) into n from public.norms x
   where exists (select 1 from public.card_norms cn where cn.norm_id = x.id);
  if cr.ok + cr.changed + cr.unchecked <> n then
    raise exception 'FAIL B-b: counters sum % <> all linked norms %', cr.ok + cr.changed + cr.unchecked, n; end if;
  select * into nr from public.norms where id = nb1;
  if nr.check_status <> 'changed' or nr.pending_hash is distinct from 'hb1' then
    raise exception 'FAIL B-b: federal norm status=% pending=%', nr.check_status, nr.pending_hash; end if;
  if pg_temp.card_status(cb1) <> 'hidden_law_change' then raise exception 'FAIL B-b: federal card %', pg_temp.card_status(cb1); end if;
  select * into nr from public.norms where id = n4;
  if nr.check_status <> 'changed' or nr.pending_hash is distinct from 'h4x' then
    raise exception 'FAIL B-b: non-federal norm not evaluated (status=% pending=%)', nr.check_status, nr.pending_hash; end if;
  if pg_temp.card_status(c4) <> 'hidden_law_change' then raise exception 'FAIL B-b: non-federal card %', pg_temp.card_status(c4); end if;
  select * into nr from public.norms where id = nw1;
  if nr.pending_hash is distinct from 'weggefallen' or nr.pending_text is distinct from '' then
    raise exception 'FAIL B-b: non-federal missing norm pending=%', nr.pending_hash; end if;
  if pg_temp.card_status(cw1) <> 'hidden_law_change' then raise exception 'FAIL B-b: missing norm card %', pg_temp.card_status(cw1); end if;
  if not (select stale from public.norms where id = nw2) then raise exception 'FAIL B-b: 8-day non-federal norm not stale'; end if;
  if pg_temp.card_status(cw2) <> 'hidden_law_change' or (select auto_fix_note from public.cards where id = cw2) is distinct from note then
    raise exception 'FAIL B-b: 8-day non-federal card % / %', pg_temp.card_status(cw2), (select auto_fix_note from public.cards where id = cw2); end if;
  if (select check_status from public.norms where ref = '§ 901 ZZBUND') <> 'ok' then raise exception 'FAIL B-b: federal filler not ok'; end if;
  if (select check_status from public.norms where ref = '§ 901 ZZTEST') <> 'ok' then raise exception 'FAIL B-b: non-federal filler not ok'; end if;
  -- danach ok → Karte der 7-Tage-Regel wieder aktiv
  run := public.start_federal_check();
  perform pg_temp.fill(run);
  perform pg_temp.fill_bund(run);
  perform pg_temp.res(run, nw2, 'ok');
  perform public.finalize_norm_check(run);
  if pg_temp.card_status(cw2) <> 'active' or (select auto_fix_note from public.cards where id = cw2) is not null then
    raise exception 'FAIL B-b: 8-day non-federal card not released (%)', pg_temp.card_status(cw2); end if;

  -- -------------------------------------------------------------------------
  -- B-c (0011): Notbremse/10-%-Regel im Claude-Lauf über alle gemeldeten Normen
  -- 3 von 20 Bundesnormen changed → Notbremse; dieselben 3 mit 30 bayern-Füllnormen (3 von 50) → keine
  -- -------------------------------------------------------------------------
  for i in 1..20 loop
    perform pg_temp.mk(lawb, format('§ 5%s ZZBUND', lpad(i::text, 2, '0')), 'active', 'gii:zzbund');
  end loop;
  run := public.start_federal_check();
  for i in 1..20 loop
    select id into nid from public.norms where ref = format('§ 5%s ZZBUND', lpad(i::text, 2, '0'));
    perform pg_temp.res(run, nid, case when i <= 3 then 'changed' else 'ok' end, case when i <= 3 then 'hb5-' || i end);
  end loop;
  perform public.finalize_norm_check(run);
  select * into cr from public.check_runs where id = run;
  if not cr.failed or cr.error is distinct from 'Notbremse: 3 von 20 geprüften Normen geändert' then
    raise exception 'FAIL B-c: brake failed=% error=%', cr.failed, cr.error; end if;
  if cr.changed <> 0 or cr.ok <> 17 then raise exception 'FAIL B-c: counters ok=% changed=%', cr.ok, cr.changed; end if;
  select count(*) into n from public.norms x join public.card_norms cn on cn.norm_id = x.id join public.cards c on c.id = cn.card_id
   where x.ref like '§ 5__ ZZBUND' and c.status <> 'active';
  if n <> 0 then raise exception 'FAIL B-c: % cards hidden despite Notbremse', n; end if;
  select count(*) into n from public.norms
   where ref like '§ 5__ ZZBUND' and check_status = 'unchecked' and check_error = 'Notbremse' and pending_hash is null;
  if n <> 3 then raise exception 'FAIL B-c: % norms Notbremse, expected 3', n; end if;
  run := public.start_federal_check();
  perform pg_temp.fill(run);
  for i in 1..20 loop
    select id into nid from public.norms where ref = format('§ 5%s ZZBUND', lpad(i::text, 2, '0'));
    perform pg_temp.res(run, nid, case when i <= 3 then 'changed' else 'ok' end, case when i <= 3 then 'hb5-' || i end);
  end loop;
  perform public.finalize_norm_check(run);
  select * into cr from public.check_runs where id = run;
  if cr.failed then raise exception 'FAIL B-c: 3 of 50 (all sources) triggered Notbremse: %', cr.error; end if;
  if cr.changed <> 3 or cr.ok <> 47 then raise exception 'FAIL B-c: counters ok=% changed=%', cr.ok, cr.changed; end if;

  -- -------------------------------------------------------------------------
  -- B-d (0011): Der Nachtlauf hat kein Sicherheitsnetz mehr; norm_safety_net() (täglich per pg_cron)
  -- blendet die aktiven Karten jeder Norm aus, die länger als 8 Tage nicht geprüft wurde
  -- (coalesce(unchecked_since, checked_at, fetched_at)), alle Quellen; nach 7 Tagen und 23 Stunden nicht.
  -- Karten mit Vermerk 'Vom Admin ausgeblendet' bleiben unberührt.
  -- -------------------------------------------------------------------------
  nb2 := pg_temp.mk(lawb, '§ 2 ZZBUND', 'active', 'gii:zzbund'); cb2 := pg_temp.card_of(nb2);
  nb3 := pg_temp.mk(lawb, '§ 3 ZZBUND', 'active', 'gii:zzbund'); cb3 := pg_temp.card_of(nb3);
  nb4 := pg_temp.mk(lawb, '§ 4 ZZBUND', 'active', 'gii:zzbund'); cb4 := pg_temp.card_of(nb4);
  nb5 := pg_temp.mk(lawb, '§ 5 ZZBUND', 'active', 'gii:zzbund'); cb5 := pg_temp.card_of(nb5);
  nb6 := pg_temp.mk(lawb, '§ 6 ZZBUND', 'active', 'gii:zzbund'); cb6 := pg_temp.card_of(nb6);
  ns1 := pg_temp.mk(law, '§ 83 ZZTEST', 'active'); cs1 := pg_temp.card_of(ns1);
  na1 := pg_temp.mk(law, '§ 84 ZZTEST', 'hidden_law_change'); ca1 := pg_temp.card_of(na1);
  insert into public.cards(law_id, kind, front, back, norm_ref, status, auto_fix_note)
    values (law, 'fall', 'f', 'b', '§ 84 ZZTEST', 'active', 'Vom Admin ausgeblendet') returning id into ca2;
  insert into public.card_norms(card_id, norm_id) values (ca2, na1);
  update public.cards set auto_fix_note = 'Vom Admin ausgeblendet' where id = ca1;
  -- zuletzt vor 8 Tagen und 1 Minute geprüft (ok)
  update public.norms set check_status = 'ok', checked_at = now() - interval '8 days 1 minute' where id = nb2;
  -- nie geprüft, Norm vor 9 Tagen angelegt
  update public.norms set fetched_at = now() - interval '9 days' where id = nb3;
  -- seit 9 Tagen ungeprüft, zuletzt gestern versucht
  update public.norms set check_status = 'unchecked', unchecked_since = now() - interval '9 days',
         checked_at = now() - interval '1 day' where id = nb5;
  -- seit 2 Tagen ungeprüft (checked_at älter zählt nicht)
  update public.norms set check_status = 'unchecked', check_error = 'Zeitüberschreitung',
         unchecked_since = now() - interval '2 days', checked_at = now() - interval '9 days',
         fetched_at = now() - interval '9 days' where id = nb4;
  -- vor 7 Tagen und 23 Stunden geprüft: noch innerhalb der Frist
  update public.norms set check_status = 'ok', checked_at = now() - interval '7 days 23 hours' where id = nb6;
  -- bayern-Norm, vor 9 Tagen geprüft
  update public.norms set check_status = 'ok', checked_at = now() - interval '9 days' where id = ns1;
  -- Norm mit vom Admin ausgeblendeten Karten, vor 9 Tagen geprüft
  update public.norms set check_status = 'ok', checked_at = now() - interval '9 days' where id = na1;

  -- Nachtlauf (unbenutzt): blendet keine überfällige Bundesnorm mehr aus
  run := public.start_norm_check();
  perform pg_temp.fill(run);
  perform public.finalize_norm_check(run);
  if pg_temp.card_status(cb2) <> 'active' or (select stale from public.norms where id = nb2) then
    raise exception 'FAIL B-d: night run still applies the federal safety net'; end if;
  -- Der Nachtlauf hat alle Nicht-Bundesnormen geprüft; Frist für ns1/na1 wieder herstellen
  update public.norms set check_status = 'ok', checked_at = now() - interval '9 days', unchecked_since = null
   where id in (ns1, na1);

  n := public.norm_safety_net();
  if n < 4 then raise exception 'FAIL B-d: norm_safety_net returned %', n; end if;
  foreach nid in array array[cb2, cb3, cb5, cs1] loop
    if pg_temp.card_status(nid) <> 'hidden_law_change' then raise exception 'FAIL B-d: card % is %', nid, pg_temp.card_status(nid); end if;
    if (select auto_fix_note from public.cards where id = nid) is distinct from note then raise exception 'FAIL B-d: note missing on %', nid; end if;
  end loop;
  select count(*) into n from public.norms where id in (nb2, nb3, nb5, ns1) and stale;
  if n <> 4 then raise exception 'FAIL B-d: % of 4 norms stale', n; end if;
  select * into nr from public.norms where id = nb2;
  if nr.check_status <> 'ok' or nr.checked_at <> now() - interval '8 days 1 minute' then
    raise exception 'FAIL B-d: status/checked_at changed (%/%)', nr.check_status, nr.checked_at; end if;
  select * into nr from public.norms where id = nb4;
  if nr.stale or nr.check_status <> 'unchecked' or nr.check_error is distinct from 'Zeitüberschreitung'
     or nr.unchecked_since <> now() - interval '2 days' or nr.checked_at <> now() - interval '9 days' then
    raise exception 'FAIL B-e: 2-day norm touched (stale=% status=% since=%)', nr.stale, nr.check_status, nr.unchecked_since; end if;
  if pg_temp.card_status(cb4) <> 'active' then raise exception 'FAIL B-e: 2-day card %', pg_temp.card_status(cb4); end if;
  if pg_temp.card_status(cb6) <> 'active' or (select stale from public.norms where id = nb6) then
    raise exception 'FAIL B-e: 7-day-23-hour card hidden (8-day limit)'; end if;
  if pg_temp.card_status(fb) <> 'active' then raise exception 'FAIL B-e: fresh federal filler card hidden'; end if;
  if pg_temp.card_status(ca1) <> 'hidden_law_change' or pg_temp.card_status(ca2) <> 'active' then
    raise exception 'FAIL B-e: admin-noted cards touched (% / %)', pg_temp.card_status(ca1), pg_temp.card_status(ca2); end if;
  if exists (select 1 from public.cards where id in (ca1, ca2) and auto_fix_note is distinct from 'Vom Admin ausgeblendet') then
    raise exception 'FAIL B-e: admin note overwritten'; end if;
  -- zweiter Aufruf blendet nichts Neues aus
  if public.norm_safety_net() <> 0 then raise exception 'FAIL B-e: second safety net call hid cards'; end if;

  -- -------------------------------------------------------------------------
  -- B-f: danach Claude-Lauf ok → Karten wieder aktiv (alle Quellen); Admin-Karten bleiben, wie sie sind
  -- -------------------------------------------------------------------------
  run := public.start_federal_check();
  perform pg_temp.fill(run);
  perform pg_temp.fill_bund(run);
  perform pg_temp.res(run, nb2, 'ok');
  perform pg_temp.res(run, nb3, 'ok');
  perform pg_temp.res(run, nb5, 'ok');
  perform pg_temp.res(run, ns1, 'ok');
  perform pg_temp.res(run, na1, 'ok');
  perform public.finalize_norm_check(run);
  select * into cr from public.check_runs where id = run;
  if cr.failed then raise exception 'FAIL B-f: run failed: %', cr.error; end if;
  foreach nid in array array[cb2, cb3, cb5, cs1] loop
    if pg_temp.card_status(nid) <> 'active' then raise exception 'FAIL B-f: card % is %', nid, pg_temp.card_status(nid); end if;
    if (select auto_fix_note from public.cards where id = nid) is not null then raise exception 'FAIL B-f: note left on %', nid; end if;
  end loop;
  select count(*) into n from public.norms where id in (nb2, nb3, nb5, ns1) and not stale and check_status = 'ok' and unchecked_since is null;
  if n <> 4 then raise exception 'FAIL B-f: % of 4 norms ok', n; end if;
  if pg_temp.card_status(ca1) <> 'hidden_law_change' then raise exception 'FAIL B-f: admin-hidden card released'; end if;

  -- =========================================================================
  -- 0012: Nachabruf ungeprüfter Normen im selben Claude-Lauf (finalize_norm_retry)
  -- =========================================================================
  declare
    r1 uuid; r2 uuid; r3 uuid; r4 uuid; r5 uuid; r6 uuid; r7 uuid; r8 uuid;
    before public.check_runs;
    idq uuid[] := '{}';
  begin
    r1 := pg_temp.mk(lawb, '§ 61 ZZBUND', 'active', 'gii:zzbund');
    r2 := pg_temp.mk(lawb, '§ 62 ZZBUND', 'active', 'gii:zzbund');
    r3 := pg_temp.mk(lawb, '§ 63 ZZBUND', 'active', 'gii:zzbund');
    r4 := pg_temp.mk(lawb, '§ 64 ZZBUND', 'active', 'gii:zzbund');
    r5 := pg_temp.mk(lawb, '§ 65 ZZBUND', 'active', 'gii:zzbund');
    r6 := pg_temp.mk(lawb, '§ 66 ZZBUND', 'active', 'gii:zzbund');
    r7 := pg_temp.mk(lawb, '§ 67 ZZBUND', 'active', 'gii:zzbund');
    r8 := pg_temp.mk(law, '§ 68 ZZTEST', 'active');
    update public.norms set check_status = 'unchecked', unchecked_since = now() - interval '8 days',
           checked_at = now() - interval '7 days' where id = r8;
    run := public.start_federal_check();
    -- Nachabruf vor dem Abschluss: verweigert
    b := false;
    begin
      perform public.finalize_norm_retry(run);
    exception when others then
      if sqlerrm not like '%noch nicht abgeschlossen%' then raise exception 'FAIL N0: unexpected error %', sqlerrm; end if;
      b := true;
    end;
    if not b then raise exception 'FAIL N0: retry on open run did not raise'; end if;
    perform pg_temp.fill(run);
    perform pg_temp.fill_bund(run);
    perform pg_temp.res(run, r1, 'unchecked', null, 'UND_ERR_CONNECT_TIMEOUT');
    perform pg_temp.res(run, r2, 'unchecked', null, 'UND_ERR_CONNECT_TIMEOUT');
    perform pg_temp.res(run, r3, 'unchecked', null, 'UND_ERR_CONNECT_TIMEOUT');
    perform pg_temp.res(run, r4, 'unchecked', null, 'UND_ERR_CONNECT_TIMEOUT');
    -- r5: keine Ergebniszeile ('kein Ergebnis'); r6: wird unten zur Notbremse-Norm; r7: ok
    perform pg_temp.res(run, r6, 'unchecked', null, 'UND_ERR_CONNECT_TIMEOUT');
    perform pg_temp.res(run, r7, 'ok');
    perform pg_temp.res(run, r8, 'unchecked', null, 'UND_ERR_CONNECT_TIMEOUT');
    perform public.finalize_norm_check(run);
    if pg_temp.card_status(pg_temp.card_of(r8)) <> 'hidden_law_change' then raise exception 'FAIL N1: 8-day card not hidden by first pass'; end if;
    update public.norms set check_error = 'Notbremse' where id = r6;
    select * into before from public.check_runs where id = run;
    if before.failed then raise exception 'FAIL N1: first pass failed %', before.error; end if;

    -- Nachabruf: neue Ergebniszeilen derselben Normen im selben Lauf
    insert into public.norm_check_results(run_id, norm_id, status, new_text, new_hash, error) values
      (run, r1, 'ok', null, null, null),
      (run, r2, 'changed', 'Text hr2', 'hr2', null),
      (run, r3, 'changed', null, null, 'Norm im Dokument nicht gefunden'),
      (run, r4, 'unchecked', null, null, 'wieder UND_ERR_CONNECT_TIMEOUT'),
      (run, r6, 'ok', null, null, null),
      (run, r7, 'changed', 'Text hr7', 'hr7', null),
      (run, r8, 'ok', null, null, null)
    on conflict (run_id, norm_id) do update
      set status = excluded.status, new_text = excluded.new_text, new_hash = excluded.new_hash, error = excluded.error;
    perform public.finalize_norm_retry(run);

    select * into nr from public.norms where id = r1;
    if nr.check_status <> 'ok' or nr.unchecked_since is not null or nr.check_error is not null then
      raise exception 'FAIL N2: recovered ok norm status=% error=%', nr.check_status, nr.check_error; end if;
    if pg_temp.card_status(pg_temp.card_of(r1)) <> 'active' then raise exception 'FAIL N2: ok card %', pg_temp.card_status(pg_temp.card_of(r1)); end if;
    select * into nr from public.norms where id = r2;
    if nr.check_status <> 'changed' or nr.pending_hash is distinct from 'hr2' or nr.pending_text is distinct from 'Text hr2' then
      raise exception 'FAIL N2: recovered changed norm status=% pending=%', nr.check_status, nr.pending_hash; end if;
    if pg_temp.card_status(pg_temp.card_of(r2)) <> 'hidden_law_change' then raise exception 'FAIL N2: changed card not hidden'; end if;
    select * into nr from public.norms where id = r3;
    if nr.pending_hash is distinct from 'weggefallen' or nr.pending_text is distinct from '' or nr.check_error is distinct from 'Norm im Dokument nicht gefunden' then
      raise exception 'FAIL N2: missing norm pending=% error=%', nr.pending_hash, nr.check_error; end if;
    if pg_temp.card_status(pg_temp.card_of(r3)) <> 'hidden_law_change' then raise exception 'FAIL N2: missing norm card not hidden'; end if;
    select * into nr from public.norms where id = r4;
    if nr.check_status <> 'unchecked' or nr.check_error is distinct from 'wieder UND_ERR_CONNECT_TIMEOUT' then
      raise exception 'FAIL N2: still unchecked norm status=% error=%', nr.check_status, nr.check_error; end if;
    if pg_temp.card_status(pg_temp.card_of(r4)) <> 'active' then raise exception 'FAIL N2: fresh unchecked card hidden'; end if;
    if (select check_status from public.norms where id = r5) <> 'unchecked' then raise exception 'FAIL N2: unreported norm not unchecked'; end if;
    select * into nr from public.norms where id = r6;
    if nr.check_status <> 'unchecked' or nr.check_error is distinct from 'Notbremse' then
      raise exception 'FAIL N2: Notbremse norm touched by retry (status=% error=%)', nr.check_status, nr.check_error; end if;
    select * into nr from public.norms where id = r7;
    if nr.check_status <> 'ok' or nr.pending_hash is not null then raise exception 'FAIL N2: ok norm of first pass re-evaluated'; end if;
    if pg_temp.card_status(pg_temp.card_of(r7)) <> 'active' then raise exception 'FAIL N2: ok card of first pass hidden'; end if;
    select * into nr from public.norms where id = r8;
    if nr.stale or nr.check_status <> 'ok' then raise exception 'FAIL N2: 8-day norm not ok after retry'; end if;
    if pg_temp.card_status(pg_temp.card_of(r8)) <> 'active' or (select auto_fix_note from public.cards where id = pg_temp.card_of(r8)) is not null then
      raise exception 'FAIL N2: 8-day card not released by retry'; end if;
    -- Zähler fortgeschrieben: 2 ok (r1, r8), 2 geändert (r2, r3), 4 weniger ungeprüft; finished_at = Nachabruf
    select * into cr from public.check_runs where id = run;
    if cr.ok <> before.ok + 2 or cr.changed <> before.changed + 2 or cr.unchecked <> before.unchecked - 4
       or cr.failed or cr.error is not null or cr.finished_at <= before.finished_at then
      raise exception 'FAIL N3: counters ok=%/% changed=%/% unchecked=%/% failed=%', cr.ok, before.ok, cr.changed, before.changed,
        cr.unchecked, before.unchecked, cr.failed; end if;
    -- genau einmal
    b := false;
    begin
      perform public.finalize_norm_retry(run);
    exception when others then
      if sqlerrm not like '%genau einmal%' then raise exception 'FAIL N4: unexpected error %', sqlerrm; end if;
      b := true;
    end;
    if not b then raise exception 'FAIL N4: second retry did not raise'; end if;
    -- nur Bereich bund
    b := false;
    begin
      perform public.finalize_norm_retry((select id from public.check_runs where scope = 'nacht' and finished_at is not null limit 1));
    exception when others then
      if sqlerrm not like '%Bereich bund%' then raise exception 'FAIL N4: unexpected error %', sqlerrm; end if;
      b := true;
    end;
    if not b then raise exception 'FAIL N4: retry on night run did not raise'; end if;

    -- Notbremse im Nachabruf: 11 neue Änderungen → nichts ausgeblendet, unchecked/Notbremse, Lauf failed
    for i in 1..11 loop
      idq := idq || pg_temp.mk(lawb, format('§ 77%s ZZBUND', lpad(i::text, 2, '0')), 'active', 'gii:zzbund');
    end loop;
    run := public.start_federal_check();
    perform pg_temp.fill(run);
    perform pg_temp.fill_bund(run);
    for i in 1..11 loop
      perform pg_temp.res(run, idq[i], 'unchecked', null, 'UND_ERR_CONNECT_TIMEOUT');
    end loop;
    perform public.finalize_norm_check(run);
    for i in 1..11 loop
      update public.norm_check_results set status = 'changed', new_text = 'Text hq' || i, new_hash = 'hq' || i, error = null
       where run_id = run and norm_id = idq[i];
    end loop;
    perform public.finalize_norm_retry(run);
    select * into cr from public.check_runs where id = run;
    if not cr.failed or cr.error is distinct from 'Notbremse im Nachabruf: 11 weitere Normen geändert' then
      raise exception 'FAIL N5: brake failed=% error=%', cr.failed, cr.error; end if;
    select count(*) into n from public.norms
     where id = any(idq) and check_status = 'unchecked' and check_error = 'Notbremse' and pending_hash is null;
    if n <> 11 then raise exception 'FAIL N5: % of 11 norms Notbremse', n; end if;
    select count(*) into n from public.card_norms cn join public.cards c on c.id = cn.card_id
     where cn.norm_id = any(idq) and c.status <> 'active';
    if n <> 0 then raise exception 'FAIL N5: % cards hidden despite Notbremse', n; end if;
  end;

  -- -------------------------------------------------------------------------
  -- 0011: Zeitplan – Nachtläufe inaktiv (nicht gelöscht), Sicherheitsnetz täglich aktiv
  -- -------------------------------------------------------------------------
  if exists (select 1 from cron.job where jobname in ('norm-check-start', 'norm-check-finalize') and active) then
    raise exception 'FAIL 0011: night cron jobs still active'; end if;
  if (select count(*) from cron.job where jobname in ('norm-check-start', 'norm-check-finalize')) <> 2 then
    raise exception 'FAIL 0011: night cron jobs missing'; end if;
  if not exists (select 1 from cron.job where jobname = 'norm-safety-net' and active and schedule = '30 1 * * *'
                  and command = 'select public.norm_safety_net()') then
    raise exception 'FAIL 0011: safety net cron job missing or inactive'; end if;


  -- =========================================================================
  -- 0007b / R10: fehlende (aufgehobene) Norm = changed mit pending_hash 'weggefallen'
  -- =========================================================================
  n18 := pg_temp.mk(law, '§ 18 ZZTEST', 'active'); c18 := pg_temp.card_of(n18);
  n19 := pg_temp.mk(law, '§ 19 ZZTEST', 'active'); c19 := pg_temp.card_of(n19);
  run := public.start_norm_check();
  perform pg_temp.fill(run);
  perform pg_temp.res(run, n18, 'changed', null, 'Norm im Dokument nicht gefunden');
  perform pg_temp.res(run, n19, 'changed', null, null);
  perform public.finalize_norm_check(run);
  select * into cr from public.check_runs where id = run;
  if cr.failed or cr.changed <> 1 or cr.ok <> 30 then
    raise exception 'FAIL R10: counters ok=% changed=% failed=%', cr.ok, cr.changed, cr.failed; end if;
  select * into nr from public.norms where id = n18;
  if nr.check_status <> 'changed' or nr.pending_hash is distinct from 'weggefallen' or nr.pending_text is distinct from ''
     or nr.check_error is distinct from 'Norm im Dokument nicht gefunden' then
    raise exception 'FAIL R10: status=% pending=% text=% error=%', nr.check_status, nr.pending_hash, nr.pending_text, nr.check_error; end if;
  if nr.text_hash <> 'hash § 18 ZZTEST' then raise exception 'FAIL R10: text_hash changed'; end if;
  if pg_temp.card_status(c18) <> 'hidden_law_change' then raise exception 'FAIL R10: card %', pg_temp.card_status(c18); end if;
  -- ohne Fehlertext bleibt changed ohne Text ungeprüft
  select * into nr from public.norms where id = n19;
  if nr.check_status <> 'unchecked' or nr.check_error is distinct from 'changed ohne neuen Text' or nr.pending_hash is not null then
    raise exception 'FAIL R10: textless without error status=% error=%', nr.check_status, nr.check_error; end if;
  if pg_temp.card_status(c19) <> 'active' then raise exception 'FAIL R10: textless card %', pg_temp.card_status(c19); end if;

  -- Wiederholung: keine neue Änderung, Norm bleibt offen; zählt nicht für die Notbremse
  -- (1 changed von 2 Ergebniszeilen würde sonst die 10-%-Regel auslösen)
  run := public.start_norm_check();
  perform pg_temp.res(run, n18, 'changed', null, 'Norm im Dokument nicht gefunden');
  perform pg_temp.res(run, (select id from public.norms where ref = '§ 901 ZZTEST'), 'ok');
  perform public.finalize_norm_check(run);
  select * into cr from public.check_runs where id = run;
  if cr.failed then raise exception 'FAIL R10 repeat: Notbremse: %', cr.error; end if;
  if cr.changed <> 1 then raise exception 'FAIL R10 repeat: changed counter %', cr.changed; end if;
  select * into nr from public.norms where id = n18;
  if nr.check_status <> 'changed' or nr.pending_hash is distinct from 'weggefallen' or nr.pending_text is distinct from '' then
    raise exception 'FAIL R10 repeat: status=% pending=%', nr.check_status, nr.pending_hash; end if;
  if pg_temp.card_status(c18) <> 'hidden_law_change' then raise exception 'FAIL R10 repeat: card %', pg_temp.card_status(c18); end if;

  -- take_over_norm verweigert die weggefallene Norm
  b := false;
  begin
    perform public.take_over_norm(n18, array[c18]);
  exception when others then
    if sqlerrm not like '%weggefallen%' then raise exception 'FAIL R10 take over: unexpected error %', sqlerrm; end if;
    b := true;
  end;
  if not b then raise exception 'FAIL R10 take over: did not raise'; end if;
  select * into nr from public.norms where id = n18;
  if nr.pending_hash is distinct from 'weggefallen' or nr.text_hash <> 'hash § 18 ZZTEST' then
    raise exception 'FAIL R10 take over: norm changed (%/%)', nr.text_hash, nr.pending_hash; end if;
  if pg_temp.card_status(c18) <> 'hidden_law_change' then raise exception 'FAIL R10 take over: card %', pg_temp.card_status(c18); end if;

  -- =========================================================================
  -- 0010: Notbremse mit 7-Tage-Regel (R15), wiederholte offene Änderung zählt nicht (M3),
  -- Übernahme ohne Freischalten von Karten mit Vermerk oder offener Meldung (R16, M1)
  -- =========================================================================
  declare
    admin_note constant text := 'Vom Admin ausgeblendet';
    ids uuid[] := '{}';
    idb uuid[] := '{}';
    idr uuid[] := '{}';
    nnew uuid; nt uuid; nrel uuid; uid uuid := gen_random_uuid();
    ct1 uuid; ct2 uuid; ct3 uuid; ct4 uuid; crel uuid;
  begin
    -- -----------------------------------------------------------------------
    -- R15 (nacht): Notbremse; eine der gebremsten Normen ist seit 8 Tagen ungeprüft → stale, Karte mit
    -- 7-Tage-Vermerk aus. Die übrigen gebremsten Normen (frisch ungeprüft) blenden nichts aus.
    -- -----------------------------------------------------------------------
    for i in 1..12 loop
      ids := ids || pg_temp.mk(law, format('§ 71%s ZZTEST', lpad(i::text, 2, '0')), 'active');
    end loop;
    update public.norms set check_status = 'unchecked', check_error = 'Notbremse',
           unchecked_since = now() - interval '8 days' where id = ids[1];
    run := public.start_norm_check();
    perform pg_temp.fill(run);
    for i in 1..12 loop
      perform pg_temp.res(run, ids[i], case when i <= 11 then 'changed' else 'ok' end, case when i <= 11 then 'h71-' || i end);
    end loop;
    perform public.finalize_norm_check(run);
    select * into cr from public.check_runs where id = run;
    if not cr.failed then raise exception 'FAIL R15: brake did not fire'; end if;
    select * into nr from public.norms where id = ids[1];
    if not nr.stale or nr.check_error is distinct from 'Notbremse' or nr.pending_hash is not null then
      raise exception 'FAIL R15: 8-day braked norm stale=% error=% pending=%', nr.stale, nr.check_error, nr.pending_hash; end if;
    if pg_temp.card_status(pg_temp.card_of(ids[1])) <> 'hidden_law_change' then
      raise exception 'FAIL R15: 8-day braked card %', pg_temp.card_status(pg_temp.card_of(ids[1])); end if;
    if (select auto_fix_note from public.cards where id = pg_temp.card_of(ids[1])) is distinct from note then
      raise exception 'FAIL R15: 7-day note missing'; end if;
    for i in 2..11 loop
      if pg_temp.card_status(pg_temp.card_of(ids[i])) <> 'active' then raise exception 'FAIL R15: fresh braked card % hidden', i; end if;
      if (select stale from public.norms where id = ids[i]) then raise exception 'FAIL R15: fresh braked norm % stale', i; end if;
    end loop;

    -- -----------------------------------------------------------------------
    -- R15 (bund): dasselbe im Bundeslauf
    -- -----------------------------------------------------------------------
    for i in 1..12 loop
      idb := idb || pg_temp.mk(lawb, format('§ 71%s ZZBUND', lpad(i::text, 2, '0')), 'active', 'gii:zzbund');
    end loop;
    update public.norms set check_status = 'unchecked', check_error = 'Notbremse',
           unchecked_since = now() - interval '8 days', checked_at = now() - interval '1 day' where id = idb[1];
    run := public.start_federal_check();
    perform pg_temp.fill_bund(run);
    for i in 1..12 loop
      perform pg_temp.res(run, idb[i], case when i <= 11 then 'changed' else 'ok' end, case when i <= 11 then 'hb71-' || i end);
    end loop;
    perform public.finalize_norm_check(run);
    select * into cr from public.check_runs where id = run;
    if not cr.failed then raise exception 'FAIL R15 bund: brake did not fire'; end if;
    if not (select stale from public.norms where id = idb[1]) then raise exception 'FAIL R15 bund: 8-day braked norm not stale'; end if;
    if pg_temp.card_status(pg_temp.card_of(idb[1])) <> 'hidden_law_change' then
      raise exception 'FAIL R15 bund: 8-day braked card %', pg_temp.card_status(pg_temp.card_of(idb[1])); end if;
    if (select auto_fix_note from public.cards where id = pg_temp.card_of(idb[1])) is distinct from note then
      raise exception 'FAIL R15 bund: 7-day note missing'; end if;
    for i in 2..11 loop
      if pg_temp.card_status(pg_temp.card_of(idb[i])) <> 'active' then raise exception 'FAIL R15 bund: fresh braked card % hidden', i; end if;
    end loop;

    -- -----------------------------------------------------------------------
    -- M3: 11 schon offene Änderungen kommen mit demselben Hash wieder, dazu eine neue → keine Notbremse
    -- -----------------------------------------------------------------------
    for i in 1..11 loop
      idr := idr || pg_temp.mk(law, format('§ 72%s ZZTEST', lpad(i::text, 2, '0')), 'hidden_law_change');
      update public.norms set pending_hash = 'h72-' || i, pending_text = 'Text h72-' || i, check_status = 'changed'
       where id = idr[i];
    end loop;
    nnew := pg_temp.mk(law, '§ 7299 ZZTEST', 'active');
    run := public.start_norm_check();
    perform pg_temp.fill(run);
    for i in 1..11 loop
      perform pg_temp.res(run, idr[i], 'changed', 'h72-' || i);
    end loop;
    perform pg_temp.res(run, nnew, 'changed', 'h72-neu');
    perform public.finalize_norm_check(run);
    select * into cr from public.check_runs where id = run;
    if cr.failed then raise exception 'FAIL M3: repeated pending changes triggered %', cr.error; end if;
    if cr.changed <> 12 then raise exception 'FAIL M3: changed counter %', cr.changed; end if;
    if (select pending_hash from public.norms where id = nnew) is distinct from 'h72-neu' then raise exception 'FAIL M3: new change not pending'; end if;
    if pg_temp.card_status(pg_temp.card_of(nnew)) <> 'hidden_law_change' then raise exception 'FAIL M3: new change card not hidden'; end if;
    for i in 1..11 loop
      select * into nr from public.norms where id = idr[i];
      if nr.pending_hash is distinct from 'h72-' || i or nr.check_status <> 'changed' then
        raise exception 'FAIL M3: repeated norm % pending=% status=%', i, nr.pending_hash, nr.check_status; end if;
      if pg_temp.card_status(pg_temp.card_of(idr[i])) <> 'hidden_law_change' then raise exception 'FAIL M3: repeated card % shown', i; end if;
    end loop;
    -- ein neuer Hash für eine offene Änderung zählt weiterhin: 11 neue Hashes → Notbremse
    run := public.start_norm_check();
    perform pg_temp.fill(run);
    for i in 1..11 loop
      perform pg_temp.res(run, idr[i], 'changed', 'h72x-' || i);
    end loop;
    perform public.finalize_norm_check(run);
    select * into cr from public.check_runs where id = run;
    if not cr.failed then raise exception 'FAIL M3: 11 new hashes on pending norms did not brake'; end if;
    if (select pending_hash from public.norms where id = idr[1]) is distinct from 'h72-1' then raise exception 'FAIL M3: braked pending overwritten'; end if;

    -- -----------------------------------------------------------------------
    -- R16: Vom Admin ausgeblendete Karte wird beim ok nicht freigegeben (norm_release_cards)
    -- -----------------------------------------------------------------------
    nrel := pg_temp.mk(law, '§ 74 ZZTEST', 'hidden_law_change'); crel := pg_temp.card_of(nrel);
    update public.cards set auto_fix_note = admin_note where id = crel;
    run := public.start_norm_check();
    perform pg_temp.fill(run);
    perform pg_temp.res(run, nrel, 'ok');
    perform public.finalize_norm_check(run);
    if pg_temp.card_status(crel) <> 'hidden_law_change' then raise exception 'FAIL R16: admin-hidden card released'; end if;
    if (select auto_fix_note from public.cards where id = crel) is distinct from admin_note then raise exception 'FAIL R16: admin note removed'; end if;
    v := public.apply_manual_check(nrel, 'hash § 74 ZZTEST', 'Text § 74 ZZTEST');
    if pg_temp.card_status(crel) <> 'hidden_law_change' then raise exception 'FAIL R16: admin-hidden card released by manual check'; end if;

    -- -----------------------------------------------------------------------
    -- R16/M1: take_over_norm schaltet keine Karte mit Vermerk und keine mit offener Meldung frei
    -- -----------------------------------------------------------------------
    insert into auth.users(id, aud, role, email) values (uid, 'authenticated', 'authenticated', 'zz-0010@test.invalid');
    nt := pg_temp.mk(law, '§ 73 ZZTEST', 'hidden_law_change'); ct1 := pg_temp.card_of(nt);
    insert into public.cards(law_id, kind, front, back, norm_ref, status)
      values (law, 'fall', 'f2', 'b', '§ 73 ZZTEST', 'active') returning id into ct2;
    insert into public.cards(law_id, kind, front, back, norm_ref, status, auto_fix_note)
      values (law, 'fall', 'f3', 'b', '§ 73 ZZTEST', 'hidden_law_change', admin_note) returning id into ct3;
    insert into public.cards(law_id, kind, front, back, norm_ref, status, auto_fix_note)
      values (law, 'fall', 'f4', 'b', '§ 73 ZZTEST', 'hidden_law_change', 'konnte nicht automatisch korrigiert werden') returning id into ct4;
    insert into public.card_norms(card_id, norm_id) values (ct2, nt), (ct3, nt), (ct4, nt);
    insert into public.reports(card_id, user_id, text) values (ct2, uid, 'Fehler');
    if pg_temp.card_status(ct2) <> 'hidden_report' then raise exception 'FAIL M1: precondition report card %', pg_temp.card_status(ct2); end if;
    update public.norms set pending_text = 'Text h73', pending_hash = 'h73', check_status = 'changed' where id = nt;
    -- Karten mit Vermerk müssen nicht in p_activate stehen
    perform public.take_over_norm(nt, array[ct1, ct2, ct3, ct4]);
    if (select text_hash from public.norms where id = nt) <> 'h73' then raise exception 'FAIL M1: take over not applied'; end if;
    if pg_temp.card_status(ct1) <> 'active' then raise exception 'FAIL M1: plain card %', pg_temp.card_status(ct1); end if;
    if pg_temp.card_status(ct2) <> 'hidden_report' then raise exception 'FAIL M1: card with open report %', pg_temp.card_status(ct2); end if;
    if pg_temp.card_status(ct3) <> 'hidden_law_change' then raise exception 'FAIL R16: admin-hidden card %', pg_temp.card_status(ct3); end if;
    if (select auto_fix_note from public.cards where id = ct3) is distinct from admin_note then raise exception 'FAIL R16: admin note removed by take over'; end if;
    if pg_temp.card_status(ct4) <> 'hidden_law_change' then raise exception 'FAIL R16: noted card %', pg_temp.card_status(ct4); end if;
    -- ohne die Karten mit Vermerk gelingt die Übernahme ebenfalls (sie werden nicht verlangt)
    update public.norms set pending_text = 'Text h73b', pending_hash = 'h73b' where id = nt;
    update public.cards set status = 'hidden_law_change' where id = ct1;
    perform public.take_over_norm(nt, array[ct1, ct2]);
    if pg_temp.card_status(ct1) <> 'active' then raise exception 'FAIL R16: second take over card %', pg_temp.card_status(ct1); end if;
  end;

  -- -------------------------------------------------------------------------
  -- Abschluss: ein Lauf lässt sich nicht zweimal abschließen
  -- -------------------------------------------------------------------------
  b := false;
  begin
    perform public.finalize_norm_check(run);
  exception when others then b := true;
  end;
  if not b then raise exception 'FAIL: finalize twice did not raise'; end if;

  -- -------------------------------------------------------------------------
  -- 0008 / M2: run_norm_check stellt je Quelle außer gii:* genau eine Anfrage in die pg_net-Warteschlange.
  -- pg_net sendet erst nach dem Commit; mit dem Rollback geht nichts hinaus.
  -- -------------------------------------------------------------------------
  select coalesce(max(id), 0) into qmax from net.http_request_queue;
  rid := public.run_norm_check();
  if (select scope from public.check_runs where id = rid) is distinct from 'nacht' then raise exception 'FAIL M2: scope not nacht'; end if;
  select count(*) into n from net.http_request_queue where id > qmax;
  if n <> (select count(distinct x.source) from public.norms x
            where x.source not like 'gii:%' and exists (select 1 from public.card_norms cn where cn.norm_id = x.id)) then
    raise exception 'FAIL M2: % requests queued', n; end if;
  if n < 2 then raise exception 'FAIL M2: expected real and test sources, got % requests', n; end if;
  if exists (
    select x.source from public.norms x
     where x.source not like 'gii:%' and exists (select 1 from public.card_norms cn where cn.norm_id = x.id)
    except
    select convert_from(q.body, 'UTF8')::jsonb ->> 'source' from net.http_request_queue q where q.id > qmax
  ) then raise exception 'FAIL M2: a non-federal source was not queued'; end if;
  if (select count(distinct convert_from(q.body, 'UTF8')::jsonb ->> 'source') from net.http_request_queue q where q.id > qmax) <> n then
    raise exception 'FAIL M2: a source was queued twice'; end if;
  if exists (select 1 from net.http_request_queue q where q.id > qmax
              and convert_from(q.body, 'UTF8')::jsonb ->> 'source' like 'gii:%') then
    raise exception 'FAIL M2: gii source queued'; end if;
  if not exists (select 1 from public.norms x where x.source = 'gii:zzbund') then raise exception 'FAIL M2: precondition gii test norm'; end if;
  if exists (select 1 from net.http_request_queue q where q.id > qmax and not (
       q.method = 'POST'
       and q.url = 'https://ncxluhrsnjvjgcbgijzr.supabase.co/functions/v1/norm-check'
       and q.timeout_milliseconds = 150000
       and convert_from(q.body, 'UTF8')::jsonb ->> 'mode' = 'run'
       and convert_from(q.body, 'UTF8')::jsonb ->> 'run_id' = rid::text
       and coalesce(q.headers ->> 'x-cron-secret', '') <> '')) then
    raise exception 'FAIL M2: request with wrong method, url, timeout, mode, run_id or missing secret header'; end if;
end $$;

select 'NORMABGLEICH OK (rolled back)' as result;
rollback;
