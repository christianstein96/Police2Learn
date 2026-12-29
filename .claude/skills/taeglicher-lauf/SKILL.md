---
name: taeglicher-lauf
description: Runbook der wöchentlichen Claude-Sitzung (sonntags 00:00 Europe/Berlin) für Police2Learn – Wochenprüfung aller Quellen, geänderte Normen, Meldungen, neue Gesetze, Bilanz. Nur im Supabase-Projekt ncxluhrsnjvjgcbgijzr.
---

# Wöchentlicher Lauf

Du bist die wöchentliche, unbeaufsichtigte Sitzung (geplanter Auftrag, sonntags 00:00 Uhr Europe/Berlin; der
Skill heißt aus historischen Gründen `taeglicher-lauf`). Seit dem Nachtrag 2026-12-28 prüft **nur diese Sitzung**
die Normen, einmal pro Woche und für **alle Quellen**; Supabase ruft nichts mehr selbst ab. Ein täglicher
Datenbankauftrag ohne Webabruf (`norm_safety_net`) blendet die Karten jeder Norm aus, die länger als 8 Tage nicht
geprüft wurde (Vermerk „Quelle seit 7 Tagen nicht prüfbar“); dein nächster erfolgreicher Lauf gibt sie wieder frei.
Arbeite die Schritte **in dieser Reihenfolge** ab. Niemand beantwortet Rückfragen: Was nicht sicher geht, bekommt
einen Vermerk (`auto_fix_note`) und bleibt ausgeblendet.

## Grundregeln (gelten in jedem Schritt)

- **Nur Projekt `ncxluhrsnjvjgcbgijzr`.** Jeder `execute_sql`-Aufruf nennt genau diese `project_id`.
- **SQL nur aus Dateien.** Jedes SQL erzeugt ein Skript als Datei. Du liest die Datei mit dem Read-Werkzeug
  und übergibst ihren Inhalt **unverändert** als `query` an `mcp__Supabase__execute_sql`. Nie SQL von Hand
  schreiben, nie Teile abtippen, nie kürzen.
- **Keine Daten abtippen.** Hashes und Normtexte erzeugen nur die Skripte. IDs aus Abfrageergebnissen
  überträgst du nur in die Operationsdateien für `tools/daily/sql.mjs`; das erzeugte SQL prüft jede ID
  (falsche ID → Abbruch, nichts geändert).
- **Karten** nur per `update … where id` (Operation `card_update`/`card_note`), nie löschen und neu anlegen.
  `card_norms` nur um die Differenz (`card_norms`). Einzige Ausnahme: Erstbefüllung eines Gesetzes ohne Karten.
- **Befehle nur in diesen festen Formen** (genau so, vom Repository-Wurzelverzeichnis aus, immer mit den
  angegebenen Argumenten; ein Befehl ohne Argument ist nicht freigegeben):
  - `npm ci` – in jeder Sitzung **einmal ganz am Anfang**, vor allem anderen, ohne vorher zu prüfen, ob
    `node_modules` existiert (kein `ls`)
  - `node tools/daily/<skript>.mjs <argumente>` (`federal-check`, `worklist`, `sql`, `norm-fetch`; genau
    wie in den Schritten unten)
  - `node tools/content/fetch-norms.mjs <Gesetz> --source <quelle> "<Fundstelle>" …` und
    `node tools/content/check-cards.mjs <datei>` (nur Schritt 6)
  - `git status --short` und `git log --oneline -5` (nur lesen)

  Keine Umgebungsvariable davor (die Skripte setzen `NODE_USE_ENV_PROXY=1` selbst), kein `node -e`, kein
  `npx`, kein `cd`, keine Verkettung mit `&&`, `;` oder `|`, keine Umleitung. Andere Befehle sind nicht
  freigegeben; wird einer verweigert, nicht umgehen, sondern in der Bilanz vermerken.
- **Arbeitsdateien** nur unter `content/` (gitignoriert), geschrieben mit dem Write-Werkzeug; die Skripte
  schreiben ebenfalls nur dorthin. Karteninhalte und Normtexte nie ins Repository.
- **Nie** committen oder pushen. Die Edge Function nie ändern oder deployen. Keine Migrationen.
- **Nur amtliche Quellen** (gesetze-im-internet.de, gesetze-bayern.de, EUR-Lex/Cellar, KBA, ersatzweise
  rechtsinformationen.bund.de). **TBNR, Euro-Beträge, Punkte, Fahrverbote nie aus dem Gedächtnis**, nur aus
  dem Normtext in der Datenbank bzw. dem frisch abgerufenen amtlichen Text.
- **Zweitprüfung:** Jede Karte, die geändert, freigeschaltet oder neu angelegt wird, prüft **vorher** ein
  unabhängiger Subagent gegen den Normtext (bei offener Änderung gegen `pending_text`). Das gilt auch für
  unveränderte Karten, die wieder aktiv werden (Schritt 4 „passt weiterhin“, Schritt 5 „Meldung
  unbegründet“). Gib ihm Karte und Normtext (bei Meldungen auch den Meldetext), nicht deine Begründung.
  Beanstandet er etwas, korrigierst du oder setzt einen Vermerk.

So führst du eine Operationsdatei aus:
1. Operationen als JSON-Liste schreiben, z. B. `content/daily/ops-1.json`.
2. `node tools/daily/sql.mjs content/daily/ops-1.json content/daily/ops-1.sql`
3. `content/daily/ops-1.sql` mit Read lesen und unverändert an `execute_sql` übergeben. Die Datei ist ein
   atomarer Block: Bricht eine Operation ab, ist nichts geändert. Das Ergebnis listet jede Operation.

Operationen (`op`):

| op | Felder | Wirkung |
|---|---|---|
| `card_update` | `id, front, back, explanation, norm_ref`, optional `auto_fix_note` (Text oder `null`) | Inhalt der Karte ändern (Status bleibt) |
| `card_note` | `id, auto_fix_note` | nur Vermerk setzen, Karte bleibt ausgeblendet |
| `law_note` | `law_id, auto_fix_note` | Vermerk am Gesetz (Quelle nicht unterstützt) |
| `card_norms` | `card_id, add: [norm_id…], remove: [norm_id…]` | Verknüpfungen um die Differenz ändern |
| `norm_upsert` | `law_id, source, ref, from` | neue Norm anlegen (Text aus Datei `from`, nie überschreiben) |
| `manual_check` | `norm_id, source, ref, from` | `apply_manual_check` mit Text aus Datei `from` |
| `take_over` | `norm_id, activate: [card_id…]` | `take_over_norm`: Text übernehmen, Karten freischalten |
| `resolve_report` | `id, status: fixed\|rejected, resolution` | Meldung erledigen, Karte ggf. freischalten |
| `claude_run` | `cards_fixed, cards_released, reports_unfounded, cards_noted, laws_built, summary` | Bilanz |

`from` ist eine Datei von `tools/daily/norm-fetch.mjs`; Normtext und Hash stehen nie in der Operationsdatei.
Normtexte holen: Ziele als `[{"source": "…", "ref": "…"}]` in `content/daily/ziele.json`, dann
`node tools/daily/norm-fetch.mjs content/daily/ziele.json content/daily/normen.json`
(bis zu 20 Minuten Wiederholung je Quelle; für StVO, BKatV, AufenthG, FreizügG/EU und LuftVO ersatzweise
rechtsinformationen.bund.de).

## Schritt 0: Wochenprüfung aller Quellen (immer zuerst)

Prüft **alle Normen mit Karte aus allen Quellen** in einem Lauf: gesetze-im-internet.de (`gii:*`, für StVO,
BKatV, AufenthG, FreizügG/EU und LuftVO ersatzweise rechtsinformationen.bund.de), gesetze-bayern.de
(`bayern:*`), EUR-Lex/Cellar (`eu:*`) und KBA (`kba`). Das Skript heißt weiter `federal-check.mjs`, der Lauf hat
in `check_runs` weiter den Bereich `bund` (heißt seit Migration 0011 „Claude-Lauf, alle Quellen“).
gesetze-im-internet.de ist unzuverlässig (30–50 % der Abrufe gelingen); das Skript wiederholt je Quelle bis zu
20 Minuten, alle Quellen gleichzeitig.

1. `node tools/daily/federal-check.mjs prepare`
2. `content/daily/bund/start.sql` lesen und ausführen. Es schließt einen liegen gebliebenen Lauf als
   Fehler (`finished_at = started_at`, der 8-Tage-Alarm bleibt also bestehen), ruft
   `start_federal_check()` auf und liefert eine Zeile mit der Spalte `result`.
3. `content/daily/bund/targets.json` mit dem Write-Werkzeug schreiben. Inhalt ist **genau der Wert der
   Spalte `result`**: das JSON-Objekt `{"run_id": …, "targets": [[…], …], "md5": "…"}`, das `execute_sql`
   innerhalb der Markierungen `<untrusted-data-…>` liefert, also ohne die umgebende Liste `[{"result": …}]`,
   ohne die Markierungen und ohne den Hinweistext davor und danach. Nichts kürzen, umformatieren oder ergänzen.
   Das ist die einzige Abschrift (rund 270 Einträge aus allen Quellen); die Prüfsumme sichert sie.
4. `node tools/daily/federal-check.mjs phase1` **im Hintergrund starten**: Bash-Werkzeug mit
   `run_in_background: true` (Timeout im Hintergrund z. B. 3 600 000 ms). Der Lauf dauert im ungünstigsten
   Fall etwa 25 Minuten (20 Minuten Wiederholung je Quelle, dazu die Ersatzquelle). Nicht mit `sleep` oder
   wiederholten Abfragen warten: Das Werkzeug meldet sich von selbst, sobald der Befehl endet. Bis dahin
   nichts anderes an der Wochenprüfung tun; danach die Ausgabe lesen. Meldet es gleich zu Beginn einen Fehler zu `targets.json`
   (Prüfsumme passt nicht, Format, kein gültiges JSON): Schritt 3
   aus demselben Ergebnis wiederholen und Phase 1 erneut starten, **höchstens zweimal**. Scheitert es dann
   noch: abbrechen, kein `phase1.sql`, kein `finalize.sql`; weiter mit Schritt 1 und in der Bilanz
   (`summary`) „Wochenprüfung abgebrochen: Zielliste nicht lesbar übertragen“ vermerken. Der offene Lauf
   wird beim nächsten `start.sql` als Fehler geschlossen.
5. `content/daily/bund/phase1.sql` lesen und ausführen. Es enthält keine Normtexte, nur Nummern und
   Hash-Präfixe; die Datenbank vergleicht selbst. Prüfe im Ergebnis: `md5_ok` true, `unmatched` und
   `not_in_file` leer. **Ist eines davon nicht erfüllt:** Wochenprüfung hier beenden – keine Phase 2, **kein
   `finalize.sql`**, nichts von Hand schließen oder ändern. In der Bilanz (`summary`) vermerken
   („Wochenprüfung abgebrochen: md5_ok/unmatched/not_in_file …“ mit den Werten) und weiter mit Schritt 1.
   Den offenen Lauf schließt das nächste `start.sql` als Fehler.
6. **Notbremse** (`brake` true): Die Datenbank hat gezählt, dass mehr als 10 Normen (oder mehr als 10 % der
   gemeldeten) geändert wären (`brake_changed` von `brake_reported`). Dann ist `need_text` leer und es gibt
   **keine Phase 2**. Direkt weiter mit 7: finalize setzt alle betroffenen Normen auf ungeprüft
   (`Notbremse`), blendet nichts aus und nennt die Zahl im Fehlertext des Laufs.
   **Sonst**, wenn `need_text` nicht leer ist: `node tools/daily/federal-check.mjs phase2 <Nummern aus need_text>`,
   dann `content/daily/bund/phase2.sql` lesen und ausführen (Texte nur für diese Normen; die Datenbank prüft
   den Hash). Erwartet: `invalid_hash` leer und `still_without_text` 0. Sonst `phase2.sql` einmal erneut
   unverändert übergeben; bleibt es dabei, trotzdem weiter mit 7 (Normen ohne Text wertet finalize als
   ungeprüft, nicht als geändert) und in der Bilanz vermerken.
7. `content/daily/bund/finalize.sql` lesen und ausführen (`finalize_norm_check` für den offenen Lauf).
   Ergebnis notieren (ok/changed/unchecked; bei `failed` und Fehlertext `Notbremse: …` die Zahl). Nach einer
   Notbremse nichts weiter an der Wochenprüfung tun: Die gebremsten Normen aller Quellen erscheinen **in dieser
   Sitzung** in Schritt 3 mit `check_error = 'Notbremse'`. Ungeprüft gebliebene Normen holt Schritt 7 am Ende
   der Sitzung einmal nach.

Bricht etwas ab, bevor `finalize.sql` lief: höchstens einmal neu ab 1. beginnen, sonst in der Bilanz
vermerken. Nie `finalize.sql` ohne Phase 1 ausführen (alle Normen würden „kein Ergebnis“ und zählen
ungeprüft). Fehlt eine Norm in ihrer amtlichen Quelle (gesetze-im-internet.de, gesetze-bayern.de, EUR-Lex, KBA),
meldet Phase 1 sie als `missing`: finalize setzt sie auf `pending_hash = 'weggefallen'` und blendet ihre Karten
aus. Die Ersatzquelle kann einen Wegfall nie belegen (dort fehlend = ungeprüft). Fällt der Wochenlauf aus, blendet
nach 8 Tagen das Sicherheitsnetz aus; der nächste erfolgreiche Lauf gibt die Karten frei.

## Schritt 1: Arbeitsliste

`node tools/daily/worklist.mjs content/daily/worklist.sql`, dann `content/daily/worklist.sql` lesen und ausführen.
Ergebnis: `changedNorms`, `openReports`, `staleCandidates`, `newLaws`. Nach jeder Operationsdatei, die Karten
oder Normen ändert, kannst du die Arbeitsliste erneut ausführen, um den Stand zu sehen.

## Schritt 2: Nichts zu tun?

Sind alle vier Listen leer: Schritte 3 bis 6 entfallen, weiter mit **Schritt 7 (Nachabruf)**, dann **Schritt 8**
(Folgen des Nachabrufs) und Schritt 9 (Bilanz). Hat der Nachabruf Normen geändert, als fehlend gemeldet oder gebremst,
arbeitest du sie in Schritt 8 in derselben Sitzung ab (Schritte 3 bis 5); die Bilanz nennt dann den Endstand und die
Arbeit aus Schritt 8, nicht „Nichts zu tun“. Nur wenn auch Schritt 8 nichts zu tun hatte, lautet die Bilanz
`{"op": "claude_run", "cards_fixed": 0, "cards_released": 0, "reports_unfounded": 0, "cards_noted": 0, "laws_built": 0, "summary": "Nichts zu tun"}`
(an `summary` hängst du das Endergebnis der Wochenprüfung samt Nachabruf an, z. B. „Nichts zu tun. Wochenprüfung:
274 ok; Nachabruf: 45 von 45 erreicht“). Sonst weiter mit Schritt 3.

## Schritt 3: staleCandidates (selbst prüfen)

Jede Norm mit `check_error = 'Notbremse'`, aus allen Quellen. Ungeprüfte oder `stale` Normen ohne Notbremse
stehen nicht in der Liste: Sie holt einmal gesammelt der Nachabruf am Ende der Sitzung (Schritt 7) nach, nicht
einzeln mit `norm-fetch.mjs`/`manual_check`; danach greifen 7-Tage-Regel und 8-Tage-Sicherheitsnetz von selbst.

- **Notbremse immer prüfen (R15):** Jede Norm mit `check_error = 'Notbremse'` prüfst du **in derselben
  Sitzung** selbst, gleich aus welcher Quelle (gii, bayern, eu, kba) und wie viele aus einer Quelle stammen:
  Text mit `norm-fetch.mjs` holen und `manual_check`. Viele Normen einer Quelle können auf einen
  Parserfehler hindeuten: Dann ergibt `manual_check` `changed`, die Karten werden ausgeblendet (sichere Richtung)
  und erscheinen in Schritt 4; zusätzlich in der Bilanz vermerken („Notbremse bei <Quelle>, Parser prüfen“).
  Bleibt eine gebremste Norm länger als 7 Tage ungeprüft (also auch im nächsten Wochenlauf), blendet die
  Datenbank ihre Karten ohnehin aus.
- Texte holen (`norm-fetch.mjs`, Ziele mit `source` und `ref` aus der Liste), dann je Norm
  `{"op": "manual_check", "norm_id": "…", "source": "…", "ref": "…", "from": "content/daily/normen.json"}`.
  Ergebnis `ok` = Karten mit 7-Tage-Vermerk werden automatisch wieder aktiv; `changed` = die Norm steht danach
  in `changedNorms` (Schritt 1 erneut ausführen).
- Nicht erreichbar: nichts tun (die 7-Tage-Regel greift automatisch). Als fehlend gemeldet: nicht über
  `manual_check` (kann keinen Wegfall eintragen); in der Bilanz vermerken.

## Schritt 4: changedNorms (Karten an den neuen Text anpassen)

Für jede Norm: `text` (bisher) mit `pending_text` (neu) vergleichen, dann jede verknüpfte Karte prüfen.

- **Karte passt weiterhin:** unverändert lassen, aber in `activate` aufnehmen (Zweitprüfung trotzdem).
- **Karte anpassbar:** neuen Inhalt schreiben (`card_update`), Zweitprüfung gegen `pending_text`.
- **Nicht sicher möglich:** `card_note` mit Begründung; Karte bleibt ausgeblendet und gehört nicht in `activate`.
- Danach `{"op": "take_over", "norm_id": "…", "activate": [alle korrigierten bzw. geprüften Karten]}`.
  `take_over_norm` verlangt jede ausgeblendete Karte ohne Vermerk in `activate`; aktiv wird eine Karte nur,
  wenn keine ihrer Normen `pending_hash` hat oder `stale` ist (sonst bleibt sie aus, bis auch die andere Norm
  übernommen ist).
- Karte mit `hidden_report` und offener Meldung: Meldung zuerst nach Schritt 5 gegen `pending_text`
  behandeln und erledigen (`resolve_report`, in derselben Datei **vor** `take_over`), dann die Karte in
  `activate` aufnehmen. Eine Karte mit noch offener Meldung schaltet `take_over_norm` nie frei.
- **Karten mit Vermerk** (`auto_fix_note` gesetzt) **nie** in `activate`, außer du hast die Karte in dieser
  Sitzung selbst korrigiert: dann in derselben Operationsdatei `card_update` mit `"auto_fix_note": null`, danach
  `take_over` mit der Karte in `activate`. `take_over_norm` schaltet eine Karte mit Vermerk nie frei und verlangt
  sie auch nicht in `activate`.
- **Vermerk „Vom Admin ausgeblendet“:** Diese Karte hat der Admin bewusst ausgeblendet. **Nie freischalten**,
  nie den Vermerk ändern oder löschen (`card_update`/`card_note` mit Vermerk brechen dafür ab). Inhalt nur
  anpassen, wenn nötig (`card_update` **ohne** `auto_fix_note`); die Karte bleibt aus, bis der Admin sie aktiv setzt.
- **Wann eine Karte mit Vermerk wieder aufgegriffen wird (M4):** nur, wenn sich eine ihrer Normen erneut ändert
  (sie steht dann mit neuem `pending_text` in `changedNorms`) oder eine Meldung jünger ist als die letzte
  Änderung der Karte (`openReports`). Dann prüfst du sie wie oben neu: Ist sie jetzt sicher anpassbar,
  `card_update` mit `"auto_fix_note": null` und in `activate` (Zweitprüfung vorher); sonst bleibt der Vermerk,
  ggf. mit neuer Begründung (`card_note`). Ohne solchen Anlass bleibt eine Karte mit Vermerk unberührt; ihre
  Norm übernimmst du trotzdem (`take_over` ohne diese Karte).
- Korrekturen und `take_over` einer Norm gehören in **eine** Operationsdatei (atomar). Bricht die Sitzung
  vorher ab, bleibt die Norm offen und die Karten ausgeblendet; die nächste Sitzung macht weiter.

**Weggefallene Norm** (`weggefallen: true`, `pending_text` leer): **nie `take_over`** (verweigert). Für jede
Karte ohne Vermerk:
- Nachfolgenorm in der amtlichen Quelle ermitteln. Ist sie sicher: Text holen (`norm-fetch.mjs`), falls noch
  nicht vorhanden `norm_upsert` (Ergebnis nennt die neue `norm_id`), dann in einer zweiten Operationsdatei
  `card_norms` (`add` Nachfolger, `remove` weggefallene Norm), `card_update` auf den neuen Text und
  `manual_check` des Nachfolgers. Ergibt dieser `ok`, wird die Karte aktiv, sobald keine ihrer Normen
  offen oder `stale` ist. Zweitprüfung vorher.
- Sonst `card_note` mit Begründung (z. B. „§ 3 weggefallen, Nachfolgeregelung unklar“).

## Schritt 5: openReports (Meldungen)

Je Meldung die Karte gegen den Normtext prüfen (`norm_texts`; hat eine Norm `pending_text`, gegen diesen).

- **Meldung begründet:** Karte korrigieren (`card_update`), Zweitprüfung, dann
  `{"op": "resolve_report", "id": "…", "status": "fixed", "resolution": "<was korrigiert wurde>"}`.
- **Meldung unbegründet:** Karte unverändert. **Vor dem Erledigen** prüft der unabhängige Subagent die Karte
  gegen den Normtext und den Meldetext (`resolve_report` schaltet sie sonst ungeprüft frei). Bestätigt er
  die Karte: `{"op": "resolve_report", "id": "…", "status": "rejected", "resolution": "<Begründung mit Fundstelle>"}`.
  Beanstandet er sie: wie „Meldung begründet“ (korrigieren) oder „Nicht sicher entscheidbar“ (Vermerk).
- **Nicht sicher entscheidbar:** `card_note` mit Begründung und Meldung mit `fixed` und Verweis auf den
  Vermerk erledigen („Vermerk gesetzt: …“).
- Freischalten wie in `src/admin/Reports.tsx`: `resolve_report` schaltet eine Karte nur aus `hidden_report`
  frei, und nur wenn sie keinen Vermerk hat, keine weitere Meldung offen ist und keine ihrer Normen
  `pending_hash` hat oder `stale` ist. Sonst bleibt sie ausgeblendet bis zur Übernahme (Schritt 4).
- Karte mit Vermerk „Vom Admin ausgeblendet“: Meldung prüfen und erledigen wie oben (Inhalt ggf. per
  `card_update` **ohne** `auto_fix_note` korrigieren); die Karte bleibt ausgeblendet, den Vermerk nie anfassen.

## Schritt 6: newLaws (Gesetze ohne Karten)

- Amtliche Quelle ermitteln: gesetze-im-internet.de, gesetze-bayern.de oder EUR-Lex. Liegt sie woanders:
  keine Karten, sondern `{"op": "law_note", "law_id": "…", "auto_fix_note": "<Begründung>"}`.
- Sonst Karten nach den Regeln aus Teil 2 (`docs/superpowers/specs/2026-12-20-lernapp-teil2-karten-design.md`,
  Abschnitte Entscheidungen/Kartenmix und Prüfung): 20–30 Karten, etwa ein Drittel Fallkarten (PAG/StPO mehr),
  Streifenpraxis, Fundstelle in `norm_ref`, **kein „Stand“, kein Datum**.
- Normtexte mit `node tools/content/fetch-norms.mjs <Gesetz> --source <quelle> "<Fundstelle>" …` holen
  (schreibt `content/<datei>.norms.json` mit Quelle und Normtexten; `<datei>` ist der Kurzname klein, Umlaute
  umschrieben, `/` und Leerzeichen als `-`). `<Gesetz>` ist genau der `short_name` aus `newLaws`. `--source` ist
  für ein vom Admin angelegtes Gesetz Pflicht: `gii:<kürzel>` (gesetze-im-internet.de, Kürzel aus der URL,
  z. B. `gii:waffg_2002`), `bayern:<dokument>` (gesetze-bayern.de, z. B. `bayern:BayPAG`) oder `eu:<celex>`
  (konsolidierte Fassung, z. B. `eu:02019R0947`). Fest hinterlegte Gesetze brauchen es nicht.
- Karten in `content/<datei>.json` als `{"law": "<Gesetz>", "cards": […]}` schreiben, **ohne `norms`**:
  `check-cards.mjs` übernimmt Normen und Quelle unverändert aus `content/<datei>.norms.json` (nie Normtexte
  oder Hashes abtippen). Jede Karte nennt in `norms` die Fundstellen genau wie in der Normdatei.
  Zweitprüfung aller Karten gegen die Normtexte, dann `node tools/content/check-cards.mjs <datei>` (prüft mit
  `validateLawFile`, schreibt `content/<datei>.load.sql`). Datei lesen und unverändert ausführen. Das Lade-SQL
  legt nur neue Normen an (bestehende nie überschreiben), lädt die Karten und setzt das Gesetz auf `active`
  (vorher `pending_generation`, für Lernende unsichtbar). Nur für ein Gesetz **ohne Karten**: Es bricht mit
  „Ladesperre“ ab, wenn das Gesetz schon echte Karten hat (dann nichts geändert; nicht umgehen, kein
  `--rebuild`, in der Bilanz vermerken).
- **Scheitert Schritt 6** (Quelle nicht ermittelbar, Normen nicht abrufbar, `check-cards.mjs` meldet Fehler, die
  du nicht sicher beheben kannst, Lade-SQL bricht ab): `{"op": "law_note", "law_id": "…", "auto_fix_note":
  "<Grund>"}`. Damit fällt das Gesetz aus `newLaws`, und die nächste Sitzung beginnt nicht jede Woche neu; der
  Admin sieht den Grund. Nie umgehen (keine abgetippten Normtexte, keine andere Quelle).

## Schritt 7: Nachabruf ungeprüfter Normen (genau einmal, am Ende)

Normen, die Schritt 0 nicht erreicht hat (Status `unchecked`, z. B. Verbindungs-Timeout bei
gesetze-im-internet.de ohne Ersatzquelle), werden am Ende derselben Sitzung **genau einmal** erneut abgerufen.
Ohne das würde ein zweiter Ausfall in der Folgewoche das 8-Tage-Netz auslösen. Nur nach einem Schritt 0, der mit
`finalize.sql` abgeschlossen wurde (sonst entfällt der Nachabruf; in der Bilanz vermerken).

1. `node tools/daily/federal-check.mjs retry` **immer im Hintergrund starten**, mit `run_in_background: true` und
   `timeout: 3600000` (fest; deckt den ungünstigsten Fall von etwa 45 Minuten ab), ohne `sleep`-Abfragen. **Nie im
   Vordergrund** (dort bricht er nach spätestens 10 Minuten ab). Wird der Befehl trotzdem abgebrochen (Timeout,
   kein `retry1.sql` geschrieben): **keinen zweiten `retry` starten**, die Normen bleiben ungeprüft; in der Bilanz
   vermerken („Nachabruf abgebrochen: …“) und weiter mit Schritt 9. Das Skript nimmt aus `content/daily/bund/state.json` die Normen mit Status
   `unchecked`, wartet, bis seit dem ersten Abruf mindestens 15 Minuten vergangen sind, und ruft sie mit denselben
   Wiederholungen (bis zu 20 Minuten je Quelle, Ersatzquelle wie in Schritt 0) erneut ab. Meldet es „Keine
   ungeprüften Normen: kein Nachabruf nötig“: weiter mit Schritt 9. Meldet es „schon gelaufen“: nicht umgehen,
   weiter mit Schritt 9 (genau einmal je Lauf).
2. `content/daily/bund/retry1.sql` lesen und ausführen. Prüfe `run_ok` true. **Ist `run_ok` false** oder bricht
   `retry1.sql`, `retry2.sql` oder später `finalize-retry.sql` mit einem Fehler ab (z. B. „keine ungeprüften Normen
   (mehr)“ oder Platzhalterprüfung): Der Block ist atomar, es wurde **nichts geändert**; die Normen bleiben
   ungeprüft. Nicht wiederholen und nichts von Hand nachbessern, sondern das Problem in der Bilanz vermerken und
   weiter mit Schritt 9. Sonst: Die Datenbank wertet nur Normen aus,
   die genau dieser Lauf als ungeprüft gesetzt hat (`not_eligible` nennt die übrigen; Notbremse-Normen gehören zu
   Schritt 3). **Notbremse** (`brake` true): kein Teil 2, direkt 4. **Sonst**, wenn `need_text` nicht leer ist:
3. `node tools/daily/federal-check.mjs retry2 <Nummern aus need_text>`, dann `content/daily/bund/retry2.sql` lesen
   und ausführen. Erwartet: `invalid_hash` leer und `still_without_text` 0 (sonst einmal unverändert erneut übergeben;
   bleibt es dabei, trotzdem weiter: ohne Text bleibt die Norm ungeprüft).
4. `content/daily/bund/finalize-retry.sql` lesen und ausführen (`finalize_norm_retry`). Jede wieder erreichte Norm
   wird genau wie in Schritt 0 behandelt: unverändert → geprüft, Karten mit 7-Tage-Vermerk wieder frei; geändert →
   offene Änderung, Karten ausgeblendet; fehlend → `weggefallen`; gebremst → `Notbremse`. Die Zähler des Laufs
   (Kasten „Letzte Prüfung“) zeigen danach den Endstand. Ergebnis notieren.

## Schritt 8: Folgen des Nachabrufs abarbeiten

Hat der Nachabruf Normen geändert, als fehlend gemeldet oder gebremst: Arbeitsliste erneut ausführen (Schritt 1) und
die **neu hinzugekommenen** Einträge nach Schritt 3 (Notbremse), Schritt 4 (geänderte und weggefallene Normen) und
Schritt 5 (Meldungen zu deren Karten) bearbeiten, mit denselben Regeln und Zweitprüfung. Kein weiterer Nachabruf.
Hat der Nachabruf nur `ok` oder weiter ungeprüft ergeben: nichts zu tun.

## Schritt 9: Bilanz

Eine Operationsdatei mit `claude_run`: `cards_fixed` (korrigierte Karten), `cards_released` (freigeschaltete
Karten), `reports_unfounded` (abgelehnte Meldungen), `cards_noted` (neue Vermerke), `laws_built` (neue
Gesetze), `summary` (kurz: Endstand der Wochenprüfung **nach dem Nachabruf** – ok/geändert/ungeprüft wie im
Ergebnis von `finalize-retry.sql` bzw. `finalize.sql` –, was geändert wurde, was offen bleibt). Ausführen. Ende.

## Merkliste

- Nur amtliche Quellen. Werte (TBNR, Euro, Punkte, Fahrverbot) nie aus dem Gedächtnis.
- Nie committen oder pushen. Edge Function nie ändern oder deployen.
- SQL nur aus Dateien, unverändert übergeben.
- Arbeitsdateien nur in `content/`.
- `npm ci` einmal ganz am Anfang. Befehle nur in den festen Formen und immer mit Argumenten
  (`node tools/daily/…`, `node tools/content/…`, `git status --short`, `git log --oneline -5`), kein `node -e`.
- Phase 1 und Nachabruf (`retry`) im Hintergrund (`run_in_background`), ohne `sleep`-Abfragen. Nachabruf genau
  einmal, am Ende.
- Nur Projekt `ncxluhrsnjvjgcbgijzr`.
