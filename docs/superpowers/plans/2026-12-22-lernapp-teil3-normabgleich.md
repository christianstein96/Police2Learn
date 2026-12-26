# Teil 3: Täglicher Normabgleich und tägliche Claude-Sitzung – Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Geänderte Normen werden jede Nacht ohne Claude erkannt, betroffene Karten sofort ausgeblendet; eine tägliche Claude-Sitzung korrigiert sie, prüft Meldungen und baut Karten für neue Gesetze; der Admin sieht alles im Kasten „Letzte Prüfung“.

**Architecture:**
- **Gemeinsame Parser:** Die Parser aus `tools/content/sources.mjs` und `norm-text.mjs` wandern nach `supabase/functions/_shared/norms/` und werden von Node (Tests, Claude-Hilfsskripte) und Deno (Edge Function) gemeinsam genutzt.
- **Nächtlicher Ablauf in zwei Phasen:**
  - pg_cron ruft per pg_net für jede Quelle die Edge Function `norm-check` auf. Diese schreibt nur Ergebnisse in `norm_check_results`.
  - Eine plpgsql-Funktion `finalize_norm_check` wendet danach in einem Schritt Notbremse, Ausblenden und die 7-Tage-Regel an.
- **Claude-Sitzung:** ein Scheduled Task, der einem Runbook im Repo folgt und über SQL-Funktionen schreibt, nie per Löschen und Neuanlegen.

**Tech Stack:** React 18/Vite/TS (vitest), Supabase Postgres (plpgsql, pg_cron, pg_net, Vault), Supabase Edge Functions (Deno), Node ESM-Werkzeuge, Claude Code Scheduled Task.

**Spec:** `docs/superpowers/specs/2026-12-22-lernapp-teil3-normabgleich-design.md` (freigegeben 2026-12-22). Dazu: `docs/superpowers/notes/2026-12-22-hinweise-fuer-teil3.md`.

## Global Constraints

**Projekt und Daten**
- Nur Supabase-Projekt `ncxluhrsnjvjgcbgijzr`. DB-Zugriff ausschließlich über die Supabase-MCP-Werkzeuge.
- Service-Role-Schlüssel nie ins Repo, nie in Dateien. Die Edge Function liest ihn aus ihrer Umgebung.
- Karteninhalte und Normtexte nie in git. `content/` bleibt gitignoriert; Fixtures enthalten nur kurze Quell-Ausschnitte wie bisher.

**Vergleich und Einordnung**
- Vergleich nur über `hashNormText` (sha256 über `normalizeNormText`), unverändert gegenüber Teil 2. URLs werden nie verglichen.
- Ergebnis je Norm: genau `ok`, `changed` oder `unchecked`. „Ungeprüft“ erscheint nie als „ok“.
- Geprüft werden nur Normen mit mindestens einer verknüpften Karte.
- Notbremse: mehr als 10 `changed` oder mehr als 10 % der geprüften Normen in einem Lauf → nichts ausblenden, betroffene Normen werden `unchecked` mit Fehlertext `Notbremse`, Lauf als Fehler markiert.
- Solange `pending_hash` gesetzt ist, wird weiter gegen `text_hash` verglichen. Eine zweite Änderung überschreibt `pending_*`.
- Dauerhaft ungeprüft:
  - ab 3 Tagen (`unchecked_since` älter als 3 Tage) prüft die Claude-Sitzung selbst;
  - ab 7 Tagen werden die verknüpften aktiven Karten `hidden_law_change` mit `auto_fix_note` = exakt `Quelle seit 7 Tagen nicht prüfbar`;
  - nach erfolgreicher, unveränderter Prüfung werden sie wieder aktiv.
- Karten mit `hidden_report` behalten diesen Status, wenn ihre Norm sich ändert.

**Kartenänderungen**
- Karten werden nur per Update an der Karten-ID geändert, nie gelöscht und neu angelegt. Ausnahme: Erstbefüllung eines Gesetzes ohne Karten.
- Eine Karte wird erst `active`, wenn keine ihrer Normen `pending_hash` hat oder als `stale` markiert ist.

**Zeitplan und Anzeige**
- Zeiten:
  - nächtlicher Abgleich 02:00 Europe/Berlin (pg_cron rechnet in UTC: `0 1 * * *`, im Sommer also 03:00 – akzeptiert);
  - Abschluss `finalize_norm_check` um `45 1 * * *` UTC;
  - Claude-Sitzung täglich 05:17 Europe/Berlin (`CRON_TZ=Europe/Berlin 17 5 * * *`).
- Rote Markierung im Kasten, wenn der letzte Abgleich oder die letzte Claude-Sitzung älter als 36 Stunden ist. Ungeprüft gilt ab mehr als 3 Tagen als auffällig.
- Keine E-Mail/Push. Kein „Stand“ auf Karten.

**Claude-Sitzung**
- Committet und pusht nie und ändert oder deployt nie die Edge Function.
- Jede von ihr geänderte, freigeschaltete oder neue Karte bekommt vor dem Freischalten eine unabhängige Zweitprüfung gegen den Normtext.
- SQL wird immer direkt aus einer Datei ausgeführt, nie abgeschrieben.
- Node-Befehle, die `_shared/norms/sources.mjs` importieren, laufen mit `NODE_USE_ENV_PROXY=1`.

**Git**
- Push auf `main`, kein Pull Request.

## Review Focus

1. **Parser-Fehler sehen aus wie Aufhebung.** Eine Quellseite liefert eine veränderte Struktur, sodass fast alle Normen eines Gesetzes „fehlen“ → `unchecked`, nicht `changed`; zusätzlich greift die Notbremse. Test in Task 1 (Einordnung) und Task 3 (Notbremse).
2. **Abgebrochene Claude-Sitzung.** Karten wurden korrigiert, aber der Normtext nicht übernommen → nächste Nacht bleibt die Norm `changed`, die Karten bleiben bzw. werden wieder ausgeblendet. Test in Task 3.
3. **Karte mit zwei Normen, eine geändert, die andere `stale`.** Die Übernahme der einen darf die Karte nicht aktivieren. Test in Task 3 (`take_over_norm`).
4. **Edge-Function-Aufruf läuft ins Zeitlimit oder bricht ab.** Fehlende Ergebniszeilen einer Quelle zählen beim Abschluss als `unchecked`, nicht als `ok`. Test in Task 3.
5. **Erste Nacht nach der Umstellung auf Deno.** Ein Hash weicht nur wegen der Laufzeit ab, und massenhaft Karten verschwinden. Abgedeckt durch den Probelauf in Task 4, der „0 changed“ erwartet, bevor Task 5 scharf schaltet.

---

## Dateistruktur

| Datei | Verantwortung |
|---|---|
| `supabase/functions/_shared/norms/norm-text.mjs` | `normalizeNormText`, `hashNormText` (verschoben, unverändert) |
| `supabase/functions/_shared/norms/sources.mjs` | Abruf und Parser (verschoben), `fetchNormBySource`, Fehlerklassen |
| `supabase/functions/_shared/norms/classify.mjs` | `classifyNormFetch` → `ok`/`changed`/`unchecked` |
| `supabase/functions/norm-check/index.ts`, `deno.json` | Edge Function: eine Quelle pro Aufruf, Modus `run` und `probe` |
| `tools/content/sources.mjs`, `norm-text.mjs` | nur noch Re-Exporte (bestehende Importe und Tests laufen weiter) |
| `supabase/migrations/0007_normabgleich.sql` | Spalten, Tabellen, SQL-Funktionen, RLS |
| `supabase/migrations/0008_normabgleich_cron.sql` | pg_cron-Jobs, Vault-Zugriff |
| `supabase/tests/normabgleich_test.sql` | SQL-Tests für `finalize_norm_check`, `take_over_norm` und weitere (in Transaktion, Rollback) |
| `src/admin/LastCheck.tsx` (+ Test) | Kasten „Letzte Prüfung“ |
| `src/admin/CardEditor.tsx` | Speichern löscht `auto_fix_note` |
| `tools/daily/*.mjs` (+ Tests) | Hilfsskripte der Claude-Sitzung: Arbeitsliste lesen, SQL-Dateien erzeugen |
| `.claude/skills/taeglicher-lauf/SKILL.md` | Runbook der täglichen Sitzung |
| `.claude/settings.json` | Erlaubnisregeln für die unbeaufsichtigte Sitzung |

---

### Task 1: Gemeinsame Parser für Node und Deno, Quelle als Zeichenkette, Einordnung

**Files:**
- Move: `tools/content/sources.mjs` → `supabase/functions/_shared/norms/sources.mjs`; `tools/content/norm-text.mjs` → `supabase/functions/_shared/norms/norm-text.mjs` (git mv), danach `tools/content/sources.mjs` und `norm-text.mjs` als `export * from '../../supabase/functions/_shared/norms/…'`
- Create: `supabase/functions/_shared/norms/classify.mjs`
- Create: `supabase/functions/norm-check/deno.json` mit Import-Map `{"imports": {"fflate": "npm:fflate@0.8.4"}}`
- Test: `tools/content/sources.test.mjs` (erweitern), `tools/content/classify.test.mjs`

**Interfaces:**
- Produces:
  - `sourceForLaw(law: string) → string`: liefert für jedes Gesetz in `SOURCES` die Quellkennung, nämlich `gii:<code>`, `bayern:<doc>`, `eu:<consolidatedPrefix>` oder `kba`.
  - `fetchNormBySource({source: string, ref: string}, opts) → Promise<{ref, source_url, text, text_hash}>`: dieselbe Logik wie `fetchNorm`, aber über die Kennung, also ohne `SOURCES`-Eintrag. Unbekanntes Präfix wirft. `fetchNorm` ruft intern `fetchNormBySource({source: sourceForLaw(law), ref})` auf.
  - Fehlerklassen, exportiert:
    - `NormMissingError`: Das Dokument ist lesbar, die Norm fehlt, ist „(weggefallen)“ oder kürzer als `MIN_TEXT_LENGTH`.
    - `SourceUnreadableError`: Das Dokument ist unlesbar, der Parser findet keine Normen, die Bayern-Überschrift passt nicht oder die Antwort ist kein 2xx.
    - Netzfehler bleiben die bisherigen Fehler aus `fetchWithRetry`.
  - `classifyNormFetch({storedHash: string, result?: {text_hash}, error?: Error}) → {status: 'ok'|'changed'|'unchecked', error?: string}`:
    - `NormMissingError` → `changed`;
    - jeder andere Fehler → `unchecked`;
    - Hash gleich → `ok`, sonst `changed`.

- [ ] **Step 1: Tests schreiben**
  - Alle bestehenden Tests in `tools/content` laufen unverändert gegen die Re-Exporte.
  - `sourceForLaw`:
    - `'StGB'` → `'gii:stgb'`, `'PAG'` → `'bayern:BayPAG'`, `'BayVersG'` → `'bayern:BayVersG08'`, `'EU 2019/947'` → `'eu:02019R0947'`, `'TBNR'` → `'kba'`;
    - unbekanntes Gesetz wirft.
  - `fetchNormBySource({source:'gii:stgb', ref:'§ 242 StGB'}, {fetch: fixtureFetch})` liefert denselben Text und Hash wie `fetchNorm({law:'StGB', ref:'§ 242 StGB'}, …)` mit demselben Fixture.
  - Fehlerklassen:
    - GII-Fixture ohne den angefragten § → `NormMissingError`;
    - GII-Fixture, in dem der § nur „(weggefallen)“ enthält → `NormMissingError`;
    - leeres bzw. kaputtes XML im ZIP → `SourceUnreadableError`;
    - Bayern-Fixture mit fremder Überschrift (angefragt Art. 13, Seite zeigt Art. 14) → `SourceUnreadableError`;
    - HTTP 404 → `SourceUnreadableError`.
  - `classifyNormFetch`, vier Fälle als Tabelle: `ok`, `changed` (anderer Hash), `changed` (`NormMissingError`), `unchecked` (`SourceUnreadableError` und `TypeError('fetch failed')`).
- [ ] **Step 2: Tests laufen lassen, sie schlagen fehl.** Run: `npx vitest run tools/content`. Expected: FAIL (Funktionen fehlen).
- [ ] **Step 3: Umsetzen**
  - Bayern-Überschriftsprüfung: Die Artikelnummer im Seitentitel bzw. in der Überschrift muss der angefragten Nummer entsprechen.
  - `node:crypto` bleibt; Deno unterstützt es.
  - Im Code kein Bezug mehr auf das alte Verzeichnis.
- [ ] **Step 4: Tests laufen lassen.** Run: `npx vitest run`. Expected: alle grün (181 plus neue).
- [ ] **Step 5: Commit** „Parser für Node und Deno teilen, Quelle als Kennung, Einordnung ok/changed/unchecked“, push.

---

### Task 2: Migration 0007 – Datenmodell und SQL-Funktionen

**Files:**
- Create: `supabase/migrations/0007_normabgleich.sql`
- Create: `supabase/tests/normabgleich_test.sql`
- Modify: `src/lib/types.ts` (neue Felder `auto_fix_note` an Card und Law)

**Interfaces:**
- Produces (Schema):
  - `norms`:
    - neue Spalten: `source text`, `checked_at timestamptz`, `check_status text check in ('ok','changed','unchecked')`, `check_error text`, `unchecked_since timestamptz`, `pending_text text`, `pending_hash text`, `stale boolean not null default false`;
    - `source` wird für alle bestehenden Normen befüllt: TBNR-Normen nach Fundstelle (`TBNR …` → `kba`, `§ … StVO` → `gii:stvo_2013`, `Anlage … BKatV`/`Anhang BKatV …`/`§ … BKatV` → `gii:bkatv_2013`, `Anlage 13 FeV` → `gii:fev_2010`, `§ … StVG` → `gii:stvg`), alle übrigen über das Gesetz entsprechend `sourceForLaw`;
    - danach `source` not null.
  - `cards.auto_fix_note text`, `laws.auto_fix_note text`.
  - Tabellen:
    - `check_runs(id uuid pk, started_at, finished_at, ok int, changed int, unchecked int, failed boolean default false, error text)`;
    - `norm_check_results(run_id uuid fk check_runs, norm_id uuid fk norms on delete cascade, status text, new_text text, new_hash text, error text, primary key(run_id, norm_id))`;
    - `claude_runs(id uuid pk, ran_at timestamptz default now(), cards_fixed int, cards_released int, reports_unfounded int, cards_noted int, laws_built int, summary text)`.
  - RLS auf allen drei Tabellen: nur Admin (`is_admin()`), Grants wie in 0006, `anon` ohne Rechte.
- Produces (Funktionen, alle `security definer set search_path = ''`, `execute` nur für `service_role`):
  - `start_norm_check() → uuid`: legt einen `check_runs`-Eintrag an und gibt die ID zurück.
  - `finalize_norm_check(p_run uuid) → void`. Für jede Norm mit verknüpfter Karte:
    - Fehlt die Ergebniszeile, zählt das als `unchecked` mit `check_error` = `kein Ergebnis`.
    - Notbremse prüfen (Global Constraints).
    - `ok`: `check_status='ok'`, `unchecked_since=null`. Ist die Norm `stale`, wird sie es nicht mehr, und ihre Karten mit genau dem 7-Tage-Vermerk werden aktiv, sofern keine andere ihrer Normen `pending_hash` hat oder `stale` ist.
    - `changed`: `pending_text`/`pending_hash` setzen; verknüpfte `active` Karten → `hidden_law_change`.
    - `unchecked`: `unchecked_since` setzen, falls leer. Ist es älter als 7 Tage: `stale=true`, verknüpfte `active` Karten → `hidden_law_change` mit 7-Tage-Vermerk.
    - Immer: `checked_at`, `check_error`; Zähler und `finished_at` in `check_runs`.
  - `apply_manual_check(p_norm uuid, p_hash text, p_text text) → text`: für die Claude-Sitzung (3-Tage-Regel). Gleicher Hash wie `text_hash` → wie `ok` oben. Anderer Hash → wie `changed` oben. Gibt den neuen `check_status` zurück.
  - `take_over_norm(p_norm uuid, p_activate uuid[]) → void`:
    - Wirft, wenn eine verknüpfte Karte mit Status `hidden_law_change` oder `hidden_report` und ohne `auto_fix_note` nicht in `p_activate` steht.
    - Sonst: `text`/`text_hash` ← `pending_*`, `fetched_at=now()`, `pending_*` = null.
    - Danach jede Karte aus `p_activate` → `active` (`auto_fix_note=null`), sofern keine ihrer Normen `pending_hash` hat oder `stale` ist. Andernfalls bleibt sie ausgeblendet.
  - `record_claude_run(...) → void`: schreibt eine Zeile `claude_runs`, mit denselben Feldern wie die Tabelle.

- [ ] **Step 1: `supabase/tests/normabgleich_test.sql` schreiben.** Läuft in `begin … rollback`, legt eigene Testdaten an (Gesetz `ZZTEST`, Normen, Karten) und meldet jede Abweichung per `raise exception`. Am Ende `select 'NORMABGLEICH OK (rolled back)'`. Fälle:
  1. `changed` → aktive Karte wird `hidden_law_change`, `pending_hash` gesetzt.
  2. `hidden_report`-Karte bleibt bei `changed` so.
  3. Notbremse: 11 von 12 Normen `changed` → keine Karte ausgeblendet, `check_runs.failed=true`, Normen `unchecked` mit `Notbremse`.
  4. Fehlende Ergebniszeile → `unchecked` mit `kein Ergebnis`.
  5. `unchecked_since` vor 8 Tagen → Karten ausgeblendet mit 7-Tage-Vermerk, `stale=true`; danach `ok` → Karten wieder `active`, `stale=false`.
  6. Abgebrochene Sitzung: Norm hat `pending_hash`, Karte wurde manuell auf `active` gesetzt; neuer Lauf mit `changed` → Karte wieder `hidden_law_change`.
  7. Karte mit zwei Normen (A `pending`, B `stale`): `take_over_norm(A, [Karte])` → Karte bleibt ausgeblendet.
  8. `take_over_norm` wirft, wenn eine verknüpfte ausgeblendete Karte ohne Vermerk fehlt.
  9. `apply_manual_check` mit gleichem Hash → `ok`, `unchecked_since=null`.
- [ ] **Step 2: Migration schreiben und anwenden** (`apply_migration`, Name `0007_normabgleich`). Danach den Test per `execute_sql` ausführen. Expected: `NORMABGLEICH OK (rolled back)`.
- [ ] **Step 3: Prüfen**
  - `select count(*) from norms where source is null` → 0.
  - `select source, count(*) from norms group by 1` → nur die bekannten Kennungen.
  - `supabase/tests/rls_test.sql` erneut ausführen. Expected: `RLS OK (rolled back)`.
  - Um die drei neuen Tabellen erweitern: Learner sieht 0 Zeilen, `anon` hat keine Rechte.
  - `get_advisors` (security) zeigt keine neuen Warnungen zu den neuen Objekten.
- [ ] **Step 4:** `npx vitest run`, grün. Commit „Datenbank für den Normabgleich: Prüfstatus, Läufe, Übernahme“, push.

---

### Task 3: Prüflogik-Tests gegen die echte Datenbank vertiefen

Dieser Task ist bewusst klein: Er deckt die Review-Focus-Punkte 2–4 ab, die Task 2 nur teilweise pinnt.

**Files:**
- Modify: `supabase/tests/normabgleich_test.sql`

- [ ] **Step 1: Fälle ergänzen**
  - (a) Zweite Änderung vor der Übernahme überschreibt `pending_*`.
  - (b) `take_over_norm` mit einer gemeldeten Karte (`hidden_report`) in `p_activate` → `active`.
  - (c) Norm ohne verknüpfte Karte wird von `finalize_norm_check` ignoriert, auch in den Zählern.
  - (d) Notbremse über die 10-%-Regel: 3 von 20 `changed` → greift (15 %); 2 von 20 → greift nicht (10 % ist nicht mehr als 10 %).
- [ ] **Step 2:** Ausführen. Expected: `NORMABGLEICH OK (rolled back)`. Schlägt etwas fehl, die Funktion in einer neuen Migration `0007a_…` korrigieren, nie 0007 ändern.
- [ ] **Step 3:** Commit „Tests Normabgleich: Grenzfälle“, push.

---

### Task 4: Edge Function `norm-check`, Erreichbarkeit und Probelauf

**Files:**
- Create: `supabase/functions/norm-check/index.ts`

**Interfaces:**
- Consumes:
  - aus Task 1: `fetchNormBySource`, `classifyNormFetch`;
  - aus Task 2: `norm_check_results`, `norms.source`.
- Produces: `POST /functions/v1/norm-check`, Body `{mode: 'run'|'probe', source: string, run_id?: uuid}`.
  - Der Header `x-cron-secret` muss dem Function-Secret `NORM_CHECK_SECRET` entsprechen, sonst 401. Die Funktion wird mit `verify_jwt: false` deployt.
  - Ablauf: Sie lädt alle Normen mit dieser `source` und mindestens einer Karte, holt jede mit `fetchNormBySource` (gemeinsamer Cache pro Aufruf) und ordnet sie mit `classifyNormFetch` ein.
  - `run`: schreibt je Norm eine Zeile `norm_check_results` (`new_text`/`new_hash` nur bei `changed`).
  - `probe`: schreibt nichts.
  - Antwort in beiden Modi: `{source, results: [{ref, status, error?}]}`, ohne Normtexte.

- [ ] **Step 1: Secret anlegen**
  - Einen zufälligen Wert erzeugen (`openssl rand -hex 32`).
  - Ablegen als Edge-Function-Secret `NORM_CHECK_SECRET` (`create_edge_function_secret`) und in Vault unter dem Namen `norm_check_secret` (`select vault.create_secret(…)` per `execute_sql`).
  - Der Wert kommt in keine Datei im Repo.
- [ ] **Step 2: Deployen** mit `deploy_edge_function`: `index.ts`, `deno.json` und die Dateien aus `_shared/norms/`.
- [ ] **Step 3: Erreichbarkeit (Gate).**
  - Je einen `probe`-Aufruf per `curl` mit Secret-Header an `https://ncxluhrsnjvjgcbgijzr.supabase.co/functions/v1/norm-check`, für die Quellen `gii:stpo`, `bayern:BayPAG`, `eu:02019R0947` und `kba`.
  - Expected: alle Ergebnisse `ok`.
  - Ist eine Quelle nach drei Versuchen im Abstand von 10 Minuten nicht `ok` (Netzfehler, Timeout, WAF): STOP. Nichts weiterbauen, den Controller mit genauer Fehlermeldung informieren. Der Auftraggeber wird gefragt, so wurde es ihm zugesagt.
- [ ] **Step 4: Probelauf über alle Quellen (Gate).**
  - Für jede `source` aus `select distinct source from norms` einen `probe`-Aufruf.
  - Expected: 0 `changed`. `unchecked` ist nur bei vorübergehenden Netzfehlern erlaubt und wird wiederholt, bis jede Norm einmal `ok` war.
  - Jedes `changed` wird geklärt, bevor weitergemacht wird. Ursache Laufzeit oder Parser: in Task 1 korrigieren und neu deployen. Echte Änderung (z. B. § 242 StGB): im Bericht festhalten, nicht ausblenden.
- [ ] **Step 5: Zeitbedarf.** Die längste Laufzeit eines Aufrufs (aus der Antwortzeit) im Bericht festhalten. Liegt sie über 100 s, die Quelle in der Funktion in Teilaufrufe (`refs`-Liste im Body) aufteilen und Task 5 entsprechend anpassen.
- [ ] **Step 6:** Commit „Edge Function norm-check (Probe und Lauf)“, push.

---

### Task 5: Nächtlicher Zeitplan scharf schalten

**Files:**
- Create: `supabase/migrations/0008_normabgleich_cron.sql`

**Interfaces:**
- Consumes: `start_norm_check()`, `finalize_norm_check(uuid)`, Vault-Secret `norm_check_secret`, Edge Function aus Task 4.
- Produces:
  - `run_norm_check() → uuid` (security definer, nur `service_role`/`postgres`):
    - ruft `start_norm_check()` auf;
    - schickt für jede `distinct source` der Normen mit Karte ein `net.http_post` an die Edge Function, mit `{mode:'run', source, run_id}`, Header `x-cron-secret` aus `vault.decrypted_secrets` und `timeout_milliseconds` 150000.
  - Cron-Jobs:
    - `norm-check-start` `0 1 * * *` → `select public.run_norm_check()`;
    - `norm-check-finalize` `45 1 * * *` → `select public.finalize_norm_check(id) from public.check_runs where finished_at is null order by started_at desc limit 1`.

- [ ] **Step 1:** Extensions `pg_cron` und `pg_net` aktivieren, falls nicht aktiv. Migration anwenden.
- [ ] **Step 2: Einmal von Hand auslösen.**
  - `select public.run_norm_check()`, nach 10 Minuten `finalize` für diesen Lauf.
  - Expected:
    - `check_runs`: `ok` + `changed` + `unchecked` = Anzahl der Normen mit Karte, `failed=false`, `changed=0`;
    - alle 416 Karten weiterhin `active`.
  - Ist `changed > 0`: STOP und klären. Kein Karte darf wegen eines Fehlers ausgeblendet bleiben; gegebenenfalls Status zurücksetzen und den Controller informieren.
- [ ] **Step 3:** `select jobname, schedule from cron.job` zeigt beide Jobs. Commit „Nächtlicher Normabgleich per pg_cron“, push.

---

### Task 6: Admin-Kasten „Letzte Prüfung“ und Editor

**Files:**
- Create: `src/admin/LastCheck.tsx`, `src/admin/LastCheck.test.tsx`
- Modify: `src/admin/AdminLayout.tsx` (Kasten oben auf der Admin-Startseite), `src/admin/CardEditor.tsx`, `src/lib/types.ts`

**Interfaces:**
- Consumes: Tabellen `check_runs`, `claude_runs`, `norms` (Spalten `ref`, `check_status`, `unchecked_since`, `law_id`), `cards.auto_fix_note`, `laws.auto_fix_note`.
- Produces: `<LastCheck now?: Date />`, Default `new Date()`, für Tests injizierbar.

- [ ] **Step 1: Tests (vitest, gleiches Mock-Muster wie `admin.test.tsx`)**
  - Zeigt „Letzter Abgleich: <Datum Uhrzeit>“ und die Zähler „ok 270 · geändert 1 · ungeprüft 2“.
  - Abgleich älter als 36 h → Element mit `role="alert"` und Text „Abgleich seit über 36 Stunden nicht gelaufen“.
  - Claude-Sitzung älter als 36 h → „Claude-Sitzung seit über 36 Stunden nicht gelaufen“.
  - Kein Lauf vorhanden → ebenfalls Alarm.
  - Norm mit `unchecked_since` vor 4 Tagen erscheint unter „Seit über 3 Tagen ungeprüft“ mit ihrer Fundstelle; vor 2 Tagen erscheint sie dort nicht.
  - Letzte Claude-Sitzung erscheint als „3 Karten korrigiert · 1 Meldung unbegründet · 1 Karte braucht dich“, gebildet aus den Zählern.
  - Karte mit `auto_fix_note` erscheint mit Vermerk und Link auf den Karten-Editor dieser Karte. Gesetz mit `auto_fix_note` erscheint mit Name und Vermerk.
  - CardEditor: Speichern sendet `auto_fix_note: null` mit.
- [ ] **Step 2:** `npx vitest run src/admin`. Expected: FAIL.
- [ ] **Step 3:** Umsetzen im Stil der bestehenden Admin-Seiten (gleiche CSS-Klassen, keine neue Bibliothek).
- [ ] **Step 4:** `npx vitest run` grün; `npm run build` ohne Fehler.
- [ ] **Step 5:** Commit „Admin: Kasten Letzte Prüfung, Vermerk im Editor löschen“, push. GitHub Pages deployt über `deploy.yml`; prüfen, dass der Workflow grün ist (`gh run list --limit 1`).

---

### Task 7: Hilfsskripte und Runbook der täglichen Claude-Sitzung

**Files:**
- Create: `tools/daily/worklist.mjs`, `tools/daily/sql.mjs`, `tools/daily/sql.test.mjs`
- Create: `.claude/skills/taeglicher-lauf/SKILL.md`
- Create: `.claude/settings.json`

**Interfaces:**
- Consumes: SQL-Funktionen aus Task 2, `fetchNormBySource`, `hashNormText`, `validateLawFile`/`buildLoadSql` aus `tools/content/cards.mjs` (nur für neue Gesetze).
- Produces:
  - `worklistQuery() → string`: ein SQL-Text, den die Sitzung per `execute_sql` ausführt. Liefert JSON mit:
    - `changedNorms`: Normen mit `pending_hash`, samt verknüpften Karten;
    - `openReports`: offene Meldungen, deren Karte kein `auto_fix_note` hat oder deren Meldung jünger als der Vermerk ist;
    - `staleCandidates`: `unchecked_since` älter als 3 Tage oder `check_error='Notbremse'`;
    - `newLaws`: Gesetze ohne Karten und ohne `auto_fix_note`.
  - `cardUpdateSql({id, front, back, explanation, norm_ref, auto_fix_note?}) → string`: nur `update public.cards set … where id = …`; Dollar-Quoting wie `cards.mjs`, mit dessen Tag-Kollisionsschutz.
  - `cardNormsDiffSql(cardId, addNormIds[], removeNormIds[]) → string`.
  - `normUpsertSql({law_id, ref, source, source_url, text, text_hash}) → string`.
  - `takeOverSql(normId, activateCardIds[]) → string`: ruft `take_over_norm` auf.
  - `manualCheckSql(normId, hash, text) → string`: ruft `apply_manual_check` auf.
  - `resolveReportSql(reportId, status: 'fixed'|'rejected', resolution: string) → string`.
  - `claudeRunSql(summary) → string`: ruft `record_claude_run` auf.
  - `node tools/daily/sql.mjs <eingabe.json> <ausgabe.sql>`: CLI, die aus einer JSON-Liste von Operationen eine SQL-Datei erzeugt. Die Sitzung führt diese Datei aus, indem sie ihren Inhalt mit dem Read-Werkzeug liest und unverändert übergibt.

- [ ] **Step 1: Tests in `sql.test.mjs`**
  - `cardUpdateSql` enthält kein `delete` und kein `insert`, quotet einen Text mit `$c$` darin sicher und nennt genau die übergebene ID.
  - `takeOverSql` erzeugt `select public.take_over_norm('<uuid>', array['<uuid>']::uuid[])`.
  - Die CLI lehnt unbekannte Operationen ab.
  - Kein erzeugtes SQL enthält `delete from public.cards`.
- [ ] **Step 2:** Tests rot, dann umsetzen, dann grün (`npx vitest run tools/daily`).
- [ ] **Step 3: Runbook `.claude/skills/taeglicher-lauf/SKILL.md` schreiben** (Deutsch). Inhalt in dieser Reihenfolge:
  1. Arbeitsliste holen (`worklistQuery`).
  2. Ist sie leer: `record_claude_run` mit Nullen und „Nichts zu tun“, Ende.
  3. `staleCandidates`: Text mit `fetchNormBySource` holen (`NODE_USE_ENV_PROXY=1`), `manualCheckSql`. Geänderte Normen landen dabei in `changedNorms`.
  4. `changedNorms`: jede Karte an `pending_text` anpassen. Unabhängige Zweitprüfung durch einen Subagenten gegen `pending_text`. Danach `cardUpdateSql`.
     - Nicht sicher möglich: `auto_fix_note` mit Begründung, Karte bleibt ausgeblendet.
     - Dann `takeOverSql` mit allen korrigierten Karten.
  5. `openReports`: gegen den Normtext prüfen (bei `pending_text` gegen diesen); korrigieren oder unverändert lassen; Zweitprüfung; `resolveReportSql` mit Begründung.
     - Freischalten über den bestehenden Weg aus Teil 1. Wie Reports dort erledigt werden, in `src/admin/Reports.tsx` nachsehen und genauso machen.
     - Ausnahme: Hat eine Norm der Karte `pending_hash` oder ist sie `stale`, bleibt die Karte ausgeblendet bis zur Übernahme.
  6. `newLaws`:
     - Amtliche Quelle ermitteln (gesetze-im-internet.de, gesetze-bayern.de, EUR-Lex). Liegt sie woanders: `laws.auto_fix_note` mit Begründung, keine Karten.
     - Sonst Karten nach den Regeln aus Teil 2 bauen (Spec Teil 2, Abschnitte Kartenmix und Prüfung; 20–30 Karten; ein Drittel Fall, im Eingriffsrecht mehr; kein „Stand“). Normen mit `source` speichern.
     - Zweitprüfung, dann `validateLawFile`/`buildLoadSql`. Für ein Gesetz ohne Karten ist das erlaubt.
  7. Bilanz mit `claudeRunSql`.
  8. Regeln:
     - nur amtliche Quellen;
     - nie committen oder pushen;
     - Edge Function nie ändern;
     - SQL nur aus Dateien;
     - Arbeitsdateien nur in `content/` oder im Scratch-Verzeichnis;
     - Werte (TBNR, Euro, Punkte) nie aus dem Gedächtnis;
     - nur Projekt `ncxluhrsnjvjgcbgijzr`.
- [ ] **Step 4: `.claude/settings.json`**
  - `permissions.allow`: `mcp__Supabase__execute_sql`, `mcp__Supabase__list_tables`, `Bash(node:*)`, `Bash(NODE_USE_ENV_PROXY=1 node:*)`, `Bash(npx vitest:*)`, `Bash(git status:*)`, `Bash(git log:*)`, `Bash(git pull:*)`.
  - `permissions.deny`: `Bash(git push:*)`, `Bash(git commit:*)`, `mcp__Supabase__deploy_edge_function`, `mcp__Supabase__apply_migration`.
- [ ] **Step 5: Probe**
  - `node tools/daily/sql.mjs` mit einer Beispiel-JSON gegen eine Test-Operation ausführen, die erzeugte Datei lesen.
  - `worklistQuery()` per `execute_sql` ausführen. Expected: gültiges JSON, alle Listen leer (oder nur echte Fälle aus Task 4/5).
- [ ] **Step 6:** Commit „Tägliche Claude-Sitzung: Runbook, Hilfsskripte, Erlaubnisregeln“, push.

---

### Task 8: Scheduled Task anlegen und einmal auslösen

**Files:** keine.

- [ ] **Step 1: Scheduled Task anlegen** mit `create_trigger` (Controller-Werkzeug; der Implementer meldet die Einstellungen, der Controller legt an):
  - Name „Police2Learn täglicher Lauf“;
  - `cron_expression` `CRON_TZ=Europe/Berlin 17 5 * * *`;
  - `create_new_session_on_fire: true`;
  - `connectors: ["Supabase"]`;
  - Prompt: „Führe im Repository christianstein96/Police2Learn den Skill `taeglicher-lauf` aus (`.claude/skills/taeglicher-lauf/SKILL.md`) und halte dich genau daran.“
  - Die Session muss das Repository auschecken. Ist das über den Trigger nicht direkt möglich, ins Environment aufnehmen bzw. dem Controller melden.
- [ ] **Step 2: Einmal sofort auslösen** (`fire_trigger`). Expected:
  - neue Zeile in `claude_runs` innerhalb von 30 Minuten;
  - die Sitzung lief ohne hängende Freigabe-Abfrage (`list_events` der Sitzung zeigt kein `permission`-Warten).
  - Hängt sie an einer Abfrage: die fehlende Regel in `.claude/settings.json` ergänzen, committen, erneut auslösen.
- [ ] **Step 3:** Ergebnis im Bericht: Trigger-ID, Sitzungs-ID, `claude_runs`-Zeile.

---

### Task 9: Abschluss

- [ ] **Step 1:** `npx vitest run` grün; `npm run build` grün.
- [ ] **Step 2:** `rls_test.sql` und `normabgleich_test.sql` live. Expected: `RLS OK (rolled back)`, `NORMABGLEICH OK (rolled back)`.
- [ ] **Step 3:** Die Admin-Seite live per Playwright mit dem Admin-Konto ist nicht möglich (keine Zugangsdaten). Stattdessen `scripts/e2e.mjs` mit frischer Einladung laufen lassen (wie Teil 2, Task 12), Expected „E2E OK“; danach `smoke_cleanup.sql`. Dabei wird die neue Rücksetzung der gemeldeten Karte erstmals live gesehen.
- [ ] **Step 4:** Nach der ersten echten Nacht (02:00) prüfen:
  - `check_runs` hat einen abgeschlossenen Lauf, `failed=false`;
  - nach 05:17 gibt es eine `claude_runs`-Zeile.
  - Bis dahin bleibt der Task offen; der Controller plant dafür eine Erinnerung (`send_later`).
- [ ] **Step 5:** `docs/superpowers/notes/2026-12-22-hinweise-fuer-teil3.md`: erledigte Punkte als erledigt markieren. Commit „Teil 3 Abschluss“, push.

---

## Nachtrag 2026-12-26: Bundesprüfung durch die Claude-Sitzung

Grundlage ist der gleichnamige Nachtrag im Spec. Er ändert die folgenden Tasks; alles andere bleibt.

**Task 4 (geändert):** Die Gates gelten nur für `bayern:*`, `eu:02019R0947` und `kba`. Dass `gii:*` aus
der Edge Function nicht erreichbar ist, ist bekannt und kein Stopp mehr. Der Probelauf (Step 4) läuft über
alle Quellen außer `gii:*`, erwartet 0 `changed`. Die Edge Function selbst bleibt fähig, `gii:*` abzurufen.

### Task 4a: Migration 0007b – Prüfbereiche `nacht` und `bund`

**Files:** Create `supabase/migrations/0007b_pruefbereiche.sql`; Modify `supabase/tests/normabgleich_test.sql`, `supabase/tests/rls_test.sql`.

**Interfaces:**
- `check_runs.scope text not null default 'nacht'`, check `scope in ('nacht','bund')`.
- `start_norm_check()` bleibt (Bereich `nacht`). Neu: `start_federal_check() → uuid` (Bereich `bund`), security definer, `set search_path = ''`, execute nur `service_role`.
- `finalize_norm_check(p_run)` bewertet nur Normen des Laufbereichs: `bund` ⇔ `source like 'gii:%'`.
- Im Bereich `nacht` zusätzlich: Bundesnormen mit Karte, bei denen `coalesce(unchecked_since, checked_at)` älter als 7 Tage ist (oder beides null und die Norm älter als 7 Tage), bekommen die 7-Tage-Ausblendung wie bisher. Sonst bleiben sie unberührt (kein Statuswechsel, keine Zähler).
- Kein `DROP` in der Migration (eine Rückfrage des Servers ist nicht beantwortbar). Neue Funktionen per `create`, geänderte per `create or replace`.

- [ ] Step 1: Tests zuerst, live rot sehen. Fälle: (a) Nachtlauf lässt `gii:*`-Normen unberührt und zählt sie nicht; (b) Bundeslauf bewertet nur `gii:*`; (c) Notbremse und 10 %-Regel im Bundeslauf auf dessen Normen bezogen; (d) Bundesnorm, 8 Tage ohne Prüfung, Nachtlauf → Karten ausgeblendet mit „Quelle seit 7 Tagen nicht prüfbar“; (e) dieselbe nach 2 Tagen → unberührt; (f) danach Bundeslauf `ok` → Karten wieder aktiv; (g) `start_federal_check` nur für `service_role` ausführbar.
- [ ] Step 2: Migration anwenden, beide Tests live grün (`NORMABGLEICH OK (rolled back)`, `RLS OK (rolled back)`), 416 Karten aktiv, neue Tabellen leer.
- [ ] Step 3: Commit „Prüfbereiche nacht und bund“, push.

### Task 4b: Ersatzquelle rechtsinformationen.bund.de

**Files:** Create `supabase/functions/_shared/norms/neuris.mjs`, `tools/content/neuris.test.mjs` (mit kleinen Fixtures, keine echten Normtexte im Repo außer minimalen Ausschnitten, wie bei den bestehenden Parser-Tests).

**Interfaces:**
- `NEURIS_LAWS`: Zuordnung `gii:<code>` → NeuRIS-Werk-ELI für `gii:stvo_2013`, `gii:bkatv_2013`, `gii:aufenthg_2004`, `gii:freiz_gg_eu_2004`, `gii:luftvo_2015` (genaue Codes aus `select distinct source from norms`).
- `fetchNormFromNeuris({source, ref}, opts) → Promise<{text, url}>`: ermittelt die heute gültige Fassung, findet die Norm (bei §-Normen über `eId`, BKatV-Anhänge per fester Zuordnung) und baut den Text so, dass `normalizeNormText` denselben Text ergibt wie der GII-Parser. Fehler: `NormMissingError`/`SourceUnreadableError` wie in `sources.mjs`.
- Ausgangspunkt: das Probe-Skript aus der Machbarkeitsprüfung (`/tmp/claude-0/s/188563492058/scratchpad/neuris/`, Bericht `neuris-feasibility.md` im Workspace).

- [ ] Step 1: Tests rot, dann umsetzen, grün. Live-Probe: für alle 64 Normen der fünf Gesetze Hash gleich `text_hash` (Ergebnis im Bericht, ohne Texte).
- [ ] Step 2: Commit „Ersatzquelle rechtsinformationen.bund.de für fünf Bundesgesetze“, push.

**Task 5 (geändert):** `run_norm_check()` schickt nur Quellen `not like 'gii:%'`. Erwartung beim Handlauf: `ok + changed + unchecked` = Anzahl der Nicht-Bundesnormen mit Karte. Vorher `pg_cron` und `pg_net` installieren (beide sind laut Machbarkeitsprüfung nicht installiert).

**Task 6 (geändert):** Der Kasten zeigt je Bereich den letzten Lauf: „Letzter Abgleich (nachts)“ und „Letzte Bundesprüfung“. Alarm mit `role="alert"`, wenn einer der beiden fehlt oder älter als 36 h ist: „Abgleich seit über 36 Stunden nicht gelaufen“ bzw. „Bundesprüfung seit über 36 Stunden nicht gelaufen“.

**Task 7 (geändert):**
- Neues Skript `tools/daily/federal-check.mjs`: holt alle `gii:*`-Normen mit Karte bei gesetze-im-internet.de (mehrere Versuche über bis zu 20 Minuten je Quelle), bei Fehlschlag für die fünf Gesetze über `fetchNormFromNeuris`. Einordnung je Quelle mit `classifySourceBatch`. Es erzeugt SQL-Dateien:
  - Phase 1: Ergebnisse ohne Texte (`ref`, Hash oder Fehlerklasse). Die Datenbank vergleicht mit `text_hash` und liefert die abweichenden Normen.
  - Phase 2: nur für diese Normen eine Datei mit `new_text`/`new_hash`. Dann `finalize_norm_check(run)`.
  - Die Stelle, die gespeicherte Hashes braucht, bekommt sie aus der Datenbank (Abfrage-Ergebnis in eine Datei per Skript, nicht abgetippt) oder vergleicht in SQL.
- Runbook: neuer erster Schritt „Bundesprüfung“: `start_federal_check()`, Skript Phase 1 und 2, `finalize_norm_check`. Danach weiter mit der Arbeitsliste wie bisher.
- `buildLoadBlock` in `tools/content/cards.mjs` setzt für neue Normen `source` (Spalte ist `not null`).
- Die 7-Tage-Regel und die Notbremse gelten über `finalize_norm_check` automatisch.

**Task 9 (geändert):** Nach der ersten echten Nacht und der ersten echten Claude-Sitzung: je eine Zeile pro Bereich in `check_runs`, `changed=0`, alle Karten aktiv.
