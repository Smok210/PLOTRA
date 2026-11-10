# @plotra/engine

Serverseitige Gebäude-Generierung für PLOTRA: Randbebauung auf Generierungszonen, Typologie-Katalog, Grundrisse je Block (inkl. 3D-Geometrie), Parken (Oberfläche und Tiefgarage), Bäume, Straßennetz, Abstandsflächen-Prüfung, Wohnungsmix-Optimierung und Kennzahlen. TypeScript (ESM), deterministisch bei gegebenem `seed`. Einzige Laufzeit-Abhängigkeit: [`polygon-clipping`](https://www.npmjs.com/package/polygon-clipping) (Polygon-Boolesche Operationen).

```bash
npm run build -w packages/engine   # tsc -> dist/ (wird von apps/api zur Laufzeit importiert)
npm test -w packages/engine        # vitest
npm run typecheck -w packages/engine
```

Umgebungsvariablen: keine – die Engine ist eine reine Bibliothek ohne I/O.

## API

| Funktion | Aufgerufen von (apps/api) | Ergebnis |
|---|---|---|
| `generateOnParcel({generativeZone, inputs, plotraObjects, globalInputs, seed?})` | `POST /compute/generate-on-parcel/:evaluationId` | `{plotraObjects, messages, success}` |
| `regenerateBuilding({building, blockPlanGenerationParamsList, userProjectDefaults, options})` | `POST /compute/regenerate-building` | `ComputeResult` mit dem neu geplanten Gebäude |
| `generateOnBlock({building, blockPlanGenerationParams, userProjectDefaults})` | `POST /compute/generate-on-block` | `ComputeResult` |
| `createDetailedBuilding({footprint, transformation, buildingSpecification})` | `POST /compute/create-detailed-building` | `ComputeResult` |
| `getBlockPlanTypologies({block, width, isStartGable, isEndGable, …})` | `POST /compute/block-plan-typologies` | `{blockPlanTypologies, success}` |
| `createStreetNetwork({areas:[…]})` | `POST /compute/street-network` | `{zones, messages, success}` |
| `scenarioSetbackCheck(…)` | Abstandsflächen-Prüfung eines Szenarios | Verstöße je Gebäude |
| `sectionToTower(building, sectionIndex, options)` | `POST /compute/section-to-tower` | Punkthaus + Restgebäude |
| `optimizeUnitMix(…)` / `mixCompliance(…)` | `POST /compute/optimize-unit-mix` | neu geplante Gebäude, Mix-Übereinstimmung |
| `parkingLayout(polygon, props)` / `availableTypologies(…)` | Web-App und Generator | Markierungen, Stellplätze |
| `computeStatistics(objects, siteArea?)` | Web-App und API | `Statistic[]` |

Typen: `import type { Building, Zone, … } from '@plotra/engine/types'`. `inputs`/`globalInputs` dürfen unvollständig sein, fehlende Werte werden mit den Defaults (`DEFAULT_INPUTS`, FAR 3, 5–12 Geschosse, Tiefe 13 …) ergänzt.

### Konventionen

- Koordinaten: lokale Meter. Die Zone wird in ihrem eigenen Rahmen (Polygon relativ zu `transformation.position`, unrotiert) geplant; Ergebnisobjekte werden in den Szenario-Rahmen transformiert (`position + rotate(p, rotation)`), **Rotation wird eingebacken**, d. h. Gebäude/Parken haben `rotation: 0`. `rotation` wird als **Grad, gegen den Uhrzeigersinn** interpretiert.
- Gebäude: `footprint {type:"polyline", points (Mittellinie relativ zu transformation.position), width = Tiefe, alignment:"center"}`, `transformation.position` = Mitte der Bounding-Box der Mittellinie, `z = 0` (kein Geländemodell).
- `detailing.meshDatas[]`: unkomprimiert `mesh {positions:number[] (x,y,z, z nach oben), indices:number[]}` in Gebäude-lokalen Koordinaten, dazu `properties` mit den Schlüsseln `type, grossFloorArea, grossInternalArea, netInternalArea, footprintArea, facadeArea, numberOfFloors, floorIndex, unitIndex, unitTypeName, buildingId, blockIndex`. Nicht zutreffende Werte: `floorIndex/unitIndex = -1`, `unitTypeName = null`.
- `seed`: optional (Default = FNV-Hash der Zonen-ID). Er beeinflusst nur Gleichstands-Entscheidungen (z. B. Spiegelung Ost/West), IDs und Baumpositionen – die Kennzahlen sind seed-unabhängig.

## Algorithmus

1. **Zone vorbereiten** – Polygon CCW, doppelte/kollineare Punkte entfernen; Zonen mit > 8 Ecken werden durch Entfernen konvexer Ecken (kleinste abgeschnittene Dreiecke, max. 6 % Fläche) vereinfacht, damit das Ergebnis innerhalb der Zone bleibt.
2. **Ringe** – je Gebäudetiefe `w` (slab/l/u/oDepth) wird die Zone um `w/2` nach innen versetzt (Gehrungs-Offset, kollabierende Kanten werden entfernt). Die Ring-Kanten sind die möglichen Mittellinien (60×40, w13 → x = ±23,5 / y = ±13,5).
3. **Topologien** – jede Zonenseite ist belegt/frei, jede Ecke hat einen Zustand: `join` (Eckbaustein, nur bei 80–100°), `prev`/`next` (das Gebäude dieser Seite läuft bis an den Zonenrand durch, das andere endet mit 4,5 m Abstand), `point` (Punkthaus in der Ecke, Nachbarn halten 4,5 m Abstand), `none`. Zusammenhängende Seiten werden zu Riegel (1 Seite, 2 Punkte), L (2, 3 Punkte), U (3, 4 Punkte) oder O (geschlossener Ring, 5 Punkte). Bei ≤ 5 Ecken werden alle Kombinationen enumeriert, darüber eine reduzierte Menge. Dazu kommen reine Punkthaus-Layouts (Ecken, Seiten, Raster im Inneren).
4. **Gültigkeit** – alle Bauteile liegen in der Zone; Abstand zwischen Gebäuden ≥ 4,5 m, gegenüberliegende parallele Fassaden ≥ 12 m, Punkthäuser untereinander ≥ 14 m, Innenhof von U/O ≥ 12 m.
5. **Abschnittsbildung** (`segmentation.ts`) – an jeder Ecke ein Eckbaustein `AF3_c_corner`/`AF3_cm_corner` (abwechselnd) mit 2 × 11,35 m = 22,7 m Schenkeln; Restlängen < 15 m werden auf die Eckschenkel verteilt; gerade Strecken werden in gleich lange Blöcke von 15–28 m (Ziel ≈ 21 m, Notfall 14 m) geteilt. Tiefe < 12 m oder > 18,5 m → `Generic_straight` mit ≈ 11 m Blöcken (H1).
6. **Geschosse** (`assignFloors`) – Ziel-GFA = FAR × Zonenfläche; je Gebäude eine ganze Geschosszahl in `[min, min(max, maxStories)]` mit `maxStories = floor((maxHeight − firstFloorHeight)/floorHeight) + 1`. `averageNumberOfFloorsMax` ist eine **weiche** Grenze: verfehlt das beste Layout innerhalb von [min,max] die Ziel-GFA um > 5 %, folgt ein zweiter Durchlauf, in dem die Geschosse über max hinaus bis `maxStories` steigen dürfen (C5: 14–15 G., FAR 3,0); `maxHeight` bleibt hart (E3). Grundwert `floor(Ziel/Σ Geschossfläche)`, dann gierig +1 für die Gebäude, die den Fehler verringern (ergibt Mischungen wie 7/7/6).
7. **Bewertung** – `|GFA − Ziel| / Ziel` + 0,004 × Gebäudeanzahl + Prioritätsterm:
   - `targets`: leichte Präferenz für niedrige Geschosszahlen (höhere SCR, typisch 5–7 G.);
   - `targetsAndSkyViewFactor`: Strafe für SCR, Bonus für Punkthäuser/mehrere freistehende Baukörper → höher, aufgelockert (F1);
   - `targetsAndDirectSun`: Strafe für SCR und Gebäudeanzahl → wenige, hohe Baukörper (F2);
   - ohne gewählte Typologie Bonus für gemischte Formen (A1). Sind Typologien gewählt, werden nur diese Formen zugelassen (Fallback auf alle mit Hinweis-Message, falls nichts passt).
   Gleichstände (z. B. gespiegelte Varianten) entscheidet der seed.
8. **Typologie & Wohnungsmix** (`typologies.ts`) – Katalog der Familien mit Tiefen-/Längenbereichen je Tiefenband, Giebelregel (AF3_c/AF4_c), Spannenzahl und erlaubten Wohnungstypen. Varianten werden deterministisch als Multimengen der Wohnungstypen erzeugt, nach Plausibilität sortiert und bis zur festen Variantenzahl je Familie aufgefüllt (AF3_a 105, AF4_a 115, AO4_a 129, …); `variantId` = laufende Nummer als String. Pro Block wird Familie + Variante gewählt, die (a) die verfügbare NIA mit Wohnungsgrößen in den vorgegebenen Bereichen füllt und (b) den laufenden Mix an `targetUnitDistribution` annähert. Punkthäuser: 18 m → `AO4_a` 19×18, 17 m → 18×17, 16 m → Doppelhaus 25×16 aus 2 × `AO2_a` à 12,5 m.
9. **Grundriss je Block** (`floorplan.ts`) – Block in Streifen zerlegt (Eckbaustein = 2 Streifen), Außenwand `outerWallThickness` an Längsseiten und Giebeln, halbe `coreSeparatingWallThickness` an Blockfugen. Treppenhauskern (4,4 m + Schachtwände, Tiefe `landingDepth` + 2,6 m) mittig bzw. im Eckquadrat. Die Restfläche wird entlang des Blocks nach den Nominalgrößen der Variante in Wohnungen geschnitten (Trennwände `unitSeparatingWallThickness`), EG = eine Gewerbeeinheit (`floorFunctionIds[0] = "commercial"`). Meshes: `block-volume`, ein `staircase` je Block (volle Höhe), je Geschoss `GFA`/`GIA`/`NIA` und je Einheit `apartment`/`commercial`. Ergebnis: NIA/GFA ≈ 0,78–0,80, GIA/GFA ≈ 0,89–0,91, Wohnungen 1-bed 45–55, 2-bed 69–84, 3-bed 85–99 m².
10. **Parken** – Stellplätze = Wohnungen × `targetParkingRatio`, Fläche = Stellplätze × `parkingSizeUnderGround` (30 m²). Typ: `elevated-courtyard-parking` wenn `underCourtyardParking` gewählt und Zone ≥ 20 000 m² oder rotiert (bzw. keine Tiefgarage gewählt), sonst `underground-parking` (`undergroundParking` oder `parkingGarage`); Ratio 0 oder nur `groundParking` → kein Objekt. Geometrie: Rechteck um den Zonenschwerpunkt (Hochhof: frei von Gebäuden), passt die Fläche nicht, steigt `numberOfStoreys`.
11. **Bäume** – Anzahl = ⌊(Zonenfläche − Footprint) / 600 m²⌋, Platzierung per seed-Zufall mit ≥ 3 m Abstand zu Gebäuden, ≥ 2 m zum Rand, ≥ 7 m untereinander.
12. **Site Division** – `subdividePolygon` (auch von `createStreetNetwork` genutzt) legt ein Raster entlang der längsten Zonenkante: Blockanzahl je Richtung = round((L + Straße)/(Mittel(bot,top) + Straße)), korrigiert auf Blockseiten in [bot, top]; Zellen werden an die Zone geschnitten. Jede Teilzone wird einzeln generiert (FAR auf die Nettofläche hochskaliert, eigene Parkierung und Bäume).
13. **Regenerate** – `floors`/`height`/`roof`/`detailing`/…: Blöcke, Typologien und Varianten bleiben, Grundrisse/Meshes werden neu berechnet; `unit_mix`: Familie + Variante je Block neu nach neuer Verteilung; `width`/`alignment`/`reference_line`/`orientation` oder `editedFootprint`: Mittellinie (bei `left`/`right` um ±w/2 versetzt) wird neu segmentiert. `generateOnBlock` plant mit der vom Nutzer gewählten Typologie/Variante neu.
14. **Statistik** (`statistics.ts`) – Formeln: GFA/GIA/Footprint/Fassade = Σ `block-volume`, NIA = Σ `NIA`-Meshes, Wohnungen = Anzahl `apartment`, Treppenhäuser = Anzahl `staircase`, FAR = GFA/Grundstück, SCR = Footprint/Grundstück, GIA/GFA, NIA/GFA, Ø Wohnungsgröße = Wohnungs-NIA/Wohnungen (ohne Gewerbe), Einheiten/Treppenhaus, Stellplätze = Fläche/areaPerParkingSpot × Geschosse (ohne Rundung), Parkierung je Typ. Grundstück = `siteArea`-Parameter, sonst Σ Site-Boundaries (Gebäude außerhalb werden dann ignoriert); ohne Grundstück keine FAR/SCR. Basic-/Volume-Gebäude nach Client-Formeln; detaillierte Gebäude ohne `meshDatas` (beim Speichern entfernt) werden neu geplant.

## Testfälle

`test/fixtures.test.ts` prüft den Generator an festen Zonen (Fälle A1 … K1, z. B. A1 60×40 m FAR 3, C5 300×200 m, D5 geschlossener Ring, H1 Tiefe 10 m, J1–J3 Parkvarianten) mit Toleranzen statt exakter Gleichheit. `test/parking.test.ts` vergleicht das Oberflächen-Parklayout mit festen Referenzwerten.

## Bekannte Grenzen

- **Grundrisse sind parametrisch**; `variantId`s sind fortlaufende Nummern. Thumbnails sind kleine SVGs (Base64).
- **Kandidatensuche**: Topologie-Enumeration; seitenweise geteilte Riegel (2 Riegel je Seite) werden nicht erzeugt.
- **Weiche Geschoss-Obergrenze**: die 5-%-Schwelle, ab der max überschritten wird, ist geschätzt. Im zweiten Durchlauf gibt es eine kleine Strafe je Geschoss über max, daher wird das Ziel mit möglichst wenig Überschreitung erreicht.
- **Site Division** erzeugt ein reines Raster.
- `Generic_straight` hat kein Wohnungslayout (nur Kern + NIA-Fläche) → 0 Wohnungen und damit kein Parkobjekt; NIA/GFA dort ≈ 0,63.
- Die Parktyp-Regel „rotiert ⇒ Hochhof“ ist heuristisch; `maxParkingRatio` wird nicht angewendet.
- Kein Geländemodell (`transformation.position.z = 0`).
- Eckbausteine nur bei Ecken von 80–100°; andere Winkel werden als getrennte Riegel behandelt.
- Einheiten der Statistik: `M2` für Flächen, `COUNT` für Zähler, `RATIO` für Verhältnisse.

## Module

| Datei | Inhalt |
|---|---|
| `src/types.ts` | öffentliche Typen (`@plotra/engine/types`) |
| `src/defaults.ts` | Default-Eingaben und Planungskonstanten |
| `src/geometry.ts` | Vektoren, Fläche, Punkt-in-Polygon, Inset/Offset, Rotation, Clipping, Abstände |
| `src/layout.ts` | Topologie-Enumeration, Punkthaus-Layouts, Validierung, Geschossverteilung, Bewertung |
| `src/segmentation.ts` | Zerlegung der Mittellinien in Blöcke/Eckbausteine |
| `src/typologies.ts` | Familienkatalog, Varianten, Auswahl, `getBlockPlanTypologies`, Thumbnails |
| `src/floorplan.ts` | Grundriss + Meshes je Block |
| `src/building.ts` | Zusammenbau von `Building`-Objekten |
| `src/generate.ts` | Compute-Funktionen, Parken, Bäume, Site Division / Straßennetz, Höhenstaffelung |
| `src/parking.ts` | Oberflächen-Parklayout (Markierungen, Stellplätze) |
| `src/garage.ts` | Parken nach Bedarf: Oberflächenstellplätze und Tiefgarage mit Rampe und Kernen |
| `src/abstand.ts`, `src/abstandScenario.ts` | Abstandsflächen (MBO/SächsBO § 6) je Gebäude und Szenario |
| `src/tower.ts` | Abschnitt → freistehendes Punkthaus |
| `src/mix.ts` | Wohnungsmix-Übereinstimmung und -Optimierung |
| `src/statistics.ts` | Kennzahlen |
| `test/` | Generator-Testfälle (`fixtures.test.ts`), Module, Parken, Tiefgarage, Abstandsflächen, Mix, Punkthaus |
