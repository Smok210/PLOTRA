# DESIGN – PLOTRA, Arbeitsbereich

Stand 2026-11-18: **UI-Sprache der Website plotra.ai** (`plotra-website-h/apps/website/DESIGN.md`, `globals.css`, `stil/*.css`, `komponenten/Werkbank.tsx`). Vorbild ist die gestaltete Oberfläche im App-Fenster der Website (Leiste, Panel, Marken, Schalter), nicht die Bildschirmaufnahmen darin. Gilt für den Arbeitsbereich (`src/workspace`), alle Seiten und neuen Bausteine. Produktregeln in `PRODUCT.md`. Tokens: `src/styles/ui.css` (Website-Werte und Rollen), `plotra.css` (Fokus, Schrift, Griffe), `tokens.json` → `tokens.css`.

## Haltung
- **Die Szene ist das Arbeitsfeld.** Die Oberfläche liegt in wenigen Flächen am Rand und tritt zurück.
- **Ruhe vor Vollständigkeit:** sichtbar ist, was der aktuelle Schritt braucht; der Rest liegt einen Klick entfernt.
- **Bild vor Wort:** Werkzeuge, Formen, Dächer, Parkarten über Piktogramme, Text im Tooltip.
- **Keine Deko:** keine Verläufe (außer Reglerfüllung), kein Glas, kein Glow, keine Emoji, kein Funkeln-Symbol, keine Dachzeilen/Eyebrows über Titeln, keine Versalien-Zeilen, keine Icon-Kachel-Raster, keine Kästen in Kästen.
- **Haarlinien statt Karten:** Gruppen trennen Abstand und eine 1-px-Linie.

## Raster des Arbeitsbereichs
| Bereich | Inhalt | Regel |
|---|---|---|
| Kopfleiste (44 px, Seiten 52 px) | Bühnengrün `#16332F`: Marke, Projekt › Variante · Mitte Schritt-Reiter · rechts Rückgängig/Wiederholen, Teilen, Credits, Profil | Nur Navigation und Zustand; kein violetter Knopf in der Leiste |
| Schritt-Panel links (`--ws-panel-w` 300 px) | Panelweiß `#FBFCFC`, Haarlinie; Titel, Segment, Wertzeilen, Kippschalter | Ein Panel, einklappbar (‹, Klick auf aktiven Reiter, Taste 1–4) |
| Arbeitsfläche | `#F3F5F4` | – |
| Schwebende Leisten/Panels | weiß, Radius 10, Haarlinie als Ring + Schwebeschatten `0 22px 44px -30px` | Werkzeuge unten Mitte, Ansicht unten rechts, Agent unten links |
| Inspector rechts | Eigenschaften der Auswahl | nur bei Auswahl, schließt mit ✕/Esc |
| Plan-Blatt (Schritt 3) | 2D-Geschossplan über der Szene | Plan ⇄ 3D im Panel und Blattkopf |

## Ablauf (Schritte)
**Grundstück** · **Baukörper** · **Grundrisse** · **Auswerten** als Schritt-Reiter wie im App-Fenster der Website (`StepTabs`): vier Reiter in einer tiefgrünen Schiene (`--g-900`, 3 px innen), Radius 5; aktiver Reiter hell, inaktive gedämpft, gleiches Gewicht (nichts springt). Aktiver Reiter bei eingeklapptem Panel: nur Ring.
- **Erreicht nach Inhalt** (`lib/workspace/stepReach.ts`) bleibt als leisere Abstufung: noch nicht erreichte Reiter stehen leiser (≈ 5:1 auf der Schiene), der Grund steht im Tooltip.
- Schmal (< 560 px): nur der aktive Reiter zeigt sein Wort, die anderen ihre Ziffer (= Tastenkürzel).

## Farbe
Vier Familien wie die Website: **Bühnengrün** (`#16332F`, tiefer `#0E2421`), **Weiß/Panelweiß** (`#FFF`, `#FBFCFC`, Fläche `#F3F5F4`), **Salbei** (`#E4F0EC` … `#8FC4B5`), **Violett** `#5B4BA3` mit Fliedertönen (`#7A69C4` Hover, `#9C8AD0`, `#C9BEE6`, `#E6E0F4`, `#F6F3FC`). Grau ist aus Bühnengrün gemischt (Tinte `#16332F`, `#4E6460`, Haarlinien `#DCE4E1`/`#E5ECE9`, Zweitknopfkante `#C3D0CC`). Nichts bunt.
- **Violett** = Hauptknopf, Link, Fokus, Auswahl, Handlung, Grundstücksgrenze.
- **App-Ausnahme:** Gelborange `--ui-warn` (`#B76E00`, Text `#8A5300`, Fläche `#FFF4DC`) nur für Verstöße (Abstandsflächen, überschrittene Grenzwerte, knappe Credits); Rot `--ui-danger` `#C4320A` nur für Fehler. Kein weiterer Signalton.
- **Szene:** Gebäude neutral weiß, Umgebung weiß mit dunklerer Kontur, Bäume Salbei-hell, Grundstücksgrenze violett. Ringgriffe an den Grundstücksecken nur bei Auswahl (`SceneView.addCornerPoints`, `sitePlan.ts`).
- **Auswahlrahmen** wie auf der Website: violette Kante 1,5–2 px, 5–10 % Violett innen, vier weiße Ringgriffe mit violettem Ring (14 px, Rand 2 px).
- **Wertmarke:** Violett, weiße DM Mono 11,5 px, Radius 4.
- Punktraster nur auf der Anmeldebühne (dunkelgrün, mit Zeichen und Leitsatz).
- Wohnungstypen: feste Rampe (`UNIT_TYPE_COLORS`), Funktionsfarben sind Projektdaten.

## Typografie
- **DM Sans** für alles außer Werten: Titel, Beschriftungen, Knöpfe, Fließtext. Panel 13 px, Werte 12,5 px.
- **DM Mono nur für Werte** – Zahlen mit Einheit, Kennzahlen, Kennungen, Normen, Kürzel, Tastenkürzel (`.wert`, `.hk-num`). Nie für Titel, Beschriftungen, Fließtext, Dachzeilen.
- **Wertzeile:** Name links gedämpft (`--tinte-2`), Wert rechts in DM Mono, Haarlinie `--linie-2` dazwischen.
- Keine Versalien-Zeilen, keine Dachzeilen; Gruppentitel in normaler Schreibung, 600.
- Dezimalkomma überall (`formatNumber`), `tabular-nums` für Zahlen. Präsentationsblätter behalten ihre Typografie (Zahlen dort in DM Sans).

## Form
- **Radien wachsen mit der Größe:** 2 Balken · 4 Marken · 5 Reiter, Segmente · 6–7 Knöpfe, Felder · 8–10 Panels · 12 Fenster, Dialoge. Kreise nur für Ringgriffe, Punkte, Avatare. Keine Pillen außer dem Kippschalter.
- **Knöpfe:** Hauptknopf Violett `#5B4BA3`, Hover `#7A69C4`, **pro Ansicht genau einer**; Zweitknopf weiß mit Haarlinie `#C3D0CC`.
- **Segmentschalter:** Schiene `#EAEFED`, aktives Segment weiß, 600, 1-px-violetter Ring.
- **Kippschalter:** aus `#CDD6D3`, an Violett.
- **Felder:** weiß, 1-px-Haarlinie, Hover `#C3D0CC`, Fokus violett (2 px Ring, Flieder-Halo `#E6E0F4`).
- **Mixbalken/Messbalken:** Radius 2, Schiene `#EAEFED`, Füllung Violett/Flieder; über dem Grenzwert Gelborange.
- **Prüfhinweis** auf Salbei; Verstoß auf `--ui-warn-soft`.
- **Tiefe:** nur Schwebeschatten mit Versatz (`--schatten-schwebe`, `--schatten-feld`); keine Halos ohne Versatz außer Fokusringen.
- Gestrichelt heißt „noch nicht“ bzw. „bald“.

## Bausteine (neu)
| Baustein | Zweck |
|---|---|
| `StepTabs` | Schritt-Reiter in tiefgrüner Schiene (siehe Ablauf) |
| `StepPanel` | linkes Panel mit Unterseiten. Abstandsflächen-Prüfung oben bei den Kennzahlen: rechnet in Baukörper und Auswerten immer im Hintergrund, der Schalter zeigt die Flächen nur in der Szene. Fußzeile Auswerten: „Varianten vergleichen“ und „Exportieren“ als Textknöpfe (Blätter liegen im Export, Teilen in der Kopfzeile). |
| `Inspector` | rechte Eigenschaften, nur bei Auswahl |
| `PictoPicker` | Einzel- oder Mehrfachwahl über Piktogramm-Knöpfe ohne Rahmen (`compact` = nur Bild) |
| `SegmentedControl` | Schiene `#EAEFED`, aktives Segment weiß 600 mit violettem 1-px-Ring |
| `Disclosure` | aufklappbare Regelgruppe mit Piktogramm, Titel und Kurzfassung. Zustand je id gespeichert. |
| `DesignPanel` | Generator der Zone, leerer Zustand mit direktem Einstieg |
| `FloorPlanPanel` / `PlanSheet` | Schritt Grundrisse: Gebäude, Geschoss, Wohnungsteilung, Raumzonierung, Qualität, Ausgabe |
| `Glyph` | Wert-Piktogramm, das seinen Wert zeichnet: `pitch`, `slope`, `tilt`, `floors`, `setback`, `coverage`, `skyline`, `spot`, `unit` (Grundriss mit Zimmerzahl in Typfarbe) |
| `charts/StatTile` | Kennzahl-Kachel: Piktogramm, Zahl, Einheit, Unterzeile |
| `charts/Meter` | Messbalken Ist gegen Ziel (GFZ, GRZ). Grenzen einer Zielspanne als Striche über dem Balken; außerhalb der Spanne Wert und Symbol in Gelborange (Abweichung), der Balken bleibt violett. Gelboranger Balken nur bei überschrittener Grenze (`limit`). |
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
- 120–200 ms mit `--kurve` = `cubic-bezier(0.16, 1, 0.3, 1)`, nur für Zustandswechsel und Auf-/Zuklappen.
- Panels gleiten herein; Dialoge öffnen mit Deckkraft und 4 px Versatz (160 ms).
- Reduzierte Fassung: `prefers-reduced-motion` schaltet Bewegung global ab (`global.css`), Zustände wechseln dann ohne Weg.
