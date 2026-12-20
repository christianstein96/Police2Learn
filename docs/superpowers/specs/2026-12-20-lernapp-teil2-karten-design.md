# Design Teil 2: Erstbestand der Lernkarten

Gehört zu: `2026-12-19-lernapp-design.md` (Abschnitte 5.1–5.4, 8). Vom Auftraggeber freigegeben am 2026-12-20.

## Zweck
Die 30 Platzhalterkarten werden durch echte Lernkarten für den Streifendienst ersetzt: aus den offiziellen
Gesetzestexten, praxisnah, sofort aktiv und ohne manuelle Prüfung durch den Auftraggeber.

## Ziele
- 20–30 Karten pro Gesetz bzw. Bereich für die 15 Gesetze/Bereiche aus 5.1, insgesamt ca. 300–450.
- Jede Karte nennt die Fundstelle (`norm_ref`) und hat eine kurze Erklärung.
- Zu jeder Norm, auf die Karten verweisen, wird der Normtext gespeichert, mit dem die Karte erstellt wurde.
  Das ist die Grundlage für die tägliche Änderungsprüfung in Teil 3.
- Die Karteninhalte liegen nur in Supabase, nicht im Repository.

## Nicht-Ziele
- Die tägliche Änderungsprüfung und die tägliche Claude-Sitzung (Teil 3).
- Änderungen an der App-Oberfläche.

## Anti-Ziele
- Karten mit falscher Fundstelle oder einem Inhalt, der dem Normtext widerspricht.
- Lehrbuchtiefe statt Streifenpraxis.

## Entscheidungen

**Tatbestandsnummern (Auftraggeber: „ja passt“).**
- Vorderseite: der Verstoß, wie er auf Streife vorkommt, z. B. „21 km/h zu schnell innerorts, Pkw“.
- Rückseite: Tatbestandsnummer, Regelsatz, Punkte, gegebenenfalls Fahrverbot und die verletzte Norm.
- Auswahl der häufigsten Streifenverstöße: Geschwindigkeit, Handy, Gurt, Rotlicht, Abstand, Parken, § 24a StVG.

**Kartenmix.** In den übrigen Gesetzen sind etwa zwei Drittel Wissenskarten und ein Drittel Fallkarten.
Im Eingriffsrecht (PAG, StPO) gibt es mehr Fallkarten.

**Prüfung.** Jede Karte prüft ein zweiter, unabhängiger Durchgang gegen den gespeicherten Normtext.
Karten, die nicht eindeutig passen, werden verworfen oder korrigiert.

**Einspielen.**
- Die Karten werden pro Gesetz über die Supabase-Werkzeuge in die Datenbank eingespielt.
- Die Platzhalter werden gelöscht. Damit verschwindet auch der Lernstand auf ihnen; das ist bewusst so.
- Die Geräte erhalten die Karten beim nächsten Abgleich.

**Normtexte (Entscheidung von Claude).** Eine neue Tabelle hält je Norm:
- das Gesetz,
- die Normbezeichnung (z. B. „§ 242 StGB“, „Art. 13 PAG“),
- die Quell-URL,
- den Normtext und dessen Hash,
- das Abrufdatum.

Eine Zuordnungstabelle verknüpft Karte und Norm, denn eine Karte kann mehrere Normen betreffen.
Lesbar sind diese Tabellen nur für den Admin, nicht für Lernende.

## Quellen
- gesetze-im-internet.de für das Bundesrecht. Die Verbindung bricht gelegentlich ab, deshalb mit Wiederholung abrufen.
- gesetze-bayern.de für PAG und BayVersG.
- EUR-Lex für die VO (EU) 2019/947.
- Für die Tatbestandsnummern der bundeseinheitliche Tatbestandskatalog des KBA. Ist er nicht abrufbar,
  gilt die BKatV (gesetze-im-internet.de) als amtliche Quelle für Regelsätze und Fahrverbot.
  Der Plan muss das prüfen.

## Dem Umsetzer überlassen
- Welche Normen ausgewählt werden, nach Praxisrelevanz für den Streifendienst.
- Das Format der Zwischendateien. Sie liegen außerhalb des Repositorys oder sind gitignored.
- Die Aufteilung der Arbeit auf Durchgänge.
