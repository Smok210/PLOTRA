# Marke – gemeinsame Palette für App und Website

Stand 2026-11-29. Diese Seite gilt für App (`apps/web`) und Website (`apps/website`). Sie legt fest, welche Farben es gibt. Wie jede Oberfläche sie einsetzt, steht in ihrer eigenen DESIGN.md.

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
| Petrol | `--petrol-100`, `-50`, `-10` | Zustand der Bedienung: aktiv, gewählt, Fokus |
| Blau | `--site-select`, `--apt-1 … --apt-5` | Inhalt: Grundstück, Auswahl, Wohnungen nach Zimmerzahl |
| Salbei | `--sage-100`, `-200`, `-600`, `-800`, `-900` | Marke „Farbfeld“ (01.12.2026): Farbfelder, Schein, dunkle Flächen |
| Blau dunkel, Tinte | `--blue-800`, `--blue-900`, `--ink-brand` | Farbfelder und Text der Website, dunkle Bühne der App |
| Akzent | `--akzent-100`, `-50`, `-10` | Gelb der Website (Kopfknopf, Auswahlmarke) |
| Fehler | `--fehler` | nur echte Fehler |
| Sunrise | `--sunrise-100 … --sunrise-10` | nicht mehr Marke/Licht (Nutzer 30.11.2026); in der App nur noch Warnungen (Hinweis/Verstoß) und Datenfarben |
| Daten | Karte, Nutzungen, Raumarten, Sonne, Lärm, Standort-Themen | nur auf Marken in Szene, Plan, Karte, Grafik |

## Gemeinsame Regeln
- **Eine Palette, zwei Lautstärken:** Die Website darf größer und dunkler auftreten, die App bleibt ruhig. Beide verwenden dieselben Farben mit derselben Bedeutung.
- **Graphit heißt Handlung,** **Petrol heißt Zustand,** **Blau heißt Inhalt,** **der Salbei-Blau-Schein heißt Ankommen** (vorher Sunrise).
- Schrift (seit 01.12.2026): Funnel Display für Überschriften, Funnel Sans für alles andere, Zahlen mit Tabellenziffern; in der App beschriftet Geist weiter die Planzeichnungen.
- Bewegung: Kurve `cubic-bezier(0.16, 1, 0.3, 1)` (App `--ease-standard`, Website `--kurve`), Bedienelemente 160 ms.

## Offen
- Die Website setzt Sunrise noch auf den Hauptknopf im Einstieg und auf der 404-Seite (Bericht `93_ui_review_website_app.md`, P1). Das wird mit den Farbrollen entschieden, nicht hier.
