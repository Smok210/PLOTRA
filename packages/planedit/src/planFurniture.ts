// Möbelkatalog des Grundriss-Editors (Dok. 52 §4.4 Nr. 4): die Standardarten der Möblierung des Generators
// (packages/floorplan/src/export/furnish.ts) plus Kochinsel und Sessel. Stellflächen (Betten, Schränke, Esstische, Sanitärobjekte) aus
// derselben Quelle wie der Generator: STELLMASSE in @plotra/engine/clearances (Dok. 58 §1). Neue und getauschte
// Möbel haben keine Linien in `drawing`; sie werden aus einfachen Symbolen gezeichnet: Rechteck plus typische Innenlinien im
// Rahmen des Objekts (wie PmSymbol: Ursprung = Mitte der Rückseite, x längs, y in die Tiefe, Meter).

import { fpWallPoint, type FpModel, type FpModelFurniture, type FpModelPt, type PtM } from './floorPlanDto.js';
import { furnitureBack, furnitureRect, placeFurniture, rectsOverlap } from './planEdit.js';
import { toLocal } from './planWall.js';
import { STELLMASSE, checkClearances } from '@plotra/engine/clearances';

export type FurnitureFamily = 'bed' | 'wardrobe' | 'storage' | 'desk' | 'dining' | 'sofa' | 'armchair' | 'coffee' | 'kitchen' | 'island' | 'bar' | 'wc' | 'basin' | 'shower' | 'tub' | 'washer' | 'parking' | 'meeting' | 'office';
export interface CatalogEntry {
  key: string;
  type: string;
  /** Länge längs der Wand und Tiefe in den Raum (m); Esstische samt Stühlen */
  w: number;
  d: number;
  family: FurnitureFamily;
  /** Übersetzungsschlüssel und Werte dazu */
  name: string;
  values?: Record<string, number>;
}

const e = (key: string, type: string, w: number, d: number, family: FurnitureFamily, name: string, values?: Record<string, number>): CatalogEntry => ({ key, type, w, d, family, name, ...(values ? { values } : {}) });
/** Stuhl und Abstand zum Tisch wie der Generator (STELLMASSE.esstisch) */
const CHAIR_M = STELLMASSE.esstisch.stuhl;
const CHAIR_GAP_M = STELLMASSE.esstisch.stuhlAbstand;
const TABLE_DEPTH_M = STELLMASSE.esstisch.tiefe;
const BED_L = STELLMASSE.bett.laenge;
const TABLE_L = STELLMASSE.esstisch.laenge;
/** Sitzgruppe: Sofa 0,85 m, 0,35 m Gang, Couchtisch 0,55 m, 0,20 m, zwei Sessel 0,75 m gegenüber */
const SITZGRUPPE_D = 2.7;
/** Bartresen: Platte 0,60 m, davor Barhocker (Ø 0,36 m) */
const BAR_TOP_M = 0.6;
/** Tiefe eines Essplatzes: Tisch 0,80 m plus Stühle auf beiden Längsseiten */
const DINING_D = TABLE_DEPTH_M + 2 * (CHAIR_M + CHAIR_GAP_M);

export const FURNITURE_CATALOG: readonly CatalogEntry[] = [
  e('bett-90', 'bett-einzel', 0.9, BED_L, 'bed', 'Single bed {w} cm', { w: 90 }),
  e('bett-100', 'bett-einzel', 1, BED_L, 'bed', 'Single bed {w} cm', { w: 100 }),
  e('bett-120', 'bett-einzel', 1.2, BED_L, 'bed', 'Single bed {w} cm', { w: 120 }),
  e('bett-140', 'bett-doppel', 1.4, BED_L, 'bed', 'Double bed {w} cm', { w: 140 }),
  e('bett-160', 'bett-doppel', 1.6, BED_L, 'bed', 'Double bed {w} cm', { w: 160 }),
  e('bett-180', 'bett-doppel', 1.8, BED_L, 'bed', 'Double bed {w} cm', { w: 180 }),
  e('schrank-80', 'kleiderschrank', 0.8, 0.6, 'wardrobe', 'Wardrobe {w} cm', { w: 80 }),
  e('schrank-100', 'kleiderschrank', 1, 0.6, 'wardrobe', 'Wardrobe {w} cm', { w: 100 }),
  e('schrank-110', 'kleiderschrank', 1.1, 0.6, 'wardrobe', 'Wardrobe {w} cm', { w: 110 }),
  e('schrank-120', 'kleiderschrank', 1.2, 0.6, 'wardrobe', 'Wardrobe {w} cm', { w: 120 }),
  e('schrank-160', 'kleiderschrank', 1.6, 0.6, 'wardrobe', 'Wardrobe {w} cm', { w: 160 }),
  e('schrank-200', 'kleiderschrank', 2, 0.6, 'wardrobe', 'Wardrobe {w} cm', { w: 200 }),
  e('schrank-220', 'kleiderschrank', 2.2, 0.6, 'wardrobe', 'Wardrobe {w} cm', { w: 220 }),
  e('schrank-240', 'kleiderschrank', 2.4, 0.6, 'wardrobe', 'Wardrobe {w} cm', { w: 240 }),
  e('sideboard-160', 'sideboard', 1.6, 0.45, 'storage', 'Sideboard {w} cm', { w: 160 }),
  e('kommode-100', 'kommode', 1, 0.5, 'storage', 'Chest of drawers {w} cm', { w: 100 }),
  e('regal-100', 'regal', 1, 0.35, 'storage', 'Shelf {w} cm', { w: 100 }),
  e('nachttisch', 'nachttisch', 0.45, 0.4, 'storage', 'Bedside table'),
  e('schreibtisch-100', 'schreibtisch', 1, 0.6, 'desk', 'Desk {w} cm', { w: 100 }),
  e('schreibtisch-120', 'schreibtisch', 1.2, 0.6, 'desk', 'Desk {w} cm', { w: 120 }),
  e('tisch-2', 'esstisch', TABLE_L[2], DINING_D, 'dining', 'Dining table for {n}', { n: 2 }),
  e('tisch-4', 'esstisch', TABLE_L[4], DINING_D, 'dining', 'Dining table for {n}', { n: 4 }),
  e('tisch-6', 'esstisch', TABLE_L[6], DINING_D, 'dining', 'Dining table for {n}', { n: 6 }),
  e('sofa-160', 'sofa', 1.6, 0.85, 'sofa', 'Sofa {w} cm', { w: 160 }),
  e('sofa-200', 'sofa', 2, 0.85, 'sofa', 'Sofa {w} cm', { w: 200 }),
  e('sofa-240', 'sofa', 2.4, 0.85, 'sofa', 'Sofa {w} cm', { w: 240 }),
  e('ecksofa-240', 'ecksofa', 2.4, 1.6, 'sofa', 'Corner sofa {w} cm', { w: 240 }),
  e('ecksofa-280', 'ecksofa', 2.8, 1.8, 'sofa', 'Corner sofa {w} cm', { w: 280 }),
  e('sitzgruppe', 'sitzgruppe', 2.2, SITZGRUPPE_D, 'sofa', 'Seating group with sofa, coffee table and armchairs'),
  e('sessel', 'sessel', 0.8, 0.8, 'armchair', 'Armchair'),
  e('couchtisch', 'couchtisch', 0.8, 0.6, 'coffee', 'Coffee table'),
  e('kueche-210', 'kuechenzeile', 2.1, 0.6, 'kitchen', 'Kitchen run {w} cm', { w: 210 }),
  e('kueche-270', 'kuechenzeile', 2.7, 0.6, 'kitchen', 'Kitchen run {w} cm', { w: 270 }),
  e('kueche-330', 'kuechenzeile', 3.3, 0.6, 'kitchen', 'Kitchen run {w} cm', { w: 330 }),
  e('kochinsel-180', 'kochinsel', 1.8, 0.9, 'island', 'Kitchen island {w} cm', { w: 180 }),
  e('kochinsel-240', 'kochinsel', 2.4, 0.9, 'island', 'Kitchen island {w} cm', { w: 240 }),
  e('bartresen-180', 'bartresen', 1.8, 1.1, 'bar', 'Bar counter with stools {w} cm', { w: 180 }),
  e('bartresen-240', 'bartresen', 2.4, 1.1, 'bar', 'Bar counter with stools {w} cm', { w: 240 }),
  e('wc', 'wc', 0.4, 0.6, 'wc', 'WC'),
  e('waschtisch', 'waschtisch', STELLMASSE.waschtisch[0], STELLMASSE.waschtisch[1], 'basin', 'Washbasin'),
  e('handwaschbecken', 'handwaschbecken', STELLMASSE.handwaschbecken[0], STELLMASSE.handwaschbecken[1], 'basin', 'Hand basin'),
  e('dusche-80', 'dusche', 0.8, 0.8, 'shower', 'Shower {w} × {d} cm', { w: 80, d: 80 }),
  e('dusche-90', 'dusche', 0.9, 0.9, 'shower', 'Shower {w} × {d} cm', { w: 90, d: 90 }),
  e('dusche-120', 'dusche', 1.2, 0.9, 'shower', 'Shower {w} × {d} cm', { w: 120, d: 90 }),
  e('badewanne', 'badewanne', 1.7, 0.75, 'tub', 'Bathtub'),
  e('waschmaschine', 'waschmaschine', 0.6, 0.6, 'washer', 'Washing machine'),
  // Büro (Dok. 121, Nutzer 15.12.2026: Möbel je Zonenart): Arbeitstisch 160/180 × 80 (DIN EN 527), Besprechungstische samt Stühlen,
  // Stehtisch, Kopierer, Fokusbox, Urinal, Regale
  e('buerotisch-160', 'schreibtisch', 1.6, 0.8, 'desk', 'Office desk {w} cm', { w: 160 }),
  e('buerotisch-180', 'schreibtisch', 1.8, 0.8, 'desk', 'Office desk {w} cm', { w: 180 }),
  e('konferenz-4', 'konferenztisch', 1.4, 2.3, 'meeting', 'Conference table for {n}', { n: 4 }),
  e('konferenz-6', 'konferenztisch', 2.0, 2.3, 'meeting', 'Conference table for {n}', { n: 6 }),
  e('konferenz-8', 'konferenztisch', 2.8, 2.3, 'meeting', 'Conference table for {n}', { n: 8 }),
  e('konferenz-10', 'konferenztisch', 3.6, 2.3, 'meeting', 'Conference table for {n}', { n: 10 }),
  e('stehtisch', 'stehtisch', 1.2, 0.8, 'meeting', 'Standing table'),
  // runde und ovale Besprechungstische samt Stühlen (Nutzer 17.12.2026: „Abwechslung – ovale oder runde Besprechungstische“)
  e('rundtisch-4', 'rundtisch', 2.2, 2.2, 'meeting', 'Round table for {n}', { n: 4 }),
  e('ovaltisch-6', 'ovaltisch', 2.6, 2.3, 'meeting', 'Oval table for {n}', { n: 6 }),
  e('ovaltisch-8', 'ovaltisch', 3.4, 2.3, 'meeting', 'Oval table for {n}', { n: 8 }),
  e('kopierer', 'kopierer', 1.2, 0.7, 'office', 'Copier'),
  e('fokusbox', 'fokusbox', 1.2, 1.2, 'office', 'Focus booth'),
  e('regal-200', 'regal', 2, 0.4, 'storage', 'Shelf {w} cm', { w: 200 }),
  e('urinal', 'urinal', 0.4, 0.35, 'wc', 'Urinal'),
  // Tiefgarage (UG bearbeitbar, basementModel.ts): Stellplatz 2,50 × 5,00 m, barrierefrei 3,50 × 5,00 m (GaStellV/DIN 18040-1)
  e('stellplatz', 'STELLPLATZ', 2.5, 5, 'parking', 'Parking space'),
  e('stellplatz-bf', 'STELLPLATZ', 3.5, 5, 'parking', 'Accessible parking space')
];
/** Wohnmöbel, die im Bürogeschoss nicht angeboten werden */
const HOME_ONLY: readonly FurnitureFamily[] = ['bed', 'wardrobe', 'dining', 'tub', 'shower', 'washer', 'island', 'bar'];
/** Katalog je Geschoss: in der Tiefgarage nur Stellplätze; im Bürogeschoss Büromöbel ohne Wohnmöbel; sonst Wohnmöbel ohne Büromöbel */
export const catalogFor = (basement: boolean, office = false): CatalogEntry[] =>
  FURNITURE_CATALOG.filter((x) => (x.family === 'parking') === basement && (basement || (office ? !HOME_ONLY.includes(x.family) : x.family !== 'meeting' && x.family !== 'office' && !x.key.startsWith('buerotisch') && x.key !== 'urinal')));

const FAMILY_OF_TYPE: Record<string, FurnitureFamily> = {
  'bett-einzel': 'bed', 'bett-doppel': 'bed', kleiderschrank: 'wardrobe', einbauschrank: 'wardrobe', schreibtisch: 'desk', esstisch: 'dining', sofa: 'sofa', sessel: 'armchair',
  ecksofa: 'sofa', sitzgruppe: 'sofa', sideboard: 'storage', kommode: 'storage', regal: 'storage', nachttisch: 'storage', bartresen: 'bar',
  couchtisch: 'coffee', konferenztisch: 'meeting', stehtisch: 'meeting', rundtisch: 'meeting', ovaltisch: 'meeting', kopierer: 'office', fokusbox: 'office', urinal: 'wc', 'wc-kabine': 'wc', vorwand: 'wc', kuechenzeile: 'kitchen', kochinsel: 'island', wc: 'wc', waschtisch: 'basin', handwaschbecken: 'basin', dusche: 'shower', badewanne: 'tub', waschmaschine: 'washer', STELLPLATZ: 'parking'
};
export const familyOf = (type: string): FurnitureFamily | null => FAMILY_OF_TYPE[type] ?? null;
/**
 * Tauschgruppen über die Familie hinaus (Nutzer 13.12.2026: „Duschen sollten zu Badewannen geändert werden können und umgekehrt …
 * Sofas auch zu Ecksofas“): Dusche ↔ Badewanne, Sofa ↔ Ecksofa ↔ Sitzgruppe (Familie sofa), Einzel- ↔ Doppelbett (Familie bed),
 * Schränke ↔ Sideboard/Kommode/Regal, Esstisch ↔ Bartresen.
 */
const SWAP_GROUP: Partial<Record<FurnitureFamily, string>> = { shower: 'wet', tub: 'wet', wardrobe: 'store', storage: 'store', dining: 'eat', bar: 'eat' };
const swapGroup = (fam: FurnitureFamily): string => SWAP_GROUP[fam] ?? fam;
/** Katalogeinträge, gegen die sich ein Möbel tauschen lässt (gleiche Tauschgruppe) */
export const swapOptions = (f: Pick<FpModelFurniture, 'type'>): CatalogEntry[] => { const fam = familyOf(f.type); if (!fam) return []; const g = swapGroup(fam); return FURNITURE_CATALOG.filter((x) => swapGroup(x.family) === g); };
/** passender Katalogeintrag eines Möbels (gleiche Art und Größe), sonst null */
export const entryOf = (f: Pick<FpModelFurniture, 'type' | 'w' | 'd'>): CatalogEntry | null => FURNITURE_CATALOG.find((x) => x.type === f.type && Math.abs(x.w - f.w) < 0.005 && Math.abs(x.d - f.d) < 0.005) ?? null;

// ---- Symbole ----
type Shape = { closed: boolean; p: FpModelPt[] };
const rect = (x0: number, y0: number, x1: number, y1: number): Shape => ({ closed: true, p: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]] });
const seg = (x0: number, y0: number, x1: number, y1: number): Shape => ({ closed: false, p: [[x0, y0], [x1, y1]] });
const circle = (cx: number, cy: number, r: number, n = 16): Shape => ({ closed: true, p: Array.from({ length: n }, (_, k) => [cx + r * Math.cos((2 * Math.PI * k) / n), cy + r * Math.sin((2 * Math.PI * k) / n)] as FpModelPt) });
const hob = (cx: number, cy: number): Shape[] => ([[-0.14, -0.125], [0.14, -0.125], [-0.14, 0.125], [0.14, 0.125]] as const).map(([dx, dy]) => circle(cx + dx, cy + dy, 0.085, 12));

/**
 * Stöße einer Küchenzeile an andere Zeilen (Nutzer 13.12.2026: „Küchen über Eck sollten keine Trennlinie besitzen“): offene Stirnseite
 * am Anfang (−x) bzw. Ende (+x) und Strecken der Vorderkante (x-Bereiche), an denen ein Schenkel anschließt – dort entfällt die Kontur.
 */
export interface ShapeJoins { start?: boolean; end?: boolean; front?: [number, number][] }
/** Umriss w × d ohne die offenen Kanten der Stöße (offene Linienzüge statt Rechteck) */
function outline(h: number, d: number, j: ShapeJoins): Shape[] {
  const out: Shape[] = [seg(-h, 0, h, 0)];
  if (!j.end) out.push(seg(h, 0, h, d));
  if (!j.start) out.push(seg(-h, d, -h, 0));
  // Vorderkante von +h nach −h, die Lücken ausgespart
  const gaps = (j.front ?? []).map(([a, b]) => [Math.max(-h, Math.min(a, b)), Math.min(h, Math.max(a, b))] as [number, number]).filter(([a, b]) => b - a > 1e-6).sort((x, y) => y[1] - x[1]);
  let x = h;
  for (const [a, b] of gaps) { if (b < x - 1e-6) out.push(seg(x, d, b, d)); x = Math.min(x, a); }
  if (x > -h + 1e-6) out.push(seg(x, d, -h, d));
  return out;
}

/** Sitzbreite eines Sofaplatzes (m): Zahl der Plätze = Sitzfläche / 0,60 m, gerundet, mindestens 1 */
export const SEAT_M = 0.6;
/** Teilung der Sitzfläche zwischen x0 und x1 in gleich breite Plätze: Trennlinien von der Lehne (y0) bis zur Vorderkante (y1) */
export const seatCount = (len: number): number => Math.max(1, Math.round(len / SEAT_M));
function seatLines(x0: number, x1: number, y0: number, y1: number): Shape[] {
  const n = seatCount(x1 - x0);
  return Array.from({ length: n - 1 }, (_, k) => { const x = x0 + ((x1 - x0) * (k + 1)) / n; return seg(x, y0, x, y1); });
}

/** Symbol eines Möbels nach Art und Maß (Länge w längs x um 0, Tiefe d längs y ab der Rückseite); `joins` nur für Küchenzeilen */
export function furnitureShapes(type: string, w: number, d: number, joins?: ShapeJoins): Shape[] {
  const h = w / 2;
  const out: Shape[] = [rect(-h, 0, h, d)];
  if (joins && (joins.start || joins.end || joins.front?.length)) out.splice(0, 1, ...outline(h, d, joins));
  switch (type) {
    case 'bett-einzel':
    case 'bett-doppel':
      out.push(seg(-h, 0.5, h, 0.5));
      if (w >= 1.4) out.push(seg(0, 0, 0, 0.5));
      break;
    case 'kleiderschrank':
    case 'einbauschrank':
      out.push(seg(-h, d - 0.05, h, d - 0.05));
      break;
    case 'esstisch': {
      // Essplatz samt Stühlen: Tisch in der Mitte, Stühle auf beiden Längsseiten; ein bloßer Tisch nur als Rechteck
      if (d < TABLE_DEPTH_M + 2 * CHAIR_M) break;
      out.length = 0;
      const y0 = (d - TABLE_DEPTH_M) / 2, y1 = y0 + TABLE_DEPTH_M;
      out.push(rect(-h, y0, h, y1));
      const n = Math.max(1, Math.round(w / 0.55));
      for (let k = 0; k < n; k++) {
        const x = -h + (w * (k + 0.5)) / n;
        out.push(rect(x - CHAIR_M / 2, y0 - CHAIR_GAP_M - CHAIR_M, x + CHAIR_M / 2, y0 - CHAIR_GAP_M), rect(x - CHAIR_M / 2, y1 + CHAIR_GAP_M, x + CHAIR_M / 2, y1 + CHAIR_GAP_M + CHAIR_M));
      }
      break;
    }
    case 'sofa':
      // Sitzplätze teilen sich mit der Länge (Nutzer 13.12.2026: „Sofas dürfen ziehbar sein, wenn die Teilung der Sitzplätze sich anpasst“)
      out.push({ closed: false, p: [[-h + 0.1, d], [-h + 0.1, 0.15], [h - 0.1, 0.15], [h - 0.1, d]] }, ...seatLines(-h + 0.1, h - 0.1, 0.15, d));
      break;
    case 'sessel':
      out.push({ closed: false, p: [[-h + 0.12, d], [-h + 0.12, 0.18], [h - 0.12, 0.18], [h - 0.12, d]] });
      break;
    case 'ecksofa': {
      // L-Form: Sitzbank an der Rückseite (0,90 m), Récamiere am Ende (+x) über die ganze Tiefe
      const b = Math.min(0.9, d), c = Math.min(0.9, w / 2);
      out.length = 0;
      out.push({ closed: true, p: [[-h, 0], [h, 0], [h, d], [h - c, d], [h - c, b], [-h, b]] });
      out.push({ closed: false, p: [[-h + 0.1, b], [-h + 0.1, 0.15], [h - 0.15, 0.15], [h - 0.15, d]] });
      // Plätze der Bank bis zur Récamiere, Récamiere ein Platz
      out.push(...seatLines(-h + 0.1, h - c, 0.15, b));
      break;
    }
    case 'sitzgruppe': {
      // Sofa an der Rückseite, Couchtisch davor, zwei Sessel gegenüber (Rücken zur Vorderkante)
      out.length = 0;
      const sd = 0.85, ty0 = sd + 0.35, ty1 = ty0 + 0.55, cw = 0.75, ay0 = d - cw, tw = Math.min(1.2, w - 0.6);
      out.push(rect(-h, 0, h, sd), { closed: false, p: [[-h + 0.1, sd], [-h + 0.1, 0.15], [h - 0.1, 0.15], [h - 0.1, sd]] }, ...seatLines(-h + 0.1, h - 0.1, 0.15, sd));
      out.push(rect(-tw / 2, ty0, tw / 2, ty1));
      for (const cx of [-Math.min(0.55, h - cw / 2), Math.min(0.55, h - cw / 2)]) {
        out.push(rect(cx - cw / 2, ay0, cx + cw / 2, d), { closed: false, p: [[cx - cw / 2 + 0.1, ay0], [cx - cw / 2 + 0.1, d - 0.15], [cx + cw / 2 - 0.1, d - 0.15], [cx + cw / 2 - 0.1, ay0]] });
      }
      break;
    }
    case 'bartresen': {
      // Tresen an der Rückseite, Barhocker davor
      out.length = 0;
      const top = Math.min(BAR_TOP_M, d);
      out.push(rect(-h, 0, h, top));
      const n = Math.max(1, Math.floor(w / 0.6));
      for (let k = 0; k < n; k++) out.push(circle(-h + (w * (k + 0.5)) / n, Math.min(d - 0.18, top + 0.3), 0.18, 14));
      break;
    }
    case 'sideboard':
    case 'kommode':
      out.push(seg(-h, d - 0.03, h, d - 0.03));
      if (w >= 0.8) out.push(seg(0, 0, 0, d - 0.03));
      break;
    case 'pflanzkasten': {
      // Pflanzkasten: Kasten mit Pflanzen (Kreise) in einer Reihe
      const n = Math.max(1, Math.round(w / 0.4)), r = Math.max(0.08, Math.min(0.16, d / 2 - 0.05));
      for (let k = 0; k < n; k++) out.push(circle(-h + (w * (k + 0.5)) / n, d / 2, r, 12));
      break;
    }
    case 'regal': {
      const n = Math.max(1, Math.round(w / 0.8));
      for (let k = 1; k < n; k++) out.push(seg(-h + (w * k) / n, 0, -h + (w * k) / n, d));
      break;
    }
    case 'kuechenzeile':
      if (w >= 0.8) out.push(rect(-h + 0.2, 0.1, -h + 0.6, 0.5));
      // Kochfeld ab 1,20 m (frei gezogene Längen, planFurnitureResize.ts): neben der Spüle, höchstens bis 0,30 m vor das Ende
      if (w >= 1.2 - 1e-9) out.push(...hob(-h + Math.min(Math.max(Math.min(w - 0.7, 1.2) + 0.29, 0.9), w - 0.3), 0.3));
      break;
    case 'kochinsel':
      out.push(...hob(0, d / 2), seg(-h, d / 2 - 0.3, -h + 0.05, d / 2 - 0.3));
      break;
    case 'wc':
      out.length = 0;
      out.push({ closed: true, p: [[-h, 0], [h, 0], [h, d - h], ...Array.from({ length: 11 }, (_, k) => { const a = (Math.PI * (k + 1)) / 12; return [h * Math.cos(a), d - h + h * Math.sin(a)] as FpModelPt; }), [-h, d - h]] }, circle(0, d - h, Math.min(0.14, h * 0.7)));
      break;
    case 'vorwand': {
      // Installationsvorwand (Schacht hinter WC und Waschtisch, 16.12.2026): Fläche mit Schraffur
      for (let x = -h + 0.15; x < h; x += 0.15) out.push(seg(x, 0, Math.max(-h, x - d), d));
      break;
    }
    case 'wc-kabine': {
      // WC-Kabine (ASR A4.1, Nutzer 16.12.2026): Trennwände links/rechts, Front mit Tür 0,70 m, Aufschlag nach außen; das Becken ist ein
      // eigenes Möbel „wc“
      out.length = 0;
      const dw = Math.min(0.7, w - 0.2), x0 = -dw / 2, x1 = dw / 2;
      out.push(seg(-h, 0, -h, d), seg(h, 0, h, d), seg(-h, d, x0, d), seg(x1, d, h, d));
      // Türblatt offen nach außen (Band rechts) und Viertelkreis
      out.push(seg(x1, d, x1, d + dw));
      out.push({ closed: false, p: Array.from({ length: 9 }, (_, k) => { const a = (Math.PI / 2) * (k / 8); return [x1 - dw * Math.cos(a), d + dw * Math.sin(a)] as FpModelPt; }) });
      break;
    }
    case 'waschtisch':
    case 'handwaschbecken':
      out.push(rect(-h + 0.03, 0.06, h - 0.03, d - 0.03), rect(-0.02, 0.03, 0.02, Math.min(0.2, d / 2)));
      break;
    case 'dusche':
      out.push(rect(-h + 0.055, 0.055, h - 0.055, d - 0.055), circle(0, d / 2, 0.04, 10));
      break;
    case 'badewanne': {
      const i = 0.075, c = 0.15;
      out.push({ closed: true, p: [[-h + i + c, i], [h - i - c, i], [h - i, i + c], [h - i, d - i - c], [h - i - c, d - i], [-h + i + c, d - i], [-h + i, d - i - c], [-h + i, i + c]] });
      break;
    }
    case 'waschmaschine':
      out.push(circle(0, d / 2, Math.min(w, d) * 0.36));
      break;
    // Büro (Dok. 121, Möblierung je Zonenart, Nutzer 15.12.2026)
    case 'urinal':
      out.length = 0;
      out.push({ closed: true, p: [[-h, 0], [h, 0], [h * 0.8, d * 0.75], ...Array.from({ length: 7 }, (_, k) => { const a = (Math.PI * (k + 1)) / 8; return [h * 0.8 * Math.cos(a), d * 0.75 + d * 0.25 * Math.sin(a)] as FpModelPt; }), [-h * 0.8, d * 0.75]] });
      break;
    case 'kopierer':
      // Gerät mit Bedienfeld vorn und Ablage an der Seite
      out.push(rect(-h + 0.05, d - 0.18, -h + 0.35, d - 0.05), seg(h - 0.25, 0, h - 0.25, d));
      break;
    case 'fokusbox': {
      // Telefonbox: Kabine mit Glastür vorn, Sitzbank hinten, kleiner Tisch
      out.push(rect(-h + 0.08, 0.08, h - 0.08, 0.5), seg(-h + 0.15, d, h - 0.15, d - 0.04));
      out.push(rect(-0.25, 0.6, 0.25, 0.9));
      break;
    }
    case 'stehtisch':
      out.length = 0;
      {
        // Hocker ringsum nur, wenn sie im Möbelmaß Platz haben (Tisch ≥ Ø 0,40 m); sonst nur die Tischplatte
        const R = Math.min(w, d) / 2, tr = R - 0.42;
        if (tr < 0.2) out.push(circle(0, d / 2, R, 20));
        else {
          out.push(circle(0, d / 2, tr, 20));
          for (let k = 0; k < 3; k++) { const a = (2 * Math.PI * k) / 3 + Math.PI / 2; out.push(circle(Math.cos(a) * (tr + 0.25), d / 2 + Math.sin(a) * (tr + 0.25), 0.17, 12)); }
        }
      }
      break;
    case 'rundtisch': {
      // runder Tisch mit Stühlen ringsum: Platte füllt das Maß abzüglich der Stuhlzone, ein Stuhl je 0,75 m Umfang (4 bei Ø 1,0–1,2 m)
      out.length = 0;
      const R = Math.min(w, d) / 2, tr = Math.max(0.3, R - CHAIR_M - CHAIR_GAP_M);
      out.push(circle(0, d / 2, tr, 24));
      const n = Math.max(3, Math.min(8, Math.round((2 * Math.PI * (tr + 0.25)) / 0.75)));
      for (let k = 0; k < n; k++) {
        const a = (2 * Math.PI * k) / n + Math.PI / 4, cx = Math.cos(a) * (tr + CHAIR_GAP_M + CHAIR_M / 2), cy = d / 2 + Math.sin(a) * (tr + CHAIR_GAP_M + CHAIR_M / 2);
        const c = CHAIR_M / 2, ca = Math.cos(a), sa = Math.sin(a);
        out.push({ closed: true, p: [[-c, -c], [c, -c], [c, c], [-c, c]].map(([x, y]) => [cx + x * ca - y * sa, cy + x * sa + y * ca] as FpModelPt) });
      }
      break;
    }
    case 'ovaltisch': {
      // ovale Platte (Stadionform) mit Stühlen an den Längsseiten und je einem an den Kopfenden
      out.length = 0;
      const y0 = (d - TABLE_DEPTH_M) / 2, y1 = y0 + TABLE_DEPTH_M, r = TABLE_DEPTH_M / 2, ym = (y0 + y1) / 2;
      const hx = h - CHAIR_M - CHAIR_GAP_M, sx = Math.max(0, hx - r);
      const arc = (cx: number, from: number): FpModelPt[] => Array.from({ length: 9 }, (_, k) => { const a = from + (Math.PI * k) / 8; return [cx + r * Math.cos(a), ym + r * Math.sin(a)] as FpModelPt; });
      out.push({ closed: true, p: [...arc(sx, -Math.PI / 2), ...arc(-sx, Math.PI / 2)] });
      const n = Math.max(1, Math.round((2 * sx + r) / 0.65));
      for (let k = 0; k < n; k++) {
        const x = -sx - r / 2 + ((2 * sx + r) * (k + 0.5)) / n;
        out.push(rect(x - CHAIR_M / 2, y0 - CHAIR_GAP_M - CHAIR_M, x + CHAIR_M / 2, y0 - CHAIR_GAP_M), rect(x - CHAIR_M / 2, y1 + CHAIR_GAP_M, x + CHAIR_M / 2, y1 + CHAIR_GAP_M + CHAIR_M));
      }
      out.push(rect(-h, ym - CHAIR_M / 2, -h + CHAIR_M, ym + CHAIR_M / 2), rect(h - CHAIR_M, ym - CHAIR_M / 2, h, ym + CHAIR_M / 2));
      break;
    }
    case 'konferenztisch': {
      // Besprechungstisch mit Stühlen ringsum (auch an den Kopfenden ab 1,80 m Länge)
      if (d < TABLE_DEPTH_M + 2 * CHAIR_M) break;
      out.length = 0;
      const y0 = (d - TABLE_DEPTH_M) / 2, y1 = y0 + TABLE_DEPTH_M;
      const head = w >= 2.6 ? CHAIR_M + CHAIR_GAP_M : 0;
      out.push(rect(-h + head, y0, h - head, y1));
      const tw = w - 2 * head;
      const n = Math.max(1, Math.round(tw / 0.65));
      for (let k = 0; k < n; k++) {
        const x = -h + head + (tw * (k + 0.5)) / n;
        out.push(rect(x - CHAIR_M / 2, y0 - CHAIR_GAP_M - CHAIR_M, x + CHAIR_M / 2, y0 - CHAIR_GAP_M), rect(x - CHAIR_M / 2, y1 + CHAIR_GAP_M, x + CHAIR_M / 2, y1 + CHAIR_GAP_M + CHAIR_M));
      }
      if (head) {
        const ym = (y0 + y1) / 2;
        out.push(rect(-h, ym - CHAIR_M / 2, -h + CHAIR_M, ym + CHAIR_M / 2), rect(h - CHAIR_M, ym - CHAIR_M / 2, h, ym + CHAIR_M / 2));
      }
      break;
    }
  }
  return out;
}

// ---- Kennungen und Lagen ----
/** kurze, deterministische Kennung aus einem Text (FNV-1a), eindeutig gegen `taken` */
export function editId(prefix: string, seed: string, taken: (id: string) => boolean): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < seed.length; i++) { h ^= seed.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  const base = `${prefix}${h.toString(36)}`;
  let id = base;
  for (let k = 2; taken(id); k++) id = `${base}-${k}`;
  return id;
}
/** alle Kennungen eines Modells (Wände, Türen, Fenster, Öffnungen, Möbel, Räume) */
export const modelIds = (parts: readonly FpModel[]): Set<string> => new Set(parts.flatMap((p) => [...p.walls, ...p.doors, ...p.windows, ...(p.openings ?? []), ...p.furniture, ...p.rooms].map((x) => x.id)));

/**
 * Lage eines neuen Möbels an der nächsten Raumkante zum Punkt `c` (Modellrahmen): Rückseite an der Kante, mittig zum Punkt,
 * Tiefe in den Raum; dann gefangen wie beim Ziehen. `poly` = Raumpolygon (gebäudelokal).
 */
/**
 * Lage für ein neues Möbel im Raum `poly` (gebäudelokal), nahe am Punkt `c` (Modellrahmen): Rückseite an einer Raumwand, Tiefe in den
 * Raum. Gesucht wird an allen Wänden des Raums in Schritten von 0,125 m; bevorzugt werden Lagen, die ganz im Raum stehen, kein anderes
 * Möbel überdecken und keinen Türanschlag versperren (Browsertest 18.11.: ein neuer Kleiderschrank landete auf dem Bett). Nur wenn es
 * keine freie Lage gibt, gilt die nächste Lage an der nächsten Wand wie bisher.
 */
export function addPlacement(part: FpModel, poly: readonly PtM[], c: FpModelPt, w: number, d: number, type?: string): ReturnType<typeof placeFurniture> | null {
  const L = poly.map((p) => toLocal(part.frame, p));
  const inPoly = (p: FpModelPt, eps = 0.03): boolean => {
    let inside = false;
    for (let i = 0, j = L.length - 1; i < L.length; j = i++) {
      const a = L[i]!, b = L[j]!;
      if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < ((b[0] - a[0]) * (p[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
    }
    if (inside) return true;
    // auf dem Rand (Raumpolygone sind auf Millimeter gerundet)
    for (let i = 0; i < L.length; i++) {
      const a = L[i]!, b = L[(i + 1) % L.length]!;
      const ex = b[0] - a[0], ey = b[1] - a[1], l2 = ex * ex + ey * ey || 1;
      const k = Math.max(0, Math.min(1, ((p[0] - a[0]) * ex + (p[1] - a[1]) * ey) / l2));
      if (Math.hypot(p[0] - a[0] - ex * k, p[1] - a[1] - ey * k) <= eps) return true;
    }
    return false;
  };
  const roomIds = new Set(part.rooms.filter((r) => inPoly(r.at, 0)).map((r) => r.id));
  // Hindernisse: Möbel des Raums und die Schwenkbereiche der Türen an seinen Wänden (Quadrat mit Türbreite auf beiden Seiten)
  const obstacles: FpModelPt[][] = [];
  for (const o of part.furniture) {
    const r = furnitureRect(part, o);
    if (r && r.some((p) => inPoly(p, 0.05))) obstacles.push(r);
  }
  for (const dr of part.doors) {
    const wall = part.walls.find((x) => x.id === dr.wallId);
    if (!wall || !(dr.rooms.some((r) => r && roomIds.has(r)) || roomIds.has(dr.swingInto ?? ''))) continue;
    const h = wall.thickness / 2;
    for (const side of [1, -1]) obstacles.push([fpWallPoint(wall, dr.t - dr.width / 2, side * h), fpWallPoint(wall, dr.t + dr.width / 2, side * h), fpWallPoint(wall, dr.t + dr.width / 2, side * (h + dr.width)), fpWallPoint(wall, dr.t - dr.width / 2, side * (h + dr.width))]);
  }
  let best: { pl: ReturnType<typeof placeFurniture>; score: number } | null = null;
  let nearest: { foot: FpModelPt; deg: number; dist: number } | null = null;
  for (let i = 0; i < L.length; i++) {
    const a = L[i]!, b = L[(i + 1) % L.length]!;
    const ex = b[0] - a[0], ey = b[1] - a[1], len = Math.hypot(ex, ey);
    if (len < 0.3) continue;
    const ux = ex / len, uy = ey / len;
    // Tiefe zeigt in den Raum: Seite der Kante, auf der das Raumpolygon liegt
    const mid: FpModelPt = [a[0] + ex / 2, a[1] + ey / 2];
    const left = inPoly([mid[0] - uy * 0.1, mid[1] + ux * 0.1], 0);
    const deg = (Math.atan2(left ? uy : -uy, left ? ux : -ux) * 180) / Math.PI;
    const proj = Math.max(Math.min(w / 2, len / 2), Math.min(len - Math.min(w / 2, len / 2), (c[0] - a[0]) * ux + (c[1] - a[1]) * uy));
    const foot0: FpModelPt = [a[0] + ux * proj, a[1] + uy * proj];
    const dist0 = Math.hypot(c[0] - foot0[0], c[1] - foot0[1]) + (len < w ? 10 : 0);
    if (!nearest || dist0 < nearest.dist) nearest = { foot: foot0, deg, dist: dist0 };
    if (len < w) continue;
    for (let s = w / 2; s <= len - w / 2 + 1e-6; s += 0.125) {
      const foot: FpModelPt = [a[0] + ux * s, a[1] + uy * s];
      const probe: FpModelFurniture = { id: '', type: '', roomId: '', refWallId: null, t: 0, offset: 0, rotation: deg, w, d };
      const pl = placeFurniture(part, probe, foot, deg);
      if (!pl.refWallId) continue;
      const rect = furnitureRect(part, { ...probe, t: pl.t, offset: pl.offset, rotation: pl.rotation, refWallId: pl.refWallId });
      if (!rect || !rect.every((p) => inPoly(p)) || obstacles.some((o) => rectsOverlap(rect, o, 0.02))) continue;
      const cx = rect.reduce((m, p) => m + p[0], 0) / rect.length, cy = rect.reduce((m, p) => m + p[1], 0) / rect.length;
      // mit Möbelart: Lagen ohne Fehler der Bewegungsflächen (Dok. 58) vor näheren Lagen mit Fehlern
      const errs = type ? clearanceErrors(part, { ...probe, id: PROBE_ID, type, t: pl.t, offset: pl.offset, rotation: pl.rotation, refWallId: pl.refWallId }) : 0;
      const score = Math.hypot(cx - c[0], cy - c[1]) + errs * 100;
      if (!best || score < best.score) best = { pl, score };
    }
  }
  if (best) return best.pl;
  if (!nearest) return null;
  const probe: FpModelFurniture = { id: '', type: '', roomId: '', refWallId: null, t: 0, offset: 0, rotation: nearest.deg, w, d };
  const pl = placeFurniture(part, probe, nearest.foot, nearest.deg);
  return pl.refWallId ? pl : null;
}

const PROBE_ID = '__neu__';
/** Zahl der Fehler der Bewegungsflächen, die ein neues Möbel an dieser Lage hätte (eigene und die der Nachbarn, die es stört) */
function clearanceErrors(part: FpModel, f: FpModelFurniture): number {
  const probe = { ...part, furniture: [...part.furniture, f] };
  return checkClearances(probe, { subjects: new Set([f.id]) }).filter((x) => x.severity === 'error').length;
}

/** Lage nach dem Tausch: an der Wand bleibt die Rückseite, frei im Raum die Mitte; dann gefangen */
export function swapPlacement(part: FpModel, f: FpModelFurniture, w: number, d: number): ReturnType<typeof placeFurniture> | null {
  const back = furnitureBack(part, f);
  if (!back) return null;
  const ref = part.walls.find((x) => x.id === f.refWallId);
  const atWall = !!ref && Math.abs(Math.abs(f.offset) - ref.thickness / 2) <= 0.03;
  const r = (f.rotation * Math.PI) / 180;
  const k = atWall ? 0 : (f.d - d) / 2;
  const nb: FpModelPt = [back[0] - Math.sin(r) * k, back[1] + Math.cos(r) * k];
  return placeFurniture(part, { ...f, w, d }, nb, f.rotation);
}

/** Toleranz (m), mit der zwei Küchenzeilen als gestoßen gelten */
const JOIN_TOL_M = 0.02;
/**
 * Stöße der Küchenzeile `f` an andere Küchenzeilen (L-, U-Küche, Zeilen in Flucht) im Rahmen von `f`: Schenkel vor der Vorderkante an
 * einem Ende → Lücke in der Vorderkante; andere Zeile unmittelbar hinter einer Stirnseite über die ganze Tiefe → offene Stirnseite.
 */
export function kitchenJoins(part: FpModel, f: FpModelFurniture): ShapeJoins | undefined {
  if (f.type !== 'kuechenzeile') return undefined;
  const back = furnitureBack(part, f);
  if (!back) return undefined;
  const r = (f.rotation * Math.PI) / 180, ux = Math.cos(r), uy = Math.sin(r);
  const h = f.w / 2, tol = JOIN_TOL_M;
  const j: ShapeJoins = {};
  for (const o of part.furniture) {
    if (o.id === f.id || o.type !== 'kuechenzeile' || (o.group !== undefined && o.group !== o.id)) continue;
    const rect = furnitureRect(part, o);
    if (!rect) continue;
    const loc = rect.map((p): FpModelPt => { const dx = p[0] - back[0], dy = p[1] - back[1]; return [dx * ux + dy * uy, -dx * uy + dy * ux]; });
    const u0 = Math.min(...loc.map((p) => p[0])), u1 = Math.max(...loc.map((p) => p[0]));
    const v0 = Math.min(...loc.map((p) => p[1])), v1 = Math.max(...loc.map((p) => p[1]));
    // Schenkel vor der Vorderkante, bündig mit einer Stirnseite
    if (Math.abs(v0 - f.d) <= tol && u0 >= -h - tol && u1 <= h + tol && (Math.abs(u0 + h) <= tol || Math.abs(u1 - h) <= tol)) {
      (j.front ??= []).push([Math.max(-h, u0), Math.min(h, u1)]);
      continue;
    }
    // andere Zeile hinter einer Stirnseite, deckt die Tiefe ganz
    if (v0 <= tol && v1 >= f.d - tol) {
      if (Math.abs(u0 - h) <= tol) j.end = true;
      else if (Math.abs(u1 + h) <= tol) j.start = true;
    }
  }
  return j.start || j.end || j.front?.length ? j : undefined;
}
