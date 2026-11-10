# Größenregeln der Website

Gilt für alle Schriften, Bedienelemente, Abstände und Flächen in `app/globals.css`.

## Grundsatz

Der Entwurf ist für **1440 px Fensterbreite** gezeichnet und gilt bis dahin 1:1.
Darüber wächst die Seite mit, aber **gedämpft**: Breite Fenster haben meist kleinere
physische Pixel (4K-Monitor bei 100 %) oder stehen weiter weg. Ein linearer Zoom
(alles mal Fensterbreite / 1440) macht 4K-Text 2,5-mal so groß. Das ist zu viel.
Ziel ist eine etwa **gleich große Schrift auf dem Bildschirm in Millimetern**, nicht ein
gleicher Anteil an der Fensterbreite.

Alle Maße stehen deshalb als Entwurfswert mal Faktor im Stylesheet, z. B.
`calc(16 * var(--px))`. Für neue Stile gilt dasselbe. Nie feste `px`-Werte verwenden,
außer für Haarlinien und Bruchstellen in `@media`.

## Die vier Größen

| Größe | gilt für | Formel ab 1440 px | Obergrenze |
|---|---|---|---|
| `--px` | Fließtext, kleine Schrift, Knöpfe, Piktogramme, Abstände, Radien, Kartenbreiten | 1 + (Breite − 1440) / 4480 | 1,35 (ab 3008 px) |
| `--px-t` | Überschriften und große Zahlen ab 24 px Entwurfsgröße | 1 + (Breite − 1440) / 2800 | 1,6 (ab 3120 px) |
| `--breite` | Inhaltsbreite des Rahmens | 1200 + (Breite − 1440) / 2 | 2160 px (ab 3360 px) |
| `--rand` | Seitenrand | 32 + (Breite − 1440) / 37,5 | 96 px (ab 3840 px) |

Die Fläche wächst also am stärksten (Zeichnungen und Raster nutzen die Breite),
Überschriften mittel, Lesetext am wenigsten.

## Feste Regeln

1. **Haarlinien bleiben 1 px**: Rahmen, Trennlinien, gestrichelte Linien. Kräftigere
   Linien (2 px, Punktlinie) wachsen mit `--px`.
2. **Zeilenlänge** begrenzt sich über `em` (z. B. `.vorspann` 38 em, `.kopfblock` 46 em)
   und bleibt bei jeder Breite bei rund 60–75 Zeichen.
3. **Zeichnungen** (SVG, Bilder) sind in Prozent der Spalte angelegt und wachsen mit
   `--breite`. Ihre Beschriftungen wachsen mit `--px`.
4. **Bruchstellen** (`@media (min-width: …)`) sind echte Fensterbreiten und bleiben `px`.
5. **Höhe** spielt keine Rolle: Durch die Dämpfung passt der Einstieg auch auf flachen
   Bildschirmen (z. B. 3440 × 1440).
6. **Inline-Stile** in Komponenten nutzen ebenfalls `calc(N * var(--px))` oder Prozent.

## Messwerte (Startseite)

| Fenster (CSS-px) | typisches Gerät | Fließtext | H1 | H2 | Knopfhöhe | Inhalt |
|---|---|---|---|---|---|---|
| 1280 × 800 | Laptop klein | 17,5 | 60 | 34 | 48 | 1216 |
| 1440 × 900 | Entwurf, MacBook Air | 17,5 | 60 | 34 | 48 | 1264 |
| 1920 × 1080 | Full HD, 4K mit 200 % | 19,4 | 70 | 40 | 53 | 1530 |
| 2560 × 1440 | WQHD, 5K mit 200 % | 21,9 | 84 | 48 | 60 | 1884 |
| 3008 × 1692 | 4K Mac „mehr Platz“ | 23,6 | 94 | 53 | 65 | 2132 |
| 3840 × 2160 | 4K mit 100 % | 23,6 | 96 | 54 | 65 | 2352 |

Unter 1440 px gelten die bisherigen Bruchstellen des Entwurfs (Mobil 38/28 px usw.).
