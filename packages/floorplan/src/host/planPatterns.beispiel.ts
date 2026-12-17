/**
 * Testfall des Nutzers (17.12.2026, Dok. 131 §3a): 3-Zi-Wohnung im Zweispänner, Eingang von Westen am Treppenhaus, Nachtzeile
 * an der Nordfassade, Wohnküche nach Süden; die Nachbarwohnung greift von Südwesten als Kerbe hinein (L-Feld 9,875 × 12,75 m).
 * Maße aus den beiden Bildern des Nutzers an den Wandachsen gemessen (wie der Generator rechnet), auf das 125-mm-Raster gerundet (Musterrahmen: Tagseite S bei y = 0, mm).
 *
 * Vorher (Generator): Bad und HWR am Eingang, Zimmer 10,9 m², Diele bis zur Schlafzimmertür verlängert, schneidet in die
 * Wohnküche (Kerbe oben links). Nachher (Nutzer): Bad eingerückt mit Aufweitung der Diele davor (Garderobe), Zimmer 14,3 m²,
 * Abstellraum mit Waschmaschine am Flurende, Wohnküche ein Rechteck, Badtür schmal (Zwang aus Platzmangel).
 */
import type { DoorIntent, RoomType } from '@/model';
import type { Spec } from '@/gen/unit/library/derivability';
import type { PlanSketch } from './planPatterns';

const r = (x0: number, y0: number, x1: number, y1: number) => ({ x0: x0 * 1000, y0: y0 * 1000, x1: x1 * 1000, y1: y1 * 1000 });
const W = 9.875;
const D = 12.75;
/** Kerbe der Nachbarwohnung (SW) */
const NOTCH = r(0, 0, 5.875, 6.875);

const TAGS: { tag: string; type: RoomType }[] = [
  { tag: 'd', type: 'DIELE' }, { tag: 'k+e+w', type: 'WOHNKUECHE' }, { tag: 's', type: 'SCHLAFEN' }, { tag: 'z1', type: 'ZIMMER' },
  { tag: 'b', type: 'BAD' }, { tag: 'a', type: 'ABSTELL' }, { tag: 'f', type: 'FREISITZ' },
];
const INTENTS: DoorIntent[] = [
  { a: 'd', b: 'EXT', kind: 'entrance' },
  { a: 'd', b: 'k+e+w', kind: 'door' },
  { a: 'd', b: 's', kind: 'door' },
  { a: 'd', b: 'z1', kind: 'door' },
  { a: 'd', b: 'b', kind: 'door' },
  { a: 'd', b: 'a', kind: 'door' },
  { a: 'k+e+w', b: 'f', kind: 'door' },
  { a: 'b', b: 'SHAFT', kind: 'adjShaft' },
];

const base = { unitType: '3Zi' as const, W: W * 1000, D: D * 1000, intents: INTENTS, extraTags: [{ tag: 'f', type: 'FREISITZ' as RoomType }], voids: [NOTCH], entry: { side: 'W' as const, lo: 6875, hi: 8375, at: 0 }, slotKind: 'L' as const, typology: 'Zweispaenner' as const };

export const BEISPIEL_VORHER: PlanSketch = {
  ...base,
  rooms: [
    { tag: 'b', type: 'BAD', rects: [r(0, 8.375, 1.75, 12.75)] },
    { tag: 'a', type: 'ABSTELL', rects: [r(1.75, 8.375, 3.25, 12.75)] },
    { tag: 'z1', type: 'ZIMMER', rects: [r(3.25, 8.375, 6.0, 12.75)] },
    { tag: 's', type: 'SCHLAFEN', rects: [r(6.0, 8.375, 9.875, 12.75)] },
    { tag: 'd', type: 'DIELE', rects: [r(0, 6.875, 7.0, 8.375)] },
    { tag: 'k+e+w', type: 'WOHNKUECHE', rects: [r(5.875, 0, 9.875, 6.875), r(7.0, 6.875, 9.875, 8.375)] },
  ],
};

export const BEISPIEL_NACHHER: PlanSketch = {
  ...base,
  rooms: [
    { tag: 'b', type: 'BAD', rects: [r(0, 9.0, 1.875, 12.75)] },
    { tag: 'z1', type: 'ZIMMER', rects: [r(1.875, 8.375, 5.375, 12.75)] },
    { tag: 's', type: 'SCHLAFEN', rects: [r(5.375, 8.375, 9.875, 12.75)] },
    { tag: 'd', type: 'DIELE', rects: [r(0, 6.875, 8.0, 8.375), r(0, 8.375, 1.875, 9.0)] },
    { tag: 'a', type: 'ABSTELL', rects: [r(8.0, 6.875, 9.875, 8.375)] },
    { tag: 'k+e+w', type: 'WOHNKUECHE', rects: [r(5.875, 0, 9.875, 6.875)] },
  ],
};

export const BEISPIEL_TAGS = TAGS;

/** Türen (Rohbau): vorher alle Standard, nachher Badtür schmal (Nutzer: Zwang aus Platzmangel) */
export const BEISPIEL_TUEREN_VORHER = [{ a: 'd', b: 'b', widthMm: 885 }, { a: 'd', b: 'a', widthMm: 885 }, { a: 'd', b: 'z1', widthMm: 885 }, { a: 'd', b: 's', widthMm: 885 }, { a: 'd', b: 'k+e+w', widthMm: 885 }];
export const BEISPIEL_TUEREN_NACHHER = [
  // Badtür schmal in der Nische (Zwang aus Platzmangel), Zimmer- und Schlafzimmertür am linken Raumende, Wohnküchentür am Flurende
  { a: 'd', b: 'b', widthMm: 760, at: { x: 1000, y: 9000 } },
  { a: 'd', b: 'a', widthMm: 885, at: { x: 8000, y: 7625 } },
  { a: 'd', b: 'z1', widthMm: 885, at: { x: 2500, y: 8375 } },
  { a: 'd', b: 's', widthMm: 885, at: { x: 6000, y: 8375 } },
  { a: 'd', b: 'k+e+w', widthMm: 885, at: { x: 7500, y: 6875 } },
];

/** Nachher mit Türen und Möbeln (Ebenen 4 und 5): Esstisch in der Ecke am Flurende, Waschmaschine im Abstellraum, Garderobe am Eingang */
export const BEISPIEL_NACHHER_VOLL: PlanSketch = {
  ...BEISPIEL_NACHHER,
  doors: BEISPIEL_TUEREN_NACHHER,
  furniture: [
    { kind: 'dining', tag: 'k+e+w', rect: { x0: 7600, y0: 4600, x1: 9600, y1: 6600 } },
    { kind: 'washingMachine', tag: 'a', rect: { x0: 9150, y0: 7000, x1: 9750, y1: 7600 } },
    { kind: 'garderobe', tag: 'd', rect: { x0: 100, y0: 8400, x1: 1800, y1: 8900 } },
  ],
};

/** Feld des Beispiels für den Prüfstand (Eingang W am Treppenhaus, Schacht im Kern westlich am Bad – außerhalb der Wohnung wie im Bild –, Nachbar O und in der Kerbe) */
export function beispielSpec(dW = 0, dD = 0): Spec {
  const w = W * 1000 + dW;
  const d = D * 1000 + dD;
  const nTop = NOTCH.y1;
  return {
    W: w,
    D: d,
    nightSide: 'N',
    voids: [{ ...NOTCH }],
    facades: [{ side: 'S', lo: NOTCH.x1, hi: w }, { side: 'N' }],
    entry: { side: 'W', lo: nTop, hi: nTop + 1500 },
    party: [{ side: 'E', lo: 0, hi: d }],
    core: [{ side: 'W', lo: nTop + 1500, hi: d }],
    shafts: [{ x0: -250, y0: d - 1500, x1: 0, y1: d - 250 }],
  };
}
