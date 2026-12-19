# Marke und Design-System – gemeinsam für App und Website

Stand 2026-12-02. Diese Seite gilt für App (`apps/web`) und Website (`apps/website`). Sie legt fest, welche Farben es gibt (Palette) und welche Werte und Bausteine beide Oberflächen teilen (Design-System). Was nur eine Oberfläche betrifft, steht in ihrer eigenen DESIGN.md.

## Eine Quelle
- **`marke.json`** (W3C Design Tokens): alle Markenfarben (`color.brand`) und ihre Werte im dunklen Modus (`dark`). Neue Farben kommen nur hier hinzu, je mit `cssVar`.
- **App:** `apps/web/scripts/gen-tokens.mjs` liest `marke.json` und erzeugt daraus `tokens.css` und `palette.gen.ts` (`npm run gen:tokens`, läuft auch im Build). `apps/web/src/styles/tokens.json` enthält keine Markenfarben mehr.
- **Website:** `node packages/marke/bauen.mjs` schreibt `marke.css`. Die Website kopiert sie nach `apps/website/app/stil/marke.css` (`npm run marke`); das CMS auf staging checkt nur `apps/website` aus und braucht deshalb die Kopie. Vor dem Build prüft `npm run marke -- --pruefe`, dass die Kopie stimmt, wenn `packages/marke` vorhanden ist.
- Keine Hex-Werte für Markenfarben in Komponenten; immer die Custom Property (`var(--graphite-100)`) bzw. in der App `PAL.graphite100`.

## Palette
| Familie | Custom Properties | Wofür |
|---|---|---|
| Weiß | `--white` | Flächen, Felder, Karten |
| Frost | `--frost-100 … --frost-10` | Gründe, Arbeitsfläche, Hover |
| Fog | `--fog-100 … --fog-10` | Linien, Kanten, leise Flächen |
| Graphit | `--graphite-100 … --graphite-10` | Text, Icons, Hauptknopf |
| Nacht | `--night`, `--night-ink-100`, `--night-ink-75` | dunkle Bänder der Website; gleich dem dunklen Modus der App |
| Petrol | `--petrol-100`, `-50`, `-10` | seit 19.12.2026 nur Datenfarbe (Grundstück, Erreichbarkeit, Höhen). Nicht mehr für Bedienzustände |
| Blau | `--site-select`, `--apt-1 … --apt-5` | Inhalt: Grundstück, Auswahl, Wohnungen nach Zimmerzahl |
| Salbei | `--sage-100`, `-200`, `-600`, `-800`, `-900` | Marke „Farbfeld“ (01.12.2026): Farbfelder, Schein, dunkle Flächen |
| Blau dunkel, Tinte | `--blue-800`, `--blue-900`, `--ink-brand` | Farbfelder und Text der Website, dunkle Bühne der App |
| Akzent | `--akzent-100`, `-50`, `-10` | Gelb der Website (Kopfknopf, Auswahlmarke) |
| Fehler | `--fehler` | nur echte Fehler |
| Sunrise | `--sunrise-100 … --sunrise-10` | nicht mehr Marke/Licht (Nutzer 30.11.2026); in der App nur noch Warnungen (Hinweis/Verstoß) und Datenfarben |
| Daten | Karte, Nutzungen, Raumarten, Sonne, Lärm, Standort-Themen | nur auf Marken in Szene, Plan, Karte, Grafik |

## Gemeinsame Regeln
- **Eine Palette, zwei Lautstärken:** Die Website darf größer und dunkler auftreten, die App bleibt ruhig. Beide verwenden dieselben Farben mit derselben Bedeutung.
- **Tinte heißt Handlung und Zustand,** **Blau heißt Inhalt und Fokus,** **Petrol ist Datenfarbe,** **der Salbei-Blau-Schein heißt Ankommen** (seit 19.12.2026, Brand Guidelines https://claude.ai/artifact/3UbvKfhRPcG3yT8MfHDGbo).
- Schrift (seit 01.12.2026): Funnel Display nur für H1 und H2, Funnel Sans für alles andere (auch H3, seit 02.12.), Zahlen mit Tabellenziffern; in der App beschriftet Geist weiter die Planzeichnungen.
- Bewegung: eine Kurve `--p-kurve-aus`, Bedienelemente `--p-dauer-bedien` (160 ms); Einzelheiten unten.

## Wortmarke „Plotra.“ (seit 19.12.2026)
- **Form:** `wortmarke.svg` / `wortmarke.ts` (`WORTMARKE.d`, Einheiten der Schrift). Immer als Kontur einsetzen, nie als Schrift setzen und nie nachbauen.
- **Herleitung:** Funnel Display 500, Groß-klein „Plotra“. Das l ist auf Versalhöhe gekürzt (840 → 810), P und l schließen oben bündig. Die Abstände sind ausgeglichen (P–l 92, l–o 100, o–t 62, t–r 78, r–a 58 Einheiten zwischen den Konturen).
- **Punkt:** eckig, 137 × 137 Einheiten = Stammbreite und Höhe des Versatzes, mit dem die Schrift r und a absetzt. Er steht 66 Einheiten neben dem Fuß des a (= Weite dieses Versatzes). Farbe wie die Wortmarke, nie farbig abgesetzt.
- **Mit Zeichen:** Zeichen links, Wortmarke rechts, beide in `currentColor`. Zeichenhöhe ≈ 1,9 × Versalhöhe der Wortmarke (App: Zeichen 1,2 em, Wortmarke 0,64 em hoch, Abstand 0,45 em).
- **Name im Text:** „Plotra“, ohne Punkt. Der Punkt gehört nur zur Wortmarke. Versalien „PLOTRA“ werden nicht mehr verwendet.
- **Verworfen (Nutzer 19.12.):** Versatz an P, l oder t, verbundene Buchstaben, geteiltes P, Versatz durch das ganze Wort, Zeichen als Schlusspunkt, zweifarbige Wortmarke. Vergleichsseiten: Dok. 134–139 im Projektordner.

## Design-System (seit 02.12.2026)

### Warum
Beide Oberflächen sind mit eigenen Bausteinen entstanden und hatten dadurch je eigene Werte. Gezählt am 02.12.2026:

| | App | Website |
|---|---|---|
| verschiedene Schriftgrößen | 42 (halbe Pixel: 11,5 · 12,5 · 13,5 · 14,5) | 81 |
| verschiedene Radien | 10 | 30 |
| verschiedene Abstände (px) | 39 | 45 |
| verschiedene Dauern | 29 | 29 |
| Schriftgewichte | 400/500/**600**/700 | 400/**500**/600 |
| Kurve | `.16, 1, .3, 1` | `.23, 1, .32, 1` |
| Flächenradius | 0 px | 6 px |

Kleine Unterschiede an vielen Stellen ergeben das „etwas off“. Das System legt jede Größe einmal fest.

### Dateien
| Datei | Inhalt |
|---|---|
| `system.json` | Quelle (W3C-Format), drei Schichten: **roh** (Stufen) → **bedeutung** (Rollen) → **komponente** (je Baustein) |
| `system.css` | daraus gebaut (`node packages/marke/bauen.mjs`), jeder Token als `--p-<pfad>` |
| `komponenten.css` | gemeinsame Bausteine als reines CSS (`.ui-panel`, `.ui-knopf` …), lesen nur Komponenten-Tokens |
| `pruefe-werte.mjs` | meldet Werte neben den Stufen (`node packages/marke/pruefe-werte.mjs`, mit `--streng` als Abbruch) |

- **App:** `src/styles/global.css` lädt `system.css` und `komponenten.css` direkt aus `packages/marke`; `src/styles/system-anbindung.css` lässt die alten Rollennamen (`--tinte`, `--r-panel`, `--ui-fs-*`, `--kurve` …) auf das System zeigen.
- **Website:** `npm run marke` kopiert `system.css` und `komponenten.css` nach `app/stil/` (wie `marke.css`); `farbfeld.css` Runde 32 lässt `--ff-a-*`, `--ff-s-*`, `--ff-r*`, `--ff-z-*`, `--app-*` auf das System zeigen. React-Hüllen der Bausteine: `komponenten/ui`.
- Neue Regeln schreiben `--p-*` direkt. Die Aliase bleiben, bis die alten Namen verschwunden sind.

### Stufen (roh)
| | Werte |
|---|---|
| Abstand | Leiter 4 · 8 · 12 · 16 · 24 · 32 · 48 · 64 · 96 · 128 px; 2 · 6 · 10 · 20 · 40 nur als Innenmaß von Bedienelementen (1 px nur für Haarlinien) – siehe „Abstände nach Ebenen“ |
| Schrift | 11 · 12 · 13 · 15 · 16 · 18 · 20 · 24 · 28 · 32 · 40 · 48 · 60 px (`--p-schrift-N`) |
| Zeilenhöhe | titel 1,05 · eng 1,2 · ui 1,3 · klein 1,4 · text 1,5 |
| Gewicht | normal 400 · betont 500 (kein 600/700) |
| Radius | bedien 8 px · flaeche 16 px · kreis 50 % – gestaffelt nach hektar.ai (Knöpfe 8, Karten 20; Nutzer 02.12.2026); 0 nur für bündige Teile und Diagrammbalken |
| Dauer | druck 120 · bedien 160 · wechsel 240 · flaeche 400 ms |
| Kurve | aus `cubic-bezier(0.16, 1, 0.3, 1)` · bewegung `cubic-bezier(0.77, 0, 0.175, 1)` |

### Rollen (bedeutung)
- **Farbe:** `--p-farbe-text`, `-text-2`, `-text-3`, `-grund`, `-flaeche`, `-vertieft`, `-hover`, `-linie`, `-linie-2`, `-linie-stark`, `-aktion`, `-aktion-hover`, `-auf-aktion`, `-zustand`, `-zustand-flaeche`, `-zustand-linie`, `-auf-zustand`, `-inhalt`, `-hinweis`, `-hinweis-flaeche`, `-fehler`, `-fokus`, `-balken`. Sie zeigen auf Markenfarben und kippen mit ihnen im dunklen Modus.
- **Schrift:** App-Bedienung `--p-text-mini` (11) · `-klein` (12) · `-ui` (13); Website `-meta` (15) · `-fliess` (16) · `-lead` · `-h3` · `-zahl` · `-h2` · `-h1` (gleitend, an den Referenzen gemessen).
- **Tiefe:** `--p-schatten-schwebe` (Haarlinie als Ring) und `--p-schatten-overlay` (nur Menüs, Dialoge).

### Bausteine (komponente)
Knopf, Feld, Segment, Kachelwahl, Kippschalter/Schalter, Regler, Panel, Liste, Zahlen, Ziel (Messbalken), Reiter, Marke, Mischbalken.
- Maße sind reine Zahlen und werden erst am Element mit `--p-px` multipliziert (`calc(var(--p-knopf-hoehe) * var(--p-px))`). `--p-px` ist 1 px; Szenen der Website setzen `--p-px: calc(1em / 13)`, dann wächst ein Baustein mit der Schrift seines Rahmens.
- Eine Oberfläche ändert einen Baustein über seine Tokens (z. B. `--p-knopf-schrift: 15`), nie über neue Regeln.
- Genau ein Hauptknopf je Ansicht (`.ui-knopf--haupt`, Graphit).
- Svelte-Bausteine der App (`Button`, `SegmentedControl`, `Toggle` …) behalten ihr Markup; ihre Werte kommen über die Aliase aus dem System.

### Abstände nach Ebenen (seit 02.12.2026)

Jede äußere Ebene bekommt etwa 1,4 × den Abstand der inneren, gerastet auf 4/8. So ist an jedem Übergang sichtbar, was zusammengehört. Vorher lagen die Ebenen der App bei 6 · 8 · 10 (Verhältnis 1,25, nicht wahrnehmbar), die Unterseiten der Website nutzten 20 · 40 · 56 · 80 · 112 · 144.

| Ebene (innen → außen) | px | Token | Figma | App | Website |
|---|---|---|---|---|---|
| inline | 4 | `--p-abstand-inline` | spacing/xs | Symbol ↔ Text, Zahl ↔ Einheit | wie App |
| bedien | 8 | `--p-abstand-bedien` | spacing/sm | Beschriftung ↔ Feld, Knöpfe/Marken nebeneinander, dichte Listen | wie App |
| zeile | 12 | `--p-abstand-zeile` | spacing/md | Elemente einer Gruppe; Polster von Kopfleisten | Karten-Inhalt untereinander |
| gruppe | 16 | `--p-abstand-gruppe` | spacing/lg | Gruppen im Panel, Polster von Panel, Karte, schwebendem Kasten | Kopf ↔ Text einer Karte |
| block | 24 | `--p-abstand-block` | spacing/xl | Kartenraster, Polster von Seiten | Polster von Karten, Titel ↔ Einleitung |
| flaeche | 32 | `--p-abstand-flaeche` | spacing/2xl | Titel ↔ Inhalt einer Seite | Kartenraster |
| kapitel | 48 | `--p-abstand-kapitel` | spacing/3xl | breiter Seitenrand | Kopf ↔ Inhalt eines Abschnitts |
| — | 64 | `--p-abstand-64` | spacing/4xl | — | Abschnitt Tablet |
| abschnitt | 96 | `--p-abstand-abschnitt` | spacing/5xl | — | zwischen Abschnitten (Telefon 48) |
| — | 128 | `--p-abstand-128` | spacing/6xl | — | Bühne oben |

Regeln: Ein Stapel hat mehr Abstand als jeder Stapel in ihm (sonst eine Stufe höher oder tiefer). Polster eines Kastens ≥ Abstand seiner Kinder. Ausnahmen: Innenmaße von Bedienelementen, die die Höhen 24/32/40 ergeben; 1-px-Fugen in Kachelrastern; maßstäbliche Werte in verkleinerten App-Szenen (cqi); fließende Abschnittsabstände mit `clamp()`, deren Endwerte auf der Leiter liegen.

### Interaktion (seit 02.12.2026, gleich in App und Website)
| Regel | Wie |
|---|---|
| Ein Radius für alles Bedienbare | Knöpfe, Felder, Segmente, Chips, Reiter: immer `--p-radius-bedien` (8 px), auch der Hauptknopf im Kopf; keine Pillen (999 px), nie der Flächenradius (16 px). Ausnahmen: bündige Teile (0), Kreise (50 %). `pruefe-werte.mjs` meldet Abweichungen |
| Flächen immer rund (02.12.2026) | Karten, Kacheln, Tabellenrahmen, schwebende Kästen (Kennzahlen, Legende, Suche, Hinweise): `--p-radius-flaeche` (16 px), Bilder darin 8 px. Eckig bleiben nur bündig angedockte Teile (Panel, Blätter, Leisten) und Unterlinien-Reiter. Gewählte Spalte oder Karte mit Wahlkante: derselbe Radius wie ihr Rahmen, damit die Kante keine Ecken hat. In verkleinerten App-Szenen der Website maßstäblich: `.95cqi` = 8 px, `1.9cqi` = 16 px. Einzige kleinere Stufe: Tastenkappen im Tooltip (4 px). `pruefe-werte.mjs` meldet auch Pillen (999 px) außerhalb von echt Rundem |
| Kanten von Bedienelementen (02.12.2026) | Felder, Auswahlfelder und Zweitknöpfe auf weißer Fläche tragen `--p-farbe-kante` (Salbei 150, #7C8F8A hell / #6E7B78 dunkel, ≥ 3:1 nach WCAG 1.4.11). `--p-farbe-linie` bleibt für Trenner und Kartenrahmen, wo der Rahmen nicht das einzige Erkennungszeichen ist. Fokus überall `--p-farbe-fokus` (Blau 500), 2 px mit 2 px Abstand. Seit 19.12.2026 Felder ohne Rahmen: Salbei-50-Fläche, beim Fokus weiß mit blauem Ring (`--feld-grund`, `--feld-kante`) |
| Drücken gibt nach | jeder Knopf, jede Kachel, jedes Segment: `:active { transform: scale(0.97) }`, `transform` mit `--p-dauer-druck` im Übergang |
| Hover nur mit Maus | jede `:hover`-Regel steht in `@media (hover: hover) and (pointer: fine)`; auf Touch-Geräten bleibt sonst der Hover nach dem Tippen hängen |
| Fokus sichtbar | `:focus-visible` mit 2 px `--p-farbe-fokus`, 2 px Abstand; `outline: none` nur mit Ersatz (Rahmen über `:focus-within`) |
| Menüs vom Auslöser aus | `transform-origin` an der Seite des Auslösers (base-ui: `var(--transform-origin)`); nur Dialoge bleiben mittig |
| Nie aus dem Nichts | Einblenden ab `scale(0.95)`–`0.985` mit Deckkraft 0, nie `scale(0)` |
| Unterbrechbar | was schnell hintereinander kommt (Toasts, Zustände), mit Übergang und `@starting-style`, nicht mit Keyframes |
| Schließen schneller als Öffnen | Menüfläche 400 → 300 ms, Aufklappfeld 350 → 140 ms |
| Tastatur ohne Bewegung | was über Tastenkürzel umschaltet, springt; Bewegung nur bei Zeiger und Erstkontakt |

### Höhen, Gewählt und Bausteine auf Bits UI (seit 02.12.2026)
| Regel | Wie |
|---|---|
| Drei Höhen | Bedienelemente nur 40 (`--p-knopf-hoehe`, Hauptknopf je Panel, Felder auf Seiten), 32 (`--p-knopf-hoehe-klein`, Standard in Panels: Knöpfe, Felder, Auswahl, Segment-Spur, Werkzeugknöpfe), 24 (`--p-knopf-hoehe-mini`: Zeilen-Symbole, Chips, Textknöpfe). App-Aliase `--h-gross`, `--h-bedien`, `--h-mini`. `pruefe-werte.mjs` meldet Zwischenhöhen |
| Schrift auf Bedienelementen | 13 oder 12 px; 11 px nur für Gruppentitel und Einheiten |
| Gewählt heißt angehoben (19.12.2026) | Segment, Reiter, Kachel, Karte, Chip: weiße Fläche mit `--p-schatten-erhoben` auf einer Salbei-Spur (`--wahl-kante` ist jetzt dieser Schatten). Schalter, Regler, Schritt: Tinte gefüllt. Listenzeile, Menüpunkt, Navigation: Salbei-Fläche ohne Kante (`--wahl-zeile`). Kein dicker Strich, kein 2-px-Rahmen |
| Regler | 2 px Spur, Füllung Tinte, weißer Griff 14 px mit `--p-schatten-erhoben`; App: `ReglerSpur.svelte` (Bits UI Slider). Schalter 30 × 18, Spur Tinte |
| Schwebende Flächen | Menü, Popover, Auswahlliste: eine Hülle (`.p-schwebe`, Flächenradius, Overlay-Schatten), öffnet in 160 ms aus dem Auslöser (`--bits-floating-transform-origin`), schließt in 120 ms; Zeilen `.p-punkt` 32 hoch |
| Reiter | schalten das ganze Panel um und stehen deshalb im Panelkopf (Nutzer 19.12.2026): Text 15 px, gewählt Tinte 500 mit 2-px-Linie auf der durchgehenden Kopflinie; ohne Reiter steht dort der Schrittname. Bausteine melden ihre Reiter mit `kopfReiter()` an (`workspace/panelKopf.svelte.ts`). Auswahl innerhalb eines Reiters ist ein Segment |
| Erweiterte Einstellungen | Schalter gleich unter dem Panelkopf, je Gerät gemerkt. Standard zeigt nur das Nötige; Zusätzliches hinter `{#if panelKopf.erweitert}`, Baustein ruft `mitErweitert()` auf. Keine Grundstücks- oder Zonenzeile im Panel |
| Tooltips | eigene Action (`lib/actions/tooltip.ts`): kippt bei Platzmangel, blendet in 125 ms ein, der nächste innerhalb von 400 ms erscheint sofort ohne Animation |

Bits UI (headless, Svelte 5) liefert in der App Verhalten und ARIA, das Aussehen kommt aus den Tokens: Slider (`ReglerSpur`), DropdownMenu (`Menue`, `MenuePunkt`), Popover (`Schwebe`), Select (`Select`), Tabs (`Reiter`), Dialog (`Modal`). Die Website nutzt dafür base-ui. Kippschalter und Häkchen bleiben native Eingaben (`Toggle`, `Checkbox`), sie sind schon zugänglich.

### Datenfarben der Sonderdarstellungen (seit 02.12.2026)
Nur aus den Designfarben Petrol, Salbei, Hellgelb, Orange, Lila und dem Blau des Kartenwassers; Hellgelb (`gelb*`), Orange (`orange*`) und Lila (`lila*`) aus den früheren App-Gestaltungen. Geprüft mit dem dataviz-Validator (Helligkeitsfolge, Farbsehschwäche, Normalsicht, Kontrast). Vergleich heute/Vorschlag: https://claude.ai/artifact/VcRBKJurjW5F1pfsRGxo6A

| Darstellung | Farben |
|---|---|
| Sonnenstunden (`sun1–5`) | Lila 500 → Lila 400 → Orange 400 → Gelborange → Hellgelb; Fassaden: <1,5 h sun1, 1,5–3 h sun3, 3–4 h sun4, ≥4 h sun5 |
| Besonnung je Wohnung | unter Minimum Orange 500 · Minimum Hellgelb 200 · mittel Petrol 50 · hoch Petrol |
| Lärm (`noise1–5`) | Salbei 100 → Lila 200 → Lila 300 → Lila 500 → Lila 700; je lauter, desto dunkler |
| Gebäudenutzung (`use*`) | Pastell wie im Konzeptmodell: Wohnen Creme, Büro Flieder, Handel/Gewerbe Gelborange, Gemeinbedarf Rosé, Sonder helles Wasserblau, Technik Grau |
| Wohnungsgrößen (`apt1–5`) | Wasserblau, hell → dunkel; Beschriftung Graphit ≥ 4:1 |
| Räume (`room*`) | Pastelle aus Hellgelb, Orange, Lila, Wasser, Salbei; Raumname Pflicht |
| Erreichbarkeit (`theme*`, `reach*`) | Bildung Lila, Nahversorgung Orange, Mobilität Graphit, Freizeit Gelborange, Grün Salbeigrün; Isochronen Petrol / Petrol 50 / Petrol 10 |
| Gelände (`terrain1–5`) | Salbei-Verlauf |
| Hitze, Bodenfeuchte, Hochwasser, Blau-Grün | Wasserblau (`wasser*`) gegen Orange bzw. Gelborange, Mitte neutral; Grün aus Salbei |
| Grundstücksnutzung | Gebäude Graphit, Parken Graphit 50, Wege Graphit 25, Grün Salbeigrün, frei Gelände 1 |
| Abstandsflächen | Schraffur Salbei 800, Konflikt Orange 500 |

Orange heißt in Daten wie in der Bedienung „kritisch/Warnung“; Rot nur für echte Fehler.

### Bewegung: eine Regel für App und Website (seit 02.12.2026)
Tokens in `system.json` (`roh.dauer`, `roh.kurve`); für Motion/GSAP/Svelte als Zahlen in `bewegung.ts` (Website-Kopie `komponenten/bewegung.gen.ts`).
| Regel | Wert |
|---|---|
| Kurve „aus“ | `cubic-bezier(0.16, 1, 0.3, 1)` (`KURVE_AUS`) für jedes Ein- und Ausblenden; keine eigenen Kurven mehr |
| Kurve „Bewegung“ | `cubic-bezier(0.77, 0, 0.175, 1)` nur für Bewegung über den Schirm (Kamera, Ebenenstapel, Menüfläche) |
| Dauern | Druck 120 · Bedienung 160 (Schließen 120) · Wechsel 240 · Fläche 400 ms; über 400 ms nur erzählend auf der Website (≤ 900 ms, einmal) |
| Wege | 6 px aufsteigen, 8 px von der Seite, Skalierung 0,97 (Menüs) bzw. 0,985 (Flächen), nie unter 0,9 |
| Tastatur | was per Taste umschaltet (Schritte 1–4, F, ?, 6, N, H, X), springt ohne Bewegung |
| Daten | Balken und Zahlen animieren nur bei Änderung, nie beim Einhängen; Staffel ≤ 40 ms je Teil, ≤ 80 ms gesamt |
| Eigenschaften | nur `transform` und `opacity` (Ausnahme: Morph der base-ui-Menüfläche) |
| Szenen | spielen beim Hereinscrollen einmal und bleiben auf dem letzten Bild stehen; keine Endlosschleifen |
| Reduzierte Bewegung | Deckkraft bleibt (160 ms), Wege und Skalierung entfallen, Schleifen laufen einmal |

### Panel-Inhalt (seit 17.12.2026)
Anlass: Im Solar-Panel liefen Werte über den Rand, weil das linke Panel keine Grundschrift setzte und Tabellen 16 px vom Browser erbten. Regeln für jedes Panel der App:

| Regel | Wie |
|---|---|
| Grundschrift | `.step-panel` setzt 13 px / 1,3. Kein Baustein erbt Browsergrößen |
| Vier Schriftstufen | 13 (Werte, Namen, Titel 500), 12 (Nebenangaben, Beschriftungen von Bedienelementen), 11 (Achsen, Einheiten), 24 (große Kennzahlen). Keine em-Größen, keine 14/15/16/20/32 im Panel |
| Bausteine | `components/panel/`: `KpiGrid` (2 × n große Zahlen, Einheit vor dem Namen), `PanelSection` (Haarlinie über die Panelbreite, Titel 13/500, Nebenwert rechts), `Row` (Name links gedämpft mit „…“, Wert/Bedienelement rechts, nie umbrechend; 24 hoch, mit Bedienelement 32), `Rows`, `StatusRow` (Prüfzeile mit Statusring); `components/charts/MonthBars` |
| Abstände | Abschnitte 16 (Haarlinie, Polster 16), Elemente im Abschnitt 12, Wertzeilen ohne Abstand (die Zeilenhöhe trägt) |
| Nichts läuft über | Werte `white-space: nowrap`, Namen kürzen mit „…“, Raster mit `minmax(0, 1fr)` |
| Möglichst wenig Text | Keine Erklärsätze, Quellenangaben, Stände, Haftungshinweise oder Kleingedrucktes im Panel. Herleitungen als Tooltip am Namen (`Row hint`, gepunktete Unterlinie). Bleiben dürfen: Hinweise, die zum Handeln auffordern (Fehler, Konflikt), in einer Zeile; leere Zustände in einem kurzen Satz. Quellen und Haftung stehen auf den Berichtsblättern |

## Brand Guidelines v2 (19.12.2026)
- Zeichen neben der Wortmarke = 1,3 × Versalhöhe, Abstand 0,55 × Versalhöhe (App `Wordmark.svelte`, Website `.logo`, `public/brand/plotra_logo*.svg`).
- Neutrale auf Salbei 50–900, Weiß, Nacht, Tinte zusammengelegt; eine Blau-Rampe 50–900, Indigo entfällt (alte Namen bleiben als Verweise in `marke.json`).
- Vier Verläufe `verlauf.morgen|licht|feld|nacht` (system.json), immer mit Korn, nur große Flächen.
- Schwebende Panels mit Glasrand `--p-panel-schatten-glas` nur frei über der Szene; liegt ein Blatt daneben (`.viewport.blatt-offen`), angedockt; Kopfzeilen ohne Linie; Listen ohne Zeilenlinien.
- Diagramme einfarbig: geplant voll (Blau 800), möglich schraffiert, Ziel gestrichelt (`KennzahlSegmente.svelte`, `Meter.svelte`).
- Effekte nur Kornlicht: kein Neigen, Glühen, keine Unschärfe-Übergänge. Punktraster nur auf Titelbändern.

## Offen
- Svelte-Bausteine der App lesen die Komponenten-Tokens noch über die alten Namen; beim nächsten Umbau eines Bausteins direkt auf `--p-knopf-*`, `--p-segment-*` … umstellen.
- Abstände sind gerundet, aber noch nicht als Tokens geschrieben (zu viele Stellen); `pruefe-werte.mjs` hält sie auf dem Raster.
