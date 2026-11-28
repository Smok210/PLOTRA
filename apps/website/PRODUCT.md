# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users
Primär: Architekturbüros in Deutschland, die für Akquise und Machbarkeitsstudien schnell belastbare Aussagen zu einem Grundstück brauchen (Baukörper, GFZ/GRZ, Wohnungszahl, Wohnungsmix, Abstandsflächen) – oft vor dem Erstgespräch mit einem Bauherrn. Nachrangig: Projektentwicklung (Grundstücke früh einschätzen) und Stadtplanung/Kommunen (Dichte und Abstände im Quartier prüfen). (Bestätigt 17.11.2026: „Architekturbüros zuerst“.)

## Product Purpose
PLOTRA führt im Browser von einer Adresse oder einem Flurstück über generierte Baukörper und detaillierte Grundrisse bis zum Präsentationsblatt. Erfolg: Ein Büro hat zum Erstgespräch ein geprüftes Blatt mit Baukörper, Kennzahlen und Grundrissen auf dem Tisch.

## Positioning
Das, was Nachbarprodukte nicht ehrlich behaupten können (bestätigt 17.11.2026):
- **Echte Grundrisse:** nicht nur Volumen, sondern Wände, Türen, Fenster, Möbel, Räume mit Flächen, Wohnungsmix – anpassbar (Editor), in Echtzeit nachgerechnet.
- **Deutsches Baurecht:** Abstandsflächen und Regeln nach Landesbauordnung (Profile SächsBO, BayBO, MBO als Rückfall), Förderrichtlinien (z. B. FRL gMW Dresden), Lärm aus der Lärmkarte steuert die Raumanordnung (Schlafräume zur ruhigen Seite).

## Operating Context
Arbeitsweise im Büro: Grundstück wählen (Adresse/Flurstück, Kataster), Umgebung in 3D mit Nachbarbebauung und Bäumen, Kartenebenen (Straßenlärm Lden/Lnight, Hochwasser, Starkregen, Radon, Luftbild, Flurstücke), Generator für Baukörper (Bauformen Blockrand, Zeilen, Punkthaus; Ziel-GFZ), Varianten und Variantenvergleich, Grundrisse je Hausabschnitt mit Typengrundrissen, Auswertung (Kennzahlen, Abstandsflächen 0,4 H mind. 3 m, Sonne/Schatten), Export (vier Blätter je Variante als PDF, DXF/3DM, XLSX), KI-Assistent, der Varianten im Chat erzeugt und ändert (Rückfragen als Karten, Generatorsuche mit Shortlist; Stand staging 28.11.2026). Bauordnungsprofile für Grundrisse: Sachsen, Bayern, sonst MBO; Abstandsflächen nach MBO-Grundregel (0,4 H, mind. 3 m). Vokabular der Planer: Flurstück, GFZ, GRZ, BGF, NUF, Abstandsfläche, Blockrand, Regelgeschoss, Wohnungsmix, Blatt.

## Capabilities and Constraints
- Domains: plotra.ai (Website, statischer Next.js-Export, Webspace), app.plotra.ai, staging.plotra.ai (Basic Auth + eigene Anmeldung; Passwörter nur durch den Nutzer).
- Tarife (wie /preise/, Nutzerentscheidung 18.11.2026): Free 0 € (1 Projekt, 50 Credits), Pro 79 €/Monat, Studio 249 €/Monat (Grundrisse bis zum Möbel), Enterprise auf Anfrage.
- In der App kosten „Generieren“, „Grundrisse berechnen“ und Speichern Credits – für Website-Material nichts auslösen, was Credits kostet oder Projekte verändert.
- Brandschutz- oder B-Plan-Abgleich bietet die App nicht an; nicht behaupten.
- Der Name „Hektar“ darf nirgends erscheinen.

## Brand Commitments
- Name PLOTRA (ohne .ai), Slogan „Sehen, was ein Grundstück kann.“ (gleich auf Website und Login).
- Zeichen: das P aus zwei Flächen mit 45°-Kante, wie auf der Login-Seite der App konstruiert (Maße 0 / 18 / 28 / 40, 45°).
- Farben wie die App (Nutzerentscheidung 27.11.2026, ersetzt Dunkelgrün/Violett vom 17.11.): Graphit #1A1E20, Tinte #22292B, Salbei #AABCB7, Nebel #D5DEDB, Frost #F3F6F5, Signal-Orange #FF7A45. Überwiegend farblos; Orange nur als wenige Akzente (Grundstücksgrenze, Maße, Hauptknopf, Licht), höchstens ~3 % der Fläche.
- Dunkle und helle Flächen im Wechsel, körnige, dezente Lichtverläufe wie auf der Login-Seite.
- Schrift Geist (wie die App), Geist Mono nur für Werte, Maße, Koordinaten.
- Echte App-Aufnahmen und mit echten Werten nachgebaute App-Ansichten statt Ersatzgrafiken; Texte kompakt und konkret mit Zahlen aus dem Beispielprojekt, keine Platzhalter.
- Die Website soll nicht nach KI aussehen: reduziert, architektonisch, technisch; hochwertige, funktionale Animation (Nutzer 27.11.2026). Messlatte: rayon.design, linear.app, synaps.app, snaptrude.com.
- Zielgruppen auf der Startseite: Architekturbüros zuerst, dazu Projektentwicklung, Ämter und Kommunen, Studium und Lehre.

## Evidence on Hand
- Beispielprojekt „Leipziger Straße 1, Dresden“ (Flurstück 848/a +2, 3.566 m²) bleibt das einzige Beispiel der Website (Nutzer 27.11.2026): Variante 1 Blockrand (5 Geschosse, GFZ 3,08, GRZ 0,62, BGF 10.965 m², NUF 8.471 m², 108 Wohnungen, Mix 24/44/36/4, bebaut 2.193 m², 30 Stellplätze bei Bedarf 33), Variante 2 Zeilen (6 Geschosse, GFZ 2,50, BGF 8.897 m², 90 Wohnungen); 24 Abstandsflächen ohne Konflikt. Werte in `inhalt/beispiel.ts`.
- App-Aufnahmen `public/img/app`, Szenenbilder `public/img/start`, Rohaufnahmen und Filme in `plotra_website/redesign_2026-11-17/aufnahmen/`.
- Keine Kundenstimmen, Kundenlogos, Fallstudien oder Zeitersparnis-Zahlen vorhanden – nicht erfinden.

## Product Principles
1. Zeigen statt behaupten: jede Aussage mit einem Wert oder einer Aufnahme aus dem Beispielprojekt.
2. In der Sprache der Planer sprechen, nicht in SaaS-Floskeln.
3. Grundriss und Baurecht sind der Beweis – sie tragen die Seite.
4. Ruhig, präzise, technisch wie ein Planblatt; Bewegung erklärt Zustände.
