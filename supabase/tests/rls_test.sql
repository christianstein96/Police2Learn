-- RLS-Prüfung. Läuft als ein einziger DO-Block (execute_sql kann kein
-- explizites BEGIN/ROLLBACK über mehrere Aufrufe). Alle Prüfungen laufen
-- innerhalb des Blocks; am Ende wird bewusst die Sentinel-Ausnahme
-- 'RLS OK (rolled back)' geworfen, die die gesamte Arbeit zurückrollt.
-- Erfolg = genau diese Fehlermeldung. Jede andere Meldung 'FAIL: ...' = Fehler.
do $$
declare
  adm uuid := '00000000-0000-0000-0000-0000000000a1';
  ua  uuid := '00000000-0000-0000-0000-0000000000a2';
  ub  uuid := '00000000-0000-0000-0000-0000000000a3';
  cat uuid := '00000000-0000-0000-0000-0000000000c1';
  law uuid := '00000000-0000-0000-0000-0000000000d1';
  c1  uuid := '00000000-0000-0000-0000-0000000000e1'; -- active
  c2  uuid := '00000000-0000-0000-0000-0000000000e2'; -- hidden_law_change
  c3  uuid := '00000000-0000-0000-0000-0000000000e3'; -- active, wird gemeldet
  nrm uuid := '00000000-0000-0000-0000-0000000000f1';
  crun uuid := '00000000-0000-0000-0000-0000000000b1';
  n int;
  v text;
  ts timestamptz;
  ts2 timestamptz;
  b boolean;
  t text;
begin
  -- Setup als Besitzer
  insert into auth.users(id, aud, role, email) values
    (adm,'authenticated','authenticated','adm@test.invalid'),
    (ua,'authenticated','authenticated','a@test.invalid'),
    (ub,'authenticated','authenticated','b@test.invalid');
  insert into public.profiles(id, display_name, role) values
    (adm,'Admin','admin'),(ua,'A','learner'),(ub,'B','learner');
  insert into public.categories(id,name,sort) values (cat,'ZZ Test',999);
  insert into public.laws(id,category_id,short_name,full_name,sort) values (law,cat,'ZZTEST','ZZ Testgesetz',999);
  insert into public.cards(id,law_id,kind,front,back,explanation,norm_ref,status,updated_at) values
    (c1,law,'wissen','f','b','e','n','active','2000-01-01'),
    (c2,law,'wissen','f','b','e','n','hidden_law_change','2000-01-01'),
    (c3,law,'fall','f','b','e','n','active','2000-01-01');
  insert into public.norms(id,law_id,ref,source,source_url,text,text_hash) values
    (nrm,law,'§ 1 ZZTEST','gii:zztest','https://example.invalid/zz','Normtext','hash');
  insert into public.card_norms(card_id,norm_id) values (c1,nrm);
  -- 0007: Normabgleich
  insert into public.check_runs(id) values (crun);
  insert into public.norm_check_results(run_id,norm_id,status) values (crun,nrm,'ok');
  insert into public.claude_runs(summary) values ('zz test');
  insert into public.invites(label) values ('x');
  insert into public.password_resets(user_id) values (ua);

  -- updated_at-Trigger greift auch bei Statusänderung
  update public.cards set status='hidden_law_change' where id=c2;
  select updated_at into ts from public.cards where id=c2;
  if ts <= '2000-01-01' then raise exception 'FAIL: cards.updated_at not bumped on status change'; end if;
  update public.cards set updated_at='2000-01-01' where id=c3;

  -- Learner B legt Fortschritt an
  perform set_config('request.jwt.claims', json_build_object('sub',ub,'role','authenticated')::text, true);
  set local role authenticated;
  perform public.sync_reviews(jsonb_build_array(jsonb_build_object(
    'client_id','10000000-0000-0000-0000-000000000001','card_id',c1,'known',true,
    'reviewed_at',now(),'box',3,'due_on',(current_date+4))));
  -- 0013: B speichert die eigene Darstellung
  insert into public.user_settings(user_id,palette,mode) values (ub,'bordeaux','dunkel');
  reset role;

  -- Learner A
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  set local role authenticated;

  select count(*) into n from public.cards where law_id=law;
  if n <> 2 then raise exception 'FAIL: learner sees % cards of test law, expected 2', n; end if;
  if exists (select 1 from public.cards where id=c2) then raise exception 'FAIL: learner sees hidden card'; end if;

  begin
    insert into public.cards(law_id,kind,front,back,explanation,norm_ref) values (law,'wissen','x','x','x','x');
    raise exception 'FAIL: learner could insert card';
  exception when insufficient_privilege then null; end;
  update public.cards set front='hacked' where id=c1;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: learner could update card'; end if;

  -- norms / card_norms: nur Admin
  select count(*) into n from public.norms;
  if n <> 0 then raise exception 'FAIL: learner reads norms'; end if;
  select count(*) into n from public.card_norms;
  if n <> 0 then raise exception 'FAIL: learner reads card_norms'; end if;
  begin
    insert into public.norms(law_id,ref,source,source_url,text,text_hash) values (law,'§ 2 ZZTEST','gii:zztest','u','t','h');
    raise exception 'FAIL: learner could insert norm';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.card_norms(card_id,norm_id) values (c3,nrm);
    raise exception 'FAIL: learner could insert card_norms';
  exception when insufficient_privilege then null; end;

  -- 0007: check_runs / norm_check_results / claude_runs nur Admin; Funktionen nur service_role
  foreach t in array array['check_runs','norm_check_results','claude_runs'] loop
    execute format('select count(*) from public.%I', t) into n;
    if n <> 0 then raise exception 'FAIL: learner reads %', t; end if;
  end loop;
  begin
    insert into public.check_runs default values;
    raise exception 'FAIL: learner could insert check_runs';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.claude_runs(summary) values ('x');
    raise exception 'FAIL: learner could insert claude_runs';
  exception when insufficient_privilege then null; end;
  begin
    perform public.start_norm_check();
    raise exception 'FAIL: learner can execute start_norm_check';
  exception when insufficient_privilege then null; end;
  begin
    perform public.take_over_norm(nrm, array[]::uuid[]);
    raise exception 'FAIL: learner can execute take_over_norm';
  exception when insufficient_privilege then null; end;
  begin
    perform public.start_federal_check();
    raise exception 'FAIL: learner can execute start_federal_check';
  exception when insufficient_privilege then null; end;
  begin
    perform public.run_norm_check();
    raise exception 'FAIL: learner can execute run_norm_check';
  exception when insufficient_privilege then null; end;
  begin
    perform public.norm_safety_net();
    raise exception 'FAIL: learner can execute norm_safety_net';
  exception when insufficient_privilege then null; end;
  -- 0007: Spalte cards.auto_fix_note ist für Learner lesbar; die aktive Karte c1 hat keinen Vermerk
  select auto_fix_note into v from public.cards where id=c1;
  if v is not null then raise exception 'FAIL: auto_fix_note set on active card'; end if;

  -- sync_reviews: doppelte client_id
  perform public.sync_reviews(jsonb_build_array(jsonb_build_object(
    'client_id','20000000-0000-0000-0000-000000000001','card_id',c1,'known',true,
    'reviewed_at',now(),'box',2,'due_on',(current_date+2))));
  perform public.sync_reviews(jsonb_build_array(jsonb_build_object(
    'client_id','20000000-0000-0000-0000-000000000001','card_id',c1,'known',true,
    'reviewed_at',now(),'box',2,'due_on',(current_date+2))));
  select count(*) into n from public.review_log where client_id='20000000-0000-0000-0000-000000000001';
  if n <> 1 then raise exception 'FAIL: duplicate client_id gave % review_log rows', n; end if;

  -- älteres Review überschreibt neueres Progress nicht (auch im selben Batch, umgekehrte Reihenfolge)
  perform public.sync_reviews(jsonb_build_array(jsonb_build_object(
    'client_id','20000000-0000-0000-0000-000000000002','card_id',c1,'known',false,
    'reviewed_at',now() - interval '1 day','box',1,'due_on',(current_date+1))));
  select count(*) into n from public.progress where card_id=c1 and box=2;
  if n <> 1 then raise exception 'FAIL: older review overwrote newer progress'; end if;
  perform public.sync_reviews(jsonb_build_array(
    jsonb_build_object('client_id','20000000-0000-0000-0000-000000000003','card_id',c3,'known',true,
      'reviewed_at',now(),'box',4,'due_on',(current_date+8)),
    jsonb_build_object('client_id','20000000-0000-0000-0000-000000000004','card_id',c3,'known',false,
      'reviewed_at',now() - interval '2 hours','box',1,'due_on',(current_date+1))));
  select count(*) into n from public.progress where card_id=c3 and box=4;
  if n <> 1 then raise exception 'FAIL: same-batch older review overwrote newer progress'; end if;

  -- fremder Fortschritt unsichtbar
  select count(*) into n from public.progress where user_id=ub;
  if n <> 0 then raise exception 'FAIL: A reads B progress'; end if;
  select count(*) into n from public.review_log where user_id=ub;
  if n <> 0 then raise exception 'FAIL: A reads B review_log'; end if;
  -- fremde user_id in sync_reviews nicht möglich: Zeilen gehören auth.uid()
  select count(*) into n from public.progress where user_id<>ua;
  if n <> 0 then raise exception 'FAIL: progress of others visible'; end if;

  -- my_review_days
  select count(*) into n from public.my_review_days();
  if n < 1 then raise exception 'FAIL: my_review_days empty'; end if;

  -- invites, password_resets, profiles
  select count(*) into n from public.invites;
  if n <> 0 then raise exception 'FAIL: learner reads invites'; end if;
  select count(*) into n from public.password_resets;
  if n <> 0 then raise exception 'FAIL: learner reads password_resets'; end if;
  select count(*) into n from public.profiles;
  if n <> 1 then raise exception 'FAIL: learner sees % profiles', n; end if;
  begin
    update public.profiles set role='admin' where id=ua;
    raise exception 'FAIL: learner could set own role';
  exception when insufficient_privilege then null; end;
  update public.profiles set display_name='A2' where id=ua;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL: learner cannot update own display_name'; end if;
  update public.profiles set display_name='hacked' where id=ub;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: learner updated foreign profile'; end if;

  -- 0013: user_settings nur eigene Zeile
  select count(*) into n from public.user_settings;
  if n <> 0 then raise exception 'FAIL: learner A sees % foreign user_settings', n; end if;
  insert into public.user_settings(user_id,palette,mode) values (ua,'gruen','hell');
  update public.user_settings set palette='anthrazit', mode='system', updated_at=now() where user_id=ua;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL: learner cannot update own user_settings'; end if;
  select palette into v from public.user_settings where user_id=ua;
  if v <> 'anthrazit' then raise exception 'FAIL: own user_settings not stored (%)', v; end if;
  select count(*) into n from public.user_settings;
  if n <> 1 then raise exception 'FAIL: learner sees % user_settings rows, expected 1', n; end if;
  update public.user_settings set palette='blau' where user_id=ub;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FAIL: learner updated foreign user_settings'; end if;
  begin
    insert into public.user_settings(user_id,palette,mode) values (adm,'blau','hell');
    raise exception 'FAIL: learner inserted user_settings for someone else';
  exception when insufficient_privilege then null; end;
  begin
    update public.user_settings set palette='pink' where user_id=ua;
    raise exception 'FAIL: invalid palette accepted';
  exception when check_violation then null; end;
  -- 0014: updated_at setzt die Datenbank (nicht das Gerät); Compare-and-set über set_user_settings
  update public.user_settings set updated_at='2000-01-01' where user_id=ua;
  select updated_at into ts from public.user_settings where user_id=ua;
  if ts <= '2000-01-01' then raise exception 'FAIL: client-chosen updated_at kept (%)', ts; end if;
  select s.applied, s.updated_at into b, ts2 from public.set_user_settings('gruen','hell',ts) s;
  if not b or ts2 <= ts then raise exception 'FAIL: set_user_settings with current base not applied'; end if;
  select s.applied, s.palette into b, v from public.set_user_settings('bordeaux','dunkel',ts) s;
  if b or v <> 'gruen' then raise exception 'FAIL: stale base overwrote newer choice (applied %, palette %)', b, v; end if;
  select palette into v from public.user_settings where user_id=ua;
  if v <> 'gruen' then raise exception 'FAIL: stale set_user_settings changed the row (%)', v; end if;
  select s.applied into b from public.set_user_settings('anthrazit','system',null) s;
  if not b then raise exception 'FAIL: set_user_settings without base not applied'; end if;
  begin
    perform public.set_user_settings('pink','hell',null);
    raise exception 'FAIL: set_user_settings accepted invalid palette';
  exception when check_violation then null; end;

  -- Meldung blendet Karte aus
  insert into public.reports(card_id,user_id,text) values (c3,ua,'Fehler');
  if exists (select 1 from public.cards where id=c3) then raise exception 'FAIL: reported card still visible'; end if;
  select count(*) into n from public.reports;
  if n <> 0 then raise exception 'FAIL: learner reads reports'; end if;
  begin
    insert into public.reports(card_id,user_id,text) values (c1,ub,'fremd');
    raise exception 'FAIL: report with foreign user_id';
  exception when insufficient_privilege then null; end;
  -- 0005: Learner setzen keine Bearbeitungsfelder
  begin
    insert into public.reports(card_id,user_id,text,status) values (c1,ua,'x','fixed');
    raise exception 'FAIL: learner could insert report with status fixed';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.reports(card_id,user_id,text,seen_by_admin) values (c1,ua,'x',true);
    raise exception 'FAIL: learner could insert report with seen_by_admin';
  exception when insufficient_privilege then null; end;
  begin
    insert into public.reports(card_id,user_id,text,resolution) values (c1,ua,'x','erledigt');
    raise exception 'FAIL: learner could insert report with resolution';
  exception when insufficient_privilege then null; end;
  -- 0005: Meldung einer wegen Gesetzesänderung ausgeblendeten Karte überschreibt den Status nicht
  insert into public.reports(card_id,user_id,text) values (c2,ua,'veraltet');
  reset role;
  select palette into v from public.user_settings where user_id=ub;
  if v <> 'bordeaux' then raise exception 'FAIL: learner A changed B user_settings (%)', v; end if;
  select status into v from public.cards where id=c2;
  if v <> 'hidden_law_change' then raise exception 'FAIL: report changed hidden_law_change card to %', v; end if;

  select status, updated_at into v, ts from public.cards where id=c3;
  if v <> 'hidden_report' then raise exception 'FAIL: card status % after report', v; end if;
  if ts <= '2000-01-01' then raise exception 'FAIL: updated_at not bumped by report'; end if;

  -- Admin
  perform set_config('request.jwt.claims', json_build_object('sub',adm,'role','authenticated')::text, true);
  set local role authenticated;
  select count(*) into n from public.cards where law_id=law;
  if n <> 3 then raise exception 'FAIL: admin sees % cards, expected 3', n; end if;
  select count(*) into n from public.norms where law_id=law;
  if n <> 1 then raise exception 'FAIL: admin sees % norms, expected 1', n; end if;
  select count(*) into n from public.card_norms where norm_id=nrm;
  if n <> 1 then raise exception 'FAIL: admin sees % card_norms, expected 1', n; end if;
  select count(*) into n from public.check_runs where id=crun;
  if n <> 1 then raise exception 'FAIL: admin sees % check_runs, expected 1', n; end if;
  select count(*) into n from public.norm_check_results where run_id=crun;
  if n <> 1 then raise exception 'FAIL: admin sees % norm_check_results, expected 1', n; end if;
  select count(*) into n from public.claude_runs where summary='zz test';
  if n <> 1 then raise exception 'FAIL: admin sees % claude_runs, expected 1', n; end if;
  begin
    perform public.finalize_norm_check(crun);
    raise exception 'FAIL: admin (authenticated) can execute finalize_norm_check';
  exception when insufficient_privilege then null; end;
  select count(*) into n from public.progress where user_id<>adm;
  if n <> 0 then raise exception 'FAIL: admin reads progress of others'; end if;
  select count(*) into n from public.review_log where user_id<>adm;
  if n <> 0 then raise exception 'FAIL: admin reads review_log of others'; end if;
  select count(*) into n from public.reports;
  if n <> 2 then raise exception 'FAIL: admin sees % reports', n; end if;
  select count(*) into n from public.invites where label='x';
  if n <> 1 then raise exception 'FAIL: admin sees % test invites', n; end if;
  select count(*) into n from public.profiles;
  if n < 3 then raise exception 'FAIL: admin sees % profiles', n; end if;
  -- 0013: auch Admins lesen keine fremde Darstellung
  select count(*) into n from public.user_settings where user_id<>adm;
  if n <> 0 then raise exception 'FAIL: admin reads % foreign user_settings', n; end if;
  insert into public.cards(law_id,kind,front,back,explanation,norm_ref) values (law,'wissen','x','x','x','x');
  update public.cards set status='active' where id=c3;
  update public.profiles set role='admin' where id=ub;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL: admin cannot change role'; end if;
  reset role;

  -- Owner ohne JWT-Claims (execute_sql / SQL-Editor / service_role) darf Rolle ändern
  perform set_config('request.jwt.claims', '', true);
  update public.profiles set role='admin' where id=ua;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FAIL: owner without claims cannot change role'; end if;
  select role into v from public.profiles where id=ua;
  if v <> 'admin' then raise exception 'FAIL: owner role change not applied'; end if;
  update public.profiles set role='learner' where id=ua;

  -- Learner darf sich weiterhin nicht selbst befördern (nach Owner-Update erneut)
  perform set_config('request.jwt.claims', json_build_object('sub',ua,'role','authenticated')::text, true);
  set local role authenticated;
  begin
    update public.profiles set role='admin' where id=ua;
    raise exception 'FAIL: learner could set own role (after 0003)';
  exception when insufficient_privilege then null; end;
  reset role;

  -- anon liest nichts
  set local role anon;
  foreach t in array array['profiles','user_settings','categories','laws','cards','progress','review_log','reports','invites','password_resets','norms','card_norms','check_runs','norm_check_results','claude_runs'] loop
    begin
      execute format('select count(*) from public.%I', t) into n;
      if n <> 0 then raise exception 'FAIL: anon reads %', t; end if;
    exception when insufficient_privilege then null; end;
  end loop;
  begin
    perform public.is_admin();
    raise exception 'FAIL: anon can execute is_admin';
  exception when insufficient_privilege then null; end;
  begin
    perform public.set_user_settings('blau','hell',null);
    raise exception 'FAIL: anon can use set_user_settings';
  exception when insufficient_privilege then null; end;
  begin
    perform public.sync_reviews('[]'::jsonb);
    raise exception 'FAIL: anon can execute sync_reviews';
  exception when insufficient_privilege then null; end;
  begin
    perform public.start_norm_check();
    raise exception 'FAIL: anon can execute start_norm_check';
  exception when insufficient_privilege then null; end;
  begin
    perform public.record_claude_run(0,0,0,0,0,'x');
    raise exception 'FAIL: anon can execute record_claude_run';
  exception when insufficient_privilege then null; end;
  begin
    perform public.start_federal_check();
    raise exception 'FAIL: anon can execute start_federal_check';
  exception when insufficient_privilege then null; end;
  begin
    perform public.run_norm_check();
    raise exception 'FAIL: anon can execute run_norm_check';
  exception when insufficient_privilege then null; end;
  begin
    perform public.norm_safety_net();
    raise exception 'FAIL: anon can execute norm_safety_net';
  exception when insufficient_privilege then null; end;
  reset role;

  -- 0007: anon hat auf den neuen Tabellen und Funktionen keinerlei Rechte
  foreach t in array array['check_runs','norm_check_results','claude_runs'] loop
    if has_table_privilege('anon', 'public.' || t, 'select,insert,update,delete,truncate,references,trigger') then
      raise exception 'FAIL: anon has privileges on %', t;
    end if;
  end loop;
  foreach t in array array['start_norm_check()','start_federal_check()','run_norm_check()','finalize_norm_check(uuid)','apply_manual_check(uuid,text,text)',
                           'take_over_norm(uuid,uuid[])','record_claude_run(int,int,int,int,int,text)',
                           'remove_card_norms(uuid,uuid[])','clear_placeholder_cards(uuid)','norm_safety_net()',
                           'finalize_norm_retry(uuid)'] loop
    if has_function_privilege('anon', 'public.' || t, 'execute')
       or has_function_privilege('authenticated', 'public.' || t, 'execute') then
      raise exception 'FAIL: anon/authenticated can execute %', t;
    end if;
    if not has_function_privilege('service_role', 'public.' || t, 'execute') then
      raise exception 'FAIL: service_role cannot execute %', t;
    end if;
  end loop;

  -- 0009: Schutzregeln der Löschfunktionen (als Besitzer)
  begin
    perform public.remove_card_norms(c1, array[nrm]);
    raise exception 'FAIL: remove_card_norms removed the last norm of a card';
  exception when raise_exception then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  if not exists (select 1 from public.card_norms where card_id = c1 and norm_id = nrm) then
    raise exception 'FAIL: remove_card_norms changed card_norms despite refusing';
  end if;
  begin
    perform public.clear_placeholder_cards(law);
    raise exception 'FAIL: clear_placeholder_cards ignored real cards (Ladesperre)';
  exception when raise_exception then
    if sqlerrm like 'FAIL:%' then raise; end if;
  end;
  if not exists (select 1 from public.cards where id = c1) then
    raise exception 'FAIL: clear_placeholder_cards removed a real card';
  end if;
  insert into public.laws(id,category_id,short_name,full_name,sort)
    values ('00000000-0000-0000-0000-0000000000d2',cat,'ZZTEST2','ZZ Testgesetz 2',999);
  insert into public.cards(law_id,kind,front,back,explanation,norm_ref)
    values ('00000000-0000-0000-0000-0000000000d2','wissen','Testkarte – wird ersetzt','x','x','x');
  n := public.clear_placeholder_cards('00000000-0000-0000-0000-0000000000d2');
  if n <> 1 or exists (select 1 from public.cards where law_id = '00000000-0000-0000-0000-0000000000d2') then
    raise exception 'FAIL: clear_placeholder_cards did not remove the placeholder';
  end if;

  -- 0007a: interne Hilfsfunktionen kann außer dem Owner niemand ausführen
  foreach t in array array['norm_release_cards(uuid)','norm_mark_ok(uuid)','norm_mark_changed(uuid,text,text,text)',
                           'norm_mark_unchecked(uuid,text,boolean)','norm_check_eval(uuid,boolean)','norm_check_apply(jsonb,boolean)'] loop
    if has_function_privilege('anon', 'public.' || t, 'execute')
       or has_function_privilege('authenticated', 'public.' || t, 'execute')
       or has_function_privilege('service_role', 'public.' || t, 'execute') then
      raise exception 'FAIL: internal helper % executable by anon/authenticated/service_role', t;
    end if;
  end loop;

  raise exception 'RLS OK (rolled back)';
end $$;
