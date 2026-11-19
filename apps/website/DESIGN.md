---
name: PLOTRA Website
description: Sehen, was ein Grundstück kann. Dunkelgrüne Bühnen, weiße Leseflächen, die echte App als Hauptdarsteller.
colors:
  buehne-tief: "#0E2421"
  buehne: "#16332F"
  buehne-hell: "#1F433E"
  buehne-kante: "#2E5A53"
  buehne-linie: "rgba(228, 240, 236, 0.14)"
  buehne-linie-stark: "rgba(228, 240, 236, 0.26)"
  buehne-text: "#E4F0EC"
  buehne-text-2: "#9DB8B0"
  violett: "#5B4BA3"
  violett-hover: "#7A69C4"
  flieder: "#9C8AD0"
  flieder-mittel: "#C9BEE6"
  flieder-hell: "#E6E0F4"
  flieder-hauch: "#F6F3FC"
  papier: "#FFFFFF"
  salbei: "#E4F0EC"
  tinte-2: "#4E6460"
  linie: "#DCE4E1"
  linie-2: "#E5ECE9"
  panel: "#FBFCFC"
  arbeitsflaeche: "#F3F5F4"
  segment-grund: "#EAEFED"
typography:
  display:
    fontFamily: "DM Sans, system-ui, sans-serif"
    fontSize: "clamp(44px, 7.4vw, 104px)"
    fontWeight: 600
    lineHeight: 0.94
    letterSpacing: "-0.04em"
  headline:
    fontFamily: "DM Sans, system-ui, sans-serif"
    fontSize: "clamp(34px, 4.6vw, 64px)"
    fontWeight: 600
    lineHeight: 1
    letterSpacing: "-0.04em"
  headline-gross:
    fontFamily: "DM Sans, system-ui, sans-serif"
    fontSize: "clamp(40px, 6.6vw, 96px)"
    fontWeight: 600
    lineHeight: 0.95
    letterSpacing: "-0.04em"
  title:
    fontFamily: "DM Sans, system-ui, sans-serif"
    fontSize: "clamp(28px, 3.3vw, 44px)"
    fontWeight: 600
    lineHeight: 1.06
    letterSpacing: "-0.035em"
  title-klein:
    fontFamily: "DM Sans, system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  lead:
    fontFamily: "DM Sans, system-ui, sans-serif"
    fontSize: "17.5px"
    fontWeight: 400
    lineHeight: 1.55
  body:
    fontFamily: "DM Sans, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.6
  ui:
    fontFamily: "DM Sans, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: 1.25
  label:
    fontFamily: "DM Sans, system-ui, sans-serif"
    fontSize: "14.5px"
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: "-0.005em"
  wert:
    fontFamily: "DM Mono, ui-monospace, monospace"
    fontSize: "12.5px"
    fontWeight: 500
    lineHeight: 1.3
    fontFeature: "\"tnum\" 1"
  wert-gross:
    fontFamily: "DM Mono, ui-monospace, monospace"
    fontSize: "clamp(30px, 4.2vw, 60px)"
    fontWeight: 500
    lineHeight: 0.95
    letterSpacing: "-0.05em"
    fontFeature: "\"tnum\" 1"
rounded:
  balken: "2px"
  marke: "4px"
  reiter: "5px"
  knopf-klein: "6px"
  knopf: "7px"
  panel: "8px"
  karte: "10px"
  fenster: "12px"
  buehne: "14px"
  griff: "50%"
spacing:
  rand-x: "clamp(20px, 4vw, 56px)"
  innen: "min(1240px, 100% - 2 * clamp(20px, 4vw, 56px))"
  abschnitt-oben: "clamp(96px, 11vw, 168px)"
  abschnitt-unten: "clamp(80px, 9vw, 136px)"
  abschnitt-unter: "clamp(64px, 8vw, 112px)"
  kopf-luft: "clamp(36px, 4.4vw, 64px)"
  spalte: "48px"
  spalte-weit: "64px"
  panel-innen: "16px"
  zeile: "7px"
components:
  button-primary:
    backgroundColor: "{colors.violett}"
    textColor: "{colors.papier}"
    typography: "{typography.label}"
    rounded: "{rounded.knopf}"
    padding: "0 20px"
    height: "50px"
  button-primary-hover:
    backgroundColor: "{colors.violett-hover}"
  button-primary-kopf:
    backgroundColor: "{colors.violett}"
    textColor: "{colors.papier}"
    rounded: "{rounded.knopf-klein}"
    padding: "0 14px"
    height: "36px"
  button-secondary:
    backgroundColor: "{colors.papier}"
    textColor: "{colors.buehne}"
    rounded: "{rounded.knopf}"
    height: "44px"
  input-adresse:
    backgroundColor: "{colors.buehne-tief}"
    textColor: "{colors.papier}"
    rounded: "{rounded.knopf}"
    padding: "0 16px"
    height: "50px"
  kopf:
    backgroundColor: "{colors.buehne}"
    textColor: "{colors.buehne-text}"
    height: "60px"
  kopf-reiter:
    textColor: "{colors.buehne-text-2}"
    typography: "{typography.label}"
    rounded: "{rounded.reiter}"
    padding: "6px 13px"
  kopf-reiter-aktiv:
    backgroundColor: "{colors.buehne-text}"
    textColor: "{colors.buehne}"
  app-fenster:
    backgroundColor: "{colors.papier}"
    textColor: "{colors.buehne}"
    typography: "{typography.ui}"
    rounded: "{rounded.fenster}"
  app-fenster-leiste:
    backgroundColor: "{colors.buehne}"
    textColor: "{colors.buehne-text}"
    height: "44px"
  app-panel:
    backgroundColor: "{colors.panel}"
    padding: "16px"
    width: "252px"
  segment-aktiv:
    backgroundColor: "{colors.papier}"
    textColor: "{colors.buehne}"
    rounded: "{rounded.reiter}"
  wertmarke:
    backgroundColor: "{colors.violett}"
    textColor: "{colors.papier}"
    typography: "{typography.wert}"
    rounded: "{rounded.marke}"
    padding: "3px 7px"
  schwebepanel:
    backgroundColor: "{colors.papier}"
    rounded: "{rounded.karte}"
    padding: "16px 18px"
---

# Design System: PLOTRA Website

## Overview

**Creative North Star: "Die App auf der Bühne"**

Die Website ist klassisches SaaS mit starkem UI und eigenen Farben, gemessen an linear.app und rayon.design. Sie inszeniert kein Thema, sondern zeigt das Werkzeug: Dunkelgrüne Bühnen tragen ein idealisiertes, aber aus echten App-Aufnahmen gebautes App-Fenster, weiße Leseflächen erklären, was man darin sieht. Der Rhythmus der Seite ist Bühne, weiße Lesefläche, Salbeiband, wieder Bühne; die Übergänge sind harte Flächenkanten, keine Verläufe.

Das Material ist das einer Planungsanwendung: 1px-Haarlinien, Panels mit Wertzeilen, Segmentschalter, Kippschalter, Reiter. Hervorhebung geschieht genau auf eine Weise, wie in der App selbst: mit einer violetten Auswahlkante und runden Ringgriffen an den Ecken. Violett heißt also immer „das ist gewählt“ oder „hier handeln“. Zahlen stehen in DM Mono, alles andere in einer engen, großen DM Sans.

Bewegung erklärt Zustände und sonst nichts: Reiter schalten echte Zustände, das leicht geneigte Fenster legt sich beim Scrollen flach, ein Auswahlrahmen zieht sich um das Gemeinte, Mixbalken wachsen einmal. Jede Bewegung hat eine Fassung ohne Bewegung.

**Key Characteristics:**
- Dunkelgrüne Bühne (#16332F) im Wechsel mit Weiß und Salbei, harte Flächenkanten
- Echte App-Aufnahmen in idealisierter App-Oberfläche als Hauptdarsteller
- Violett nur für Aktion und Auswahl; Auswahlrahmen mit Ringgriffen als einziges Hervorhebungsmotiv
- DM Sans eng und groß (-0,04em), DM Mono nur für Werte
- Haarlinien statt Karten, Fenster mit 1px-Kante und tiefem, schmalem Schlagschatten
- Funktionale Bewegung mit gemeinsamer Kurve, immer mit reduzierter Fassung

## Colors

Vier Familien und nicht mehr: Dunkelgrün als Bühne, Weiß als Lesefläche, Salbei als ruhiges Band, Violett mit Fliedertönen als Signal.

### Primary
- **Planviolett** (violett): Hauptknöpfe („Kostenlos testen“, „Grundstück laden“), Auswahlkanten und Ringgriffe, aktive Kippschalter, Ring um das gewählte Segment, Textlinks, Fokusrahmen auf hellem Grund. Auf hover wechselt es zu **Helles Planviolett** (violett-hover).
- **Flieder** (flieder): Violett auf dunklem Grund. Fokusrahmen in Kopf, Fuß und Bühne, Fokusglanz des Adressfelds, Nummern im mobilen Menü, aktive Unterstreichung im Kopf, Textauswahl.
- **Fliedertöne** (flieder-mittel, flieder-hell, flieder-hauch): Stufen des Wohnungsmix-Balkens, hervorgehobene Tabellenzellen im Variantenvergleich, Grund der gewählten Tarifspalte. Nie als Flächenfarbe ohne Auswahlbedeutung.

### Neutral
- **Bühnengrün** (buehne): Kopf, Einstieg, Seitenköpfe, Assistent-Bühne, Abschlussband, Fuß, Leiste des App-Fensters. Das Markengrün.
- **Tiefes Bühnengrün** (buehne-tief): Reiterschiene und Marke im App-Fenster, Grund des Chatfensters, Grund des Adressfelds (60 % deckend).
- **Bühnengrün hell / Bühnenkante** (buehne-hell, buehne-kante): Fragebubble im Chat, Statuspunkt „erfüllt“, Scrollleisten.
- **Bühnentext / Bühnentext gedämpft** (buehne-text, buehne-text-2): Text auf Grün; gedämpft für Sätze, inaktive Reiter, Platzhalter.
- **Bühnenlinien** (buehne-linie, buehne-linie-stark): Haarlinien auf Grün; die starke Linie für Eingabefelder und Rahmen von Bedienelementen.
- **Papier** (papier): Leseflächen, Fensterinhalt, schwebende Panels.
- **Salbei** (salbei): ruhige Abschnitte, Prüfhinweis im Fenster, Formatkürzel. Gleicher Wert wie Bühnentext, gewollt: dieselbe Farbe ist Text auf Grün und Grund auf Weiß.
- **Tinte gedämpft** (tinte-2): Sätze, Feldnamen, Einheiten auf hellem Grund. Haupttext ist Bühnengrün, nie Schwarz.
- **Haarlinie / Haarlinie leise** (linie, linie-2): Fensterkanten, Panelkanten, Tabellenzeilen.
- **Panel, Arbeitsfläche, Segmentgrund** (panel, arbeitsflaeche, segment-grund): die Grautöne der App-Oberfläche, nur innerhalb nachgebauter UI.

### Named Rules
**The Violett-heißt-gewählt Rule.** Violett erscheint nur auf Knöpfen, Links, Fokus und Auswahl. Eine violette Fläche ohne Handlung oder Auswahl dahinter ist ein Fehler.

**The Vier-Farben Rule.** Weiß, Salbei, Dunkelgrün, Violett mit Fliedertönen. Kein Orange, kein Gelb, kein reines Schwarz, keine Ampelfarben; ein Prüfergebnis „erfüllt“ ist ein grüner Ring auf Salbei, ein Hinweis eine gestrichelte Linie.

## Typography

**Display Font:** DM Sans (mit system-ui), optische Größe aktiv
**Body Font:** DM Sans (mit system-ui)
**Label/Mono Font:** DM Mono 400/500 (mit ui-monospace)

**Character:** Eine einzige Grotesk, groß gesetzt und eng gesperrt, trägt Überschriften wie Bedienelemente; die Mono ist ausschließlich die Stimme der Zahlen und Kennungen, wie in den Wertfeldern der App.

### Hierarchy
- **Display** (600, clamp(44px, 7.4vw, 104px), 0.94): nur die Hauptzeile im Einstieg, höchstens 9,5em breit.
- **Headline** (600, clamp(34px, 4.6vw, 64px), 1): Abschnittstitel, höchstens 13em, `text-wrap: balance`. Die große Fassung (bis 96px) für den Baurecht-Abschnitt; Seitenköpfe der Unterseiten bis 66px.
- **Title** (600, clamp(28px, 3.3vw, 44px), 1.06): Abschnittstitel der Unterseiten; 22px-Stufe für Listennamen („Für wen“, Tarife).
- **Lead / Body** (400, 17–18px, 1.5–1.6): Sätze neben dem Titel, höchstens 25–34em, `text-wrap: pretty`.
- **Label** (500, 14.5px): Kopfnavigation, Knöpfe im Kopf; Knöpfe sonst 600.
- **UI** (500, 12.5–13.5px): alles innerhalb nachgebauter App-Oberfläche.
- **Wert** (DM Mono 500, 11–14.5px, Tabellenziffern): Kennzahlen, Flächen, Kürzel, Datumsangaben, Regelparagraphen. **Wert groß** (DM Mono 500, bis 60px, -0.05em) für die Vergleichsleiste der Varianten.

### Named Rules
**The Mono-nur-für-Werte Rule.** DM Mono steht nur dort, wo eine Zahl, Einheit, Kennung oder Norm steht. Fließtext, Titel und Beschriftungen bleiben DM Sans.

**The Keine-Dachzeile Rule.** Über Titeln steht nichts: keine Dachzeile, keine Versalien-Kategorie, keine Nummer als Schmuck. Der Titel beginnt den Abschnitt.

## Layout

Eine Inhaltsbreite für alles: 1240px, mit seitlichem Rand `clamp(20px, 4vw, 56px)`. Das App-Fenster im Einstieg und in Seitenköpfen darf breiter werden (bis 1320px) und steht ganz auf der grünen Bühne: Dunkelgrün ist die Bühne, was darauf liegt, ist hell. Die Bühne endet `clamp(56px, 7vw, 96px)` unter dem Fenster mit einer harten Kante zur Lesefläche; einen weißen Sockel, über den das Fenster ragt, gibt es nicht (Nutzerentscheidung 19.11.2026).

Abschnittsköpfe sind zweispaltig ab 900px: Titel links (1.25fr), Satz und Link rechts (1fr), unten bündig, 48–56px Spaltenabstand. Abschnitte atmen mit `clamp(96px, 11vw, 168px)` oben und `clamp(80px, 9vw, 136px)` unten, auf Unterseiten `clamp(64px, 8vw, 112px)`; folgen zwei weiße Unterseiten-Abschnitte aufeinander, trennt sie eine Haarlinie statt doppelter Luft. Vollflächige Kartenbühnen laufen randlos, ihre Panels richten sich an der Inhaltskante aus.

Listen statt Kartenraster: „Für wen“, Kartenquellen, Fragen und Formate sind Zeilen zwischen Haarlinien. Blätter laufen als horizontale Reihe mit Scroll-Snap. Unter 760px stapelt das App-Fenster Fläche über Panel bzw. blendet das Panel aus; unter 560px bekommen die Fensterreiter eine eigene Zeile mit vier gleichen Spalten. Die Kopfnavigation erscheint ab 1180px, darunter ein Vollbildmenü.

Haupt-Umbrüche: 560, 600, 700, 760, 900, 1000, 1100, 1180px.

## Elevation & Depth

Flach mit Haarlinien; Tiefe nur dort, wo etwas über etwas anderem liegt. Schatten sind tief versetzt, schmal und in Bühnengrün getönt, nie weich glühend. Das App-Fenster liegt auf der Bühne mit dunkler Kante (90 % Tiefgrün) und einem langen Fallschatten; schwebende Panels über Plan oder Karte bekommen einen kurzen, eng gezogenen Schatten. Auf grünem Grund trennt nur die Linie.

### Shadow Vocabulary
- **Fensterschatten** (`box-shadow: 0 1px 0 rgba(255,255,255,0.06) inset, 0 50px 90px -40px rgba(4,16,14,0.75)`): App-Fenster auf der Bühne; ähnlich für die Tariftafel.
- **Schwebeschatten** (`box-shadow: 0 22px 44px -30px rgba(14,36,33,0.42)`): Panels über Plan oder Karte, Mix-Panel, Ebenenwahl, Blattvorschauen.
- **Feldschatten** (`box-shadow: 0 28px 56px -40px rgba(14,36,33,0.45)`): nachgebaute Oberflächenstücke auf Unterseiten.

### Named Rules
**The Linie-vor-Schatten Rule.** Erst trennt die 1px-Linie. Ein Schatten kommt nur hinzu, wenn ein Element sichtbar über einem Bild oder einer Fläche schwebt.

## Shapes

Kleine, technische Radien, die mit der Größe des Elements wachsen: 2px für Balkensegmente, 4px für Wertmarken und Kürzel, 5px für Reiter und Segmente, 6–7px für Knöpfe und Felder, 8–10px für Panels, 12px für Fenster und Tafeln, 14px für die getönte Variantenbühne. Abschlussband und Abschnitte sind randlos und eckig. Kreise gibt es nur als Ringgriff, Statuspunkt und Kippschalter.

Die wiederkehrende Form ist der **Auswahlrahmen**: ein Rechteck mit 1,5–2px violetter Kante, 5–10 % Violett-Tönung innen und vier weißen Ringgriffen (9–10px, violetter Ring) auf den Ecken, optional mit einer Wertmarke in DM Mono an der Oberkante. Er darf leicht gedreht auf einem Plan liegen, wie in der App.

## Components

### Buttons
- **Shape:** sanft abgerundet (7px; im Kopf 6px)
- **Primary:** Planviolett mit weißem Text, 600, Höhe 50px im Einstieg, 52px im Abschlussband, 36px im Kopf, 44px in Panels. Es gibt pro Ansicht genau einen.
- **Hover / Focus:** Wechsel zu Helles Planviolett in 160ms; Fokus 2px Flieder-Rahmen mit 2–3px Abstand.
- **Secondary:** weiß mit Haarlinie (#C3D0CC), Text Bühnengrün; hover dunkelt die Kante auf Bühnengrün.
- **Textlink:** Planviolett 600 mit Pfeil, der sich auf hover 3px nach rechts schiebt; Unterstreichung erst auf hover.

### Chips
- **Wertmarke:** Planviolett, weißer DM-Mono-Text 11,5px, 4px Radius; sitzt an Auswahlrahmen und Variantenbildern.
- **Kürzel/Format:** Salbei-Grund, DM Mono, 4px Radius (DXF, PDF, XLSX, Paragraphen).
- **Tarifmarke:** Flieder hell mit violettem Text, 12px 600.

### Cards / Containers
- **App-Fenster** (Signatur, siehe unten), **Schwebepanel** (weiß, 10–12px, Haarlinie, Schwebeschatten, 16–18px innen), **Feld** (nachgebautes Oberflächenstück: Panel 260–340px links, Arbeitsfläche rechts, 12px Radius).
- **Background:** Papier oder Panelweiß (#FBFCFC); Arbeitsflächen #F3F5F4 bzw. #F6F6F6 wie in den Aufnahmen.
- **Border:** immer 1px Haarlinie; auf Grün die starke Bühnenlinie.
- Keine Icon-Karten, keine Kartenraster für Aussagen.

### Inputs / Fields
- **Adressfeld (dunkel):** 50px hoch, 7px Radius, Tiefgrün 60 %, starke Bühnenlinie, weißer Text, Platzhalter gedämpft und konkret („Leipziger Straße 1, Dresden“).
- **Focus:** Kante wird Flieder, dazu 3px Fliederglanz (28 %).
- **Segmentschalter:** Schiene #EAEFED, 2px innen; aktives Segment weiß, 600, mit 1px violettem Ring statt Füllung.
- **Kippschalter:** 26–28 × 15–16px, aus #CDD6D3, an Planviolett; Knopf gleitet in 200–220ms.

### Navigation
- **Kopf:** klebend, 60px, Bühnengrün mit Haarlinie unten. Logo links; die vier Schritte als Reiter in einer Schiene (Tiefgrün 55 %, 8px Radius), aktiver Reiter Bühnentext auf Grün umgekehrt; danach Preise/Lösungen als Textlinks (aktiv: weiß mit 2px Flieder-Unterkante), rechts „Anmelden“ und der violette Knopf.
- **Mobil (< 1180px):** Menüknopf (zwei Striche werden ein Kreuz), Vollbildmenü auf Grün, Schritte als große Zeilen (30px, 600) mit Flieder-Nummer in Mono; das Menü klappt mit `clip-path` von oben auf, Zeilen folgen versetzt um 40ms.
- **Fuß:** Bühnengrün, Haarlinie oben, Links in Bühnentext, hover weiß; Sprachwahl als Umschalter.

### App-Fenster (Signature Component)
Idealisierte App-Oberfläche mit echten Aufnahmen: 1px Kante in Tiefgrün, 12px Radius, Fensterschatten. Oben eine 44px-Leiste in Bühnengrün mit Marke, Projektname (Ort · Variante) und den echten Reitern Grundstück / Baukörper / Grundrisse / Auswerten in einer tiefgrünen Schiene; aktiver Reiter hell. Darunter links ein 252px-Panel (Panelweiß, Haarlinie rechts) mit Titel, Segment, Wertzeilen (Name links gedämpft, Wert rechts in Mono), Kippschalter, Mixbalken und Prüfhinweis auf Salbei; rechts die Arbeitsfläche mit der App-Aufnahme. Seitenverhältnis 16 : 8,4, mindestens 360px hoch.

Verhalten: Die Reiter schalten den Zustand, Bilder blenden in 600ms über; ein 2px-Fortschrittsstrich in Violett unter dem aktiven Reiter zeigt den automatischen Wechsel. Panelinhalte steigen versetzt (50ms) 6px auf. Im Einstieg liegt das Fenster ab 900px um 14° geneigt und legt sich über eine Scroll-Zeitachse flach. Ohne Bewegung: kein Auto-Wechsel, keine Neigung, kein Einblenden.

### Auswahlrahmen (Signature Component)
Siehe Shapes. Auf Grundrissen zieht sich die Kante in 720ms um den Raum (oben, dann rechts herum), danach erscheinen die Griffe (320ms) und die Wertmarke (360ms), mehrere Rahmen um 240ms versetzt, ausgelöst einmal beim Hereinscrollen. Ohne Bewegung steht der Rahmen fertig da.

### Variantenregler
Zwei Varianten übereinander, getrennt durch eine violette 1,5px-Linie mit rundem Griff (32px, weiß, violetter Ring, zwei Striche). Ziehen oder Segment wählen verschiebt die Linie in 480ms; die Werteleiste darunter zeigt große Mono-Zahlen und die Abweichung in kleiner Mono.

## Do's and Don'ts

### Do:
- **Do** zeige echte App-Aufnahmen innerhalb idealisierter App-Oberfläche (Fenster, Panel, Feld) und schreibe die Werte des Beispielprojekts Leipziger Straße 1, Dresden hinein.
- **Do** setze Violett (#5B4BA3) nur auf Handlung, Link, Fokus und Auswahl; auf Grün Flieder (#9C8AD0) für Fokus und Akzent.
- **Do** markiere Gemeintes mit dem Auswahlrahmen: violette Kante, leichte Violett-Tönung, vier weiße Ringgriffe.
- **Do** setze Zahlen, Einheiten und Kennungen in DM Mono mit Tabellenziffern, alles andere in DM Sans.
- **Do** trenne mit 1px-Haarlinien; Schatten nur für schwebende Panels und das Fenster auf der Bühne.
- **Do** verwende für jede Bewegung die Kurve `cubic-bezier(0.16, 1, 0.3, 1)` und gib ihr eine Fassung unter `prefers-reduced-motion: reduce` (CSS-Regel oder `matchMedia`-Abbruch im Skript).
- **Do** wechsle die Flächen hart: Bühnengrün, Papier, Salbei.

### Don't:
- **Don't** setze Dachzeilen, Versalien-Kategorien oder Schmucknummern über Titel.
- **Don't** verwende Orange, Gelb, reines Schwarz oder Ampelfarben auf der Website.
- **Don't** setze DM Mono für Fließtext, Titel oder Beschriftungen ein.
- **Don't** zeichne Ersatzgrafiken, Szenen oder Illustrationen anstelle der App; keine Themenwelten wie Planwand oder Lichtpause.
- **Don't** baue Icon-Karten-Raster, zentrierte Hero-Formeln oder Dropdown-Menüs mit Unterzeilen.
- **Don't** gib Fenstern oder Panels weichen Glow oder farbige Schatten.
- **Don't** animiere zur Zierde: keine Werte, die beim Hereinscrollen hochzählen, keine schwebenden Dekorelemente.
