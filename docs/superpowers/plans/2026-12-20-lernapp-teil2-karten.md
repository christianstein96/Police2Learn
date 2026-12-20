# Teil 2: Erstbestand der Lernkarten – Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Die 30 Platzhalterkarten werden durch 300–450 echte, gegen den amtlichen Normtext geprüfte Lernkarten ersetzt. Zu jeder Karte wird der Normtext gespeichert.

**Architecture:**
- Eine Migration legt die nur für Admins lesbaren Tabellen `norms` und `card_norms` an.
- Node-Werkzeuge in `tools/content/` erledigen drei Dinge:
  - amtliche Normtexte holen und normalisieren,
  - Kartendateien prüfen,
  - daraus SQL zum Einspielen erzeugen.
- Die Inhalts-Tasks schreiben je Gesetz eine Kartendatei in das gitignorierte Verzeichnis `content/`. Der Task-Review gleicht jede Karte gegen den gespeicherten Normtext ab; das ist der unabhängige zweite Prüfdurchgang. Danach wird die Datei über die Supabase-MCP-Werkzeuge eingespielt, und die Platzhalter des Gesetzes werden entfernt.

**Tech Stack:**
- Node 22 ESM (`.mjs`) und Vitest (bereits vorhanden).
- `fflate` (neue devDependency) zum Entpacken der XML-ZIPs von gesetze-im-internet.de.
- Supabase MCP (`apply_migration`, `execute_sql`).

**Spec:** `docs/superpowers/specs/2026-12-20-lernapp-teil2-karten-design.md`. Übergeordnet gilt `docs/superpowers/specs/2026-12-19-lernapp-design.md`, Abschnitte 5 und 8.

## Global Constraints

- Supabase ausschließlich Projekt `ncxluhrsnjvjgcbgijzr`. DB-Arbeit nur über die Supabase-MCP-Werkzeuge. Kein Service-Role-Key im Repo.
- **Karteninhalte und Normtexte nie ins Git.** Das Verzeichnis `content/` steht in `.gitignore`. Ins Repo kommen nur Werkzeuge, Tests, Migration und kleine Test-Fixtures mit Normtext-Ausschnitten.
- Sprache der Karten: Deutsch. Zielgruppe Streifendienst: praxisnah, knapp, keine Lehrbuchtiefe. Kein „Stand“ und kein Datum auf den Karten.
- `kind` ist `'wissen'` oder `'fall'`. Pro Gesetz bzw. Bereich **20–30 Karten**.
- Kartenmix:
  - Im Eingriffsrecht (PAG, StPO) sind 40–60 % Fallkarten.
  - In allen anderen Gesetzen sind es 25–40 %.
  - Ausnahme TBNR: alle Karten sind `'wissen'`.
- Format von `norm_ref`:
  - „§ 242 Abs. 1 StGB“ oder „Art. 13 Abs. 1 Nr. 1 PAG“.
  - Für die EU-Verordnung „Art. 4 VO (EU) 2019/947“.
  - Mehrere Fundstellen werden mit „; “ getrennt.
- Rückseite (`back`) einer Wissenskarte: die Antwort mit Fundstelle.
- Rückseite einer Fallkarte: die Rechtsgrundlage(n) mit kurzer Begründung.
- `explanation`: 1–3 Sätze Praxis-Erklärung, nicht leer.
- **TBNR-Karten:**
  - `front` ist der Verstoß, wie er auf Streife vorkommt.
  - `back` enthält Tatbestandsnummer, Regelsatz in €, Punkte und gegebenenfalls das Fahrverbot.
  - `norm_ref` nennt die verletzte Norm (StVO/StVG) und „BKatV“.
- Auswahl für TBNR: Geschwindigkeit, Handy, Gurt, Rotlicht, Abstand, Parken, § 24a StVG.
- Jede Karte verweist auf mindestens eine Norm aus `norms`. Jede Aussage der Karte muss durch den gespeicherten Normtext gedeckt sein. Praxis-Erklärungen dürfen den Text erläutern, aber ihm nicht widersprechen.
- Normtext-Hash: sha256 (hex) über `normalizeNormText(text)` (Task 2). Teil 3 vergleicht mit genau dieser Funktion.
- Quellen:
  - Bundesrecht: `https://www.gesetze-im-internet.de/<kürzel>/xml.zip`. Verbindungsabbrüche kommen vor, deshalb bis zu 5 Versuche mit Backoff und dem User-Agent `Mozilla/5.0`.
  - Bayern: `https://www.gesetze-bayern.de/Content/Document/<Dok>-<Art>`, z. B. `BayPAG-13`.
  - EU: EUR-Lex, CELEX `32019R0947`.
- Commit-Nachrichten auf Deutsch, Push auf `main`, kein Pull Request.

## Review Focus

1. **Karte widerspricht dem Normtext, oder die Fundstelle zeigt auf den falschen Absatz.**
   Der Task-Reviewer jedes Inhalts-Tasks liest zu **jeder** Karte den gespeicherten Normtext. Karten mit Abweichung gehen in den Fix-Loop.
2. **Abruf liefert eine Fehlerseite, einen leeren oder einen abgeschnittenen Text.**
   `fetchNorm` wirft bei leerem Text oder HTTP ≠ 200, der Validator lehnt `text.length < 40` ab (Task 2/3, Tests).
3. **Kartendatei mit unbekannter Norm, falschem `kind` oder falschem Mix.**
   `validateLawFile` meldet das (Task 3, Tests).
4. **Doppelt eingespielte Karten bei Wiederholung eines Tasks.**
   Das Lade-SQL ist idempotent:
   - Vorhandene Nicht-Platzhalter-Karten des Gesetzes werden ersetzt.
   - `norms` wird per Upsert auf `(law_id, ref)` geschrieben.

   Das deckt der Test „buildLoadSql enthält delete … und on conflict“ in Task 3 ab. Live prüft es eine Zählung nach dem Laden.
5. **Lernende können Normtexte lesen.**
   Diesen Fall deckt rls_test in Task 1 ab (Learner sieht 0 Zeilen in `norms`/`card_norms`, anon hat keine Rechte).

---

## Dateistruktur

| Datei | Verantwortung |
|---|---|
| `supabase/migrations/0006_norms.sql` | Tabellen `norms`, `card_norms`, RLS, Grants |
| `supabase/tests/rls_test.sql` | erweitert um die Fälle für norms/card_norms |
| `tools/content/norm-text.mjs` | `normalizeNormText`, `hashNormText` |
| `tools/content/sources.mjs` | Abruf mit Retry, Parser für die drei Quellen, `fetchNorm` |
| `tools/content/fetch-norms.mjs` | CLI: Normliste eines Gesetzes → `content/<law>.norms.json` |
| `tools/content/cards.mjs` | `validateLawFile`, `buildLoadSql` |
| `tools/content/check-cards.mjs` | CLI: validiert `content/<law>.json` und schreibt `content/<law>.load.sql` |
| `tools/content/*.test.mjs`, `tools/content/fixtures/` | Tests und kleine Quell-Ausschnitte |
| `content/` (gitignored) | Norm- und Kartendateien, Lade-SQL |

**Dateiformat `content/<file>.json`.** `<file>` ist `short_name` in Kleinbuchstaben, wobei `/` und Leerzeichen zu `-` werden, z. B. `freizuegg-eu.json` und `eu-2019-947.json`. Der Wert `law` im Inhalt bleibt der exakte `short_name`.

```json
{
  "law": "StGB",
  "norms": [
    {
      "ref": "§ 242 StGB",
      "source_url": "https://www.gesetze-im-internet.de/stgb/xml.zip",
      "text": "…",
      "text_hash": "…"
    }
  ],
  "cards": [
    {
      "kind": "wissen",
      "front": "…",
      "back": "…",
      "explanation": "…",
      "norm_ref": "§ 242 Abs. 1 StGB",
      "norms": ["§ 242 StGB"]
    }
  ]
}
```

- `norms[].ref` bezeichnet die ganze Norm (Paragraf bzw. Artikel, ohne Absatz). So erkennt Teil 3 Änderungen pro Paragraf oder Artikel.
- `cards[].norms` listet die `ref`s, auf die sich die Karte stützt.

---

### Task 1: Tabellen für Normtexte

**Files:**
- Create: `supabase/migrations/0006_norms.sql`
- Modify: `supabase/tests/rls_test.sql`
- Modify: `.gitignore` (Zeile `content/`)

**Interfaces:**
- Produces: Tabelle `public.norms` mit diesen Spalten:
  - `id uuid pk default gen_random_uuid()`
  - `law_id uuid not null references laws on delete cascade`
  - `ref text not null`
  - `source_url text not null`
  - `text text not null`
  - `text_hash text not null`
  - `fetched_at timestamptz not null default now()`
  - `unique(law_id, ref)`
- Produces: Tabelle `public.card_norms` mit den Spalten `card_id uuid references cards on delete cascade` und `norm_id uuid references norms on delete cascade`, Primärschlüssel `(card_id, norm_id)`.
- Beide Tabellen haben RLS. Für `authenticated` gilt eine Policy für select, insert, update und delete mit `using/with check (public.is_admin())`. Grants nur an `authenticated`, keine an anon.

- [ ] **Step 1: Neue Fälle in `rls_test.sql` ergänzen, vor dem Sentinel.**
  - Setup als Owner: eine Norm zum Testgesetz und eine card_norms-Zeile zu c1.
  - Learner A: `select count(*) from public.norms` = 0 und `from public.card_norms` = 0. Ein Insert in `norms` schlägt mit `insufficient_privilege` fehl oder betrifft 0 Zeilen.
  - Admin: sieht die Norm (count where `law_id = law` = 1).
  - `'norms','card_norms'` in die Schleife der anon-Tabellen aufnehmen.
- [ ] **Step 2: Den Test laufen lassen, er muss vor der Migration fehlschlagen.**
  - Den ganzen Inhalt von `rls_test.sql` als `execute_sql` ausführen.
  - Expected: Fehler `relation "public.norms" does not exist`.
- [ ] **Step 3: `0006_norms.sql` schreiben und per `apply_migration` (Name `0006_norms`) einspielen.**
  - Grants: `grant select, insert, update, delete on public.norms, public.card_norms to authenticated;`
  - Policies `norms_admin`, `card_norms_admin`.
- [ ] **Step 4: Den Test erneut laufen lassen.** Expected: genau der Fehler `RLS OK (rolled back)`.
- [ ] **Step 5: `get_advisors` (security) prüfen.** Expected: kein ERROR zu den neuen Tabellen.
- [ ] **Step 6: `content/` zu `.gitignore` hinzufügen und committen.** Nachricht „Normtexte: Tabellen norms und card_norms (0006)“.

### Task 2: Normtexte abrufen

**Files:**
- Create: `tools/content/norm-text.mjs`, `tools/content/sources.mjs`, `tools/content/fetch-norms.mjs`
- Create: `tools/content/norm-text.test.mjs`, `tools/content/sources.test.mjs`
- Create: `tools/content/fixtures/` mit je einem kleinen echten Ausschnitt jeder Quelle:
  - aus der BtMG-XML (2–3 `<norm>`-Elemente),
  - eine gesetze-bayern-Artikelseite (PAG Art. 13, gekürzt auf den relevanten Body),
  - ein EUR-Lex-Ausschnitt mit Art. 4 der VO 2019/947.
- Modify: `package.json` (devDependency `fflate`)

**Interfaces:**
- `normalizeNormText(text: string): string`:
  - Unicode NFC,
  - weiche Trennzeichen (U+00AD) und Zero-Width-Zeichen entfernen,
  - jede Whitespace-Folge zu einem Leerzeichen zusammenfassen,
  - `trim`.
- `hashNormText(text: string): string`: sha256 hex von `normalizeNormText(text)` (`node:crypto`).
- `fetchWithRetry(url: string, opts?: {tries?: number}): Promise<Response>`:
  - User-Agent `Mozilla/5.0`,
  - Default 5 Versuche, Backoff 1 s/2 s/4 s/8 s,
  - wiederholt bei Netzwerkfehlern und 5xx,
  - wirft nach dem letzten Versuch.
- `parseGiiXml(xml: string): Map<string, string>`:
  - Für `gesetze-im-internet.de`: Schlüssel ist die Normbezeichnung aus `<enbez>`, z. B. „§ 29“, Wert ist der Volltext aus `<textdaten>` ohne Tags.
  - Absätze werden durch Leerzeichen getrennt.
  - Normen ohne `<enbez>` mit § bzw. Art. werden übersprungen.
- `parseBayernHtml(html: string): string`: Volltext des Artikels aus dem Dokument-Body ohne Navigation.
- `parseEurLexArticle(html: string, article: number): string`: Text von „Artikel N“ bis vor „Artikel N+1“.
- `fetchNorm(spec: {law: string, ref: string}): Promise<{ref, source_url, text, text_hash}>`. Die Quelle ergibt sich aus der Tabelle unten. Wirft, wenn der Text kürzer als 40 Zeichen ist.

  | `law` | Quelle |
  |---|---|
  | StPO | GII `stpo` |
  | StGB | GII `stgb` |
  | BtMG | GII `btmg_1981` |
  | StVG | GII `stvg` |
  | StVO | GII `stvo_2013` |
  | BKatV | GII `bkatv_2013` |
  | OWiG | GII `owig_1968` |
  | AufenthG | GII `aufenthg_2004` |
  | AsylG | GII `asylvfg_1992` |
  | FreizügG/EU | GII `freiz_gg_eu_2004` |
  | LuftVG | GII `luftvg` |
  | LuftVO | GII `luftvo_2015` |
  | PAG | Bayern `BayPAG` |
  | BayVersG | Bayern `BayVersG` |
  | EU 2019/947 | EUR-Lex CELEX `32019R0947` (HTML, `https://eur-lex.europa.eu/legal-content/DE/TXT/HTML/?uri=CELEX:32019R0947`) |

  - Das GII-ZIP wird pro Lauf nur einmal geladen (Cache in einer Map).
  - Die Kürzel sind vor der Nutzung einmal live zu prüfen. Ein abweichendes Kürzel kommt in die Tabelle im Code und in den Report.
- CLI `node tools/content/fetch-norms.mjs <law> "<ref>" ["<ref>" …]` schreibt bzw. ergänzt `content/<file>.norms.json` als `{law, norms:[…]}`.

- [ ] **Step 1: Tests für `normalizeNormText`/`hashNormText` schreiben.**
  - `normalizeNormText('a\u00AD b\n\n  c ')` === `'a b c'`.
  - Gleicher Text mit anderen Umbrüchen → gleicher Hash.
  - Ein anderes Wort → anderer Hash.
  - Der Hash ist 64 Zeichen hex.
- [ ] **Step 2: Parser-Tests auf den Fixtures schreiben.**
  - `parseGiiXml` liefert für „§ 29“ einen Text, der „Mit Freiheitsstrafe bis zu fünf Jahren“ enthält. Liegt § 29 nicht im Fixture, eine vorhandene Norm mit einem bekannten Satz daraus verwenden.
  - `parseBayernHtml` enthält „Identität“ und keine Navigationstexte, z. B. kein „Inhaltsverzeichnis“.
  - `parseEurLexArticle(html, 4)` beginnt mit dem Text von Art. 4 und enthält nicht „Artikel 5“.
  - `fetchWithRetry` mit gemocktem `fetch`, das zweimal wirft und dann 200 liefert → Erfolg, 3 Aufrufe. Bei immer werfendem `fetch` und `tries: 2` → Fehler.
  - Jede Testdatei beginnt mit `// @vitest-environment node`.
- [ ] **Step 3: Tests laufen lassen.** Run: `npx vitest run tools/content`. Expected: FAIL (Module fehlen).
- [ ] **Step 4: Implementieren.** XML ohne Parser-Bibliothek per Regex bzw. String-Suche, da das GII-XML flach ist. Entpacken mit `fflate.unzipSync`.
- [ ] **Step 5: Tests laufen lassen.** Expected: PASS. Dazu `npm test -- --run` komplett grün.
- [ ] **Step 6: Live-Stichprobe** (Ausgabe in den Report):

  ```bash
  node tools/content/fetch-norms.mjs StGB "§ 242 StGB"
  node tools/content/fetch-norms.mjs PAG "Art. 13 PAG"
  node tools/content/fetch-norms.mjs "EU 2019/947" "Art. 4 VO (EU) 2019/947"
  ```

  Expected: Die drei Dateien in `content/` enthalten plausible Texte mit mehr als 200 Zeichen. Danach die drei Dateien wieder löschen.
- [ ] **Step 7: Commit.** Nachricht „Werkzeug: amtliche Normtexte abrufen“.

### Task 3: Kartendateien prüfen und Lade-SQL erzeugen

**Files:**
- Create: `tools/content/cards.mjs`, `tools/content/check-cards.mjs`, `tools/content/cards.test.mjs`

**Interfaces:**
- Consumes: `hashNormText` (Task 2), Format `content/<file>.json` (siehe oben).
- `validateLawFile(data: object): string[]` liefert eine Liste von Fehlertexten (leer = gültig). Diese Regeln werden geprüft:
  - `law` ist einer der 15 `short_name`s aus `supabase/seed_testkarten.sql`.
  - Es gibt 20–30 Karten.
  - `kind` ∈ {wissen, fall}.
  - Der Fallanteil passt laut Global Constraints:
    - PAG/StPO: 40–60 %,
    - TBNR: 0 %,
    - sonst 25–40 %.
  - `front`, `back`, `explanation` und `norm_ref` sind nicht leer. `front` ist höchstens 400 Zeichen lang, `back` höchstens 700.
  - Jede Karte hat mindestens einen `norms`-Eintrag, und jeder existiert in `data.norms`.
  - Jede Norm hat `text.length >= 40` und `text_hash === hashNormText(text)`.
  - Keine zwei Karten haben dieselbe `front`.
  - Keine Karte enthält „Stand“ als ganzes Wort oder ein Datum im Format `\d{1,2}\.\d{1,2}\.\d{4}`.
  - Für TBNR gilt zusätzlich: Jede `back` enthält eine sechsstellige Tatbestandsnummer (`\b\d{6}\b`) und „€“, und `data.norms` enthält einen Eintrag „BKatV“ oder einen, der mit „Anlage BKatV“ beginnt.
- `buildLoadSql(data: object): string` erzeugt **eine** SQL-Anweisungsfolge, in genau dieser Reihenfolge:
  1. Die Karten des Gesetzes löschen, die nicht mehr gebraucht werden. Für `law_id` der Platzhalter-Karten (`front = 'Testkarte – wird ersetzt'`) und aller bisherigen Karten dieses Gesetzes: `delete from public.cards where law_id = (select id from public.laws where short_name = <law>)`. So wird das Laden idempotent.
  2. `insert into public.norms … on conflict (law_id, ref) do update set text, text_hash, source_url, fetched_at = now()`.
  3. Die Karten einfügen.
  4. `card_norms` über die eingefügten IDs füllen.
  - Alle Texte als Dollar-Quoting mit einem eindeutigen Tag (`$c$…$c$`). Enthält ein Text den Tag, wird ein anderer Tag gewählt.
  - Alles steht in einem `do $$ … $$`-Block mit eigenem äußeren Tag `$load$`, damit es atomar läuft.
- CLI `node tools/content/check-cards.mjs <file>`:
  - Validiert `content/<file>.json`.
  - Bei Fehlern: Ausgabe und Exit 1.
  - Bei Erfolg: `content/<file>.load.sql` schreiben und Anzahl Karten, Fallanteil und Normen ausgeben.

- [ ] **Step 1: Tests schreiben.**
  - Gültiges Minimalbeispiel mit 20 Karten → `[]`.
  - Jeweils genau ein Fehler für:
    - 19 Karten,
    - unbekannte Norm,
    - falscher Hash,
    - PAG mit 20 % Fall,
    - TBNR-Karte ohne sechsstellige Nummer,
    - doppelte `front`,
    - „Stand 01.01.2026“ in `back`.
  - `buildLoadSql` enthält `delete from public.cards where law_id`, `on conflict (law_id, ref)` und `insert into public.card_norms`. Ein Text mit `'` und `$c$` bleibt in der Ausgabe unverändert enthalten.
- [ ] **Step 2: Tests laufen lassen.** Expected: FAIL.
- [ ] **Step 3: Implementieren.**
- [ ] **Step 4: Tests laufen lassen.** Expected: PASS, `npm test -- --run` grün.
- [ ] **Step 5: Live-Probe der Idempotenz mit einem Testgesetz.**
  - Ein generiertes SQL für ein Fixture-Gesetz `ZZTEST` innerhalb eines `execute_sql`-Blocks ausführen, der zuerst das Testgesetz anlegt.
  - Das SQL zweimal laden, danach Karten und Normen zählen.
  - Mit einer Sentinel-Exception zurückrollen.
  - Expected: Die Zählung nach dem zweiten Laden gleicht der nach dem ersten.
- [ ] **Step 6: Commit.** Nachricht „Werkzeug: Kartendateien prüfen und Lade-SQL erzeugen“.

### Inhalts-Tasks 4–11: gemeinsames Vorgehen

Jeder Inhalts-Task bearbeitet die genannten Gesetze. Für **jedes** Gesetz gelten die folgenden Schritte. Es gibt keinen Code und keinen Commit, weil die Inhalte nicht ins Repo gehören.

- [ ] **Step A: Normauswahl.** Etwa 10–20 Normen nach Praxisrelevanz für den Streifendienst auswählen. Die Liste mit je einem Satz Begründung kommt in den Report.
- [ ] **Step B: Normtexte abrufen.** `node tools/content/fetch-norms.mjs <law> "<ref>" …` → `content/<file>.norms.json`.
- [ ] **Step C: Karten schreiben** in `content/<file>.json`, mit `norms` aus Step B.
  - Jede Aussage nur aus dem abgerufenen Normtext.
  - Fallkarten mit realistischem Streifen-Sachverhalt (Ort, Uhrzeit, Beteiligte knapp).
- [ ] **Step D: Selbst gegenlesen.** Jede Karte gegen ihren Normtext prüfen: Absatz, Nummer, Voraussetzungen, Rechtsfolge. Dann `node tools/content/check-cards.mjs <file>`. Expected: Exit 0.
- [ ] **Step E: Nicht laden.** Der Controller lädt erst nach bestandenem Task-Review. Der Report nennt die Dateien, die Anzahl Karten je Gesetz und den Fallanteil.

**Task-Review der Inhalts-Tasks (zweiter, unabhängiger Prüfdurchgang).** Der Reviewer liest `content/<file>.json` und prüft **jede** Karte gegen den Normtext in derselben Datei:
- Ist die Fundstelle richtig?
- Ist die Aussage vom Text gedeckt?
- Fehlt eine wesentliche Voraussetzung?
- Ist die Karte praxisnah?

Jede beanstandete Karte ist ein Important-Finding. Erst nach einem sauberen Review gilt Step F.

- [ ] **Step F (Controller oder Implementer nach Review):**
  1. `node tools/content/check-cards.mjs <file>` erneut ausführen.
  2. `content/<file>.load.sql` per `execute_sql` laden.
  3. Prüfen mit `select count(*) from cards c join laws l on l.id = c.law_id where l.short_name = '<law>' and c.status = 'active'`. Expected: Anzahl wie in der Datei, keine Platzhalter mehr für dieses Gesetz.

### Task 4: PAG
Gesetze: PAG. Quelle gesetze-bayern.de. 40–60 % Fallkarten, z. B. zu Identitätsfeststellung, Platzverweis, Gewahrsam, Durchsuchung von Personen und Sachen, Sicherstellung, unmittelbarer Zwang und Schusswaffengebrauch.

### Task 5: StPO
Gesetze: StPO. 40–60 % Fallkarten, z. B. zu Identitätsfeststellung, vorläufiger Festnahme, Durchsuchung, Beschlagnahme, Blutprobe, Belehrung, erkennungsdienstlicher Behandlung und Gefahr im Verzug.

### Task 6: StGB und BtMG
Gesetze: StGB, BtMG. Beim StGB die Delikte des Streifenalltags, z. B. Diebstahl, Körperverletzung, Widerstand, Beleidigung, Sachbeschädigung, Trunkenheit im Verkehr, unerlaubtes Entfernen und Notwehr. Beim BtMG die Strafvorschriften, die geringe Menge und den Begriff Besitz.

### Task 7: StVG und StVO
Gesetze: StVG, StVO.

### Task 8: Tatbestandsnummern
Gesetz: TBNR (Wert `law` = „TBNR“). Alle Karten sind `'wissen'`.
- Für Regelsatz, Punkte und Fahrverbot ist die BKatV mit ihrer Anlage die Quelle (GII `bkatv_2013`). Die Anlage wird als Norm mit `ref` „Anlage BKatV“ gespeichert, gegebenenfalls in Abschnitte geteilt.
- Für die Tatbestandsnummern ist der bundeseinheitliche Tatbestandskatalog des KBA die Quelle. Der Implementer sucht die aktuelle amtliche Fassung auf kba.de.
  - Wenn erreichbar: Die Katalogzeilen der verwendeten Tatbestände werden als Normen mit `ref` „TBNR <nummer>“ gespeichert. Die Quell-URL ist die des KBA-Dokuments.
  - Wenn er nicht abrufbar oder nicht maschinenlesbar ist: **Status BLOCKED** mit dem genauen Befund. Keine Tatbestandsnummern aus dem Gedächtnis.
- Punkte stammen aus der FeV, Anlage 13. Diese wird gegebenenfalls als zusätzliche Norm aus GII `fev_2010` gespeichert. In diesem Fall wird `fev_2010` in die Quellentabelle von `fetchNorm` aufgenommen; das ist eine Änderung an Task-2-Code mit Test.

### Task 9: OWiG und BayVersG
Gesetze: OWiG, BayVersG (Quelle gesetze-bayern.de).

### Task 10: Ausländerrecht
Gesetze: AufenthG, AsylG, FreizügG/EU.

### Task 11: Drohnenrecht
Gesetze: LuftVG, LuftVO, EU 2019/947.

### Task 12: Abschluss und Gesamtprüfung

- [ ] **Step 1: Zählung und Platzhalter prüfen.** `execute_sql`:

  ```sql
  select l.short_name, count(c.*) filter (where c.status = 'active')
  from laws l left join cards c on c.law_id = l.id
  group by 1 order by 1;
  ```

  Expected: alle 15 Gesetze 20–30 Karten.

  ```sql
  select count(*) from cards where front = 'Testkarte – wird ersetzt';
  ```

  Expected: 0.
- [ ] **Step 2: Jede Karte hat eine Norm.**

  ```sql
  select count(*) from cards c
  where not exists (select 1 from card_norms cn where cn.card_id = c.id);
  ```

  Expected: 0.
- [ ] **Step 3: Gegenkontrolle des Hashs für 5 zufällige Normen.** Live neu abrufen und den Hash mit `norms.text_hash` vergleichen. Expected: gleich, d. h. die Normalisierung ist stabil für Teil 3.
- [ ] **Step 4: E2E.**
  - `scripts/e2e.mjs` gegen die Live-Seite laufen lassen, mit einer frischen Einladung wie in Teil 1.
  - Expected: „E2E OK“.
  - Danach aufräumen (Testnutzer, Meldung, Einladung) und prüfen, dass die gemeldete Karte wieder `active` ist.
- [ ] **Step 5: `seed_testkarten.sql` umbenennen in `seed_katalog.sql`.** Die Platzhalterkarten-Einfügung entfernen; Kategorien und Gesetze bleiben. Commit „Seed: nur noch Katalog, Platzhalterkarten entfernt“. Dann pushen.
