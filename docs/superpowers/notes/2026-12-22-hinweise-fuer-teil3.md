# Hinweise für Teil 3 (tägliche Prüfung auf Normänderungen)

Anforderungen und Erfahrungen aus dem Abschlussreview von Teil 2.

Stand nach Teil 3 (2026-12-27): Jeder Punkt ist als erledigt oder offen markiert.

## Schreibweg

- (I2) Kein Löschen und Neuanlegen von Karten. Korrekturen als Update an Ort und Stelle über die Karten-ID (Inhalt, Fundstelle, Status), Normen per Upsert, `card_norms` nur um die Unterschiede ändern. Der Erstlader (`buildLoadSql`) ist dafür ungeeignet: Er verwirft Lernstände, Meldungen und ausgeblendete Zustände. **Erledigt:** `take_over_norm` und die Hilfsskripte in `tools/daily/` ändern an Ort und Stelle; gelöscht wird nur bei der Erstbefüllung eines Gesetzes ohne Karten.
- SQL immer direkt aus der Datei laden, nie abschreiben oder neu eintippen. **Erledigt:** als Regel im Runbook `taeglicher-lauf`.

## Quellen und Fundstellen

- (M1) Je Norm ist nicht gespeichert, aus welcher Quelle sie stammt. Nötig ist ein Resolver von der Fundstelle zur Quelle (`sourceLawForRef`, getestet über alle gespeicherten Fundstellen) oder eine Spalte `source`. Unter TBNR liegen Normen aus mehreren Quellen; bei EU weicht der Fundstellen-Zusatz vom Kurznamen ab. **Erledigt:** Spalte `norms.source` (Migration 0007).
- Normen aus Supabase lesen, nicht aus `content/`. Der Ordner liegt nicht in git und fehlt in einer Cloud-Sitzung. **Erledigt.**
- Beim direkten Import von `sources.mjs` `NODE_USE_ENV_PROXY=1` setzen. **Erledigt:** die Skripte setzen die Variable selbst.

## Vergleich und Einordnung

- (M3) `fetched_at` ist bisher der Ladezeitpunkt. Teil 3 setzt es (oder ein neues `checked_at`) beim eigenen Abruf. **Erledigt:** Spalte `norms.checked_at`.
- (M4) KBA: „keine am Stichtag gültige Fassung“ ist eine Änderung, Netzfehler sind „ungeprüft“. Eine neue Fassung mit gleichen Werten ändert den Hash ebenfalls. **Erledigt:** fehlende Fassung gilt als „weggefallen“, Netzfehler als „ungeprüft“.
- (M5) Bei EU und KBA sind die Quell-URLs nicht stabil. Nur Hashes vergleichen, nie URLs. **Erledigt.**
- (M6) Der Lader entfernt keine überholten Normen. Nur Normen mit mindestens einer verknüpften Karte prüfen oder verwaiste Normen löschen. **Erledigt:** geprüft werden nur Normen mit verknüpfter Karte.
- gesetze-im-internet.de ist zeitweise nicht erreichbar. Solche Fälle zählen als „ungeprüft“, nicht als geändert. **Erledigt:** Bundesnormen prüft die tägliche Claude-Sitzung, mit NeuRIS als Ausweichquelle.

## Vor der ersten Vergleichsbasis

- Entscheiden, wie GII-Fußnoten behandelt werden. Sie fehlen derzeit im Hash, reine Fußnotenänderungen bleiben unsichtbar. Eine spätere Parser-Änderung ändert alle GII-Hashes. Mögliche Lösung: eigener Fußnoten-Hash. **Erledigt:** Fußnoten bleiben außerhalb des Hashs (Spec); eine reine Fußnotenänderung bleibt unsichtbar.
- Für Bayern die Überschrift der geladenen Seite gegen den angefragten Artikel prüfen. **Erledigt.**
- § 41 und § 42 StVO bei Bedarf abrufen und verknüpfen (falls Karten auf Zeicheninhalte bauen). **Erledigt (2026-12-30):** Statt § 41/§ 42 als Ganzes sind die Vorschriftzeichen einzeln gespeichert (Anlage 2 StVO Nr. …, 74 Normen) und 93 neue Karten (68 Wissen, 25 Fall) damit verknüpft; Zweitprüfung aller Karten bestanden. Richtzeichen (§ 42) und Gefahrzeichen bewusst nicht aufgenommen (Entscheidung des Auftraggebers).

## Offen aus Teil 2

- Der Hash von § 242 StGB wurde beim Nachprüfen nicht bestätigt (Quelle nicht erreichbar). **Erledigt:** am 2026-12-27 in der Bundesprüfung mit „ok“ bestätigt.
- § 32 LuftVG ist nicht gespeichert. Nach dem Abruf die betroffene LuftVG-Karte darauf umstellen. **Erledigt (2026-12-28):** § 32 LuftVG aus gesetze-im-internet.de gespeichert; die Karte zu § 58 Abs. 1 Nr. 10 LuftVG nennt jetzt § 32 und ist mit ihm verknüpft (Zweitprüfung ok).
