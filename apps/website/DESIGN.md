---
name: PLOTRA Website
description: Generative Grundrisse, vorgeprüft nach Bauordnung. Graphit und Frost im Wechsel, Orange als Marke, Blau als Inhalt wie in der App, die Beispielstudie als roter Faden.
colors:
  graphit: "#1A1E20"
  tinte: "#22292B"
  tinte-2: "#5B6664"
  tinte-3: "#8A9592"
  aus-leise: "#B4BEBB"
  salbei: "#AABCB7"
  salbei-hell: "#C8D4CE"
  salbei-dunkel: "#8FA6A0"
  salbei-tief: "#5E7772"
  nebel: "#D5DEDB"
  linie: "#E2E8E6"
  frost: "#F3F6F5"
  hell: "#FBFCFC"
  weiss: "#FFFFFF"
  auf-dunkel: "#E6E8E8"
  auf-dunkel-2: "#9AA6A3"
  graphit-linie: "rgba(230, 232, 232, 0.10)"
  graphit-linie-stark: "rgba(230, 232, 232, 0.22)"
  signal: "#FF7A45"
  signal-hover: "#FF8F63"
  signal-tief: "#C4502A"
  petrol: "#3E7C80"
  petrol-hell: "#E3EFEF"
  inhalt: "#2F6FD0"
  inhalt-tief: "#24589F"
  inhalt-hell: "#5B8FDC"
  wohnung-1: "#D3E1F4"
  wohnung-2: "#B0C9EB"
  wohnung-3: "#8AADDD"
  wohnung-4: "#6590CC"
  modell-wand: "#8C9C98"
  modell-dach: "#DCE4E1"
  modell-hell-wand: "#D7DFDC"
  modell-hell-kante: "#6E7C79"
  modell-hell-grund: "#EEF2F0"
  fenster-grund: "#F7F9F8"
  fenster-kante: "#E3E8E6"
  fenster-linie: "#EDF1EF"
  schatten-modell: "#0B0D0E"
typography:
  display:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "clamp(44px, 5vw, 70px)"
    fontWeight: 500
    lineHeight: 1
    letterSpacing: "-0.035em"
  schluss:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "clamp(40px, 6vw, 92px)"
    fontWeight: 500
    lineHeight: 1
    letterSpacing: "-0.04em"
  kapitel:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "clamp(34px, 4.3vw, 62px)"
    fontWeight: 500
    lineHeight: 1.02
    letterSpacing: "-0.035em"
  kapitel-dunkel:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "clamp(32px, 3.4vw, 50px)"
    fontWeight: 500
    lineHeight: 1.02
    letterSpacing: "-0.035em"
  aussage:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "clamp(30px, 3.6vw, 54px)"
    fontWeight: 500
    lineHeight: 1.1
    letterSpacing: "-0.03em"
  zeile:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "clamp(20px, 2vw, 26px)"
    fontWeight: 500
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  lead:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "17px"
    fontWeight: 400
    lineHeight: 1.55
  body:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
  ui:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "14px"
    fontWeight: 500
    lineHeight: 1.2
  klein:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "12px"
    fontWeight: 400
    lineHeight: 1.4
  fenster:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "11px"
    fontWeight: 400
    lineHeight: 1.3
  wert:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.3
    fontFeature: "\"tnum\" 1"
  wert-gross:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "clamp(24px, 2.6vw, 36px)"
    fontWeight: 400
    lineHeight: 1.15
    letterSpacing: "-0.03em"
    fontFeature: "\"tnum\" 1"
  wert-mittel:
    fontFamily: "Geist, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 400
    lineHeight: 1.1
    letterSpacing: "-0.02em"
rounded:
  balken: "2px"
  blatt: "4px"
  reiter: "5px"
  knopf-klein: "6px"
  knopf: "7px"
  feld: "8px"
  karte: "10px"
  fenster: "12px"
spacing:
  kapitel-gross: "clamp(120px, 12vw, 184px)"
  kapitel: "clamp(112px, 12vw, 176px)"
  kapitel-klein: "clamp(88px, 9vw, 136px)"
  kopf-luft: "clamp(48px, 6vw, 80px)"
  spalte: "clamp(40px, 4vw, 80px)"
  zeile: "14px"
components:
  knopf-signal:
    backgroundColor: "{colors.signal}"
    textColor: "{colors.graphit}"
    typography: "{typography.ui}"
    rounded: "{rounded.knopf-klein}"
    height: "42px"
    padding: "0 16px"
  knopf-signal-hover:
    backgroundColor: "{colors.signal-hover}"
  knopf-hell-auf-dunkel:
    backgroundColor: "{colors.auf-dunkel}"
    textColor: "{colors.graphit}"
    rounded: "{rounded.knopf}"
    height: "42px"
  knopf-linie-auf-dunkel:
    backgroundColor: "transparent"
    textColor: "{colors.auf-dunkel}"
    rounded: "{rounded.knopf}"
    height: "42px"
  adressfeld:
    backgroundColor: "rgba(255, 255, 255, 0.035)"
    textColor: "{colors.auf-dunkel}"
    rounded: "{rounded.feld}"
    padding: "4px"
  app-fenster:
    backgroundColor: "{colors.fenster-grund}"
    textColor: "{colors.tinte}"
    typography: "{typography.fenster}"
    rounded: "{rounded.fenster}"
  app-reiter-aktiv:
    backgroundColor: "{colors.petrol}"
    textColor: "{colors.weiss}"
    rounded: "{rounded.reiter}"
  schalter:
    backgroundColor: "{colors.frost}"
    textColor: "{colors.tinte-2}"
    rounded: "{rounded.feld}"
    padding: "3px"
  schalter-aktiv:
    backgroundColor: "{colors.weiss}"
    textColor: "{colors.tinte}"
    rounded: "{rounded.knopf-klein}"
  anmerkung:
    backgroundColor: "{colors.tinte}"
    textColor: "{colors.weiss}"
    rounded: "{rounded.reiter}"
    padding: "5px 9px"
  blatt:
    backgroundColor: "{colors.weiss}"
    textColor: "{colors.tinte}"
    rounded: "{rounded.blatt}"
---

# Design System: PLOTRA Website

Stand 29.11.2026 (Farbrollen und Schrift an die App angeglichen), Grundlage Konzept 86 (`../../../86_konzept_website_redesign.html`). Ersetzt „Die App auf der Bühne“ (Dunkelgrün/Violett, DM Sans). Gegenstück für die App: `apps/web/DESIGN.md` im App-Repo, Abschnitt „Verhältnis zur Website“.

## Overview

**Creative North Star: „Plan, Maß, Licht“**

Eine Palette, zwei Lautstärken: Die Website teilt Schrift und Farben mit der App, spricht aber lauter. Überwiegend farblos, Graphit und Frost im Wechsel; Orange ist die Marke (Knopf, Licht), Blau zeigt das Produkt so, wie es in der App aussieht. Dunkle Bänder stehen dort, wo PLOTRA rechnet (Einstieg, Ablauf, Baurecht, Preise, Abschluss, Fuß); helle Bänder dort, wo man Ergebnisse liest (Aussage, Grundriss, Varianten, Mappe, Für wen).

Durch alle Kapitel zieht sich eine Studie: Leipziger Straße 1, Dresden, Variante 1 U-Form mit Hochpunkt. Jede Zahl auf der Startseite kommt aus `inhalt/beispiel.ts` (Blätter vom 27./28.11.2026).

**Key Characteristics:**
- Graphit #1A1E20 und Frost/Hell im Wechsel, harte Kanten zwischen den Bändern
- Korn (SVG-Rauschen, 12–14 % Overlay) auf allen dunklen Bändern, höchstens drei Lichtmomente: Einstieg, Abschluss, Login
- Orange #FF7A45 als Marke: Hauptknopf, Licht, Fokus, Schrittfortschritt und die Hero-Zeichnung; höchstens ~3 % der Fläche
- Blau #2F6FD0 als Inhalt in allen App-Abbildern: Grundstück, Auswahl, Wohnungen
- Geist für alles, auch Werte, Maße und Koordinaten – mit Tabellenziffern (`font-variant-numeric: tabular-nums` am html), kein Geist Mono
- Haarlinien und Plankopf-Felder statt Karten
- Signatur: die isometrische Modellszene (Raster, Grenze, Maßketten, Blockrand wächst geschossweise, Schatten aus Westsüdwest)

## Colors

**Quelle:** Die Werte kommen aus der gemeinsamen Markenpalette `packages/marke/marke.json` (Regeln: `packages/marke/DESIGN.md`). Die Website liest sie als `app/stil/marke.css` (Kopie über `npm run marke`, der Build prüft sie). Die Website-Namen in `neu.css` und `startseite.css` sind Aliase darauf: Papier = Frost 10, Tinte = Graphit 100, Tinte 2 = Graphit 75, Haarlinie = Fog 50, Linie = Fog 25, Frost = Fog 10, Salbei = Fog 100, Graphit = Nacht, Auf dunkel = Nacht-Tinte, Signal = Sunrise 100, Petrol = Petrol 100, Inhalt = `--site-select`. Neue Farben zuerst in die Marke, nie als Hex in Komponenten; in TSX `MARKE.x` aus `komponenten/marke.gen.ts`. Zeichnungs- und Fehlerfarben ohne Markenentsprechung (Planlinien, Modellschattierung, Fehlerrot) stehen benannt in `neu.css` (`--z-*`, `--fehler*`). Ausnahmen mit Begründung im Code: Tinte 3 `#8A9592` (Graphit 50 wäre für Kleintext zu hell), Signal tief `#C4502A` (nur im Lichtverlauf).

- **Graphit** dunkle Bänder; **Tinte** Text und Knöpfe auf Hell; **Tinte 2/3** Nebentext (Tinte 3 nur ab 12 px auf Hell).
Farbrollen wie in der App – jede Buntfarbe hat genau eine Bedeutung:

| Farbe | Rolle | Website | App |
|---|---|---|---|
| **Orange** (Signal #FF7A45) | Marke und Ankommen | Hauptknopf, Licht/Glühen, Fokus, Schrittfortschritt, Hero-Zeichnung (Grenze, Maßketten) | nur Stimmung: Verlauf auf Einstieg, Ladebildern, großen Leerzuständen |
| **Blau** (Inhalt #2F6FD0, Wohnungen #D3E1F4 → #6590CC) | Inhalt: was geplant wird | in den App-Abbildern: Grundstück, Flurstücksauswahl, Auswahlrahmen, Wohnungen nach Zimmerzahl | Grundstück, Auswahl, Wohnungen in Szene und Plan |
| **Petrol** (#3E7C80, Fläche #E3EFEF) | Bedienung: gewählt, aktiv | nur in Bedienelementen der App-Abbilder (gewählte Variante, Haken, Reiter) | Reiter, Segmente, Fokus, Haken, gewählte Zeile |
| **Graphit** | Handlung | Text, dunkle Bänder, Hauptknopf in App-Abbildern, Rettungswege | Hauptknopf |

- Orange und Blau stehen fast nie zusammen im Bild: Orange lebt in den dunklen Marken-Bändern und am Knopf, Blau in den hellen App-Fenstern. Im App-Fenster ersetzt Blau das Orange (`.nh-szene` setzt `--signal` auf `--inhalt`); das Glühen hinter dem Fenster bleibt orange.
- Kennzahlen bleiben neutral (Tinte), auch Summen.
- **Salbei-Stufen** nur noch für Räume im Grundriss und Grün in Karten, nicht mehr für Wohnungen.
- Die echte Lärmkarte behält ihre Farben (echte Produktdaten); alle anderen Rasterbilder werden graustufig gezeigt.

## Typography

Geist für alles – Sprache wie Gemessenes (m², GFZ, Koordinaten, Preise). Werte stehen in Tabellenziffern, damit Spalten und rollende Zahlen ruhig stehen; seit 29.11.2026 kein Geist Mono mehr (wie in der App). Legenden und Beschriftungen in normaler Schreibung, keine Versalien. Quellenangaben klein (10,5 px) und abgeblendet. Keine Dachzeilen über Überschriften. Kapitelüberschriften erscheinen Wort für Wort (GSAP, einmal), der volle Text steht als `aria-label` am Element und ohne JavaScript ganz normal da.

## Layout

12er-Raster in `site-container` (1200 px) bzw. `site-container-wide` (1680 px). Kapitel wechseln ihre Form: Satz + Plankopfzeile, gepinntes Fenster, Plan mit Seitenspalte, Schnitt mit Regler, Umschalter mit Werten, Blattstapel, Leserliste, Tariftabelle. Keine Form kommt zweimal vor.

## Elevation & Depth

Flach. Schatten nur für das App-Fenster, das Blatt und schwebende Anmerkungen: weich und mit Versatz (`0 40px 80px -40px`). Kein Glow, kein Glas.

## Shapes

Radien nach Rolle: 2 px Balken, 4 px Blatt, 5–7 px Reiter/Knöpfe, 8 px Felder, 10 px Planrahmen, 12 px Fenster.

## Components

- **Adressfeld** (Einstieg, Abschluss): dunkles Feld mit Signal-Knopf „Studie erzeugen“, Beschriftung „Adresse rein. Studie raus.“
- **Modellszene** (`komponenten/neu/Modell.tsx`, Geometrie `geometrie.ts`): dunkel im Einstieg, hell (`.szene-hell`) im App-Fenster; Modus „wohnungen“ färbt Fassaden nach Wohnungsgröße.
- **Funktionen** (`Funktionen.tsx`): fünf Schritte als Nahaufnahmen echter App-Aufnahmen (public/img/app-neu) auf körnigem Verlauf; Zoom-in beim Scrollen, Zeiger mit Klickring, Zeitraffer der Grundrissberechnung als Bildfolge. Vorbilder synaps.app, framer.com, snaptrude.com.
- **Plankopfzeile**: sechs Felder mit Haarlinien, Wert in Geist mit Tabellenziffern.
- **Blatt 02**: Nachbau des echten Präsentationsblatts mit Containerabfrage-Einheiten.
- **Fuß als Plankopf** auf allen Seiten.

## Motion

GSAP + ScrollTrigger für alles am Scrollen, Lenis als einzige Glättung, Motion (`motion/react`) nur für Zustandswechsel (Reiter, Varianten, Schnitt). Kurve `cubic-bezier(.16, 1, .3, 1)` / `expo.out`. Bei `prefers-reduced-motion: reduce` startet weder Lenis noch ScrollTrigger, Motion folgt `reducedMotion="user"`, Szene und Werte stehen sofort im Endzustand.

## Do's and Don'ts

### Do:
- **Do** nimm jede Zahl aus `inhalt/beispiel.ts`; neue Werte nur aus Blatt, App oder Nutzerangabe.
- **Do** zeige echte App-Aufnahmen oder Nachbauten mit echten Werten, nie Fantasiezahlen.
- **Do** halte Orange selten: ein Knopf, ein Licht je Bildschirm; in App-Abbildern kein Orange.
- **Do** zeige Produktinhalte in den App-Farben: Blau für Grundstück, Auswahl und Wohnungen, Petrol für gewählte Bedienelemente.
- **Do** gib jeder Bewegung einen Ruhezustand, der ohne JavaScript vollständig ist.

### Don't:
- **Don't** setze Dachzeilen, Versalien-Kategorien oder Schmucknummern über Titel.
- **Don't** verwende Violett oder Dunkelgrün aus dem alten Entwurf.
- **Don't** setze Geist Mono oder Versalien-Legenden ein.
- **Don't** erfinde Kundenstimmen, Logos, Zeitersparnis oder Vertragsdetails.
- **Don't** nenne den Namen „Hektar“.
- **Don't** setze die große Wortmarke in den Fuß.
