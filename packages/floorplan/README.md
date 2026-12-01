# @plotra/floorplan – Grundrissgenerator (nur Server)

Erzeugt aus einem Geschossumriss Varianten eines Regelgeschosses mit Wohnungen, Räumen, Wänden, Türen, Fenstern,
Möblierungsproben, Prüfbericht (SächsBO/BayBO, Förderung, Entwurf) und Kennzahlen. Deterministisch: gleiche
Eingabe → gleiche `resultHash`-Werte.

**Das Paket darf nie in ein Browser-Bundle gelangen** (Schutz des Verfahrens). `apps/web` importiert es nicht.

## Nutzung (apps/api)

```ts
import { createServerGenerator, generate, attributionText } from '@plotra/floorplan';

const gen = createServerGenerator();          // Rechenprozesse: Kerne − 1 (max. 8)
const h = gen.generate(input);                // GenInput (Umriss in mm, Land, Mix, Optionen …)
h.onProgress((p) => { /* p.partial: beste Auswahl bisher, ≈ 4 Hz */ });
const result = await h.result;                // GenResult
gen.dispose();

generate(input);                              // ein Thread, synchron (Tests, kleine Läufe)
```

Öffentlicher Betrieb: Referenzmodus und Strategie-Katalog werden vom Host immer abgeschaltet (`publicInput`).
Nur interne Tests dürfen `internal: true` setzen.

Ergebnisse mit `stats.safetyBrakeHit === true` sind zeitabhängig abgebrochen (alle Varianten `flags.aborted`) und
nicht deterministisch – nicht cachen.

## Skripte

| Befehl | Zweck |
|---|---|
| `npm run build` | `dist/index.js` + `dist/worker.js` (esbuild, ohne Source-Maps; Abbruch bei internen Daten) |
| `npm test` | alle Tests (≈ 1 600; dauert ≈ 15–25 min) |
| `npm run test:golden` / `golden:update` | Golden-Fälle G1–G6 × SN/BY prüfen bzw. bewusst neu schreiben |
| `npm run lint` | Schichtprüfung (Importe nur nach unten, kein `Math.random`, Uhrzeit nur in worker/host) |
| `npm run smoke` | reines Node gegen `dist/` und die Golden-Hashes |
| `node scripts/smoke-pool.mjs` | Rechenprozesse 1/2/3 gegen die Golden-Hashes, Laufzeiten |

Recherche-Daten (Quelle von `src/data`) liegen außerhalb des Repos: `PLOTRA_RESEARCH_DIR=/pfad/research`.

Landesrecht: Profile `SN`, `BY` und `MBO` (Musterbauordnung, Rückfall für Länder ohne eigenes Profil) in
`src/data/state-profiles.json`; ein weiteres Land anlegen: [docs/landesprofil-anlegen.md](docs/landesprofil-anlegen.md).

## Laufzeiten (10.11.2026, MacBook Air, unter Last durch andere Programme)

| Fall | 1 Prozess | 2 Prozesse | 3 Prozesse | erste Varianten |
|---|---|---|---|---|
| G1 Riegel 25 × 13 SN | 40,9 s | 31,1 s | 26,4 s | 12–16 s |
| G5 Punkthaus 22 × 22 BY | 22,7 s | 16,0 s | 15,0 s | ≈ 13 s |

Ohne Fremdlast liegen die Werte laut älteren Messungen bei etwa einem Drittel. Unter starker Last greift die
Sicherheitsbremse (Job > 15 s bei `effort: normal`) – die Messung auf dem Server folgt mit dem Staging (Tag 6).

## Anbindung an die Baukörper-Engine (`src/host/adapter.ts`, `src/host/dto.ts`)

- `blocksOfBuilding(building)` → `BlockGeometry[]` (Mittellinie, Tiefe, Geschosse; Blockenden an Nachbarblöcken
  werden als Trennwand ohne Fenster markiert).
- `blockToGenInput(block, { state, mix, … })` → `GenInput` + `BlockFrame`. Unterstützt rechtwinklige Knicke
  (Riegel, Winkel, U); schiefe Knicke → `ok: false` (Block behält die Aufteilung der Engine).
- `resultToDTO(result, frame, …)` → `FloorPlanDTO` in gebäudelokalen Metern (wie `meshDatas`). Enthält Geometrie,
  Raumtypen, Flächen, Kennzahlen und Befunde, aber keinen Trace, keine Score-Terme/Gewichte und keine internen IDs.

### Ecken

- **Rechtwinklige Winkel** werden als L-Umriss gerechnet. Findet der Generator keine Variante (bekannte Lücke der
  Zonen-Suche bei Eckwohnungen, z. B. Arme 22 + 22 m bei 12,5 m Tiefe), teilt der API-Dienst den Winkel automatisch
  in zwei gerade Arme (`splitCorners: 'all'`); das Eckquadrat bleibt frei.
- **Schiefe Ecken** (Richtungsänderung 30°–150°, nicht rechtwinklig) werden immer in gerade Teilstücke geteilt, die
  sich an der inneren Ecke berühren (`splitObliqueCorners`); der Keil an der Außenecke bleibt frei. Teilstücke unter
  6 m entfallen. Die rechtwinklige Annäherung im Generator selbst scheitert an der Gelenk-Zuordnung (Regel A-10).
- Ergebnisse der Teilstücke werden zu einer Variante je Rang zusammengeführt (`combinePlans`); die Oberfläche zeigt
  „Ecke geteilt“.

Diagnose: `DIAG=1 [DIAG_ONLY=…] npx vitest run test/smoke/diag-winkel.test.ts`.

### Umweltfaktoren (Regelwerk UMW-*, `src/rules/environment.ts`)

- Regeln mit Id, Begründung, Quelle (DIN 4109-1/-2, DIN 5034-1, TA Lärm …) und Wirkungsort: Lärm UMW-L1–L5, Besonnung
  UMW-B1–B4, Wind UMW-W1. Im Regelkatalog (`catalog.ts`) mit Prüfung im Bericht: UMW-L1 (Schlafraum am Lärm trotz
  ruhiger Fassade der Wohnung, Score-Abzug Gruppe Licht), UMW-L3 (Freisitz), UMW-L5 (R′w,ges je Fassade mit Pegel),
  UMW-B3 (reine Nordwohnung ab 3 Zi); die übrigen wirken als Ableitungskosten.
- Lärmdaten: ohne Angabe gelten die Fassaden-Tags (Blockrand: außen `street`+`noisy`, Hof `court`+`quiet`). Mit
  `BlockGeometry.sideNoise` (`{ right, left, start, end }`, je `{ levelDbA | lpb | class, source_de }`) setzt der
  Host `GenInput.environment.facadeNoise`; die Stufe (ruhig/mäßig/laut/sehr laut nach Lärmpegelbereich) bestimmt die
  Kosten der Schlafräume, die Tags und den Freisitz. `ProjectSettings.windFromDeg` → `environment.windFromDeg` (UMW-W1).
  Lärmkarten-Werte kommen mit dem Gebäude: `detailing.blocks[i].sideNoise` (gleiche Form) übernimmt
  `blocksOfBuilding` nach Prüfung der Felder; die API reicht `windFromDeg` und `streetNoise` aus `POST /api/compute/floor-plans` durch.
- UMW-L2: eine mäßige, laute oder sehr laute Seite gegenüber einer ruhigen wird Tagseite (lauteste zuerst); UMW-L4:
  mäßig zählt für die Kernseite wie laut. Bad abseits des Schachts zugunsten ruhiger Schlafräume (dropFlagged) nur in
  Schachtreichweite, nie mit eigenem Schacht.
- Leicht schiefe Ecken behalten die Lärmseite; ohne Grundriss rechnen Server und Eck-Matrix die Ecke mit
  `skewNoise: false` ohne Lärmangaben (Rückfall, `blockToGenInputs(…).quietRetry`).
- UMW-L1 wirkt in der Zonen-Suche doppelt, wenn die Wohnung eine ruhige Fassade hat, in der Musterableitung einfach
  (die Handmuster legen Tag- und Nachtseite fest; doppelt verschlechterte sich Leipziger 1, B1 ohne Lärmgewinn).
  Liegen an der ruhigen Fassade nur Neben- oder Nassräume, meldet der Bericht einen Hinweis (info) ohne Score-Abzug.
- Projekteinstellung Straßenlärm: `ProjectSettings.streetNoise` (Stufe ruhig/mäßig/laut/sehr laut) gilt für Längsseiten
  mit Tag `street` ohne eigene `sideNoise`-Angabe. Die App (Karte „Detaillierte Grundrisse“) sendet `streetNoise` und
  `windFromDeg` an `POST /api/compute/floor-plans`, nur wenn gesetzt (ohne Angabe bleibt der Cache-Schlüssel gleich).
- UMW-L1/UMW-L3 werten im Bericht ab Stufe mäßig (dieselbe Schwelle wie die Tagseite nach UMW-L2). Der Generator nutzt
  dieselbe Schwelle: hat die Wohnung eine ruhige Fassade, zählt „mäßig“ in Zonen-Suche und Musterableitung wie „laut“
  (`noiseStrength`); die Abstufung mäßig < laut < sehr laut wirkt nur ohne ruhige Fassade. Leipziger 1 mit
  `streetNoise = moderate` liefert damit denselben Grundriss wie die Standardeinstellung (0 UMW-L1-Abweichungen,
  SCHLAFEN 15/22 und ZIMMER 4/16 zum Hof; vorher B2 mit 2 Abweichungen, 14/22 und 3/16).
- App: Ein Ergebnis gilt als veraltet, sobald sich Baukörper, Lärmkarten-Werte am Gebäude (`sideNoise`), Bundesland,
  Straßenlärm oder Windrichtung ändern (`planSignature`).

Grenzen (begründet offen, Prüfung 15.11.2026):
- Lärmkarten-Werte je Fassade (`sideNoise`) erfasst die App nicht selbst. Host und API nehmen sie am Gebäude an und die
  App rechnet sie in die Signatur ein. Eine Eingabe je Fassade braucht eine Fassadenwahl in der Karte und den Import
  einer Lärmkarte (Pegel/LPB je Kante). Ein Auswahlfeld je Block und Seite (rechts/links/Anfang/Ende der Mittellinie)
  wäre für Nutzer nicht zuordenbar. Bis dahin gilt die Projekteinstellung Straßenlärm.
- Wirkung in Leipziger 1: 7 von 22 SCHLAFEN und 12 von 16 ZIMMER liegen zur Straße, auch mit „sehr laut“. Sie liegen in
  Wohnungen hinter dem Podest der Mittelblöcke und in 3-/4-Zi-Wohnungen, deren Hofseite Schacht, Bad und Diele aufnimmt.
  Dort meldet der Bericht nur einen Hinweis (UMW-L1 info, an der ruhigen Fassade liegen nur Neben-/Nassräume). Auch mit
  20-facher Lärmgewichtung findet die Zonen-Suche dort keinen Grundriss mit beiden Schlafräumen am Hof. Spiegelungen
  sind schon abgedeckt: Handmuster in beiden Spiegellagen, Zonen-Suche in allen 8 Lagen. Eine Drehung der Muster würde
  die Tagseite S (C-S9) verletzen. Mehr Schlafräume zum Hof bräuchte eine andere Lage von Schacht und Erschließung,
  also eine Änderung im Geschossgerüst. Das gehört nicht in das Regelwerk.
- Schiefe Ecken: In 13 von 68 schiefen Abschnitten der Eck-Matrix findet der Generator mit Lärmseite keinen Grundriss.
  Ursache ist meist das 4-Zi-Feld 9,15 × 12,15 m, in a-O-96 der Baukörper. Dann rechnen Server und Matrix die Ecke ohne
  Lärmangaben (`quietRetry`), damit kein Block ohne Grundriss bleibt. Für diese Ecken gilt die Lärmregel nicht. Der
  zweite Lauf ist nur nötig, wenn der erste nichts liefert. Die Matrix nennt je Abschnitt den Grund.
- Kleine Abstellnischen (≈ 1,2 m² in Leipziger 1, B0 2 Zi und Süd-Eckblock) und Dielen mit 15,1 bis 15,2 m² stammen aus
  dem Muster STREIFEN_TIEF und der Wandfeinabstimmung (polish, tree.ts). Die Wandfeinabstimmung verschiebt Wände
  unabhängig vom Mindestmaß des Musters. In B0 schneidet zusätzlich das Zurückdrehen der schiefen Ecke die Nische (roh
  1,37 m² → 1,11 m²). Sechs Fassungen in tiefeFelder.ts haben B0 nur behoben, wenn B1 das Muster verlor oder die
  4-Zi-Diele auf 16,9 m² wuchs. Das ist kein Umweltthema. Es gehört zum Paket Grundrissqualität (Mindestmaße in polish).

## Leistung (10.11.2026)

- Ergebnis-Hash nur noch für die ausgewählten Varianten statt für jeden Kandidaten (vorher ≈ 7 % der Rechenzeit),
  Hashes bit-gleich (Golden-Tests). G1 SN: 39,6 s → 36,6 s (ein Thread), 26,4 s → 24,0 s (3 Prozesse), unter Fremdlast.
- Profil (G1, ein Thread): 74 % Wohnungsableitung, davon 39 % Zonen-Suche (`zoneDerive`/`search2`) und 27 %
  Muster-Expansion (`runPattern`/`expand`). Weitere Gewinne nur über Änderungen an diesen Suchen (Ergebnis ändert sich,
  braucht Golden-Update und Realismus-Vergleich) – nicht ohne Abstimmung.
- Aufwandsstufen (`node scripts/compare-effort.mjs`): `fast` ist 2–2,5× schneller, aber deutlich schlechter
  (G1: S 0,67 statt 0,74, alle Wohnungen aus dem Rückfall; G4: 2 statt 10 Varianten). Standard bleibt `normal`.

| Fall | fast | normal | S beste fast / normal |
|---|---|---|---|
| G1 Riegel SN | 15,2 s, 6 Var. | 36,4 s, 15 Var. | 0,668 / 0,737 |
| G4 Winkel SN | 18,8 s, 2 Var. | 36,3 s, 10 Var. | 0,569 / 0,629 |
| G5 Punkthaus BY | 7,1 s, 5 Var. | 13,8 s, 4 Var. | 0,716 / 0,716 |
