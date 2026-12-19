# Design: Karteikarten-Lern-App „Rechtsgrundlagen für die Bayerische Polizei“

Stand: 2026-12-19 · Status: Entwurf zur Freigabe (Rückfragen des Prüfers eingearbeitet)

## 1. Zweck und Hintergrund

Der Auftraggeber ist Beamter der **Bayerischen Landespolizei**. Ein großer Teil seiner Arbeit
besteht darin, Maßnahmen auf die richtige, aktuelle Rechtsgrundlage zu stützen. Er will sein
Rechtswissen mit einer Karteikarten-App fortbilden: Im Hintergrund steht eine große
Wissensbibliothek, die ihn in Sessions abfragt. Die App soll später auch an Kollegen
weitergegeben werden (per Einladung).

Erfolg heißt: Er (und Kollegen) können am PC und am Handy, auch offline, in frei gewählter Zeit
gezielt Rechtsgrundlagen lernen, und die Inhalte sind aktuell und korrekt, ohne dass er sie
selbst prüfen muss.

## 2. Ziele

- Karteikarten-App im Browser (PC + Handy), auf dem Handy als App installierbar (PWA), offline-fähig.
- Große, gemeinsame Wissensbibliothek, gegliedert in Oberkategorien und Gesetze.
- Session-Start: Auswahl von **Inhalt**, **Zeit** und **Kartenformat**.
- Lernen nach Karteikasten-Prinzip (5 Fächer), Fortschritt pro Nutzer, zwischen Geräten abgeglichen.
- Anmeldung nur per Einladung; Admin-Rolle für den Auftraggeber.
- „Fehler melden“ auf jeder Karte; Meldungen erscheinen beim Admin in der App.
- Tägliche automatische Prüfung, ob sich zitierte Normen geändert haben, plus tägliche
  Korrektur betroffener Karten durch eine geplante Claude-Sitzung.

## 3. Nicht-Ziele

- Keine nativen Store-Apps (App Store / Play Store).
- Kein Multiple Choice (bewusst verworfen, Formate A und C genügen).
- Keine Rangliste, kein Einblick in den Lernstand anderer, auch nicht für den Admin.
- Keine E-Mail-Benachrichtigungen (Meldungen nur in der App; ggf. später).
- Kein „Stand“/Prüfdatum auf den Karten.
- Keine manuelle Freigabe jeder Karte durch den Auftraggeber.

## 4. Anti-Ziele (wäre ein Fehlschlag, auch wenn es technisch läuft)

- Karten mit falscher oder veralteter Rechtsgrundlage, die unbemerkt gelernt werden.
- Polizeirecht eines anderen Bundeslands oder des Bundes statt PAG/BayVersG.
- Fremde gelangen ohne Einladung in die App.
- Kollegen verbrauchen Claude-Kontingent des Auftraggebers.
- Eine Session bricht im Funkloch ab bzw. Fortschritt geht verloren.

## 5. Inhalte

### 5.1 Gliederung (vom Auftraggeber bestätigt)

| Oberkategorie | Gesetze / Bereiche |
|---|---|
| Eingriffsrecht | PAG (Bayern), StPO |
| Strafrecht | StGB, BtMG |
| Verkehrsrecht | StVG, StVO, Tatbestandsnummern (bundeseinheitlicher Tatbestandskatalog / Bußgeldkatalog) |
| Ordnungswidrigkeiten | OWiG |
| Versammlungsrecht | BayVersG |
| Ausländerrecht | AufenthG, AsylG, FreizügG/EU |
| Drohnenrecht | LuftVG, LuftVO, EU-Durchführungsverordnung 2019/947 (ggf. 2019/945) |

Der Admin kann später **neue Oberkategorien und Gesetze hinzufügen** (der Auftraggeber
will die Liste erweitern, sobald ihm mehr einfällt). Er gibt dabei nur den Namen bzw. die
Abkürzung ein (z. B. „WaffG“). Die nächste tägliche Claude-Sitzung ermittelt die offizielle
Quelle, erzeugt 20–30 Karten aus dem offiziellen Text und nimmt das Gesetz in die tägliche
Änderungsprüfung auf. Ein einfacher Karten-Editor für den Admin dient nur Einzelkorrekturen.

### 5.2 Kartenarten

- **Wissenskarte (A):** Frage → aufdecken → Antwort (mit Fundstelle, z. B. „Art. 13 Abs. 1 Nr. 1 PAG“)
  und kurzer Erklärung → Selbstbewertung „gewusst“ / „nicht gewusst“.
- **Fallkarte (C):** kurzer Sachverhalt aus dem Dienstalltag → aufdecken → Rechtsgrundlage(n)
  plus kurze Begründung → Selbstbewertung.
- Jede Karte gehört zu genau einem Gesetz (und damit einer Oberkategorie) und verweist auf
  eine oder mehrere **Normen** (für den Änderungsabgleich, siehe 8).

### 5.3 Zielgruppe und Tiefe

Zielgruppe ist der **Streifendienst** (Alltagspraxis, nicht Prüfungsvorbereitung). Auswahl der
Normen nach Praxisrelevanz auf Streife; Antworten nennen die Fundstelle und die für die
Maßnahme wesentlichen Voraussetzungen knapp und praxisnah, keine Lehrbuchtiefe.

### 5.4 Erstbestand

- Claude erstellt den Erstbestand aus den **offiziellen Gesetzestexten**:
  gesetze-im-internet.de (Bundesrecht), gesetze-bayern.de (PAG, BayVersG),
  Tatbestandskatalog aus offizieller Quelle (KBA), EUR-Lex (EU-Drohnenrecht).
- Umfang: **20–30 Karten pro Gesetz/Bereich**, insgesamt ca. 300–450 Karten, Mischung aus
  Wissens- und Fallkarten (Fallkarten v. a. im Eingriffsrecht).
- Karten sind ohne manuelle Prüfung sofort aktiv. Jede Karte wird beim Erstellen gegen den
  Normtext abgeglichen.
- In der App steht ein kurzer, dezenter Hinweis: „Lernhilfe – maßgeblich ist der Gesetzestext.“

## 6. Nutzer, Rollen, Anmeldung

- **Admin** (Auftraggeber) und **Lernende** (Kollegen). Admin lernt ebenfalls normal.
- Registrierung **nur per Einladung**: Admin erzeugt pro Kollege einen **persönlichen,
  einmalig nutzbaren Einladungslink**. Knopf „Per WhatsApp teilen“ öffnet WhatsApp mit
  vorformuliertem Text und Link.
- Anmeldung mit E-Mail + Passwort. Kein E-Mail-Versand (keine Bestätigungsmail).
- **Passwort vergessen:** Admin erzeugt in der Admin-Ansicht einen einmaligen Link zum
  Zurücksetzen des Passworts und schickt ihn per WhatsApp (gleicher Weg wie Einladungen).
- Admin-Ansicht „Nutzer“: Liste der Registrierten, welcher Einladungslink von wem genutzt wurde,
  offene Einladungen, Nutzer entfernen.
- Lernstand ist privat; Admin sieht nur, **wer** registriert ist.

## 7. Lernsession

### 7.1 Start

Der Nutzer wählt:
1. **Inhalt:** eine oder mehrere Oberkategorien und/oder einzelne Gesetze; Mehrfachauswahl = Mix.
2. **Zeit:** Schnellwahl 5 / 10 / 15 / 30 Minuten oder freie Eingabe.
3. **Format:** nur Wissenskarten / nur Fallkarten / Mix.

### 7.2 Ablauf

- Kartenauswahl nach **Karteikasten-Prinzip** mit 5 Fächern: richtig → ein Fach höher, seltener
  wieder; falsch → zurück in Fach 1. Fällige Karten zuerst, neue Karten werden nach und nach
  eingestreut. Bei Mix zufällige Reihenfolge über die gewählten Bereiche.
- Läuft die Zeit ab, darf die **aktuelle Karte noch beendet** werden, dann folgt die Auswertung.

### 7.3 Auswertung nach der Session

- Anzahl Karten, gewusst / nicht gewusst, Prozent.
- Aufschlüsselung nach Kategorie.
- Liste der nicht gewussten Karten zum Nachlesen.
- Knopf „Nochmal nur die Fehler“.

### 7.4 Startseite

- Fortschritt pro Kategorie (Verteilung der Karten auf die Fächer).
- Lernserie (Tage am Stück).

## 8. Aktualität der Inhalte

Zwei Bausteine (vom Auftraggeber bestätigt):

1. **Automatische Änderungserkennung (serverseitig, täglich, ohne Claude):**
   Für jede Norm, auf die Karten verweisen, wird der Normtext (bzw. ein Hash davon) gespeichert.
   Ein täglicher Job lädt die aktuellen Texte aus den offiziellen Quellen und vergleicht.
   Bei Änderung: betroffene Karten werden **ausgeblendet** (nicht mehr abgefragt) und erscheinen
   in der Admin-Ansicht als „Gesetz geändert“.
2. **Tägliche Claude-Sitzung (geplanter Auftrag über das Konto des Auftraggebers, 1× pro Tag):**
   bearbeitet drei Dinge: neu angelegte Gesetze (Karten erzeugen, siehe 5.1), offene
   Fehlermeldungen (siehe 9) und wegen Gesetzesänderung ausgeblendete Karten. Für letztere:
   nimmt sie die ausgeblendeten Karten, passt sie an den neuen Normtext an, aktualisiert den
   gespeicherten Normtext und schaltet sie wieder frei. Läuft unabhängig von der Nutzerzahl
   genau einmal täglich; Kollegen verbrauchen kein Claude-Kontingent.

## 9. Fehlermeldungen

- Auf jeder Karte Knopf „Fehler melden“ mit kurzem Freitext.
- Eine gemeldete Karte wird **sofort ausgeblendet**.
- Die tägliche Claude-Sitzung prüft jede offene Meldung gegen den offiziellen Normtext und
  korrigiert die Karte bzw. schaltet sie unverändert wieder frei, wenn die Meldung unbegründet
  war; sie hinterlegt eine kurze Begründung.
- Admin sieht in der App einen Zähler „n neue Meldungen“ und eine Liste (Karte, Text, Melder,
  Datum, Ergebnis der Prüfung). Er muss nichts tun, kann aber die Karte direkt bearbeiten.

## 10. Offline

- Alle für den Nutzer freigegebenen Karten werden lokal auf dem Gerät gespeichert.
- Lernen ohne Netz ist vollständig möglich; Bewertungen werden lokal gepuffert und beim
  nächsten Netzkontakt abgeglichen.
- Fehlermeldungen offline: werden ebenfalls gepuffert und später gesendet.

## 11. Approaches (Bauweise)

Erwogen:
- **Native Apps (App Store / Play Store):** verworfen – Kosten (Apple), Prüfprozesse bei jedem
  Update, PC bräuchte trotzdem Web-Version.
- **Geteiltes Deck in bestehender App (z. B. Anki):** verworfen – keine Einladungslinks,
  Fehlermeldungen, täglicher Gesetzesabgleich.
- **PWA + Supabase, Hosting auf Netlify/Vercel:** möglich, aber ein zusätzliches Konto.
- **PWA + Supabase, Hosting auf GitHub Pages:** **gewählt** vom Auftraggeber (er hat ein
  GitHub-Konto). Code im GitHub-Repository, automatische Veröffentlichung; die tägliche
  Claude-Sitzung kann auf demselben Repository und Supabase-Projekt arbeiten.

### Entschieden

- Web-App als PWA, React + TypeScript (Wahl von Claude, vom Auftraggeber angenommen).
- Supabase für Anmeldung, Datenbank, Fortschritt, Einladungen, Meldungen und den täglichen
  Prüf-Job.
- Hosting auf GitHub Pages. Repository öffentlich (kostenloses GitHub-Konto); der Code
  enthält nichts Geheimes. **Karteninhalte liegen ausschließlich in Supabase** und sind nur
  nach Anmeldung abrufbar, nicht im Repository (Entscheidung von Claude).
- Beim Bauen werden passende offizielle Skills von GitHub genutzt (z. B. für Oberflächendesign
  und Supabase), wie vom Auftraggeber gewünscht.

## 12. Dem Builder überlassen

- Datenmodell im Detail, Sicherheitsregeln (Row Level Security), Einladungs-Mechanik.
- Konkrete Fach-Intervalle des Karteikastens und Einstreu-Rate neuer Karten.
- Wie die Normtexte je Quelle geladen und zerlegt werden (XML bei gesetze-im-internet.de,
  HTML bei gesetze-bayern.de, Format des Tatbestandskatalogs, EUR-Lex).
- Offline-Speicher und Abgleichlogik (Konflikte zwischen Geräten).
- Gestaltung der Oberfläche (mobil zuerst, gut lesbar), Sprache der Oberfläche: Deutsch.
- Wie der Kartenbestand eingespielt und versioniert wird.
