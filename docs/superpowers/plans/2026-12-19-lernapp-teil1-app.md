# Lern-App Teil 1 (App-Grundgerüst bis lernbare App) – Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Eine installierbare, offline-fähige Karteikarten-Web-App mit Einladungs-Anmeldung, Karteikasten-Sessions, Auswertung, Fehlermeldungen und Admin-Bereich, betrieben auf Supabase und GitHub Pages – zunächst mit Testkarten.

**Architecture:** React-SPA (Vite, TypeScript) als PWA mit HashRouter auf GitHub Pages. Supabase liefert Auth, Postgres mit Row Level Security, RPC-Funktionen und drei Edge Functions (Einladung einlösen, Passwort zurücksetzen, Nutzer entfernen). Die App hält Karten und Fortschritt in IndexedDB (Dexie) und gleicht bei Verbindung ab; der Lernstand wird auf dem Gerät berechnet, der Server übernimmt den neuesten Stand pro Karte.

**Tech Stack:** Node 22, Vite, React 18, TypeScript, react-router-dom (HashRouter), @supabase/supabase-js v2, dexie, vite-plugin-pwa, Vitest, @testing-library/react, fake-indexeddb, Playwright (nur Abschlussprüfung), Supabase Edge Functions (Deno).

**Spec:** `docs/superpowers/specs/2026-12-19-lernapp-design.md`

**Gesamtvorhaben in drei Plänen** (jeder liefert lauffähige Software):
1. **Dieser Plan:** App + Datenbank + Admin, mit Testkarten.
2. Teil 2: Erstbestand 300–450 Karten aus offiziellen Texten, direkt in Supabase eingespielt (nicht ins Repository).
3. Teil 3: Tägliche Änderungsprüfung der Normen (Supabase-Job) und täglicher Claude-Auftrag (neue Gesetze, Meldungen, geänderte Normen).

## Infrastruktur (festgelegt beim Start der Umsetzung)

- Supabase-Projekt **Police2Learn**, Ref `ncxluhrsnjvjgcbgijzr`, Region `eu-central-1` (Frankfurt), URL `https://ncxluhrsnjvjgcbgijzr.supabase.co`.
- Client-Schlüssel: der **Legacy-Anon-Key** (JWT) dieses Projekts (über Supabase-Tool `get_publishable_keys`, Eintrag `id: anon`) in `.env.production` als `VITE_SUPABASE_ANON_KEY`.
- **Alle Datenbank- und Function-Arbeiten laufen über die Supabase-MCP-Tools** (`apply_migration`, `execute_sql`, `deploy_edge_function`, `get_advisors`). Die Management-API per curl und ein Service-Role-Key stehen **nicht** zur Verfügung. `scripts/apply-sql.mjs` entfällt; SQL-Dateien liegen trotzdem im Repo und werden mit genau ihrem Inhalt über `apply_migration` angewendet.
- Tabellen im Schema `public` werden **nicht** automatisch freigegeben angenommen: `0001_schema.sql` macht `revoke all on all tables in schema public from anon, authenticated` und vergibt dann gezielt `grant` an `authenticated` (nie an `anon`); Funktionen: `revoke execute … from public, anon`, `grant execute … to authenticated`.
- Repository `christianstein96/Police2Learn`, Arbeit direkt auf `main` (vom Auftraggeber so verlangt), Pages-Pfad `/Police2Learn/`.
- Deaktivieren der offenen Registrierung macht der Auftraggeber im Dashboard (Authentication → Sign In / Providers → „Allow new users to sign up“ aus); geprüft in Task 13.

## Global Constraints

- Oberflächensprache Deutsch, mobil zuerst.
- Hinweistext exakt: „Lernhilfe – maßgeblich ist der Gesetzestext.“ (auf Startseite und in der Session-Fußzeile).
- Registrierung **nur** über persönlichen, **einmalig** nutzbaren Einladungslink; offene Registrierung in Supabase deaktiviert.
- Kein E-Mail-Versand; Passwort-Zurücksetzen nur über Admin-Link per WhatsApp.
- Kartenarten: `wissen` (A) und `fall` (C). Kein Multiple Choice.
- Session-Zeiten: Schnellwahl 5 / 10 / 15 / 30 Minuten oder freie Eingabe (1–180 Minuten).
- Karteikasten 5 Fächer, Intervalle in Tagen: Fach 1 = 1, 2 = 2, 3 = 4, 4 = 8, 5 = 16.
- Zeitablauf: aktuelle Karte darf beendet werden, dann Auswertung.
- Lernstand privat: kein Nutzer (auch Admin nicht) liest `progress`/`review_log` anderer.
- Gemeldete Karte wird sofort ausgeblendet (`status = 'hidden_report'`).
- Karteninhalte liegen nur in Supabase; im Repository nur eindeutig als Testkarten erkennbare Platzhalter.
- Supabase-Region `eu-central-1`. Anon-Key und URL sind öffentlich und dürfen in `.env.production`; Service-Role-Key nie ins Repository.
- Zeitzone für Tage (Fälligkeit, Serie): `Europe/Berlin`.

## Review Focus

1. **Zwei Geräte offline, dann beide online:** Fortschritt pro Karte richtet sich nach der zuletzt gelernten Bewertung, keine doppelte Zählung → Test in Task 5 (`sync keeps newest review per card`).
2. **Einladungslink zweimal benutzt (z. B. weitergeleitet):** zweiter Versuch scheitert mit klarer Meldung → Smoke-Test in Task 3.
3. **Zeit läuft ab, während die Karte noch verdeckt ist:** Karte bleibt bedienbar, danach Auswertung; Timer zeigt „Zeit abgelaufen – Karte noch beenden“ → Test in Task 8.
4. **Keine fälligen/neuen Karten mehr vor Zeitende:** Session endet mit Auswertung statt leerem Bildschirm → Test in Task 4 und 8.
5. **Gemeldete oder ausgeblendete Karte liegt noch im Offline-Speicher:** wird beim nächsten Abgleich entfernt und lokal nicht mehr abgefragt; sofort lokal entfernt nach eigener Meldung → Test in Task 5.

---

## Dateistruktur

```
.github/workflows/deploy.yml        Build + GitHub Pages
.env.production                     VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY
vite.config.ts                      base '/<repo>/', PWA-Manifest
supabase/migrations/0001_schema.sql Tabellen, RLS, Trigger
supabase/migrations/0002_rpc.sql    sync_reviews, my_review_days
supabase/seed_testkarten.sql        Kategorien/Gesetze aus Spec + 2 Testkarten je Gesetz
supabase/functions/redeem-invite/index.ts
supabase/functions/redeem-reset/index.ts
supabase/functions/admin-delete-user/index.ts
supabase/tests/rls_test.sql         RLS-Prüfung (Transaktion mit Rollback)
supabase/tests/smoke_setup.sql, smoke_cleanup.sql
scripts/smoke.mjs                   HTTP-Prüfung der Edge Functions
src/main.tsx, src/App.tsx           Router, Auth-Guard
src/lib/supabase.ts                 Client
src/lib/types.ts                    gemeinsame Typen
src/learning/leitner.ts             Fach/Fälligkeit
src/learning/queue.ts               Kartenreihenfolge
src/learning/streak.ts              Serie
src/learning/timer.ts               Session-Uhr
src/offline/db.ts                   Dexie-Schema
src/offline/sync.ts                 Abgleich
src/auth/*.tsx                      Login, Einladung, Passwort
src/pages/Home.tsx                  Startseite
src/pages/SessionSetup.tsx          Auswahl Inhalt/Zeit/Format
src/pages/Session.tsx               Abfrage
src/pages/Summary.tsx               Auswertung
src/components/ReportDialog.tsx     Fehler melden
src/admin/Reports.tsx, CardEditor.tsx, Users.tsx, Laws.tsx
```

## Gemeinsame Typen (`src/lib/types.ts`)

```ts
export type CardKind = 'wissen' | 'fall';
export type CardStatus = 'active' | 'hidden_report' | 'hidden_law_change';
export interface Category { id: string; name: string; sort: number }
export interface Law { id: string; category_id: string; short_name: string; full_name: string; status: 'active' | 'pending_generation'; sort: number }
export interface Card { id: string; law_id: string; kind: CardKind; front: string; back: string; explanation: string; norm_ref: string; status: CardStatus; updated_at: string }
export interface Progress { card_id: string; box: 1|2|3|4|5; due_on: string /* YYYY-MM-DD */; last_reviewed_at: string }
export interface Review { client_id: string; card_id: string; known: boolean; reviewed_at: string; box: 1|2|3|4|5; due_on: string }
export type FormatChoice = 'wissen' | 'fall' | 'mix';
export interface SessionConfig { lawIds: string[]; minutes: number; format: FormatChoice }
export interface SessionResult { reviews: Review[]; startedAt: string; endedAt: string }
```

---

### Task 1: Projektgerüst, PWA und Veröffentlichung

**Voraussetzung (vor Task 1, mit dem Auftraggeber):** GitHub-Repository `christianstein96/Police2Learn` (öffentlich) und Supabase-Projekt in EU-Region existieren; URL, Anon-Key, Projekt-Ref bekannt.

**Files:** Create: `package.json`, `vite.config.ts`, `tsconfig.json`, `index.html`, `src/main.tsx`, `src/App.tsx`, `src/lib/supabase.ts`, `.env.production`, `.github/workflows/deploy.yml`, `public/icon-192.png`, `public/icon-512.png`, `src/App.test.tsx`

**Interfaces:** Produces: `supabase` (SupabaseClient) aus `src/lib/supabase.ts`; Routen-Gerüst in `App.tsx` mit `#/login`, `#/einladung/:token`, `#/passwort/:token`, `#/`, `#/session/neu`, `#/session`, `#/auswertung`, `#/admin/*`.

- [ ] **Step 1:** Vite-React-TS-Projekt anlegen, Abhängigkeiten aus Tech Stack installieren, Vitest mit jsdom konfigurieren.
- [ ] **Step 2: Failing test** `App.test.tsx` – `renders login when signed out`: ohne Session zeigt `<App/>` die Überschrift „Anmelden“.
- [ ] **Step 3:** `npx vitest run` → FAIL.
- [ ] **Step 4:** `App.tsx` mit HashRouter und Auth-Guard (`supabase.auth.getSession`, `onAuthStateChange`); nicht angemeldet → `#/login`. Login-Seite vorerst nur Überschrift.
- [ ] **Step 5:** `npx vitest run` → PASS.
- [ ] **Step 6:** `vite-plugin-pwa` mit `registerType: 'autoUpdate'`, Manifest `name: 'Rechtsgrundlagen lernen'`, `short_name: 'Recht lernen'`, `lang: 'de'`, `display: 'standalone'`, Icons; Workbox cached App-Shell. `base` = `/Police2Learn/`.
- [ ] **Step 7:** `deploy.yml`: bei Push auf `main` → `npm ci`, `npm test -- --run`, `npm run build`, `actions/deploy-pages`.
- [ ] **Step 8:** `npm run build` → erfolgreich, `dist/manifest.webmanifest` vorhanden.
- [ ] **Step 9: Commit** `git commit -m "Projektgerüst, PWA, Deployment"`

### Task 2: Datenbankschema, RLS und RPC

**Files:** Create: `supabase/migrations/0001_schema.sql`, `supabase/migrations/0002_rpc.sql`, `supabase/seed_testkarten.sql`, `supabase/tests/rls_test.sql`

**Interfaces:**
- Produces (Tabellen): `profiles(id uuid pk → auth.users on delete cascade, display_name text not null, role text check in ('admin','learner') default 'learner')`; `categories(id, name, sort)`; `laws(id, category_id, short_name unique, full_name, status default 'active', sort)`; `cards(id, law_id, kind, front, back, explanation, norm_ref, status default 'active', updated_at default now())`; `progress(user_id, card_id, box int 1–5, due_on date, last_reviewed_at timestamptz, pk(user_id, card_id))`; `review_log(client_id uuid pk, user_id, card_id, known bool, reviewed_at timestamptz)`; `reports(id, card_id, user_id, text, status check in ('open','fixed','rejected') default 'open', resolution text, seen_by_admin bool default false, created_at)`; `invites(token uuid pk default gen_random_uuid(), label text, created_by, created_at, used_by, used_at)`; `password_resets(token uuid pk, user_id, created_at, expires_at default now()+interval '7 days', used_at)`.
- Produces (Funktionen): `is_admin() returns bool`; `sync_reviews(reviews jsonb) returns void`; `my_review_days() returns setof date`.
- Trigger: `cards.updated_at` bei Update auf `now()`; nach Insert in `reports` → zugehörige Karte `status = 'hidden_report'`, `updated_at = now()`.

- [ ] **Step 1: Failing test** `supabase/tests/rls_test.sql`: ein Skript, das in einer Transaktion zwei Testnutzer direkt in `auth.users` (+ `profiles`, einer `admin`) anlegt, per `set local role authenticated` und `set_config('request.jwt.claims', '{"sub":"<uuid>","role":"authenticated"}', true)` die Nutzer wechselt, die Prüfungen aus Step 6 als `DO`-Blöcke mit `raise exception 'FAIL: …'` ausführt, am Ende `select 'RLS OK'` und `rollback`. Ausführen per `execute_sql` → schlägt fehl (Tabellen fehlen).
- [ ] **Step 2:** `0001_schema.sql` schreiben. RLS auf allen Tabellen:
  - `categories`, `laws`: select für `authenticated`; insert/update/delete nur `is_admin()`.
  - `cards`: select für `authenticated` wenn `status = 'active'` oder `is_admin()`; schreiben nur `is_admin()`.
  - `progress`, `review_log`: alles nur `user_id = auth.uid()`.
  - `reports`: insert mit `user_id = auth.uid()`; select/update nur `is_admin()`.
  - `profiles`: select eigene Zeile oder `is_admin()`; kein Update der Spalte `role` durch Nicht-Admins.
  - `invites`, `password_resets`: nur `is_admin()`.
- [ ] **Step 3:** `0002_rpc.sql`: `sync_reviews` (security invoker): für jedes Element `insert into review_log … on conflict (client_id) do nothing`; `insert into progress … on conflict (user_id, card_id) do update … where excluded.last_reviewed_at > progress.last_reviewed_at`. `my_review_days`: `select distinct (reviewed_at at time zone 'Europe/Berlin')::date from review_log where user_id = auth.uid()`.
- [ ] **Step 4:** `seed_testkarten.sql`: die 7 Oberkategorien und Gesetze aus Spec 5.1 (Reihenfolge wie dort), pro Gesetz 1 Wissens- und 1 Fallkarte mit Text „Testkarte – wird ersetzt“.
- [ ] **Step 5:** Die drei Dateien per `apply_migration` (Namen `0001_schema`, `0002_rpc`, `seed_testkarten`) anwenden.
- [ ] **Step 6: Prüfungen in `rls_test.sql`** (zwei Testnutzer: Admin, Learner A, plus Learner B):
  - Learner sieht nur `active`-Karten; Insert in `cards` schlägt fehl.
  - Learner A liest keine `progress`-Zeilen von B.
  - `sync_reviews` zweimal mit gleicher `client_id` → eine `review_log`-Zeile; älteres `reviewed_at` überschreibt neueres `progress` nicht.
  - Insert in `reports` → Karte `hidden_report`, Learner sieht sie nicht mehr.
  - Learner liest keine `invites`, `password_resets`, fremden `profiles`; kann eigene `role` nicht auf `admin` setzen.
  - Rolle `anon` liest aus keiner Tabelle etwas.
- [ ] **Step 7:** `rls_test.sql` per `execute_sql` → Ergebnis „RLS OK“; danach `get_advisors` (security) ohne Befunde der Stufe ERROR.
- [ ] **Step 8: Commit** `git commit -m "Datenbankschema, RLS, Sync-RPC"`

### Task 3: Edge Functions für Einladung, Passwort, Nutzer entfernen

**Files:** Create: `supabase/functions/redeem-invite/index.ts`, `supabase/functions/redeem-reset/index.ts`, `supabase/functions/admin-delete-user/index.ts`, `scripts/smoke.mjs`, `supabase/tests/smoke_setup.sql`, `supabase/tests/smoke_cleanup.sql`

**Interfaces:**
- `POST redeem-invite {token, display_name, email, password}` → `200 {ok:true}` | `400 {error:'invite_invalid'|'invite_used'|'password_too_short'|'email_taken'}`. Legt Nutzer mit `email_confirm: true` an, Profil `learner`, setzt `used_by/used_at` (atomar: `update invites set used_at=now() … where token=$1 and used_at is null returning *`, sonst `invite_used`).
- `POST redeem-reset {token, password}` → `200` | `400 {error:'reset_invalid'|'reset_used'|'reset_expired'|'password_too_short'}`.
- `POST admin-delete-user {user_id}` mit Admin-JWT → `200` | `403`. Löscht Auth-Nutzer (Kaskade).
- Mindestlänge Passwort: 8 Zeichen.

- [ ] **Step 1: Smoke-Test** `scripts/smoke.mjs` (nur HTTP mit URL + Anon-Key aus `.env.production`, keine Geheimnisse): nutzt feste Tokens, die `smoke_setup.sql` anlegt (zwei Einladungen mit festen UUIDs; Test-E-Mails `smoke-admin@example.test`, `smoke-learner@example.test`). Ablauf: beide Einladungen einlösen → Login klappt; erste Einladung erneut → `invite_used`. Danach (Zwischenschritt per `execute_sql`, im Skript als Pause mit Hinweis oder über zweiten Aufruf `node scripts/smoke.mjs phase2`): Admin-Nutzer auf `admin` setzen und Reset-Token mit fester UUID für den Learner anlegen. Phase 2: Reset einlösen → Login mit neuem Passwort; zweimal → `reset_used`; `admin-delete-user` als Learner → 403, als Admin → 200 und Login des Learners schlägt fehl. `smoke_cleanup.sql` löscht alle `@example.test`-Nutzer und Smoke-Tokens.
- [ ] **Step 2:** Setup per `execute_sql`, `node scripts/smoke.mjs` → FAIL (Funktionen fehlen).
- [ ] **Step 3:** Drei Funktionen implementieren (Service-Role-Client innerhalb der Funktion über die von Supabase gesetzten Umgebungsvariablen `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`), deployen per `deploy_edge_function`: `redeem-invite` und `redeem-reset` mit `verify_jwt: false` (sie prüfen ihr Token selbst), `admin-delete-user` mit `verify_jwt: true` und eigener Admin-Prüfung. CORS-Header für Browser-Aufrufe.
- [ ] **Step 4:** Cleanup, Setup, `node scripts/smoke.mjs` (beide Phasen) → alle OK, danach Cleanup.
- [ ] **Step 5: Commit** `git commit -m "Einladung, Passwort-Reset, Nutzer entfernen"`

### Task 4: Lernlogik (Karteikasten, Reihenfolge, Serie, Uhr)

**Files:** Create: `src/learning/leitner.ts`, `queue.ts`, `streak.ts`, `timer.ts` + jeweils `*.test.ts`

**Interfaces (Produces):**
- `applyAnswer(prev: Progress | undefined, cardId: string, known: boolean, now: Date): Progress`
- `buildQueue(cards: Card[], progress: Map<string, Progress>, today: string, format: FormatChoice, rng?: () => number): Card[]`
- `computeStreak(days: string[], today: string): number`
- `createSessionClock(minutes: number, now: () => number): { remainingMs(): number; expired(): boolean }`
- `todayBerlin(d: Date): string`

- [ ] **Step 1: Failing tests**
  - `leitner`: neue Karte + gewusst → box 2, due = heute+2; box 5 + gewusst → bleibt 5, due +16; box 3 + nicht gewusst → box 1, due +1; Datum in Europe/Berlin (23:30 UTC am 31.12. → 01.01.).
  - `queue`: nur Karten mit `status 'active'` und passendem Format (`mix` = beide); zuerst fällige (due_on ≤ heute) gemischt, nach jeweils 4 fälligen 1 neue (ohne Progress); sind fällige erschöpft → restliche neue; danach nicht fällige, sortiert nach box aufsteigend, dann due_on. Leere Eingabe → leeres Array.
  - `streak`: `['2026-12-17','2026-12-18','2026-12-19']`, heute 19. → 3; nur bis gestern gelernt → Serie zählt bis gestern; Lücke → bricht ab; leer → 0.
  - `timer`: 10 Minuten, nach 9:59 nicht abgelaufen, nach 10:00 abgelaufen.
- [ ] **Step 2:** `npx vitest run src/learning` → FAIL.
- [ ] **Step 3:** Implementieren (`rng` default `Math.random`, Mischen per Fisher-Yates).
- [ ] **Step 4:** `npx vitest run src/learning` → PASS.
- [ ] **Step 5: Commit** `git commit -m "Lernlogik"`

### Task 5: Offline-Speicher und Abgleich

**Files:** Create: `src/offline/db.ts`, `src/offline/sync.ts`, `src/offline/sync.test.ts`

**Interfaces:**
- Consumes: Typen aus `types.ts`, `applyAnswer` (Task 4).
- Produces:
  - `db` (Dexie) mit Tabellen `categories`, `laws`, `cards`, `progress` (key `card_id`), `pendingReviews` (key `client_id`), `pendingReports` (auto-id), `reviewDays` (key = Datum), `meta` (`lastCardSync`).
  - `recordAnswer(cardId: string, known: boolean, now?: Date): Promise<Review>` – schreibt `progress` und `pendingReviews`, Tag in `reviewDays`.
  - `queueReport(cardId: string, text: string): Promise<void>` – speichert in `pendingReports`, löscht Karte lokal.
  - `syncAll(client: SupabaseClient): Promise<{ok: boolean}>` – Reihenfolge: Reports senden → `sync_reviews` mit allen pendingReviews → bei Erfolg löschen → Kategorien/Gesetze komplett laden → Karten mit `updated_at > lastCardSync` laden (nicht aktive lokal löschen) → `progress` und `my_review_days` laden und lokal übernehmen, wenn Server-`last_reviewed_at` neuer.
  - Auslöser: App-Start, `window 'online'`, nach Session-Ende.
- [ ] **Step 1: Failing tests** (fake-indexeddb, Fake-Client):
  - `recordAnswer stores pending review and progress`
  - `sync keeps newest review per card`: lokal neuer als Server → lokal bleibt; Server neuer → Server übernommen.
  - `sync removes hidden cards locally`
  - `queueReport removes card locally and sends on next sync`
  - `failed sync keeps pending reviews` (Client wirft) → `{ok:false}`, nichts gelöscht.
- [ ] **Step 2:** `npx vitest run src/offline` → FAIL.
- [ ] **Step 3:** Implementieren.
- [ ] **Step 4:** `npx vitest run src/offline` → PASS.
- [ ] **Step 5: Commit** `git commit -m "Offline-Speicher und Abgleich"`

### Task 6: Anmeldung, Einladung einlösen, Passwort setzen

**Files:** Create: `src/auth/Login.tsx`, `src/auth/Invite.tsx`, `src/auth/ResetPassword.tsx` + `*.test.tsx`

**Interfaces:** Consumes: Edge Functions aus Task 3 (`supabase.functions.invoke`).

- [ ] **Step 1: Failing tests:** Login mit falschem Passwort zeigt „E-Mail oder Passwort falsch“; Einladung mit Antwort `invite_used` zeigt „Dieser Einladungslink wurde bereits benutzt. Bitte beim Admin einen neuen anfordern.“; Passwort < 8 Zeichen → Hinweis vor dem Absenden; nach Erfolg Weiterleitung auf `#/`.
- [ ] **Step 2:** `npx vitest run src/auth` → FAIL.
- [ ] **Step 3:** Formulare implementieren: Login (E-Mail, Passwort); Einladung (Name, E-Mail, Passwort, Passwort wiederholen) → nach Erfolg automatisch einloggen; Passwort setzen (neues Passwort zweimal). Fehlertexte: `invite_invalid` „Ungültiger Einladungslink.“, `email_taken` „Diese E-Mail ist bereits registriert.“, `reset_used`/`reset_expired` „Dieser Link ist nicht mehr gültig. Bitte beim Admin einen neuen anfordern.“
- [ ] **Step 4:** `npx vitest run src/auth` → PASS.
- [ ] **Step 5: Commit** `git commit -m "Anmeldung und Einladung"`

### Task 7: Startseite

**Files:** Create: `src/pages/Home.tsx`, `src/pages/Home.test.tsx`

**Interfaces:** Consumes: `db`, `computeStreak`, `todayBerlin`.

- [ ] **Step 1: Failing test:** Mit 2 Kategorien und Fortschritt zeigt Home je Kategorie die Anzahl Karten pro Fach (1–5) plus „neu“; Serie „3 Tage in Folge“; Hinweistext exakt; Knopf „Lernen starten“ → `#/session/neu`; Admin sieht zusätzlich Link „Verwaltung“ mit Zähler offener, ungesehener Meldungen (online).
- [ ] **Step 2:** FAIL → **Step 3:** implementieren (Fächer als gestapelter Balken je Kategorie) → **Step 4:** PASS.
- [ ] **Step 5: Commit** `git commit -m "Startseite"`

### Task 8: Session-Auswahl, Abfrage, Fehler melden

**Files:** Create: `src/pages/SessionSetup.tsx`, `src/pages/Session.tsx`, `src/components/ReportDialog.tsx` + Tests

**Interfaces:**
- Consumes: `buildQueue`, `createSessionClock`, `recordAnswer`, `queueReport`, `syncAll`.
- Produces: Navigation nach `#/auswertung` mit `SessionResult` im Router-State (zusätzlich in `sessionStorage` für Neuladen).

- [ ] **Step 1: Failing tests:**
  - Setup: Oberkategorie antippen wählt alle ihre Gesetze; einzelnes Gesetz abwählbar; Zeitknöpfe 5/10/15/30 und Feld „Eigene Minuten“ (1–180, sonst Hinweis); Format „Nur Wissen“ / „Nur Fälle“ / „Mix“; „Start“ deaktiviert ohne Gesetz.
  - Session: zeigt Vorderseite + Kennzeichen „Wissen“/„Fall“; „Aufdecken“ zeigt Antwort, Fundstelle, Erklärung und Knöpfe „Gewusst“/„Nicht gewusst“; Bewertung ruft `recordAnswer` und zeigt nächste Karte.
  - Zeit abgelaufen bei verdeckter Karte → Banner „Zeit abgelaufen – Karte noch beenden“, nach Bewertung → Auswertung.
  - Queue leer vor Zeitende → direkt Auswertung.
  - „Fehler melden“ öffnet Dialog mit Textfeld (Pflicht, max. 1000 Zeichen), „Senden“ → `queueReport`, Meldung „Danke, die Karte wird geprüft.“, Karte wird übersprungen (zählt nicht in Auswertung).
- [ ] **Step 2:** FAIL → **Step 3:** implementieren; Restzeit oben als mm:ss → **Step 4:** PASS.
- [ ] **Step 5: Commit** `git commit -m "Lernsession und Fehlermeldung"`

### Task 9: Auswertung

**Files:** Create: `src/pages/Summary.tsx`, `src/pages/Summary.test.tsx`

- [ ] **Step 1: Failing test:** Bei 10 Bewertungen (7 gewusst) zeigt „7 von 10 gewusst (70 %)“; Tabelle je Kategorie „Eingriffsrecht 4/5“; Liste nicht gewusster Karten mit aufklappbarer Antwort; „Nochmal nur die Fehler“ startet Session mit genau diesen Karten in gleicher Restlogik (ohne Zeitlimit-Änderung: gleiche Minutenzahl); „Zur Startseite“.
- [ ] **Step 2:** FAIL → **Step 3:** implementieren (`Session` akzeptiert optional `cardIds` im State und überspringt `buildQueue`) → **Step 4:** PASS.
- [ ] **Step 5: Commit** `git commit -m "Auswertung"`

### Task 10: Admin – Meldungen und Karten-Editor

**Files:** Create: `src/admin/AdminLayout.tsx`, `src/admin/Reports.tsx`, `src/admin/CardEditor.tsx` + Tests

- [ ] **Step 1: Failing tests:** `#/admin` nur für `role = 'admin'` (sonst Weiterleitung `#/`); Meldungsliste zeigt Karte (Vorderseite), Text, Melder-Name, Datum, Status/Ergebnis; Öffnen markiert `seen_by_admin = true`; „Karte bearbeiten“ öffnet Editor (Felder Art, Vorderseite, Rückseite, Erklärung, Fundstelle, Status) und speichert per Update; „Als erledigt markieren“ setzt Status `fixed` und Karte `active`.
- [ ] **Step 2:** FAIL → **Step 3:** implementieren (nur online; offline Hinweis „Verwaltung nur mit Internet“) → **Step 4:** PASS.
- [ ] **Step 5: Commit** `git commit -m "Admin: Meldungen und Karten-Editor"`

### Task 11: Admin – Nutzer, Einladungen, Passwort-Links

**Files:** Create: `src/admin/Users.tsx`, `src/admin/Users.test.tsx`

- [ ] **Step 1: Failing tests:**
  - „Kollegen einladen“: Feld „Für wen?“ (Label) → legt Einladung an, zeigt Link `${location.origin}${BASE}#/einladung/<token>` mit Knöpfen „Kopieren“ und „Per WhatsApp teilen“ (`https://wa.me/?text=` + encodeURIComponent von: „Hallo! Hier ist deine persönliche Einladung zur Lern-App für Rechtsgrundlagen. Der Link funktioniert nur einmal: <link>“).
  - Liste: offene Einladungen (Label, erstellt am, „Zurückziehen“) und Nutzer (Name, E-Mail, über Einladung „<Label>“, registriert am). Kein Lernstand sichtbar.
  - Pro Nutzer „Passwort-Link erstellen“ → Link `#/passwort/<token>` mit WhatsApp-Text „Hier ist dein Link zum Zurücksetzen des Passworts (7 Tage gültig, nur einmal nutzbar): <link>“.
  - „Entfernen“ mit Bestätigung → `admin-delete-user`; eigener Admin-Eintrag nicht entfernbar.
- [ ] **Step 2:** FAIL → **Step 3:** implementieren (E-Mail-Anzeige über RPC `admin_list_users()` security definer, nur wenn `is_admin()`; in `supabase/migrations/0004_admin.sql`, angewendet per `apply_migration`) → **Step 4:** PASS.
- [ ] **Step 5: Commit** `git commit -m "Admin: Nutzer und Einladungen"`

### Task 12: Admin – Kategorien und Gesetze

**Files:** Create: `src/admin/Laws.tsx`, `src/admin/Laws.test.tsx`

- [ ] **Step 1: Failing tests:** Liste der Oberkategorien mit Gesetzen und Kartenanzahl; „Oberkategorie hinzufügen“ (Name); „Gesetz hinzufügen“ (Oberkategorie wählen, Abkürzung Pflicht, voller Name optional) → `status 'pending_generation'`, Anzeige „Karten werden bei der nächsten täglichen Aktualisierung erstellt“; doppelte Abkürzung → „Gibt es schon“. Gesetze mit `pending_generation` erscheinen in der Session-Auswahl nicht.
- [ ] **Step 2:** FAIL → **Step 3:** implementieren → **Step 4:** PASS.
- [ ] **Step 5: Commit** `git commit -m "Admin: Kategorien und Gesetze"`

### Task 13: Veröffentlichen und Gesamtprüfung

**Files:** Create: `scripts/e2e.mjs`

- [ ] **Step 1:** Auftraggeber-Konto als Admin anlegen: Einladung per `execute_sql` erzeugen, Auftraggeber löst sie selbst ein; danach `update profiles set role='admin'`. Prüfen, dass `auth.signUp` mit Anon-Key abgelehnt wird (Auftraggeber hat Registrierung deaktiviert).
- [ ] **Step 2:** Push auf `main`, GitHub Pages aktivieren (Quelle: GitHub Actions); Workflow grün.
- [ ] **Step 3:** `scripts/e2e.mjs` (Playwright, Handy-Viewport „iPhone 13“) gegen die veröffentlichte URL mit temporärem Testnutzer: Einladung einlösen → Session (Verkehrsrecht, 5 Min, Mix) → 2 Karten bewerten → Fehler melden → Auswertung zeigt 2 Karten → Netz trennen (`context.setOffline(true)`) → neu laden, App startet, Session möglich → wieder online → `progress` auf Server enthält die Offline-Bewertung. Testnutzer und Testmeldung danach löschen.
- [ ] **Step 4:** `node scripts/e2e.mjs` → „E2E OK“.
- [ ] **Step 5:** Installierbarkeit prüfen (in `e2e.mjs`): Manifest erreichbar mit `display: standalone` und Icons 192/512, Service Worker registriert (`navigator.serviceWorker.controller` nach Neuladen gesetzt).
- [ ] **Step 6: Commit** `git commit -m "E2E-Prüfung"`
