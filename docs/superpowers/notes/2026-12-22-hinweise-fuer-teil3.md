# Hinweise für Teil 3 (tägliche Prüfung auf Normänderungen)

Anforderungen und Erfahrungen aus dem Abschlussreview von Teil 2.

## Schreibweg

- (I2) Kein Löschen und Neuanlegen von Karten. Korrekturen als Update an Ort und Stelle über die Karten-ID (Inhalt, Fundstelle, Status), Normen per Upsert, `card_norms` nur um die Unterschiede ändern. Der Erstlader (`buildLoadSql`) ist dafür ungeeignet: Er verwirft Lernstände, Meldungen und ausgeblendete Zustände.
- SQL immer direkt aus der Datei laden, nie abschreiben oder neu eintippen.

## Quellen und Fundstellen

- (M1) Je Norm ist nicht gespeichert, aus welcher Quelle sie stammt. Nötig ist ein Resolver von der Fundstelle zur Quelle (`sourceLawForRef`, getestet über alle gespeicherten Fundstellen) oder eine Spalte `source`. Unter TBNR liegen Normen aus mehreren Quellen; bei EU weicht der Fundstellen-Zusatz vom Kurznamen ab.
- Normen aus Supabase lesen, nicht aus `content/`. Der Ordner liegt nicht in git und fehlt in einer Cloud-Sitzung.
- Beim direkten Import von `sources.mjs` `NODE_USE_ENV_PROXY=1` setzen.

## Vergleich und Einordnung

- (M3) `fetched_at` ist bisher der Ladezeitpunkt. Teil 3 setzt es (oder ein neues `checked_at`) beim eigenen Abruf.
- (M4) KBA: „keine am Stichtag gültige Fassung“ ist eine Änderung, Netzfehler sind „ungeprüft“. Eine neue Fassung mit gleichen Werten ändert den Hash ebenfalls.
- (M5) Bei EU und KBA sind die Quell-URLs nicht stabil. Nur Hashes vergleichen, nie URLs.
- (M6) Der Lader entfernt keine überholten Normen. Nur Normen mit mindestens einer verknüpften Karte prüfen oder verwaiste Normen löschen.
- gesetze-im-internet.de ist zeitweise nicht erreichbar. Solche Fälle zählen als „ungeprüft“, nicht als geändert.

## Vor der ersten Vergleichsbasis

- Entscheiden, wie GII-Fußnoten behandelt werden. Sie fehlen derzeit im Hash, reine Fußnotenänderungen bleiben unsichtbar. Eine spätere Parser-Änderung ändert alle GII-Hashes. Mögliche Lösung: eigener Fußnoten-Hash.
- Für Bayern die Überschrift der geladenen Seite gegen den angefragten Artikel prüfen.
- § 41 und § 42 StVO bei Bedarf abrufen und verknüpfen (falls Karten auf Zeicheninhalte bauen).

## Offen aus Teil 2

- Der Hash von § 242 StGB wurde beim Nachprüfen nicht bestätigt (Quelle nicht erreichbar).
- § 32 LuftVG ist nicht gespeichert. Nach dem Abruf die betroffene LuftVG-Karte darauf umstellen.
