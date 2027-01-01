# Design-Überarbeitung der Lern-App

Stand: 2027-01-01 · vom Auftraggeber freigegeben („ja fang an“)

## Absicht
Die App hat bisher praktisch kein eigenes Design (Browser-Standard). Sie soll ein einheitliches, ruhiges Erscheinungsbild bekommen und sich auf dem Handy in kurzen Pausen im Dienst angenehm bedienen lassen, ebenso am PC. Funktionen bleiben unverändert; nur Aussehen und Bedienung ändern sich.

## Vom Auftraggeber entschieden
- **Grundfarbe:** ruhiges Dunkelblau.
- **Zahnrad oben rechts** öffnet die Einstellungen: Farbwelten (Dunkelblau = Standard, Grün, Anthrazit, Bordeaux), Modus Hell / Dunkel / Automatisch (System), Konto (Abmelden, Passwort ändern). Wahl pro Nutzer gespeichert, gilt auf allen Geräten.
- **Lernauswahl bleibt vor jeder Sitzung** (Kategorie A/B/C/Mix, Inhalt, Dauer) – nicht in die Einstellungen verschoben; nur übersichtlicher (große antippbare Felder).
- **Startseite:** Lernserie, Zahl fälliger Karten, großer Knopf „Lernen starten“.
- **Lernkarte:** wie eine Karteikarte; Antippen dreht sie um; darunter große Knöpfe „Gewusst“ / „Nicht gewusst“ in Daumenreichweite. Melden bleibt auf der Karte.
- **Fallkarten:** eigene Akzentfarbe und Markierung „Fall“.
- Zusammenfassung, Anmeldung, Admin-Bereich in derselben Optik.

## Rahmen
- Keine Wappen, Logos oder Corporate Design der Polizei (private App, darf nicht behördlich wirken).
- Kein UI-Framework/keine Komponentenbibliothek: eigenes schlankes CSS mit Design-Tokens (CSS-Variablen je Farbwelt und Modus). Bundle nicht vergrößern (es gibt bereits eine Chunk-Warnung).
- Lesbarkeit: Kontrast mindestens WCAG AA (4,5:1 Fließtext) in jeder Farbwelt × Hell/Dunkel; Touch-Ziele ≥ 44 px; Umdrehen der Karte auch per Tastatur; `prefers-reduced-motion` respektieren.
- Offline-Fähigkeit bleibt; Theme-Wahl wirkt sofort, auch offline (lokal zwischengespeichert, beim Sync in der Datenbank gespeichert).
- Bestehende Tests bleiben grün; neue Tests für Einstellungen und Kartenumdrehen.

## Ansätze
1. **Eigenes CSS mit Tokens (gewählt):** volle Kontrolle, kein Zusatzgewicht, Farbwelten als Variablen-Sätze.
2. Komponentenbibliothek (z. B. MUI): schneller Standard-Look, aber großes Bundle und wirkt generisch – verworfen.
3. Utility-CSS (Tailwind): neue Build-Abhängigkeit, viele Klassen im Markup – verworfen.

## Dem Umsetzer überlassen
Genaue Farbwerte je Farbwelt (Kontrast geprüft), Schrift (Systemschrift), Abstände, Animation der Kartenumdrehung, Icons (inline SVG), Speicherort der Theme-Wahl in der Datenbank (neue Spalte o. ä., Migration nur mit create/alter add, ohne DROP/DELETE).

## Abnahme
Screenshots Handy (390 px) und PC (1280 px), je Hell und Dunkel, von Startseite, Sitzungsauswahl, Karte Vorder-/Rückseite (Wissen und Fall), Zusammenfassung, Einstellungen, Anmeldung, Admin. Der Auftraggeber entscheidet danach über Änderungen.
