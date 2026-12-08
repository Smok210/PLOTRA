# DESIGN – PLOTRA, Arbeitsbereich

Stand 2026-11-29. Gilt für die App (`apps/web`): Arbeitsbereich (`src/workspace`), alle Seiten und neuen Bausteine. Produktregeln in `PRODUCT.md`.

Die Werte stehen im Code, dieses Dokument beschreibt sie:
- `packages/marke/marke.json` – einzige Quelle der Markenfarben (`color.brand`) und ihrer dunklen Werte, gemeinsam mit der Website (Regeln: `packages/marke/DESIGN.md`).
- `src/styles/tokens.json` – Schrift, Maße, Aliase und übrige dunkle Werte (`dark`). Aus beiden erzeugt `npm run gen:tokens` (`scripts/gen-tokens.mjs`) `tokens.css` und `src/lib/palette.gen.ts` (Szene, Karte, SVG). `tokens.css` und `palette.gen.ts` nie von Hand bearbeiten.
- `src/styles/ui.css` – Rollen (`--aktion`, `--zustand`, `--linie` …), Radien, Verläufe, Typo-Stufen, Maße des Arbeitsbereichs.
- `src/styles/plotra.css` – Fokus, Schrift, Griffe.

Leitsatz: **eine Palette, zwei Lautstärken.** Die Website ist laut, die App ist ruhig. Beide teilen Farben und Schrift, aber nicht deren Gewicht.

## Haltung
- **Die Szene ist das Arbeitsfeld.** Die Oberfläche liegt in wenigen Flächen am Rand und tritt zurück.
- **Ruhe vor Vollständigkeit:** sichtbar ist, was der aktuelle Schritt braucht; der Rest liegt einen Klick entfernt.
- **Bild vor Wort:** Werkzeuge, Formen, Dächer, Parkarten über Piktogramme, Text im Tooltip.
- **Ruhig und architektonisch** (seit 02.12.2026 nach hektar.ai): zwei Radien – Bedienelemente 8 px, Flächen 16 px; an den Rand angedockte Leisten, Balken und Schienen bleiben eckig. Gemeinsame Regeln: `packages/marke/DESIGN.md`.
- **Neutral** (Farbkonzept B): Weiß, Grau, Graphit. Farbe trägt Bedeutung – Blau heißt Inhalt (was geplant wird), Petrol heißt Bedienung (gewählt, aktiv), der Salbei-Blau-Schein heißt Ankommen (Marke „Farbfeld“, 01.12.2026; vorher Sunrise).
- **Keine Deko:** kein Glas, kein Glow auf Bedienelementen, keine Emoji, kein Funkeln als Deko auf Knöpfen (das Markenzeichen – vier Baufeld-Ecken als Achskreuz, Fadenkreuz und KI-Stern zugleich – ist davon ausgenommen, Nutzer 01.12.2026), keine Dachzeilen/Eyebrows über Titeln, keine Versalien-Zeilen, keine Icon-Kachel-Raster, keine Kästen in Kästen. Verläufe nur als Stimmung (siehe Farbe).
- **Haarlinien statt Karten:** Gruppen trennen Abstand und eine 1-px-Linie.

## Raster des Arbeitsbereichs
| Bereich | Inhalt | Regel |
|---|---|---|
| Kopfleiste (`--topbar-height` 52 px) | weiß, Haarlinie unten: Marke, Projekt · Variante, Mitte Schritte (`StepTabs`), rechts Rückgängig/Wiederholen, Teilen, Credits, Profil | nur Navigation und Zustand; kein Hauptknopf in der Leiste |
| Schritt-Panel links (`--ws-panel-w` 288 px) | weiß (`--panel`), Haarlinie; Titel, Segment, Wertzeilen, Kippschalter | ein Panel, einklappbar (Klick auf aktiven Schritt, Tasten 1–5) |
| Arbeitsfläche | `--flaeche` = Frost 10 `#F9FBFB` | Szene randlos (`--ws-inset` 0) |
| Schwebende Leisten/Panels (`.hk-float`) | weiß, Flächenradius 16 px, Nebel-Kante als 1-px-Ring (`--ui-float-shadow`), kein Schatten | Werkzeuge mit KI-Assistent unten links, Ansicht unten rechts, Darstellung/Ebenen/Außenanlagen/Ansicht als Symbolleiste rechts; der Assistent verdeckt keine Inhalte |
| Inspector rechts | Eigenschaften der Auswahl | nur bei Auswahl, schließt mit ✕/Esc |
| Plan-Blatt (Grundrisse) | 2D-Geschossplan über der Szene, immer hell (`data-theme="light"`) | Plan ⇄ 3D im Panel und Blattkopf |

## Ablauf (Schritte)
**Grundstück** · **Standort** · **Baukörper** · **Grundrisse** · **Auswerten** – je Arbeitsmodus zeigt die Leiste vier oder fünf Schritte (`lib/modes/stepBar.ts`); ausgeblendete Schritte liegen unter ihrem Elternschritt oder im Menü „Weitere Schritte“ am Ende der Leiste.
- `StepTabs`: Nummer (Tabellenziffer, 11 px) und Name nebeneinander, 32 px hoch, Radius 8 px, Abstand 3 px, Schrift 12 px Graphit.
- **Aktiver Schritt:** Petrol-Fläche (`--zustand`) mit heller Schrift (`--auf-zustand`). Hover inaktiv: Frost 50.
- **Noch nicht erreicht** (`lib/workspace/stepReach.ts`): Schrift Graphit 75 (`--ink-60`), der Grund steht im Tooltip.
- Schmal (≤ 1180 px): nur der aktive Schritt zeigt sein Wort; ≤ 760 px nur Ziffern (= Tastenkürzel).

## Farbe
Nur die Markenpalette aus `tokens.json` (`color.brand`), je mit 75/50/25/10 %-Stufen:

| Familie | Wert | Rolle in der App |
|---|---|---|
| Weiß | `#FFFFFF` | Panels, Felder, Karten, Zweitknopf |
| Frost | 100 `#D7E4E1` … 10 `#F9FBFB` | Arbeitsfläche (10), Segmentschiene und Hover (50) |
| Fog | 100 `#AABCB7` … 10 `#F3F6F5` | Haarlinien (50, 25), Zweitknopfkante (100), Listen-Hover (10) |
| Graphit | 100 `#22292B`, 75 `#5F6669`, 50 `#93989A` | Text, Icons, **Hauptknopf**, Auswahl in der Szene |
| Blau (Inhalt) | Auswahl `#2F6FD0` (`--site-select`), Wohnungen `apt1–5` `#D3E1F4` `#B0C9EB` `#8AADDD` `#6590CC` `#4372B8` | **Inhalt:** Grundstück, Auswahl, Wohnungen in Szene und Plan |
| Petrol | 100 `#3E7C80`, 50 `#9FC4C6`, 10 `#E3EFEF` | **nur Zustand der Bedienung** |
| Akzent (Gelb) | 100 `#EEF39A`, 50 `#F4F7BC`, 10 `#FAFBE4` | Gelb der Website; in der App derzeit nicht verwendet |
| Fehler | Sunrise 100 | wie Hinweis: Marke/Punkt/Kante in Sunrise, Text bleibt Graphit (`--error-color`); kein eigenes Rot (Nutzer 08.12.2026) |
| Sunrise | 100 `#FF7A45` … 10 `#FFF2EC` | **nur Warnungen** (Hinweis/Verstoß: Fläche 10, Marke/Balken 100) und Datenfarben; kein Licht, kein Verlauf, kein Akzent (Nutzer 01.12.2026: Warnungen in Orange besser als in Gelb) |
| French Gray, Steel, Mist | `#C1CDD5`, `#ADB7BC`, `#EAEEF1` | Karte (Wasser), leise Hilfsflächen |

**Graphit heißt „hier handeln“.** Hauptknopf `--aktion` = Graphit 100, Hover Graphit 75, Schrift `--auf-aktion` hell. Pro Ansicht genau ein Hauptknopf. Auch destruktive Aktionen sind Graphit. Text und Icons sind Graphit (100 für Inhalt, 75 für Namen, Einheiten, Sätze, 50 für Platzhalter und Deaktiviertes).

**Petrol heißt Zustand** – nie Handlung, nie Text- oder Icon-Farbe für Inhalt:
- Fokusring (2 px mit 2 px Abstand, Halo `--zustand-linie` = Petrol 50)
- aktiver Schritt, gewählter Reiter, aktives Segment (gefüllt, helle Schrift)
- angehakt (Kontrollkästchen, Kippschalter an)
- gewählte Zeile/Karte: Petrol 10 als Grund (`--zustand-flaeche`) + 1-px-Petrolkante
- Fortschritt und Laden (Ladekreis, Fortschrittsbalken)

**Blau heißt Inhalt** – was geplant wird, nie Bedienung:
- Grundstück und angewählte Flurstücke (`--site-select` `#2F6FD0`, `parcelMap.svelte.ts`)
- Wohnungen nach Zimmerzahl, hell = klein, kräftig = groß (`UNIT_TYPE_COLORS` = `apt1–5`, `SceneView.ts`); Schrift darauf immer Graphit
- Auswahlrahmen auf Plan und Karte
- Blau hebt sich vom grünlichen Kartengrund ab; Petrol täte das nicht und bleibt deshalb der Bedienung vorbehalten.
- *Stand Code 29.11.:* die Grundstücksgrenze in der Szene (`--parcel-100`, `SceneView.siteBoundary`, `sitePlan.ts`) ist noch Petrol `#3E7C80` (dunkel `#7FB8BA`). Ob sie auf Blau wechselt, ist offen – erst an einer Szene prüfen.

**Der Salbei-Blau-Schein heißt Ankommen** (Marke „Farbfeld“, 01.12.2026, wie die Farbfelder der Website; Orange ist kein Signal und kein Licht mehr) – nie auf Knöpfen, Reitern, Reglern, Kennzahlen, nie in Arbeitsflächen:
- **Stimmung:** die Verläufe `--horizon` und `--glow` (ui.css), gebaut aus `--schein` (Salbei `--sage-100`/`--fog-100`, Blau `--apt-4`/`--site-select`) und `--korn` (SVG-feTurbulence, fein). `--horizon` = Frost 10 mit dem Schein vom unteren Rand und Korn; `--glow` = dunkle Bühne der Anmeldung (Salbei oben links, Blau unten rechts, fest in beiden Farbmodi). Feines Raster `--raster` nur auf großen Leerflächen (Einstieg, leere Projektübersicht), zur Mitte bzw. nach unten ausgeblendet. Eingesetzt nur für Ankommen und Warten:
  - Einstieg „Wo möchten Sie bauen?“ (`pages/NewProject.svelte`, `.describe`; das Adressfeld bleibt weiß)
  - Ladebilder: `components/ui/PageLoader.svelte` (ganzseitig und als Füllung großer Bereiche), `workspace/ProjectLoader.svelte` (Projekt öffnen), in `NewProject.svelte` „Projekt wird angelegt“ (`.waiting`) und „Karte wird vorbereitet“ (`.map-loading-overlay`)
  - Anmeldung (`pages/auth/AuthLayout.svelte`, Bühne) und große Leerzustände (`pages/Home.svelte`: leere Startseite, Kachel „Das nächste Grundstück“)
  - nie für kleine Kreisel (`Spinner`) oder Knöpfe im Ladezustand
- **Hinweis/Verstoß:** Fläche in Sunrise 10 (`--ui-warn-soft`), Marken/Punkte/Balken in Sunrise 100; der Text bleibt Graphit (Nutzer 01.12.2026: Warnungen bleiben orange, sonst kein Orange in der Bedienung). Echte Fehler in `--fehler` (Rot, `--error-color`); Fokusring Petrol (siehe Bedienung).
- **KI-Assistent:** Symbol = Markenzeichen (`Icon name="plotra"`) in Blau auf hellem Salbei, Leiste flach mit Haarlinie (`Workspace.svelte`, `.agent-fab`); auch im Panelkopf, im Inspector („Assistent fragen“), bei „Mit Assistent beheben“, beim B-Plan-Lesen und bei gelernten Vorgaben.

**Weitere Daten- und Themenfarben** (Nutzungen, Raumarten, Sonne, Lärm, Karte, Standort-Themen) sind Projektdaten, keine UI-Farben; sie stehen nur auf Marken in Szene, Plan und Grafik.

**Szene:** Gebäude neutral weiß, Umgebung weiß mit dunklerer Kontur, Auswahl Graphit (`--auswahl`). Ringgriffe an den Grundstücksecken nur bei Auswahl.

### Dunkler Modus
- Schalter hell / dunkel / wie das System (`lib/stores/theme.svelte.ts`), gesetzt als `data-theme` an `<html>`. `tokens.json` → `dark` überschreibt dieselben Token-Pfade; `gen-tokens.mjs` schreibt jede dadurch geänderte Custom Property nach `:root[data-theme="dark"]`.
- Frost, Fog, Weiß werden dunkel (Grund Frost 10 `#121516`, Panel „Weiß“ `#1A1E20`), Graphit wird hell (Text `#E6E8E8`). Der Hauptknopf ist dadurch hellgraphiten mit dunkler Schrift (`--on-primary` kippt).
- Petrol dunkel: 100 `#6FA3A5` (gedämpft, nicht türkis), 50 `#3E6D70`, 10 `#1C2D2F`. Kontrast Petrol 100 gegen Grund `#121516` 6,5 : 1, gegen Panel `#1A1E20` 6,0 : 1, gegen Segmentschiene `#1D2224` 5,7 : 1, gegen Petrol 10 5,1 : 1; dunkle Schrift `#16191A` auf Petrol-Fläche 6,3 : 1.
- Salbei-Stufen und Datenfarben kippen nicht. Darum hat `--horizon` eine eigene dunkle Fassung (ui.css): dunkler Frost-Grund, Salbei und Blau nur mit geringer Deckkraft vom unteren Rand, helles Korn, Raster leiser. `--glow` ist ohnehin dunkel.
- Papier bleibt hell: Planblätter, Berichtsblätter, Druck und Export tragen `data-theme="light"`.

## Typografie
- **Funnel Sans** (seit 01.12.2026, Marke „Farbfeld“, wie die Website; variabel, selbst ausgeliefert über `@fontsource-variable/funnel-sans`, `main.ts`) für Beschriftungen, Knöpfe, Fließtext, Werte. **Funnel Display** (`--font-family-display`, `@fontsource-variable/funnel-display`) für Überschriften h1–h3 (`global.css`). **Geist** bleibt geladen als Rückfall und für die Beschriftung der Planzeichnungen (SVG mit `font-family="Geist Variable …"`). Kein Mono.
- **Zahlen mit Tabellenziffern** app-weit (`html { font-variant-numeric: tabular-nums }`), damit Spalten und sich ändernde Werte ruhig stehen. `--font-family-mono` / `--font-family-num` bleiben als Namen für „Wert“ und zeigen auf Geist.
- Stufen: Panel 13 px (`--fs-ui`), Werte 12,5 px (`--fs-wert`), Gruppentitel 11 px Graphit 75 (`.hk-group-title`), Panel-Titel 13,5 px; Seiten 12/13/15/20 px (`--ui-fs-1…4`). Titel Geist 500–600, eng gesetzt, nie fett.
- **Wertzeile** (`.hk-werte`): Name links Graphit 75, Wert rechts Funnel Sans 500 mit Tabellenziffern, Haarlinie Fog 25 dazwischen.
- Keine Versalien-Zeilen, keine Dachzeilen; Gruppentitel in normaler Schreibung.
- Dezimalkomma überall (`formatNumber`). Präsentationsblätter behalten ihre eigene Typografie.

## Form
- **Radien** (packages/marke, seit 02.12.2026): **8 px** Bedienelemente (Knöpfe, Felder, Auswahl, Segmente, Chips, Tooltips, Menüzeilen), **16 px** Flächen (Panels, Karten, Dialoge, Menüs/Popover), **4 px** nur für 16-px-Marken (Kontrollkästchen, Tasten `kbd`), **50 %** nur echt Rundes (Avatar, Reglergriff, Statuspunkt, Ladekreis), **0** für angedockte Leisten, Balken, Schienen, Tabellen.
- **Höhen:** Bedienelemente nur 24 / 32 / 40 px (`--h-mini`, `--h-bedien`, `--h-gross`); in Panels 32, Hauptknopf 40.
- **Gewählt:** Bedienelement Petrol gefüllt; Kachel/Karte/Chip 2-px-Petrolkante (`--wahl-kante`); Listenzeile/Menüpunkt Petrol-Tönung (`--wahl-zeile`).
- **Tiefe:** keine Schatten (`--schatten-schwebe: none`). Schatten nur für echte Overlays: Menüs, Popover (`--schatten-feld`) und Dialoge (`Modal`). Schwebende Flächen grenzen sich mit einer 1-px-Nebelkante ab.
- **Linien:** Haarlinie 1 px (Rahmen, Trenner, Tabellen, Felder); Icons 1,5 px; Zustand 2 px (Fokusring, Akzentkante).
- **Knöpfe** (`Button`): 40 px hoch (klein 32), Funnel Sans 500 13 px. Hauptknopf Graphit; Zweitknopf weiß mit Kante Fog 100, Hover Frost 50; Textknopf (ghost) ohne Kante. Gewählt: 2-px-Petrolkante.
- **Segmentschalter:** Schiene Frost 50, aktives Segment Petrol gefüllt mit heller Schrift, 500.
- **Kippschalter:** aus Fog 50, an Petrol.
- **Kontrollkästchen:** weiß mit Kante Fog 100, angehakt Petrol.
- **Regler** (`ReglerSpur`, Bits UI): Schiene 3 px, Füllung Petrol, Griff rund weiß mit Petrol-Ring (14 px, Rand 2 px). Nie Sunrise oder Datenfarbe.
- **Felder:** weiß, 1-px-Haarlinie, Hover Fog 100, Fokus Petrolkante mit Halo Petrol 50.
- **Mess- und Mixbalken:** Radius 0, Schiene Frost 50, Füllung Graphit (Fog 100 für Nebenwerte); über dem Grenzwert `--ui-warn` mit Hinweis im Text. Ausnahme Credit-Anzeige: knapp = Sunrise-Füllung (Warnung, `CreditMeter`).
- **Prüfhinweis** auf Frost 50; Verstoß auf Sunrise 10, Text Graphit.
- Gestrichelt heißt „noch nicht“ bzw. „bald“.

## Bausteine
| Baustein | Zweck |
|---|---|
| `StepTabs` | Schritte in der Kopfleiste (siehe Ablauf) |
| `StepPanel` | linkes Panel mit Unterseiten (`Reiter`, 2-px-Petrollinie). Fußzeile kurz halten: ein Hauptknopf, „…“, eine Statuszeile; Auswerten: „Bericht“ und „Dateien“. |
| `Inspector` | rechte Eigenschaften, nur bei Auswahl |
| `Button` | Haupt-, Zweit-, Textknopf (siehe Form) |
| `SegmentedControl` | Schiene Frost 50, aktives Segment Petrol |
| `Toggle`, `Checkbox` | an/angehakt Petrol |
| `Slider`, `RangeSlider` | auf `ReglerSpur` (Bits UI), Füllung Petrol, runder Griff |
| `PictoPicker` | Einzel- oder Mehrfachwahl über Piktogramm-Knöpfe ohne Rahmen (`compact` = nur Bild) |
| `Disclosure` | aufklappbare Regelgruppe mit Piktogramm, Titel und Kurzfassung; Zustand je id gespeichert |
| `Callout` | Hinweis (Frost), Verstoß (Sunrise 10, Text Graphit), „bald“ (gestrichelt) |
| `Badge` | kleine Marke, Radius 8 px |
| `Menue`, `MenuePunkt`, `Schwebe`, `Select`, `Reiter` | Menü, Popover, Auswahl, Reiter auf Bits UI; Hülle `styles/schwebe.css` |
| `Modal` | Dialog auf Bits UI, Radius 16 px, einziger Ort mit großem Schatten |
| `Spinner` | kleiner Ladekreis: Fog-Ring, Petrol-Bogen; ohne Verlauf |
| `PageLoader` / `ProjectLoader` | Ladebild mit `LoaderMark` (das Zeichen wird Punkt für Punkt vermessen) auf `--horizon` |
| `DesignPanel` | Generator der Zone, leerer Zustand mit direktem Einstieg |
| `FloorPlanPanel` / `PlanSheet` | Schritt Grundrisse: Gebäude, Geschoss, Wohnungsteilung, Raumzonierung, Qualität, Ausgabe |
| `Glyph` | Wert-Piktogramm, das seinen Wert zeichnet: `pitch`, `slope`, `tilt`, `floors`, `setback`, `coverage`, `skyline`, `spot`, `unit` |
| `charts/StatTile` | Kennzahl-Kachel: Piktogramm, Zahl, Einheit, Unterzeile |
| `charts/Meter` | Messbalken Ist gegen Ziel (GFZ, GRZ); Zielspanne als Striche, über der Grenze (`limit`) Balken `--ui-warn` und Hinweis |
| `charts/SegmentBar` | gestapelter Balken mit Legende (Grundstücksnutzung, Wohnungsmix) |
| `charts/RankBars` | waagerechte Balken gleicher Skala (Flächenkette BGF → Nutzfläche) |
| `ReportSheets` / `FloorPlanFigure` | Präsentationsblätter A3/A4 quer, Druck über `#hk-print-root` |
| `ExportDialog` | zwei Gruppen: Präsentieren, Weiterarbeiten |

## Verhältnis zur Website plotra.ai
Dieselbe Palette, dieselbe Schrift – andere Lautstärke. Die Website wirbt und darf leuchten; die App ist Werkzeug und tritt hinter die Szene zurück.

| | Website plotra.ai | App |
|---|---|---|
| **Salbei + Blau** (Farbfeld) | körnige Farbfelder, Kopfbänder, Fuß | Schein beim Einstieg, Laden, in der Anmeldung und auf großen Leerflächen |
| **Gelb** (`#EEF39A`) | kleiner Akzent (Kopfknopf, Auswahlmarke) | – |
| **Orange** (Sunrise) | nicht mehr (Nutzer 30.11.2026) | nur Warnungen und Datenfarben (01.12.2026) |
| **Blau** (`#2F6FD0`, Wohnungen `apt1–4`) | in den App-Abbildern: Grundstück, Auswahl, Wohnungen | Inhalt: Grundstück, Auswahl, Wohnungen |
| **Petrol** (`#3E7C80`) | nur in Bedienelementen der App-Abbilder | Zustand der Bedienung |
| **Graphit** (`#22292B`) | Text, dunkle Abschnitte, Hauptknopf in App-Abbildern | Hauptknopf |
| **Schrift** | Funnel Display + Funnel Sans | Funnel Display (Überschriften) + Funnel Sans, Planzeichnungen Geist |
| **Zahlen** | Tabellenziffern | Funnel Sans mit Tabellenziffern |

**Salbei und Blau sind die Marke (Farbfeld, 01.12.2026), Blau ist zugleich das Produkt.** Wer von der Website in die App wechselt, erkennt die körnigen Salbei-Blau-Felder im Einstieg, in der Anmeldung und in den Ladebildern wieder. Handeln heißt in der App Graphit. Website-Gegenstück: `apps/website/DESIGN.md` im Website-Repo.

## Grafiken
- Eigene SVG/HTML-Bausteine, keine Diagramm-Bibliothek.
- Die Form folgt der Aufgabe: eine Zahl ist eine Kachel, Ist gegen Ziel ein Messbalken, Anteile ein gestapelter Balken. Keine Torten, keine zweite Achse.
- Text trägt Textfarbe. Abweichungen im Vergleich ohne Wertung in Textfarbe, das Vorzeichen trägt die Richtung. Farbe liegt nur auf der Marke; Wohnungstypen behalten überall dieselbe Typfarbe (`unitTypeColor`).
- Im Panel stehen Grafiken und Tabelle als zwei Ansichten (`statisticsView`).

## Präsentationsblätter
- Vier Blätter: Grundstückspotenzial, Flächen und Wohnungen, Visualisierung, Grundriss. Auswahl und Format (A3/A4) bleiben gespeichert.
- Jedes Blatt hat Kopf (Projekt, Szenario, Blatttitel) und Fuß (Datum, Seite). Pläne tragen Maßstab und Nordpfeil.
- Auf dem Blatt gelten feste Druckfarben, nicht die UI-Tokens, damit Druck und PDF gleich aussehen; Blätter sind auch im dunklen Modus hell.

## Gelände in 3D
- Baukörper stehen als Ganzes auf dem tiefsten Geländepunkt unter ihrer Grundfläche (`relief.ts`); am Hang steckt die Bergseite im Boden.
- Flächen (Zonen, Parken, Straßen, Abstandsflächen) folgen dem Gelände Punkt für Punkt, Bäume je Instanz.
- Bekannt: Bodenraster ab 4 m gröber als das Höhenmodell; Kontaktschatten liegen nicht auf dem Gelände.

## Piktogramme
Eigene SVGs in `Icon.svelte`: 24er-Raster, 1,5 px Strich auf dem Bildschirm (nicht skalierend), runde Enden, Farbe Graphit (`currentColor`).
- **Schritte:** `step-site`, `step-design`, `step-plans`, `step-check`
- **Zonen:** `zone-site`, `zone-gen`, `zone-stats`
- **Bebauungsart:** `mode-whole`, `mode-subdivide`
- **Dächer:** `roof-flat`, `roof-gable`, `roof-truncated`, `roof-mono`
- **Parken:** `park-garage`, `park-surface`, `park-both`, `park-courtyard`
- **Regeln:** `setback`, `context`, `accent`, `units`, `target`, `height`
- **Sonstige:** `polygon`, `keyboard`, `help`, `share`, `panel`

## Vorbereitete Funktionen
Sie stehen mit dem Hinweis „bald“ (gestrichelter Rahmen) in der Oberfläche, nie mit erfundenen Zahlen: Möblierung, Bemaßung, Tageslicht je Wohnung, WoFlV-Wohnfläche, Fassade aus dem Grundriss.

## Bewegung
- 120–200 ms mit `--kurve` = `cubic-bezier(0.16, 1, 0.3, 1)` (`--ui-fast` 160 ms), nur für Zustandswechsel und Auf-/Zuklappen.
- Panels gleiten herein; Dialoge öffnen mit Deckkraft und 4 px Versatz (160 ms). Ladebilder blenden kurz verzögert ein, damit schnelle Wechsel nicht aufblitzen.
- Reduzierte Fassung: `prefers-reduced-motion` schaltet Bewegung global ab (`global.css`); Ladezeichen stehen dann fertig.

## Zeichen (Marke „Farbfeld“, 01.12.2026)
- Vier Baufeld-Ecken bilden ein Achskreuz, die Schlitze sind die Flurstücksgrenzen – Fadenkreuz und KI-Stern in einem; gleich der Website (`komponenten/neu/Marke.tsx`).
- App: `components/ui/Mark.svelte` (currentColor), Schriftzug `Wordmark.svelte` = Zeichen + „PLOTRA“ in Funnel Display 500, `public/favicon.svg` und `plotra_symbol*.svg`; Ladezeichen `LoaderMark.svelte` (Ecken gleiten nacheinander ins Kreuz); Anmeldebühne zeigt das Zeichen auf seinem Konstruktionsraster.
- `public/plotra_logo*.svg` (alte Fläche mit 45°-Schräge) werden in der App nicht mehr verwendet.
