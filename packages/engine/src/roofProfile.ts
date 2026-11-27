/**
 * Dachformen (Nutzer 27.11.2026, Übersicht der Dachformen): Querschnitt je Dachform, gemeinsam für die 3D-Darstellung
 * (web `lib/scene/roofs.ts`) und die Abstandsflächen (abstand.ts `roofHeightAt`).
 *
 * Querschnitt: geschlossenes Polygon (u quer zum Riegel, z über der Traufe), Basis [−span/2, 0] → [span/2, 0], danach die
 * Oberkante von rechts nach links. Walmformen ziehen ihre Punkte an freien Enden um `roofEndInsets` nach innen (Walm,
 * Zelt, Krüppelwalm, Fußwalm, Mansardwalm); alle anderen schließen mit einem senkrechten Giebel.
 *
 * Nicht als Querschnitt darstellbar und daher nicht angeboten: Kreuz-, Zwerch-, Schlepp-, Walm-Kehl- und Grabendach
 * (brauchen Quer-Flügel bzw. Gauben).
 */
import type { Roof } from './types.js';

export type RoofType = Roof['type'];

/** Reihenfolge der Auswahl (Dachformen-Übersicht) */
export const ROOF_TYPES: readonly RoofType[] = [
  'flat',
  'gable',
  'hip',
  'halfHip',
  'pyramid',
  'monopitch',
  'splitMonopitch',
  'mansard',
  'mansardHip',
  'footHip',
  'aframe',
  'barrel',
  'butterfly',
  'parallel',
  'sawtooth',
  'truncatedGable'
];

/** Standardneigung je Dachform (°) */
export const ROOF_DEFAULT_ANGLE: Record<Exclude<RoofType, 'flat'>, number> = {
  gable: 42,
  truncatedGable: 42,
  monopitch: 10,
  hip: 35,
  halfHip: 42,
  pyramid: 35,
  footHip: 42,
  aframe: 60,
  mansard: 30,
  mansardHip: 30,
  barrel: 35,
  butterfly: 10,
  splitMonopitch: 15,
  sawtooth: 25,
  parallel: 35
};

/** steiler Unterteil der Mansarddächer */
const MANSARD_LOWER = 70;
const tanDeg = (deg: number) => Math.tan((Math.min(89, Math.max(0, deg)) * Math.PI) / 180);
const angleOf = (roof: Exclude<Roof, { type: 'flat' }>) => Math.min(89, Math.max(1, roof.angle));

/** Mansard: Knick (Höhe, Lauf) des steilen Unterteils */
function mansardBreak(h: number): { hb: number; run: number } {
  const tl = tanDeg(MANSARD_LOWER);
  const hb = Math.min(2.6, h * tl * 0.45);
  return { hb, run: hb / tl };
}

/** Zahl der Felder bei Sheddach / Paralleldach über die Spannweite */
export const roofBays = (roof: Roof, span: number): number =>
  roof.type === 'sawtooth' ? Math.max(2, Math.round(span / 5)) : roof.type === 'parallel' ? Math.max(2, Math.round(span / 8)) : 1;

/** Querschnitt (geschlossen, Basis zuerst), null beim Flachdach. `bays`: Felder (Shed/Parallel), sonst aus der Spannweite. */
export function roofProfile(roof: Roof | undefined, span: number, bays?: number): [number, number][] | null {
  if (!roof || roof.type === 'flat' || !(span > 0)) return null;
  const h = span / 2;
  const t = tanDeg(angleOf(roof));
  const mirror = (pts: [number, number][]) => pts.map(([u, z]) => [-u, z] as [number, number]);
  /** Oberkante links → rechts in ein geschlossenes Profil */
  const closed = (chain: [number, number][]): [number, number][] => [chain[0], chain[chain.length - 1], ...chain.slice(1, -1).reverse()];
  switch (roof.type) {
    case 'gable':
    case 'hip':
    case 'pyramid':
    case 'aframe':
      return [[-h, 0], [h, 0], [0, h * t]];
    case 'halfHip':
    case 'footHip': {
      // Punkte auf den Dachflächen in Höhe des Walmknicks (Krüppelwalm oben, Fußwalm unten)
      const H = h * t;
      const c = roof.type === 'halfHip' ? H * (2 / 3) : H / 3;
      const r = c / t;
      return [[-h, 0], [h, 0], [h - r, c], [0, H], [-h + r, c]];
    }
    case 'truncatedGable': {
      const full = h * t;
      const c = Math.min(roof.capHeight, full);
      if (c >= full - 1e-6) return [[-h, 0], [h, 0], [0, full]];
      const run = c / t;
      return [[-h, 0], [h, 0], [h - run, c], [-h + run, c]];
    }
    case 'monopitch': {
      const top = span * t;
      return roof.flipped ? [[-h, 0], [h, 0], [-h, top]] : [[-h, 0], [h, 0], [h, top]];
    }
    case 'mansard':
    case 'mansardHip': {
      const { hb, run } = mansardBreak(h);
      const H = hb + (h - run) * t;
      return [[-h, 0], [h, 0], [h - run, hb], [0, H], [-h + run, hb]];
    }
    case 'barrel': {
      // Kreisbogen, an der Traufe unter dem Neigungswinkel
      const a = (angleOf(roof) * Math.PI) / 180;
      const R = h / Math.sin(a);
      const chain: [number, number][] = [];
      const N = 10;
      for (let i = 0; i <= N; i++) {
        const th = -a + (2 * a * i) / N;
        chain.push([i === 0 ? -h : i === N ? h : R * Math.sin(th), i === 0 || i === N ? 0 : R * Math.cos(th) - R * Math.cos(a)]);
      }
      return closed(chain);
    }
    case 'butterfly': {
      // Schmetterlingsdach: Kehle in der Mitte, beide Traufen hoch
      const H = h * t;
      return [[-h, 0], [h, 0], [h, H], [0, 0], [-h, H]];
    }
    case 'splitMonopitch': {
      // versetztes Pultdach: zwei gegenläufige Pultflächen, Versatz (Lichtband) etwas außermittig
      const s = span * 0.12;
      const chain: [number, number][] = [[-h, 0], [s, (h + s) * t], [s, (h - s) * t], [h, 0]];
      return closed(roof.flipped ? mirror(chain).reverse() : chain);
    }
    case 'sawtooth': {
      const n = bays ?? roofBays(roof, span);
      const w = span / n;
      const H = w * t;
      const chain: [number, number][] = [[-h, 0]];
      for (let i = 1; i <= n; i++) {
        chain.push([-h + i * w, H]);
        if (i < n) chain.push([-h + i * w, 0]);
      }
      chain.push([h, 0]);
      return closed(roof.flipped ? mirror(chain).reverse() : chain);
    }
    case 'parallel': {
      const n = bays ?? roofBays(roof, span);
      const w = span / n;
      const H = (w / 2) * t;
      const chain: [number, number][] = [[-h, 0]];
      for (let i = 0; i < n; i++) {
        chain.push([-h + (i + 0.5) * w, H]);
        chain.push([-h + (i + 1) * w, 0]);
      }
      chain[chain.length - 1] = [h, 0];
      return closed(chain);
    }
  }
  return null;
}

/** Oberkante des Querschnitts von links nach rechts (Index je Punkt im geschlossenen Profil in `idx`). */
export function roofChain(prof: readonly [number, number][]): { pts: [number, number][]; idx: number[] } {
  const idx = [0, ...prof.map((_, i) => i).slice(2).reverse(), 1];
  return { pts: idx.map((i) => prof[i]), idx };
}

/**
 * Walm an freien Enden: Einzug je Profilpunkt (m, längs des Riegels nach innen); leer für Giebel-Dachformen.
 * `Infinity` = bis zur Mitte (Zeltdach, wird auf die halbe Länge begrenzt).
 */
export function roofEndInsets(roof: Roof | undefined, prof: readonly [number, number][]): number[] | null {
  if (!roof || roof.type === 'flat') return null;
  const t = tanDeg(angleOf(roof));
  const H = Math.max(...prof.map((p) => p[1]));
  switch (roof.type) {
    case 'hip':
      return prof.map(([, z]) => z / t);
    case 'pyramid':
      return prof.map(([, z]) => (z > 1e-9 ? Infinity : 0));
    case 'halfHip': {
      const c = H * (2 / 3);
      return prof.map(([, z]) => (z > c + 1e-9 ? (z - c) / t : 0));
    }
    case 'footHip': {
      const c = H / 3;
      return prof.map(([, z]) => Math.min(z, c) / t);
    }
    case 'mansardHip': {
      const tl = tanDeg(MANSARD_LOWER);
      const hb = Math.min(...prof.filter((p) => p[1] > 1e-9).map((p) => p[1]));
      return prof.map(([, z]) => (z <= 1e-9 ? 0 : z <= hb + 1e-9 ? z / tl : hb / tl + (z - hb) / t));
    }
    default:
      return null;
  }
}

/** Dachhöhe über der Traufe an der Querschnittsstelle u (höchster Punkt der Oberkante dort). */
export function profileHeightAt(prof: readonly [number, number][], u: number): number {
  const { pts } = roofChain(prof);
  let best = 0;
  for (let k = 0; k + 1 < pts.length; k++) {
    const [u0, z0] = pts[k], [u1, z1] = pts[k + 1];
    const lo = Math.min(u0, u1), hi = Math.max(u0, u1);
    if (u < lo - 1e-9 || u > hi + 1e-9) continue;
    const z = hi - lo < 1e-9 ? Math.max(z0, z1) : z0 + ((z1 - z0) * (u - u0)) / (u1 - u0);
    best = Math.max(best, z);
  }
  return best;
}

/** First- bzw. höchste Höhe des Querschnitts */
export const profileRise = (prof: readonly [number, number][]): number => Math.max(0, ...prof.map((p) => p[1]));
