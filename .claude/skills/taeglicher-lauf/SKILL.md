---
name: taeglicher-lauf
description: Runbook der täglichen Claude-Sitzung (05:17 Europe/Berlin) für Police2Learn – Bundesprüfung, geänderte Normen, Meldungen, neue Gesetze, Bilanz. Nur im Supabase-Projekt ncxluhrsnjvjgcbgijzr.
---

# Täglicher Lauf

Du bist die tägliche, unbeaufsichtigte Sitzung. Arbeite die Schritte **in dieser Reihenfolge** ab. Niemand
beantwortet Rückfragen: Was nicht sicher geht, bekommt einen Vermerk (`auto_fix_note`) und bleibt ausgeblendet.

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
- **Node** immer mit `NODE_USE_ENV_PROXY=1` (die Skripte starten sich sonst selbst damit neu). Fehlt
  `node_modules` (frische Sitzung), zuerst `npm ci`.
- **Arbeitsdateien** nur unter `content/daily/` (gitignoriert) oder im Scratch-Verzeichnis. Karteninhalte und
  Normtexte nie ins Repository.
- **Nie** committen oder pushen. Die Edge Function nie ändern oder deployen. Keine Migrationen.
- **Nur amtliche Quellen** (gesetze-im-internet.de, gesetze-bayern.de, EUR-Lex/Cellar, KBA, ersatzweise
  rechtsinformationen.bund.de). **TBNR, Euro-Beträge, Punkte, Fahrverbote nie aus dem Gedächtnis**, nur aus
  dem Normtext in der Datenbank bzw. dem frisch abgerufenen amtlichen Text.
- **Zweitprüfung:** Jede geänderte, freigeschaltete oder neue Karte prüft vor dem Freischalten ein
  unabhängiger Subagent gegen den Normtext (bei offener Änderung gegen `pending_text`). Gib ihm Karte und
  Normtext, nicht deine Begründung. Beanstandet er etwas, korrigierst du oder setzt einen Vermerk.

So führst du eine Operationsdatei aus:
1. Operationen als JSON-Liste schreiben, z. B. `content/daily/ops-1.json`.
2. `NODE_USE_ENV_PROXY=1 node tools/daily/sql.mjs content/daily/ops-1.json content/daily/ops-1.sql`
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
`NODE_USE_ENV_PROXY=1 node tools/daily/norm-fetch.mjs content/daily/ziele.json content/daily/normen.json`
(bis zu 20 Minuten Wiederholung je Quelle; für StVO, BKatV, AufenthG, FreizügG/EU und LuftVO ersatzweise
rechtsinformationen.bund.de).

## Schritt 0: Bundesprüfung (immer zuerst)

Prüft alle Normen mit `source` `gii:*` und Karte. gesetze-im-internet.de ist unzuverlässig (30–50 % der
Abrufe gelingen); das Skript wiederholt je Quelle bis zu 20 Minuten.

1. `NODE_USE_ENV_PROXY=1 node tools/daily/federal-check.mjs prepare`
2. `content/daily/bund/start.sql` lesen und ausführen. Es schließt einen liegen gebliebenen Bundeslauf als
   Fehler, ruft `start_federal_check()` auf und liefert `{run_id, targets, md5}`.
3. Dieses Ergebnisobjekt (nur das Objekt mit `run_id`, `targets`, `md5`) unverändert als
   `content/daily/bund/targets.json` speichern. Das ist die einzige Abschrift; die Prüfsumme sichert sie.
   Meldet Schritt 4 „Prüfsumme passt nicht“: Ergebnis erneut speichern, nicht von Hand korrigieren.
4. `NODE_USE_ENV_PROXY=1 node tools/daily/federal-check.mjs phase1` (kann bis etwa 25 Minuten dauern; mit
   ausreichendem Timeout bzw. im Hintergrund starten und abwarten).
5. `content/daily/bund/phase1.sql` lesen und ausführen. Es enthält keine Normtexte, nur Nummern und
   Hash-Präfixe; die Datenbank vergleicht selbst. Prüfe im Ergebnis: `md5_ok` true, `unmatched` und
   `not_in_file` leer.
6. Ist `need_text` nicht leer: `NODE_USE_ENV_PROXY=1 node tools/daily/federal-check.mjs phase2 <Nummern aus need_text>`,
   dann `content/daily/bund/phase2.sql` lesen und ausführen (Texte nur für diese Normen; die Datenbank prüft
   den Hash). `still_without_text` muss 0 sein, `invalid_hash` leer; sonst `phase2.sql` erneut unverändert
   übergeben. Bei mehr als 10 Nummern gehen nur 11 Texte mit: Die Notbremse greift dann ohnehin.
7. `content/daily/bund/finalize.sql` lesen und ausführen (`finalize_norm_check` für den offenen Bundeslauf).
   Ergebnis notieren (ok/changed/unchecked, Notbremse).

Bricht etwas ab, bevor `finalize.sql` lief: neu ab 2. beginnen. Nie `finalize.sql` ohne Phase 1 ausführen
(alle Bundesnormen würden „kein Ergebnis“ und zählen ungeprüft). Fehlt eine Norm bei gesetze-im-internet.de,
meldet Phase 1 sie als `missing`: finalize setzt sie auf `pending_hash = 'weggefallen'` und blendet ihre
Karten aus. Die Ersatzquelle kann einen Wegfall nie belegen (dort fehlend = ungeprüft).

## Schritt 1: Arbeitsliste

`NODE_USE_ENV_PROXY=1 node tools/daily/worklist.mjs`, dann `content/daily/worklist.sql` lesen und ausführen.
Ergebnis: `changedNorms`, `openReports`, `staleCandidates`, `newLaws`. Nach jeder Operationsdatei, die Karten
oder Normen ändert, kannst du die Arbeitsliste erneut ausführen, um den Stand zu sehen.

## Schritt 2: Nichts zu tun?

Sind alle vier Listen leer: Operationsdatei mit genau einer Operation
`{"op": "claude_run", "cards_fixed": 0, "cards_released": 0, "reports_unfounded": 0, "cards_noted": 0, "laws_built": 0, "summary": "Nichts zu tun"}`
(an `summary` darfst du das Ergebnis der Bundesprüfung anhängen, z. B. „Nichts zu tun. Bundesprüfung: 183 ok“).
Ausführen. Ende.

## Schritt 3: staleCandidates (selbst prüfen)

Normen außerhalb von gesetze-im-internet.de, seit mehr als 3 Tagen ungeprüft oder `stale`, sowie jede Norm mit
`check_error = 'Notbremse'`.

- **Notbremse zuerst bewerten:** Betrifft sie viele Normen einer Quelle, spricht das für einen geänderten
  Seitenaufbau oder Parserfehler, nicht für Gesetzesänderungen. Dann keine manuelle Prüfung; in der Bilanz
  vermerken („Notbremse bei <Quelle>, Parser prüfen“). Nur einzelne, plausible Änderungen prüfst du.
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
  behandeln und erledigen (`resolve_report`), dann die Karte in `activate` aufnehmen.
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
- **Meldung unbegründet:** Karte unverändert,
  `{"op": "resolve_report", "id": "…", "status": "rejected", "resolution": "<Begründung mit Fundstelle>"}`.
- **Nicht sicher entscheidbar:** `card_note` mit Begründung und Meldung mit `fixed` und Verweis auf den
  Vermerk erledigen („Vermerk gesetzt: …“).
- Freischalten wie in `src/admin/Reports.tsx`: `resolve_report` schaltet eine Karte nur aus `hidden_report`
  frei, und nur wenn sie keinen Vermerk hat, keine weitere Meldung offen ist und keine ihrer Normen
  `pending_hash` hat oder `stale` ist. Sonst bleibt sie ausgeblendet bis zur Übernahme (Schritt 4).

## Schritt 6: newLaws (Gesetze ohne Karten)

- Amtliche Quelle ermitteln: gesetze-im-internet.de, gesetze-bayern.de oder EUR-Lex. Liegt sie woanders:
  keine Karten, sondern `{"op": "law_note", "law_id": "…", "auto_fix_note": "<Begründung>"}`.
- Sonst Karten nach den Regeln aus Teil 2 (`docs/superpowers/specs/2026-12-20-lernapp-teil2-karten-design.md`,
  Abschnitte Entscheidungen/Kartenmix und Prüfung): 20–30 Karten, etwa ein Drittel Fallkarten (PAG/StPO mehr),
  Streifenpraxis, Fundstelle in `norm_ref`, **kein „Stand“, kein Datum**.
- Normtexte mit `NODE_USE_ENV_PROXY=1 node tools/content/fetch-norms.mjs <Gesetz> "<Fundstelle>" …` holen
  (schreibt `content/<datei>.norms.json`). Jede Norm braucht `source`; ohne Angabe gilt die Quelle des
  Gesetzes. Im Tatbestandskatalog muss jede Nicht-TBNR-Norm `source` angeben.
- Karten in `content/<datei>.json` schreiben, Zweitprüfung aller Karten gegen die Normtexte, dann
  `NODE_USE_ENV_PROXY=1 node tools/content/check-cards.mjs <datei>` (prüft mit `validateLawFile`, schreibt
  `content/<datei>.load.sql` mit `buildLoadSql`). Datei lesen und unverändert ausführen. Nur für ein Gesetz
  **ohne Karten** (das Lade-SQL ersetzt die Karten des Gesetzes).

## Schritt 7: Bilanz

Eine Operationsdatei mit `claude_run`: `cards_fixed` (korrigierte Karten), `cards_released` (freigeschaltete
Karten), `reports_unfounded` (abgelehnte Meldungen), `cards_noted` (neue Vermerke), `laws_built` (neue
Gesetze), `summary` (kurz: Bundesprüfung, was geändert wurde, was offen bleibt). Ausführen. Ende.

## Merkliste

- Nur amtliche Quellen. Werte (TBNR, Euro, Punkte, Fahrverbot) nie aus dem Gedächtnis.
- Nie committen oder pushen. Edge Function nie ändern oder deployen.
- SQL nur aus Dateien, unverändert übergeben.
- Arbeitsdateien nur in `content/` oder im Scratch-Verzeichnis.
- Nur Projekt `ncxluhrsnjvjgcbgijzr`.
