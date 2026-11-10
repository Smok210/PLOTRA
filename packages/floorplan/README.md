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

## Laufzeiten (10.11.2026, MacBook Air, unter Last durch andere Programme)

| Fall | 1 Prozess | 2 Prozesse | 3 Prozesse | erste Varianten |
|---|---|---|---|---|
| G1 Riegel 25 × 13 SN | 40,9 s | 31,1 s | 26,4 s | 12–16 s |
| G5 Punkthaus 22 × 22 BY | 22,7 s | 16,0 s | 15,0 s | ≈ 13 s |

Ohne Fremdlast liegen die Werte laut älteren Messungen bei etwa einem Drittel. Unter starker Last greift die
Sicherheitsbremse (Job > 15 s bei `effort: normal`) – die Messung auf dem Server folgt mit dem Staging (Tag 6).
