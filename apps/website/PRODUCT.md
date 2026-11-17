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
Arbeitsweise im Büro: Grundstück wählen (Adresse/Flurstück, Kataster), Umgebung in 3D mit Nachbarbebauung und Bäumen, Kartenebenen (Straßenlärm Lden/Lnight, Hochwasser, Starkregen, Radon, Luftbild, Flurstücke), Generator für Baukörper (Bauformen Blockrand, Zeilen, Punkthaus; Ziel-GFZ), Varianten und Variantenvergleich, Grundrisse je Hausabschnitt mit Typengrundrissen, Auswertung (Kennzahlen, Abstandsflächen 0,4 H mind. 3 m, Sonne/Schatten), Export (vier Blätter je Variante als PDF, DXF/3DM, XLSX), KI-Assistent im Modus „Nur lesen“. Vokabular der Planer: Flurstück, GFZ, GRZ, BGF, NUF, Abstandsfläche, Blockrand, Regelgeschoss, Wohnungsmix, Blatt.

## Capabilities and Constraints
- Domains: plotra.ai (Website, statischer Next.js-Export, Webspace), app.plotra.ai, staging.plotra.ai (Basic Auth + eigene Anmeldung; Passwörter nur durch den Nutzer).
- Tarife: Free 0 € (1 Projekt), Starter 49 €/Monat, Pro 99 €/Monat (Grundrisse ab Pro), Business auf Anfrage.
- In der App kosten „Generieren“, „Grundrisse berechnen“ und Speichern Credits – für Website-Material nichts auslösen, was Credits kostet oder Projekte verändert.
- Brandschutz- oder B-Plan-Abgleich bietet die App nicht an; nicht behaupten.
- Der Name „Hektar“ darf nirgends erscheinen.

## Brand Commitments
- Name PLOTRA (ohne .ai), Slogan „Sehen, was ein Grundstück kann.“
- Logo D „Grenzpunkte“: P als Flurstück mit ringförmigen Grenzpunkten; Favicon = P als Fliederkante mit einem weißen Grenzpunkt.
- Vier Farben: Weiß, Salbei #E4F0EC, Dunkelgrün #16332F, Violett #5B4BA3 (+ Fliedertöne); kein Orange/Gelb auf der Website, kein reines Schwarz, nicht bunt.
- Schrift DM Sans, DM Mono nur für Daten/Kennungen.
- Designsystem „Punkt, Kante, Fläche“ grob beibehalten und eigenständig erweitern (Nutzer 17.11.2026).
- Echte App-Aufnahmen statt gezeichneter Ersatzgrafiken; Texte kompakt und konkret mit Zahlen aus dem Beispielprojekt, keine Platzhalter.
- Die Website soll nicht nach KI aussehen: eigene, konsequente Sprache, funktionale Animation.
- Richtung (17.11.2026, Nutzer): „nicht zu thematisch – klassisch SaaS, aber starkes UI mit charakteristischen Farben“. Messlatte für die Ausführung: rayon.design und linear.app. Keine Themenwelten (Bauantragsmappe, Lichtpause, Planwand usw.) – die echte App-Oberfläche ist der Hauptdarsteller.

## Evidence on Hand
- Beispielprojekt „Leipziger Straße 1, Dresden“ (Flurstück 848/a +2, 3.566 m²): Variante 1 Blockrand (5 Geschosse, GFZ 3,08, GRZ 0,62, BGF 10.965 m², NUF 8.471 m², 108 Wohnungen, Mix 24/44/36/4), Variante 2 Zeilen (6 Geschosse, GFZ 2,50, BGF 8.897 m², 90 Wohnungen); 24 Abstandsflächen ohne Konflikt. Werte in `inhalt/beispiel.ts`.
- App-Aufnahmen `public/img/app`, Szenenbilder `public/img/start`, Rohaufnahmen und Filme in `plotra_website/redesign_2026-11-17/aufnahmen/`.
- Keine Kundenstimmen, Kundenlogos, Fallstudien oder Zeitersparnis-Zahlen vorhanden – nicht erfinden.

## Product Principles
1. Zeigen statt behaupten: jede Aussage mit einem Wert oder einer Aufnahme aus dem Beispielprojekt.
2. In der Sprache der Planer sprechen, nicht in SaaS-Floskeln.
3. Grundriss und Baurecht sind der Beweis – sie tragen die Seite.
4. Ruhig, präzise, technisch wie ein Planblatt; Bewegung erklärt Zustände.
