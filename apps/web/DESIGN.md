# DESIGN – PLOTRA, Arbeitsbereich

Stand 2026-11-09. Gilt für den Szenario-Arbeitsbereich (`src/workspace`) und alle neuen Bausteine. Die Produktregeln stehen in `PRODUCT.md`.

## Haltung
- **Die Szene ist das Arbeitsfeld.** Die Oberfläche liegt in wenigen schwebenden Flächen am Rand und tritt zurück.
- **Ruhe vor Vollständigkeit:** Sichtbar ist, was der aktuelle Schritt braucht. Alles Weitere liegt einen Klick entfernt (aufklappen, Tooltip, Inspector).
- **Bild vor Wort:** Werkzeuge, Formen, Dächer, Parkarten und Bebauungsart werden über Piktogramme gewählt. Text steht im Tooltip.
- **Keine Deko:** keine Verläufe, kein Glas, keine Schatten-Stapel, keine Emoji, keine Unicode-Ersatzsymbole (ⓘ), keine Überschrift-Vorzeilen.

## Raster des Arbeitsbereichs
| Bereich | Inhalt | Regel |
|---|---|---|
| Kopfzeile (56 px) | links Projekt › Szenario und Speicherpunkt · Mitte Ablauf-Schritte · rechts Rückgängig/Wiederholen, Teilen, Credits, Pro, Profil | Nur Navigation und Zustand, keine Werkzeuge |
| Schritt-Panel links (320 px) | Inhalt des aktiven Schritts, Unterseiten als Piktogramm-Reiter | Immer nur ein Panel offen, einklappbar (‹, Klick auf aktiven Schritt, Taste 1–4) |
| Inspector rechts (300 px) | Eigenschaften der Auswahl | Nur bei Auswahl sichtbar, schließt mit ✕ oder Esc |
| Werkzeugleiste unten Mitte | Werkzeuge des Schritts, nur Icons, Unterleiste für Modus (Linie/Polygon, Zeichnen/Flurstücke) | Daneben die dunkelgrüne Auswahl-Leiste (Verschieben, Drehen, Löschen) |
| Ansicht unten rechts | 3D/2D, Fußgänger, Farbmodus, Karte, Ansichtsoptionen, Tastenkürzel, Kompass | Ändert nur die Darstellung, nie Daten |
| Agent unten links | runder Knopf, Seitenleiste auf Abruf | Startet geschlossen |
| Plan-Blatt (nur Schritt ③) | 2D-Geschossplan über der Szene | Umschalten Plan ⇄ 3D im Panel und im Blattkopf |

## Ablauf (Schritte)
① **Grundstück** · ② **Baukörper** · ③ **Grundrisse** · ④ **Auswerten**

Die Funktionen sind diesen vier Schritten zugeordnet.

## Farbe
Die Rollen stehen in `src/styles/ui.css` und liegen über den Primär-Tokens aus `tokens.json`.
- **Warmes Grau** für alle Flächen und Texte:
  - App `--ui-app`, Panel `--ui-surface`, vertieft `--ui-sunken`, Linie `--ui-line`
  - Text in drei Stufen
- **PLOTRA-Grün nur für:**
  - die Primäraktion (gefüllt `--ui-accent-strong`)
  - aktive Zustände (`--ui-accent-soft` + `--ui-accent-line` + `--ui-accent-strong`)
  - den Speicherpunkt
  - die Ist-Werte in Diagrammen
- **Dunkelgrün gefüllt** bedeutet „Modus aktiv“: Auswahl-Leiste und Zeichenhinweis. Sonst nirgends, auch nicht für Filter- oder Umschaltknöpfe.
- **Blau `--ui-select`** nur für Auswahl und Hover in Szene und Plan.
- **Bernstein `--ui-warn`** für Verstöße und Prüfhinweise, **Rot `--ui-danger`** für Fehler.
- **Wohnungstypen:** feste Rampe Gelb → Grün → Petrol (`UNIT_TYPE_COLORS`). Im Plan mit 18 % Deckung hinter den Räumen, ohne Räume mit 42 %.

## Typografie
- DM Sans in vier Stufen: 12 / 13 / 15 / 20 px.
- Kennwerte als Zahl 28 px (Ziel-GFZ).
- Ziffern immer `tabular-nums`. Einheiten in `--ui-text-3` neben der Zahl.
- Gruppentitel `.hk-group-title` mit 12 px / 600 in normaler Schreibung, keine Versalien-Zeilen.

## Form
- Radien 6 / 10 / 14 px.
- Eine Schattenstufe `--ui-float-shadow`, nur für Flächen, die über der Szene schweben. Innen trennen 1-px-Linien und Abstände.
- Abstände im 4-px-Raster: Gruppen 18 px, innerhalb 8 px.

## Bausteine (neu)
| Baustein | Zweck |
|---|---|
| `StepTabs` | Ablauf-Schritte in der Kopfzeile. Unter 1180 px nur Piktogramme. |
| `StepPanel` | linkes Panel mit Unterseiten. Abstandsflächen-Prüfung oben bei den Kennzahlen. |
| `Inspector` | rechte Eigenschaften, nur bei Auswahl |
| `PictoPicker` | Einzel- oder Mehrfachwahl über Piktogramm-Kacheln (`compact` = nur Bild) |
| `Disclosure` | aufklappbare Regelgruppe mit Piktogramm, Titel und Kurzfassung. Zustand je id gespeichert. |
| `DesignPanel` | Generator der Zone, leerer Zustand mit direktem Einstieg |
| `FloorPlanPanel` / `PlanSheet` | Schritt Grundrisse: Gebäude, Geschoss, Wohnungsteilung, Raumzonierung, Qualität, Ausgabe |
| `Glyph` | Wert-Piktogramm, das seinen Wert zeichnet: `pitch`, `slope`, `tilt`, `floors`, `setback`, `coverage`, `skyline`, `spot`, `unit` (Grundriss mit Zimmerzahl in Typfarbe) |
| `charts/StatTile` | Kennzahl-Kachel: Piktogramm, Zahl, Einheit, Unterzeile |
| `charts/Meter` | Messbalken Ist gegen Ziel (GFZ, GRZ) |
| `charts/SegmentBar` | ein gestapelter Balken mit Legende (Grundstücksnutzung, Wohnungsmix) |
| `charts/RankBars` | waagerechte Balken gleicher Skala (Flächenkette BGF → Nutzfläche) |
| `ReportSheets` / `FloorPlanFigure` | Präsentationsblätter A3/A4 quer, Druck über `#hk-print-root` |
| `ExportDialog` | zwei Gruppen: Präsentieren, Weiterarbeiten |

## Grafiken
- Eigene SVG/HTML-Bausteine, keine Diagramm-Bibliothek.
- Die Form folgt der Aufgabe: eine Zahl ist eine Kachel, Ist gegen Ziel ein Messbalken, Anteile ein gestapelter Balken. Keine Torten, keine zweite Achse.
- Text trägt Textfarbe. Farbe liegt nur auf der Marke; Wohnungstypen behalten überall dieselbe Typfarbe (`unitTypeColor`).
- Im Panel stehen Grafiken und Tabelle als zwei Ansichten (`statisticsView`).

## Präsentationsblätter
- Vier Blätter: Grundstückspotenzial, Flächen und Wohnungen, Visualisierung, Grundriss. Auswahl und Format (A3/A4) bleiben gespeichert.
- Jedes Blatt hat Kopf (Projekt, Szenario, Blatttitel) und Fuß (Datum, Seite). Pläne tragen Maßstab und Nordpfeil.
- Auf dem Blatt gelten feste Druckfarben (Hex), nicht die UI-Tokens, damit Druck und PDF gleich aussehen.

## Gelände in 3D
- Baukörper stehen als Ganzes auf dem tiefsten Geländepunkt unter ihrer Grundfläche (`relief.ts`); am Hang steckt die Bergseite im Boden.
- Flächen (Zonen, Parken, Straßen, Abstandsflächen) folgen dem Gelände Punkt für Punkt, Bäume je Instanz.
- Bekannt: Bodenraster ab 4 m gröber als das Höhenmodell; Kontaktschatten liegen nicht auf dem Gelände.

## Piktogramme
Sie sind eigene SVGs in `Icon.svelte`: 24er-Raster, 1,5–1,75 px Strich, runde Enden, gleiche Plot-Form für alle Zonenarten.
- **Schritte:** `step-site`, `step-design`, `step-plans`, `step-check`
- **Zonen:** `zone-site`, `zone-gen`, `zone-stats`
- **Bebauungsart:** `mode-whole`, `mode-subdivide`
- **Dächer:** `roof-flat`, `roof-gable`, `roof-truncated`, `roof-mono`
- **Parken:** `park-garage`, `park-surface`, `park-both`, `park-courtyard`
- **Regeln:** `setback`, `context`, `accent`, `units`, `target`, `height`
- **Wert-Piktogramme:** siehe `Glyph` (Neigung, Geschosse, Abstand, Überbauung, Wohnungsgrößen)
- **Sonstige:** `polygon`, `keyboard`, `help`, `share`, `panel`

## Vorbereitete Funktionen
Sie stehen mit dem Hinweis „bald“ (gestrichelter Rahmen) in der Oberfläche, nie mit erfundenen Zahlen:
- Möblierung
- Bemaßung
- Tageslicht je Wohnung
- WoFlV-Wohnfläche
- Fassade aus dem Grundriss

## Bewegung
- 140–200 ms, nur Deckkraft und Position.
- Panels gleiten 8 px herein.
- `prefers-reduced-motion` wird global beachtet (`global.css`).
