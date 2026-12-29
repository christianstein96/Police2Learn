# Design Teil 3: Täglicher Normabgleich und tägliche Claude-Sitzung

Gehört zu: `2026-12-19-lernapp-design.md` (Abschnitte 5.1, 8, 9). Baut auf Teil 2 auf
(`2026-12-20-lernapp-teil2-karten-design.md`) und berücksichtigt
`docs/superpowers/notes/2026-12-22-hinweise-fuer-teil3.md`.

## Zweck und Warum
Der Auftraggeber (Bayerische Landespolizei, Streifendienst) will nichts selbst prüfen. Alle gehen davon aus,
dass die Gesetze in der App aktuell sind. Teil 3 sorgt dafür, ohne dass jemand zuschaut:

- Geänderte Normen fallen jeden Tag automatisch auf.
- Betroffene Karten verschwinden sofort aus dem Lernen.
- Eine tägliche Claude-Sitzung korrigiert sie, prüft Fehlermeldungen und baut Karten für neu angelegte Gesetze.

## Ziele
1. **Nächtlicher Abgleich (ohne Claude)**
   - Läuft jede Nacht.
   - Holt für jede Norm, auf die mindestens eine Karte verweist, den aktuellen Text aus der offiziellen
     Quelle und vergleicht den Hash mit dem gespeicherten.
   - Ergebnis je Norm: `ok`, `changed` oder `unchecked` (Quelle nicht erreichbar oder Netzfehler).
   - Bei `changed`: Der neue Text wird gespeichert. Alle verknüpften aktiven Karten erhalten den Status
     `hidden_law_change` und werden damit nicht mehr abgefragt.
   - Bei `unchecked`: Die Karten bleiben aktiv. Die nächste Nacht prüft erneut.
   - Dauerhaft `unchecked` (Auftraggeber: „Ja passt“):
     - Ab 3 Tagen holt die Claude-Sitzung den Normtext selbst aus der offiziellen Quelle und vergleicht.
       Ist er unverändert, gilt die Norm als `ok`. Ist er geändert, folgt Ablauf a.
     - Ab 7 Tagen ohne erfolgreiche Prüfung, ob nachts oder durch Claude, werden die verknüpften aktiven
       Karten auf `hidden_law_change` gesetzt und bekommen den Vermerk „Quelle seit 7 Tagen nicht
       prüfbar“. Ist die Quelle wieder prüfbar und der Text unverändert, werden sie wieder aktiv.
2. **Tägliche Claude-Sitzung (einmal täglich, über das Claude-Konto des Auftraggebers)**
   - Sie läuft nach dem Abgleich und arbeitet drei Dinge ab:
     a. Wegen Gesetzesänderung ausgeblendete Karten: an den neuen Normtext anpassen, den gespeicherten
        Normtext und Hash auf den neuen Stand setzen und die Karte freischalten.
     b. Offene Fehlermeldungen: gegen den Normtext prüfen. Danach die Karte korrigieren oder unverändert
        freischalten. Beide Wege bekommen eine kurze Begründung (`resolution`).
     c. Neu angelegte Gesetze, also Gesetze ohne Karten: offizielle Quelle ermitteln, 20–30 Karten nach den
        Regeln aus Teil 2 bauen und die Normen speichern. Ab dann prüft der Abgleich das Gesetz mit.
   - Was sie nicht sicher korrigieren kann, bleibt ausgeblendet und bekommt einen Vermerk mit Begründung
     („konnte nicht automatisch korrigiert werden“). Beispiele: eine aufgehobene Norm, eine Meldung, die nur
     mit Ermessen zu beantworten ist. Entscheidung des Auftraggebers: Variante a, „das was du sagst“.
3. **Kasten „Letzte Prüfung“ in der Admin-Ansicht** (Auftraggeber: „ja passt“). Er zeigt:
   - wann der Abgleich zuletzt gelaufen ist
   - wie viele Normen ok, geändert oder ungeprüft sind
   - welche Normen seit mehr als 3 Tagen ungeprüft sind
   - wann die Claude-Sitzung zuletzt gelaufen ist, mit Kurzbilanz, z. B. „3 Karten korrigiert,
     1 Meldung unbegründet, 1 Karte braucht dich“
   - Karten mit Vermerk „konnte nicht automatisch korrigiert werden“, mit Link in den Karten-Editor
   - Gesetze mit Vermerk, etwa „keine prüfbare amtliche Quelle“
4. Die Kollegen verbrauchen kein Claude-Kontingent. Die Sitzung läuft genau einmal täglich, unabhängig
   von der Nutzerzahl.

## Nicht-Ziele
- Keine E-Mail- oder Push-Benachrichtigungen. Informiert wird nur in der App.
- Kein „Stand“ und kein Prüfdatum auf den Karten.
- Keine manuelle Freigabe einzelner Karten durch den Auftraggeber.
- Keine Änderung am Lernablauf für Lernende.

## Anti-Ziele (Fehlschlag, auch wenn es technisch läuft)
- Eine Karte mit veraltetem oder falschem Inhalt wird abgefragt.
- Lernstand geht verloren: Karten werden gelöscht und neu angelegt statt an Ort und Stelle geändert
  (Hinweis I2).
- Der Abgleich steht still oder meldet „alles ok“, obwohl er nicht geprüft hat. „Ungeprüft“ darf nie als
  „ok“ erscheinen.
- Die Claude-Sitzung hängt an Freigabe-Abfragen, die niemand beantwortet.
- Karteninhalte oder Normtexte landen im Repository.

## Ansätze
- **A) Supabase Edge Function, zeitgesteuert über pg_cron: gewählt** vom Auftraggeber („Ja A“).
  - Läuft bei den Daten.
  - Der Auftraggeber muss keinen Schlüssel übergeben.
  - Nicht von GitHubs 60-Tage-Abschaltung betroffen.
  - Kosten: Die Abrufwerkzeuge werden für Deno angepasst. Der Abgleich läuft in Etappen, weil Funktionen
    zeitlich begrenzt sind.
- **B) GitHub Actions mit den vorhandenen Node-Werkzeugen: verworfen.**
  - Der Service-Schlüssel müsste in GitHub hinterlegt werden.
  - Zeitgesteuerte Abläufe in öffentlichen Repos werden nach 60 Tagen ohne Commit abgeschaltet.
- **C) Die Claude-Sitzung macht den Abgleich mit: verworfen.**
  - Täglich hoher Kontingentverbrauch.
  - Keine zweite Instanz, die einen Ausfall bemerkt.
- Für die Claude-Sitzung gibt es nur einen sinnvollen Weg: ein geplanter Auftrag (Claude Code
  Scheduled Task) im Konto des Auftraggebers, mit diesem Repository und dem Supabase-Connector.

## Festgelegtes Wie

### Erreichbarkeit zuerst
Erster Bauschritt: Eine minimale Edge Function ruft je eine Norm aus jeder Quelle ab:
- gesetze-im-internet.de
- gesetze-bayern.de
- EUR-Lex/Cellar
- KBA

Erreicht Supabase eine Quelle nicht zuverlässig, wird nicht weitergebaut, bevor der Auftraggeber
gefragt wurde. Das wurde ihm zugesagt.

### Datenmodell (neue Migration)
- `norms` bekommt neue Spalten:
  - `source`: welche Abrufroutine zuständig ist, z. B. `gii:stgb`, `bayern:BayPAG`, `eu:32019R0947`,
    `kba` (Hinweis M1). Die Spalte wird einmalig für alle bestehenden Normen befüllt.
  - `checked_at`: letzter Abrufversuch
  - `check_status`: `ok`, `changed` oder `unchecked`
  - `unchecked_since`: Beginn einer Serie von `unchecked`
  - `pending_text` und `pending_hash`: neuer Text bei `changed`, bis die Claude-Sitzung ihn übernimmt
- `fetched_at` bleibt der Zeitpunkt, zu dem der gespeicherte Text abgerufen wurde (Hinweis M3).
- `cards` bekommt `auto_fix_note text`, den Vermerk, wenn Claude die Karte nicht sicher korrigieren konnte.
- `laws` bekommt `auto_fix_note text` für ein neues Gesetz ohne prüfbare Quelle.
- Neue Tabelle `check_runs`: eine Zeile je nächtlichem Lauf.
  - Felder: Start, Ende, je ein Zähler für ok, changed und unchecked, Fehlertext.
  - Nur für Admins lesbar.
- Neue Tabelle `claude_runs`: eine Zeile je Claude-Sitzung.
  - Felder: Zeitpunkt, Zähler für korrigierte Karten, freigeschaltete Karten, unbegründete Meldungen,
    Karten mit Vermerk, neue Gesetze; Kurztext.
  - Nur für Admins lesbar.
- RLS wie in 0006: nur Admin. Die Edge Function arbeitet mit der Service-Rolle.
  Der Service-Schlüssel kommt nie ins Repository.

### Nächtlicher Abgleich
- **Zeitplan:** pg_cron startet ihn um 02:00 Uhr Europe/Berlin. pg_net ruft die Edge Function je Quelle
  bzw. Gesetz einzeln auf, damit kein Aufruf das Zeitlimit reißt.
- **Was geprüft wird:** nur Normen mit mindestens einer verknüpften Karte (Hinweis M6).
- **Vergleich:** Es zählt nur der Hash von `normalizeNormText`. URLs werden nie verglichen (Hinweis M5).
  Normalisierung und Hash sind dieselben wie in Teil 2.
- **Probelauf vor dem Scharfschalten:** Die Edge Function hat einen Probemodus, der nichts schreibt und nichts
  ausblendet. Bevor pg_cron aktiviert wird, lässt der Builder sie über den Connector einmal gegen alle
  gespeicherten Normen laufen. Erwartet wird „alle ok oder ungeprüft, keine Änderung“. Jede gemeldete
  Änderung wird geklärt, bevor es weitergeht. Zusätzlich decken Fixture-Tests die Parser in Node und Deno ab.
- **Einordnung:**
  - Netzfehler oder ein Timeout nach Wiederholungen ergeben `unchecked`.
  - Beim KBA ergibt „keine am Stichtag gültige Fassung“ `changed` (Hinweis M4).
  - **Fehlende Norm:** Fehlt ein Paragraf oder Artikel, ist er nur noch „(weggefallen)“ oder ist sein Text
    auffällig kurz, gilt: Ließ sich das Quelldokument sonst normal lesen (andere Normen desselben Gesetzes
    gefunden, bei gesetze-bayern.de stimmt die Überschrift), ist das `changed`. Ist das Dokument insgesamt
    unlesbar, fehlen die meisten Normen oder passt die Überschrift nicht, ist das `unchecked` mit Fehlertext.
  - **Notbremse:** Ergibt ein Lauf mehr als 10 Normen oder mehr als 10 % der geprüften Normen als
    `changed`, wird nichts ausgeblendet. Diese Normen werden `unchecked` mit dem Fehlertext „Notbremse“,
    und der Lauf wird in `check_runs` als Fehler markiert. Eine echte Gesetzeswelle dieser Größe ist
    unwahrscheinlicher als ein Programmfehler. Den Fall prüft dann die Claude-Sitzung (Ablauf ab 3 Tagen,
    hier sofort).
  - **Offene Änderung:** Solange `pending_hash` gesetzt ist, vergleicht der Lauf weiter mit `text_hash`.
    Die Norm bleibt `changed`, und ihre Karten werden erneut ausgeblendet, falls sie aktiv geworden sind.
    Das ist das Sicherheitsnetz, falls eine Sitzung mittendrin abbricht. Ändert sich der Text ein zweites
    Mal, werden `pending_text` und `pending_hash` überschrieben.
- **Bei `changed`:** `pending_text` und `pending_hash` setzen. Alle verknüpften Karten mit Status `active`
  auf `hidden_law_change` setzen und `updated_at` aktualisieren, damit die Geräte sie beim nächsten
  Abgleich ausblenden. Karten mit `hidden_report` bleiben so.
- **Code:** Die Abrufwerkzeuge aus `tools/content/sources.mjs` werden so aufgeteilt, dass Node-Tests und
  Edge Function denselben Parser-Code verwenden. Es gibt keine zweite Implementierung.

### Tägliche Claude-Sitzung
- **Zeitplan:** ein Scheduled Task, der bei jedem Lauf eine frische Sitzung startet, täglich um 05:17 Uhr
  Europe/Berlin.
  - Er hat dieses Repository und nur den Supabase-Connector.
  - Er arbeitet nur im Projekt `ncxluhrsnjvjgcbgijzr`.
- **Arbeitsanweisung:** Die Sitzung folgt einer im Repository abgelegten Anleitung, einem Runbook als
  Skill bzw. Dokument unter `.claude/`. Die Anleitung enthält:
  - Reihenfolge a, b, c
  - Regeln aus Teil 2: nur amtliche Quellen, Fundstelle, Mix, kein „Stand“, Streifenpraxis
  - Änderungen nur per Update an der Karten-ID, Normen per Upsert, `card_norms` nur um die Unterschiede
    ändern (Hinweis I2)
  - SQL immer direkt aus einer Datei ausführen, nie abschreiben
- **Zweitprüfung:** Jede geänderte, freigeschaltete oder neue Karte prüft ein zweiter, unabhängiger
  Durchgang gegen den Normtext, bevor sie aktiv wird. Das ist dieselbe Regel wie in Teil 2.
- **Meldung trifft auf Gesetzesänderung:** Hat eine Norm einer gemeldeten Karte einen `pending_text`,
  wird die Meldung gegen den neuen Text geprüft. Die Karte wird erst aktiv, wenn alle ihre Normen den neuen
  Text übernommen haben. Das gilt auch für Karten mit mehreren Normen, von denen nur eine geändert ist.
  Karten mit `hidden_report` zählen bei der Übernahme mit.
- **Karten mit Vermerk** (`auto_fix_note`):
  - Sie behalten ihren Ausblende-Status. Eine zugehörige Meldung wird als erledigt markiert, mit Verweis auf
    den Vermerk.
  - Die Sitzung greift sie erst wieder auf, wenn sich eine ihrer Normen erneut ändert oder eine neue Meldung
    kommt. So wird nicht täglich Kontingent für dieselbe Karte verbraucht.
  - Speichert der Admin die Karte im Editor, wird der Vermerk gelöscht. Nötig ist das nie.
- **Neue Gesetze aus unbekannter Quelle:**
  - Die Spalte `source` ersetzt die fest verdrahtete Zuordnung. Neue Gesetze von gesetze-im-internet.de,
    gesetze-bayern.de oder EUR-Lex prüft der Abgleich ohne Programmänderung mit.
  - Liegt die amtliche Quelle woanders, baut die Sitzung keine Karten. Sie setzt am Gesetz einen Vermerk
    (`laws.auto_fix_note`) mit Begründung, den der Kasten anzeigt.
  - Die Sitzung ändert oder deployt nie die Edge Function.
- **Übernahme eines geänderten Normtexts:** `text` und `text_hash` werden durch `pending_*` ersetzt,
  `fetched_at` neu gesetzt und `pending_*` geleert. Das geschieht erst, wenn alle Karten dieser Norm
  korrigiert oder mit Vermerk versehen sind.
- **Bilanz:** Am Ende schreibt die Sitzung eine Zeile in `claude_runs`. Gibt es nichts zu tun, endet sie
  sofort nach dieser Zeile.
- **Keine Freigabe-Abfragen:** Erlaubnisregeln in `.claude/settings.json` im Repository. Sie umfassen die
  Supabase-MCP-Werkzeuge und die nötigen Befehle (node, npm test, lesende git-Befehle). Sie gelten nur für
  dieses Repository. Die Sitzung committet und pusht nie.
- **Anlegen des Auftrags:** Der Builder legt den Scheduled Task selbst im Konto des Auftraggebers an. Der
  Auftraggeber muss nichts tun.
- **Kein Inhalt in Git:** Karteninhalte und Normtexte gehen nur in die Datenbank. Arbeitsdateien liegen
  außerhalb des Repositorys oder im gitignorierten `content/`.

### Kasten „Letzte Prüfung“
- Neuer Bereich oben in der Admin-Ansicht.
- Liest `check_runs`, `claude_runs`, `norms` und `cards` (mit `auto_fix_note`).
- Ist der letzte Abgleich älter als 36 Stunden oder die letzte Claude-Sitzung älter als 36 Stunden, wird
  das rot hervorgehoben. So fällt auch ein Totalausfall auf.

## Entscheidungen von Claude (vom Auftraggeber nicht einzeln entschieden)
- **GII-Fußnoten:** Sie bleiben außerhalb des Hashs, wie bisher. Fußnoten bei gesetze-im-internet.de sind
  meist Hinweise auf BVerfG-Entscheidungen oder Änderungsnachweise. Wer sie in den Hash nimmt, ändert alle
  GII-Hashes und löst einen Großalarm aus. Restrisiko: Eine reine Fußnotenänderung bleibt unsichtbar.
- **Uhrzeiten:** 02:00 Uhr für den Abgleich, 05:17 Uhr für die Claude-Sitzung. Der Abschnitt dazwischen
  bleibt für Etappen und Wiederholungen. Die Claude-Sitzung liegt außerhalb der Stoßzeit für geplante
  Aufträge.
- **Grenze für die rote Markierung:** 36 Stunden. Ungeprüft gilt ab mehr als 3 Tagen als auffällig.
- **Antworten auf den Builder-Check:** die Regeln zu fehlender Norm, Notbremse, offener Änderung, Meldung
  bei Gesetzesänderung, Karten mit Vermerk, neuen Gesetzen aus unbekannter Quelle, Probelauf und Anlegen
  des Auftrags (alle oben). Die Zahlen der Notbremse (10 Normen bzw. 10 %) sind gesetzt, nicht gemessen.
- **Altlasten aus Teil 2:** Die Claude-Sitzung arbeitet sie bei ihrem ersten Lauf nicht von sich aus ab.
  Dazu gehören die zurückgestellten Formulierungen, § 32 LuftVG und § 41/§ 42 StVO. Der erste nächtliche
  Abgleich prüft § 242 StGB ohnehin mit.

## Dem Builder überlassen
- Genaue Aufteilung der Edge-Function-Aufrufe (je Gesetz oder je Quelle) und Wiederholungsstrategie
  innerhalb des Zeitlimits.
- Wie der Parser-Code zwischen Node und Deno geteilt wird.
- Genauer Aufbau des Runbooks und der Hilfsskripte für die Claude-Sitzung.
- Gestaltung des Kastens im Stil der bestehenden Admin-Ansicht.

## Nachtrag 2026-12-26: Bundesgesetze prüft die Claude-Sitzung

**Anlass:** gesetze-im-internet.de antwortet der Supabase Edge Function seit über 48 Stunden nicht. Die
Erreichbarkeit wurde am 25.12. und am 26.12. mit je drei Versuchen geprüft. Aus einer Claude-Sitzung ist
die Seite dagegen zeitweise erreichbar: am 26.12. kamen 167 von 183 Normen in einem Durchlauf an, alle
unverändert. rechtsinformationen.bund.de (amtlich, BMJ, Testbetrieb) führt nur 5 der 13 Bundesgesetze,
diese aber zeichengleich: StVO, BKatV, AufenthG, FreizügG/EU und LuftVO. Der Auftraggeber hat
entschieden: „Ja Claude prüft Bund“.

**Aufteilung:**
- Der nächtliche Abgleich in Supabase prüft nur noch die Quellen außerhalb von gesetze-im-internet.de:
  gesetze-bayern.de, EUR-Lex/Cellar und KBA.
- Die Normen mit `source` `gii:*` prüft die tägliche Claude-Sitzung jeden Tag als ersten Schritt
  („Bundesprüfung“), direkt bei gesetze-im-internet.de, mit mehreren Versuchen.
- **Ersatzquelle:** Bleibt ein Abruf dort nach den Wiederholungen erfolglos, holt die Sitzung den Text für
  die fünf oben genannten Gesetze ersatzweise bei rechtsinformationen.bund.de. Die Ersatzquelle muss
  denselben normalisierten Text liefern; der Hash bleibt unverändert. Die Kennung `source` der Norm bleibt
  `gii:<code>`. Für die anderen acht Gesetze gibt es keine Ersatzquelle; die Norm bleibt an diesem Tag
  `unchecked`.

**Es gelten dieselben Regeln wie nachts** (Einordnung, fehlende Norm, Notbremse, offene Änderung,
3-/7-Tage-Regel). Deshalb läuft die Bundesprüfung über dieselbe Maschine: ein eigener Lauf in
`check_runs` mit Bereich `bund`. Die Sitzung schreibt die Ergebnisse in `norm_check_results` und schließt
den Lauf mit `finalize_norm_check` ab. Der nächtliche Lauf hat den Bereich `nacht`. Jeder Lauf bewertet
nur die Normen seines Bereichs.

**Entscheidungen von Claude zum Nachtrag:**
- **Sicherheitsnetz, falls die Claude-Sitzung ausfällt:** Der nächtliche Lauf wendet die 7-Tage-Regel
  auch auf Bundesnormen an. Liegt bei einer Bundesnorm `unchecked_since` (bzw., wenn nicht gesetzt,
  `checked_at`) mehr als 7 Tage zurück, werden ihre aktiven Karten mit dem Vermerk
  „Quelle seit 7 Tagen nicht prüfbar“ ausgeblendet. Läuft die Sitzung gar nicht mehr, verschwinden die
  Bundeskarten so spätestens nach einer Woche, statt ungeprüft sichtbar zu bleiben.
- **Normtexte nur bei Änderung übertragen:** Die Sitzung überträgt neue Normtexte nur für Normen, deren
  Hash vom gespeicherten abweicht. SQL kommt weiter nur aus Dateien.
- **Kasten „Letzte Prüfung“:** zeigt den letzten Lauf je Bereich (nachts, Bund). Rot, wenn einer der
  beiden oder die letzte Claude-Sitzung älter als 36 Stunden ist.
- **Edge Function:** Sie bleibt unverändert fähig, `gii:*` abzurufen. Der Zeitplan schickt diese Quellen
  nur nicht mehr an sie. Wird gesetze-im-internet.de für Supabase wieder erreichbar, genügt eine Änderung
  im Zeitplan.

## Nachtrag 2026-12-28: ein wöchentlicher Abgleich für alle Quellen

Entscheidung des Auftraggebers (2026-12-28): Der Abgleich läuft nur noch **einmal pro Woche, sonntags 00:00 Uhr (Europe/Berlin)**, und **alle Quellen an einem Ort gleichzeitig**: Grund ist das Nutzungskontingent (Claude Pro, keine Zusatzkosten). Weil gesetze-im-internet.de weder von Supabase noch von GitHub Actions erreichbar ist (getestet 2026-12-28), ist dieser Ort die geplante Claude-Sitzung, Modell Sonnet.

1. **Wochenlauf:** Die Claude-Sitzung prüft sonntags alle Normen aller Quellen (gii, bayern, eu, kba; NeuRIS-Ersatz wie bisher) in einem Prüflauf und arbeitet danach wie bisher Änderungen, Meldungen und neue Gesetze ab.
2. **Supabase prüft nicht mehr selbst:** Die Cron-Aufträge `norm-check-start` und `norm-check-finalize` werden deaktiviert, nicht gelöscht. Die Edge Function bleibt bereitgestellt, wird aber nicht mehr aufgerufen.
3. **Sicherung:** Ein täglicher pg_cron-Auftrag ohne Webabruf blendet die Karten einer Norm aus, die länger als **8 Tage** nicht geprüft wurde (ein Sonntagslauf ist ausgefallen). Der nächste erfolgreiche Lauf gibt sie wie bisher frei.
4. **Box „Letzte Prüfung“:** eine Zeile „Letzter Abgleich (wöchentlich)“; Alarm, wenn der letzte Abgleich oder die letzte Claude-Sitzung länger als **8 Tage** zurückliegt. Die Liste der ungeprüften Normen richtet sich nach derselben Frist.

**Umsetzung (Migration 0011, Entscheidungen von Claude):**
- Der Bereich `bund` in `check_runs` bleibt und heißt jetzt „Claude-Lauf, alle Quellen“ (eine Änderung der
  check-Bedingung bräuchte ein `alter … drop`). `finalize_norm_check` bewertet in diesem Bereich jede Norm mit
  Karte; Notbremse, Wegfall, offene Änderung, 7-Tage-Regel und Freigabe gelten unverändert für alle Quellen.
- Das Sicherheitsnetz des Nachtlaufs für Bundesnormen entfällt. Ersatz ist `norm_safety_net()` (pg_cron
  `norm-safety-net`, täglich 01:30 UTC) mit dem bisherigen Vermerk „Quelle seit 7 Tagen nicht prüfbar“, damit
  `norm_release_cards` die Karten nach dem nächsten erfolgreichen Lauf wieder freigibt. Karten mit dem Vermerk
  „Vom Admin ausgeblendet“ fasst es nie an.
- `staleCandidates` enthält nur noch Normen mit `check_error = 'Notbremse'` (alle Quellen): Schritt 0 hat alle
  übrigen Normen gerade mit Wiederholungen abgefragt; ein zweiter Einzelabruf brächte nichts und kostete Kontingent.

**Nachabruf (Migrationen 0012/0012a, vom Auftraggeber freigegeben):** Der erste Wochenlauf ließ 45 Normen (BtMG,
StPO, StVG; gesetze-im-internet.de ohne Verbindung) ungeprüft. Deshalb ruft die Sitzung am Ende desselben Laufs,
frühestens 15 Minuten nach dem ersten Abruf, genau einmal die Normen erneut ab, die dieser Lauf als ungeprüft gesetzt
hat (`federal-check.mjs retry`). `finalize_norm_retry` wertet sie mit denselben Regeln wie `finalize_norm_check` aus
(gemeinsame Einordnung `norm_check_eval`), Notbremse über den ganzen Lauf, und schreibt die Zähler des Laufs fort.
Geänderte oder weggefallene Normen arbeitet die Sitzung danach in derselben Sitzung ab.
Die Notbremse im Nachabruf rechnet mit einem angenäherten Nenner (Zähler des Laufs plus neu erreichte Normen) und kann
daher früher auslösen als im ersten Durchgang; das ist die sichere Richtung (mehr Normen zur Prüfung in Schritt 3).
