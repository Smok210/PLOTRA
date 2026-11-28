---
name: PLOTRA Website
description: Sehen, was ein Grundstück kann. Graphit und Frost im Wechsel, Licht wie auf der Login-Seite, die Beispielstudie als roter Faden.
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
  app-reiter: "#2F6B66"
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
    fontFamily: "Geist Mono, ui-monospace, monospace"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.3
    fontFeature: "\"tnum\" 1"
  wert-gross:
    fontFamily: "Geist Mono, ui-monospace, monospace"
    fontSize: "clamp(24px, 2.6vw, 36px)"
    fontWeight: 400
    lineHeight: 1.15
    letterSpacing: "-0.03em"
    fontFeature: "\"tnum\" 1"
  wert-mittel:
    fontFamily: "Geist Mono, ui-monospace, monospace"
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
    backgroundColor: "{colors.app-reiter}"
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

Stand 27.11.2026, Konzept 86 (`../../../86_konzept_website_redesign.html`). Ersetzt „Die App auf der Bühne“ (Dunkelgrün/Violett, DM Sans).

## Overview

**Creative North Star: „Plan, Maß, Licht“**

Die Website sieht aus wie die App und ihre Login-Seite: überwiegend farblos, Graphit und Frost im Wechsel, ein einzelnes Orange als Signal und als Licht. Dunkle Bänder stehen dort, wo PLOTRA rechnet (Einstieg, Ablauf, Baurecht, Preise, Abschluss, Fuß); helle Bänder dort, wo man Ergebnisse liest (Aussage, Grundriss, Varianten, Mappe, Für wen).

Durch alle Kapitel zieht sich eine Studie: Leipziger Straße 1, Dresden, Variante 1 Blockrand. Jede Zahl auf der Startseite kommt aus `inhalt/beispiel.ts` (Blatt 01/02 vom 17.11.2026).

**Key Characteristics:**
- Graphit #1A1E20 und Frost/Hell im Wechsel, harte Kanten zwischen den Bändern
- Korn (SVG-Rauschen, 12–14 % Overlay) auf allen dunklen Bändern, höchstens drei Lichtmomente: Einstieg, Abschluss, Login
- Orange #FF7A45 nur für Grundstücksgrenze, Maßketten, Hauptknopf, Licht, Fokus; höchstens ~3 % der Fläche
- Geist 500 mit −0,035em für Überschriften, Geist Mono nur für Werte, Maße, Koordinaten
- Haarlinien und Plankopf-Felder statt Karten
- Signatur: die isometrische Modellszene (Raster, Grenze, Maßketten, Blockrand wächst geschossweise, Schatten aus Westsüdwest)

## Colors

- **Graphit** dunkle Bänder; **Tinte** Text und Knöpfe auf Hell; **Tinte 2/3** Nebentext (Tinte 3 nur ab 12 px auf Hell).
- **Salbei-Stufen** für Baukörper und Wohnungsgrößen (hell = klein, dunkel = groß), nie als Flächenfarbe hinter Text.
- **Signal** ist das einzige Buntfarben-Signal. Auf Graphit erlaubt als Knopf, Linie, Licht; auf Hell nur als Punkt oder Linie.
- **App-Reiter #2F6B66** nur innerhalb des nachgebauten App-Fensters, weil die App ihn so zeigt.
- Die echte Lärmkarte behält ihre Farben (echte Produktdaten); alle anderen Rasterbilder werden graustufig gezeigt.

## Typography

Geist für alles Sprachliche, Geist Mono für alles Gemessene (m², GFZ, Koordinaten, Preise). Keine Dachzeilen über Überschriften. Kapitelüberschriften erscheinen Wort für Wort (GSAP, einmal), der volle Text steht als `aria-label` am Element und ohne JavaScript ganz normal da.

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
- **Plankopfzeile**: sechs Felder mit Haarlinien, Wert in Mono.
- **Blatt 02**: Nachbau des echten Präsentationsblatts mit Containerabfrage-Einheiten.
- **Fuß als Plankopf** auf allen Seiten.

## Motion

GSAP + ScrollTrigger für alles am Scrollen, Lenis als einzige Glättung, Motion (`motion/react`) nur für Zustandswechsel (Reiter, Varianten, Schnitt). Kurve `cubic-bezier(.16, 1, .3, 1)` / `expo.out`. Bei `prefers-reduced-motion: reduce` startet weder Lenis noch ScrollTrigger, Motion folgt `reducedMotion="user"`, Szene und Werte stehen sofort im Endzustand.

## Do's and Don'ts

### Do:
- **Do** nimm jede Zahl aus `inhalt/beispiel.ts`; neue Werte nur aus Blatt, App oder Nutzerangabe.
- **Do** zeige echte App-Aufnahmen oder Nachbauten mit echten Werten, nie Fantasiezahlen.
- **Do** halte Orange selten: eine Grenze, ein Knopf, ein Licht je Bildschirm.
- **Do** gib jeder Bewegung einen Ruhezustand, der ohne JavaScript vollständig ist.

### Don't:
- **Don't** setze Dachzeilen, Versalien-Kategorien oder Schmucknummern über Titel.
- **Don't** verwende Violett oder Dunkelgrün aus dem alten Entwurf.
- **Don't** erfinde Kundenstimmen, Logos, Zeitersparnis oder Vertragsdetails.
- **Don't** nenne den Namen „Hektar“.
- **Don't** setze die große Wortmarke in den Fuß.
