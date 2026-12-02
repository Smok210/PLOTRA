---
name: PLOTRA Website
description: Website der Marke „Farbfeld“. Farben, Schrift, Abstände, Höhen, Bewegung und Bausteine kommen aus dem gemeinsamen Design-System in packages/marke (DESIGN.md dort).
---

# Design System: PLOTRA Website

**Maßgeblich ist [`packages/marke/DESIGN.md`](../../packages/marke/DESIGN.md)** – eine Quelle für App und Website
(Palette, Rollen, Abstände nach Ebenen, Höhen 24/32/40, Interaktion, Datenfarben, Bewegung). Diese Datei nennt nur,
was die Website zusätzlich festlegt. Stand 02.12.2026 (Prüfrunde 4); die frühere Fassung (Geist, Orange als Marke,
6 px Radius) ist überholt.

## Woher die Werte kommen

- `app/stil/system.css`, `komponenten.css`, `marke.css` werden aus `packages/marke` erzeugt – nicht von Hand ändern.
- `app/stil/farbmodus-inseln.css` nur mit `node scripts/farbmodus-inseln.mjs` neu erzeugen (nach Änderungen an `:root`-Werten
  oder an der Inselliste im Skript).
- Website-Regeln schreiben die `--p-*` Tokens direkt; ältere Namen (`--ff-*`, `--aktion`, `--app-*`) sind Aliase darauf.

## Website-Regeln

- **Schrift:** Funnel Display nur für H1/H2 (`--p-text-h1`, `--p-text-h2`, Gewicht 400), sonst Funnel Sans. Startseite und
  Unterseiten nutzen dieselbe Leiter. Keine Monospace, keine Dachzeilen.
- **Farbe:** Graphit = Hauptaktion (`--p-knopf-haupt-*`, Gewicht 500), Petrol = gewählt, Zustand, Fokus (`--p-farbe-fokus`,
  eine Regel `:focus-visible`), Orange nur für Warnungen.
- **Knöpfe und Flächen:** Knöpfe 8 px Radius, Flächen 16 px, keine Pillen. Zweitknopf mit Kante `--p-knopf-rand`.
  Drücken 120 ms, `scale(.97)`, Kurve „aus“.
- **Aufforderung:** Seiten-CTAs heißen „Kostenlos starten“ / „Start for free“; im Kopf „Registrieren“ / „Sign up“.
  Anrede „Sie“.
- **Dunkler Modus:** `data-theme="dark"` am `<html>`; Produktbilder (App-Fenster, Pläne, Exposé, Werkzeug- und Nutzenbilder)
  bleiben als Inseln hell.
- **Unterseiten-Kopf:** Seitensystem `s-sk` (auch Blog und Glossar); Titel und Bühne auf einer linken Kante, Text auf dem
  Salbei-Schein ≥ 4,5 : 1.
- **Bewegung:** nur `transform`/`opacity` (Kopfleiste: Grund per `opacity`, feste Breite), 120/160/240/400 ms; in React
  `DAUER_S` aus `komponenten/bewegung.gen.ts`. Reduzierte Bewegung behält 160 ms Deckkraft und Farbe, ohne Wege.
- **Bleibt immer:** Lenis-Smooth-Scroll und Filmkorn.
- **Telefon:** Tippflächen ≥ 44 px; App-Szenen der Schritte werden auf ihr Kernmotiv beschnitten (Schrift ≈ 11 px).
- **Belege:** nur Zahlen, die im Repo stehen (Tarife aus `inhalt/tarife.ts`, Landesprofile aus `packages/floorplan`), keine
  Zitate, keine Kundenlogos.
