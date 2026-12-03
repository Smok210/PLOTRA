# PRODUCT – PLOTRA

*Stand 2026-12-02.*

## Was es ist
„Vom Grundstück zum Grundriss.“ (en: „From plot to potential.“) – ein Werkzeug für die frühe Bebauungsstudie im Browser:
- Adresse oder Flurstück eingeben, Grundstück übernehmen
- Baukörper generieren oder zeichnen, mit möblierten Grundrissen
- Kennzahlen, Baurecht (Landesbauordnung) und Sonne prüfen
- Varianten (Szenarien) vergleichen, präsentieren und exportieren

## Wer es nutzt
Architektinnen und Architekten, Projektentwicklung und Stadtplanung im deutschsprachigen Raum. Sie arbeiten am Rechner, oft mehrere Stunden, mit Maus und Tastatur, teils im Gespräch mit Bauherren am Bildschirm. Auf dem Handy: registrieren und Projekte ansehen, nicht planen.

## Erfolg
- Eine Person ohne Einweisung kommt in unter 5 Minuten von der Adresse zu einer plausiblen Variante mit GFZ, Wohnungszahl und Stellplätzen.
- Sie versteht dabei, was gerade verletzt ist (Abstandsflächen, Ziel verfehlt).

## Modus
**Operate.** Die 3D-Szene ist das Arbeitsfeld, die Oberfläche tritt zurück.

## Ablauf (Schrittleiste, Tasten 1–5)
Einstieg: Adresse (auch `?adresse=` von plotra.ai) → Grundstücksvorschlag auf der Karte → Projekt anlegen → der Assistent fragt, was gebaut werden soll.
1. **Grundstück:** Flurstücke oder Zone, Umgebung, Karte und Gelände, Kartenebenen, Referenzbilder
2. **Standort:** Erreichbarkeit, Wege, Struktur und Ebenen der Umgebung
3. **Baukörper:** Generator je Zone, Gebäude zeichnen und bearbeiten, Parken, Freiflächen; **Grundrisse** (Wohnungsteilung, Räume, Planexport) je nach Arbeitsmodus als eigener Schritt oder unter Baukörper
4. **Auswerten:** Kennzahlen (DIN 277, GFZ/GRZ, Wohnungsmix), Abstandsflächen, Sonne, Szenarien, Rendering, Blätter, Export

Der Arbeitsmodus (Entwicklung, Entwurf, Prüfung, Städtebau; `lib/modes/stepBar.ts`) ordnet nur die Leiste: 1–4 folgen der sichtbaren Leiste, 5 öffnet den eingeklappten Schritt (Grundrisse). Im Entwurf sind es fünf Schritte nebeneinander.

## Ausgabe
- **Präsentieren:** Blätter A3/A4 quer als PDF, Bild (PNG), Kurzbericht.
- **Weiterarbeiten:** Rhino 3DM, OBJ, GLB, IFC, Lageplan und Grundrisse als DXF, Lageplan als SVG, Kennzahlen und Listen als XLSX.

## Tarife
Free · Pro 79 € · Studio 249 € (mit Grundrissen, hervorgehoben) · Enterprise auf Anfrage – gleich auf `pages/Plans.svelte` und plotra.ai/preise (`apps/website/inhalt/tarife.ts`).

## Marke
- Farben aus `packages/marke`: Graphit = Hauptaktion, Petrol = gewählt/Zustand, Salbei als Fläche; Orange nur für Warnungen.
- Schriften: Funnel Display (Überschriften), Funnel Sans (Bedienung, Text, Werte). Keine Monospace.
- Knöpfe 8 px Radius, Flächen 16 px, Bedienhöhen 24/32/40. Keine Fortschrittsbalken, keine Dachzeilen.
- Ruhig, sachlich, architektonisch. Kein Werbeton in der App.

## Grenzen
- Engine, API und Datenmodell sind fest.
- Alle Texte sind übersetzbar (DE/EN plus 6 weitere Sprachen).
- Rechner zuerst, Tablet und Handy lesend.
