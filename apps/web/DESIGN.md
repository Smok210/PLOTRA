# DESIGN – PLOTRA, Arbeitsbereich

Stand 2026-11-17 (Designsystem D „Punkt, Kante, Fläche“, wie plotra.ai). Gilt für den Szenario-Arbeitsbereich (`src/workspace`) und alle neuen Bausteine. Die Produktregeln stehen in `PRODUCT.md`.

## Haltung
- **Die Szene ist das Arbeitsfeld.** Die Oberfläche liegt in wenigen schwebenden Flächen am Rand und tritt zurück.
- **Ruhe vor Vollständigkeit:** Sichtbar ist, was der aktuelle Schritt braucht. Alles Weitere liegt einen Klick entfernt (aufklappen, Tooltip, Inspector).
- **Bild vor Wort:** Werkzeuge, Formen, Dächer, Parkarten und Bebauungsart werden über Piktogramme gewählt. Text steht im Tooltip.
- **Keine Deko:** keine Verläufe, kein Glas, keine Schatten (nur eine Haarlinie), keine Emoji, keine Unicode-Ersatzsymbole (ⓘ), keine Vorzeilen/Eyebrows über Überschriften, keine Versalien-Zeilen, keine Mono-Schrift als Gestaltungsmittel, kein Sparkles-Icon.
- **Abschnitte mit Haarlinie statt Karten:** Gruppen im Panel trennen Überschrift, Abstand und eine 1-px-Linie – keine gerahmten Kästen, keine Füllflächen.

## Raster des Arbeitsbereichs
| Bereich | Inhalt | Regel |
|---|---|---|
| Kopfzeile (56 px) | links Projekt › Szenario, Speicherstatus nur bei Arbeit oder Fehler (Wolke, kein Punkt) · Mitte Ablauf-Schritte · rechts Rückgängig/Wiederholen, Teilen, Credits, Pro, Profil | Nur Navigation und Zustand, keine Werkzeuge |
| Schritt-Panel links (320 px) | Inhalt des aktiven Schritts, Unterseiten als Piktogramm-Reiter | Immer nur ein Panel offen, einklappbar (‹, Klick auf aktiven Schritt, Taste 1–4); eingeklappt steht an seiner Stelle eine schmale Leiste „Schritt ›“ |
| Inspector rechts (300 px) | Eigenschaften der Auswahl | Nur bei Auswahl sichtbar, schließt mit ✕ oder Esc |
| Werkzeugleiste unten Mitte | Werkzeuge des Schritts, nur Icons, Unterleiste für Modus (Linie/Polygon, Zeichnen/Flurstücke) | Daneben die dunkelgrüne Auswahl-Leiste (Verschieben, Drehen, Löschen) |
| Ansicht unten rechts | 3D/2D, Fußgänger, Farbmodus, Karte, Ansichtsoptionen, Tastenkürzel, Kompass | Ändert nur die Darstellung, nie Daten |
| Agent unten links | quadratischer Knopf (48 px, Symbol neutral), Seitenleiste auf Abruf | Startet geschlossen |
| Plan-Blatt (nur Schritt ③) | 2D-Geschossplan über der Szene | Umschalten Plan ⇄ 3D im Panel und im Blattkopf |

## Ablauf (Schritte)
**Grundstück** · **Baukörper** · **Grundrisse** · **Auswerten**

Die Funktionen sind diesen vier Schritten zugeordnet. Die Schrittleiste (`StepTabs`) zeichnet sie wie die Schrittleiste auf plotra.ai als Grenzpunkte auf einer Kante, die Beschriftung mittig unter dem Punkt:
- **Eine Stiftbreite:** Ring und Kante 2 px, Ring 11 px. Die Kante läuft von Ring zu Ring; feste Zellbreite (92 px), damit nichts springt.
- **Drei Zustände:** voller dunkelgrüner Punkt = aktiver Schritt (Beschriftung 500, sonst 400) · dunkler Ring = erreicht · heller Ring (grey-300) mit leiserer Beschriftung = noch nicht erreicht.
- **Erreicht nach Inhalt, nicht nach Position** (`lib/workspace/stepReach.ts`): Grundstück immer; Baukörper und Auswerten, sobald es ein Gebäude gibt; Grundrisse erst mit einem detaillierten Grundriss (übernommen oder berechnet) – Wohnungsumrisse des Baukörpers zählen nicht.
- **Kante durchgezogen:** violett zwischen zwei erreichten Schritten, sonst grey-300. Keine Strichelung in der Leiste.
- Hover ohne Fläche: Text dunkel, Ring dunkel mit Salbei-Innenraum. Eigener Fokusrahmen. Unter 1180 px bleibt nur das aktive Wort, unter 760 px nur die Punkte.

## Farbe
Vier Farben: **Weiß**, **Salbei** `#E4F0EC`, **Dunkelgrün** `#16332F`, **Violett** `#5B4BA3` (Flieder `#9C8AD0` / `#E6E0F4` / `#F4F1FA` als Abstufungen). Die Rollen stehen in `src/styles/ui.css` über den Primär-Tokens aus `tokens.json`.
- **Grau aus Dunkelgrün** (grey-50 … grey-700) für Flächen, Linien und Text in drei Stufen.
- **Grünblau** `#2C7A6E` nur für den Hauptknopf (`Button`/`IconButton` primary, „Zone erstellen“ in der Flurstücksleiste). Ladeanzeigen, erfüllte Prüfungen und Flurstücksauswahl sind violett, Statuspunkte dunkelgrün.
- **Violett** = Grundstücksgrenze, Auswahl, Prüfungen und UI-Zustände. Gewählt = Flieder-Fläche `--blue-50` mit violetter Schrift/Icon (`--blue-400`), ohne Linie – für Werkzeugknöpfe, Geschosswahl, `PictoPicker`, `SegmentedControl`.
- **Textreiter** mit 2-px-violetter Unterkante sind der Standard für Unterseiten; bei nur einem Abschnitt steht der Titel ohne Unterkante.
- **Gelborange** `--ui-warn` nur für Verstöße (Warnungen, Abstandsflächen), **Rot** `--ui-danger` nur für Fehler. Kein dritter Farbton.
- **Szene:** Gebäude neutral weiß, Umgebung weiß mit dunklerer Kontur, Bäume Salbei-hell. Netz/Punktraster nur auf den Anmeldeseiten.
- **Grenzpunkt** (weißer Ring, dunkelgrüner Rand; voll = aktiv) sparsam und nur mit Bedeutung: Schrittleiste, Reglergriffe, Ecken der gewählten Zone, Bezugsvariante im Vergleich, Pro-Tarif.
- **Wohnungstypen:** feste Rampe (`UNIT_TYPE_COLORS`). Im Plan mit 18 % Deckung hinter den Räumen, ohne Räume mit 42 %.

## Typografie
- DM Sans in vier Stufen: 12 / 13 / 15 / 20 px. DM Mono nur für Codes, Tastenkürzel und Fundstellen.
- Kennwerte größer im selben Feld: Ziel-GFZ 22 px / 600 in einem 40 px hohen Feld.
- Kleinste Schrift 12 px (auch Zähler, Marken, Hinweise); kleiner nur Kartenzuschreibungen und das N im Kompass.
- Dezimalkomma überall, auch in Reglern und Steppern (`formatNumber`/`decimalSeparator`); Eingaben nehmen Komma und Punkt.
- Tastenkürzel im Tooltip als eigene Taste rechts in der Titelzeile (`tooltip({ shortcut })`), nie als nackte Ziffer im Text.
- Zahlen in DM Sans, immer `tabular-nums` (z. B. „400 Credits“ in der Kopfzeile, ohne Icon und Balken). Einheiten in `--ui-text-3` neben der Zahl.
- Gruppentitel `.hk-group-title` mit 12 px / 600 in normaler Schreibung, keine Versalien-Zeilen.

## Form
- Radien 3 px (Knöpfe, Felder, Marken) und 4 px (Karten, schwebende Flächen). Keine Pillen außer dem Ein/Aus-Schalter.
- Keine Schatten: `--shadow-xs … --shadow-lg` und `--ui-float-shadow` sind eine 1-px-Haarlinie (`tokens.json`). Innen trennen 1-px-Linien und Abstände.
- Abstände im 4-px-Raster: Gruppen 18 px, innerhalb 8 px.
- **Ein Feldstil:** Zahlenfelder mit Haarlinie grey-200, 3 px, 32 px hoch (Hover grey-300, Fokus Violett). Keine gestrichelten Unterkanten – gestrichelt heißt in PLOTRA „noch nicht“ bzw. „bald“.
- **Eine Steuerhöhe je Zeile:** Felder, Auswahlen und Knöpfe einer Werkzeugzeile 40 px (klein 32 px). `Select variant="quiet"` ohne Rahmen und Fläche für Auswahlen in einer Werkzeugzeile.
- Abschnitte trennt eine Haarlinie, keine Karten. Aufklapper zeichnen ihren Chevron selbst (nie das Browser-Dreieck).

## Bausteine (neu)
| Baustein | Zweck |
|---|---|
| `StepTabs` | Ablauf-Schritte in der Kopfzeile als Grenzpunkte auf einer Kante (siehe Ablauf). Unter 1180 px nur das aktive Wort. |
| `StepPanel` | linkes Panel mit Unterseiten. Abstandsflächen-Prüfung oben bei den Kennzahlen: rechnet in Baukörper und Auswerten immer im Hintergrund, der Schalter zeigt die Flächen nur in der Szene. Fußzeile Auswerten: „Varianten vergleichen“ und „Exportieren“ als Textknöpfe (Blätter liegen im Export, Teilen in der Kopfzeile). |
| `Inspector` | rechte Eigenschaften, nur bei Auswahl |
| `PictoPicker` | Einzel- oder Mehrfachwahl über Piktogramm-Knöpfe ohne Rahmen (`compact` = nur Bild) |
| `SegmentedControl` | Umschalter ohne Rahmen und Wanne; gewählt Flieder-Fläche |
| `Disclosure` | aufklappbare Regelgruppe mit Piktogramm, Titel und Kurzfassung. Zustand je id gespeichert. |
| `DesignPanel` | Generator der Zone, leerer Zustand mit direktem Einstieg |
| `FloorPlanPanel` / `PlanSheet` | Schritt Grundrisse: Gebäude, Geschoss, Wohnungsteilung, Raumzonierung, Qualität, Ausgabe |
| `Glyph` | Wert-Piktogramm, das seinen Wert zeichnet: `pitch`, `slope`, `tilt`, `floors`, `setback`, `coverage`, `skyline`, `spot`, `unit` (Grundriss mit Zimmerzahl in Typfarbe) |
| `charts/StatTile` | Kennzahl-Kachel: Piktogramm, Zahl, Einheit, Unterzeile |
| `charts/Meter` | Messbalken Ist gegen Ziel (GFZ, GRZ). Grenzen einer Zielspanne als Striche über dem Balken; außerhalb der Spanne Wert und Symbol in Bernstein (Abweichung), der Balken bleibt violett. Bernsteiner Balken nur bei überschrittener Grenze (`limit`). |
| `charts/SegmentBar` | ein gestapelter Balken mit Legende (Grundstücksnutzung, Wohnungsmix) |
| `charts/RankBars` | waagerechte Balken gleicher Skala (Flächenkette BGF → Nutzfläche) |
| `ReportSheets` / `FloorPlanFigure` | Präsentationsblätter A3/A4 quer, Druck über `#hk-print-root` |
| `ExportDialog` | zwei Gruppen: Präsentieren, Weiterarbeiten |

## Grafiken
- Eigene SVG/HTML-Bausteine, keine Diagramm-Bibliothek.
- Die Form folgt der Aufgabe: eine Zahl ist eine Kachel, Ist gegen Ziel ein Messbalken, Anteile ein gestapelter Balken. Keine Torten, keine zweite Achse.
- Text trägt Textfarbe. Abweichungen im Vergleich ohne Wertung in Textfarbe, das Vorzeichen trägt die Richtung. Farbe liegt nur auf der Marke; Wohnungstypen behalten überall dieselbe Typfarbe (`unitTypeColor`).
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
- 120–200 ms, ease-out, nur für Zustandswechsel und Auf-/Zuklappen.
- Panels gleiten herein; Dialoge öffnen mit Deckkraft und 4 px Versatz (160 ms).
- `prefers-reduced-motion` wird global beachtet (`global.css`).
