// Dachgeschoss (Planimetric-Idee, Dok. 85 §2–3; Dok. 76 §20 „Dachgeschossfläche“): den Raum unter einem geneigten Dach als Geschoss
// nutzen. Die Fläche kommt aus derselben Dachgeometrie wie das 3D – Querschnitt längs der Mittellinie (roofs.ts) bzw. Straight
// Skeleton über freien Polygonen (skeletonRoof.ts) –, als Höhenfeld über dem Grundriss: je nach oben gewandtem Dachdreieck der Teil
// mit ausreichender lichter Höhe, in den Grundriss projiziert.
//
// Flächenregel (bewusst zwei Kennzahlen):
//  - Dachgeschoss-BGF = Grundfläche mit lichter Höhe ≥ 1,5 m (Kennzahl wie Planimetric). DIN 277 zählt zwar die ganze Grundfläche
//    eines Dachgeschosses, die flachen Zwickel unter der Traufe sind aber kaum nutzbar – für den Vergleich von Varianten
//    (Dachneigung, Gebäudetiefe) ist die Fläche ab 1,5 m aussagekräftiger und überschätzt nicht.
//  - Wohnfläche nach WoFlV § 4: lichte Höhe ≥ 2 m voll, 1–2 m zur Hälfte, < 1 m gar nicht; aus der Grundfläche mit pauschalem Abzug
//    für Wände, Treppe und Schächte (ATTIC_NET_FACTOR), da es im Dachgeschoss keine Wohnungsteilung gibt.
// Lichte Höhe = Höhe der Dachfläche über der Traufe (= Oberkante oberstes Geschoss) minus Dach- und Fußbodenaufbau (ATTIC_BUILDUP).
// Nicht ausgewertet: ob das Dachgeschoss ein Vollgeschoss nach Landesrecht ist (meist ≥ 2,3 m über 2/3 bzw. 3/4 der Fläche des
// Geschosses darunter) – deshalb zählt es nicht zur GFZ (§ 20 BauNVO: nur Vollgeschosse), wohl aber zur BGF und zur NUF.
import type { BuildingObject, Point2, Roof } from '../types';
import { stackParts } from '@plotra/engine/stack';
import { footprintDepths, footprintPolygon, offsetPolyline } from '../util/geo';
import { roofCaps, roofTriangles } from './roofs';
import { approximateRoofKind, cleanRing, polygonRoofTriangles, skeletonRoofsReady } from './skeletonRoof';

export type AtticWin = 'dormer' | 'skylight' | 'none';
export const ATTIC_WINS: readonly AtticWin[] = ['dormer', 'skylight', 'none'];

/** lichte Höhe, ab der die Grundfläche als Dachgeschoss-BGF zählt (m) */
export const ATTIC_MIN_CLEAR = 1.5;
/** Dachaufbau (Sparren, Dämmung) und Fußbodenaufbau zusammen (m): lichte Höhe = Dachhöhe über der Traufe minus dieser Wert */
export const ATTIC_BUILDUP = 0.3;
/** Anteil der WoFlV-Grundfläche ohne Außen- und Innenwände, Treppe und Schächte (Schätzung) */
export const ATTIC_NET_FACTOR = 0.85;

/** Dachgeschoss eingeschaltet (nur bei geneigten Dächern) */
export const atticOn = (roof: Roof | undefined | null): boolean => !!roof && roof.type !== 'flat' && roof.attic === true;
/** Belichtung des Dachgeschosses (Standard Gauben) */
export const atticWinOf = (roof: Roof | undefined | null): AtticWin => (roof && roof.type !== 'flat' && roof.atticWin && ATTIC_WINS.includes(roof.atticWin) ? roof.atticWin : 'dormer');

type P3 = [number, number, number];

/** Dreieck i der Liste `[x, y, z, …]`; Grundrissfläche mit Vorzeichen (> 0 = nach oben gewandt, wie `tri()` in roofs.ts) */
function triAt(t: readonly number[], i: number): [P3, P3, P3, number] {
  const a: P3 = [t[i]!, t[i + 1]!, t[i + 2]!], b: P3 = [t[i + 3]!, t[i + 4]!, t[i + 5]!], c: P3 = [t[i + 6]!, t[i + 7]!, t[i + 8]!];
  const s = ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
  return [a, b, c, s];
}

const ringArea = (r: readonly P3[]): number => Math.abs(r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length]![1] - r[(i + 1) % r.length]![0] * p[1], 0)) / 2;

/** Teil eines Dreiecks mit z ≥ h (Sutherland–Hodgman an der Ebene z = h) */
function clipAbove(tri: readonly P3[], h: number): P3[] {
  const out: P3[] = [];
  for (let k = 0; k < tri.length; k++) {
    const p = tri[k]!, q = tri[(k + 1) % tri.length]!;
    const pin = p[2] >= h, qin = q[2] >= h;
    if (pin) out.push(p);
    if (pin !== qin) {
      const s = (h - p[2]) / (q[2] - p[2]);
      out.push([p[0] + (q[0] - p[0]) * s, p[1] + (q[1] - p[1]) * s, h]);
    }
  }
  return out;
}

/**
 * Grundrissfläche, über der die Dachfläche mindestens `h` über der Traufe liegt. Gezählt werden nur nach oben gewandte Dreiecke
 * (Dachflächen); Giebel sind senkrecht (Grundrissfläche 0), Untersichten zeigen nach unten.
 */
export function roofAreaAbove(tris: readonly number[], h: number): number {
  let sum = 0;
  for (let i = 0; i + 8 < tris.length; i += 9) {
    const [a, b, c, s] = triAt(tris, i);
    if (s <= 1e-9) continue;
    const part = clipAbove([a, b, c], h);
    if (part.length >= 3) sum += ringArea(part);
  }
  return sum;
}

/** Höhe der Dachfläche über der Traufe an der Grundrissstelle p (höchste Dachfläche dort); null = außerhalb des Dachs */
export function roofHeightAt(tris: readonly number[], p: Point2): number | null {
  let best: number | null = null;
  for (let i = 0; i + 8 < tris.length; i += 9) {
    const [a, b, c, s] = triAt(tris, i);
    if (s <= 1e-9) continue;
    // baryzentrisch im Grundriss
    const d = 2 * s;
    const l1 = ((b[0] - p.x) * (c[1] - p.y) - (b[1] - p.y) * (c[0] - p.x)) / d;
    const l2 = ((c[0] - p.x) * (a[1] - p.y) - (c[1] - p.y) * (a[0] - p.x)) / d;
    const l3 = 1 - l1 - l2;
    if (l1 < -1e-7 || l2 < -1e-7 || l3 < -1e-7) continue;
    const z = l1 * a[2] + l2 * b[2] + l3 * c[2];
    if (best === null || z > best) best = z;
  }
  return best;
}

export interface AtticAreas {
  /** Dachgeschoss-BGF: Grundfläche mit lichter Höhe ≥ 1,5 m */
  gross: number;
  /** Grundfläche mit lichter Höhe ≥ 2 m (WoFlV voll) */
  full: number;
  /** Grundfläche mit lichter Höhe 1–2 m (WoFlV zur Hälfte) */
  half: number;
  /** Wohnfläche nach WoFlV (voll + halb / 2) ohne Wände und Treppe (ATTIC_NET_FACTOR) */
  living: number;
  /** größte lichte Höhe (m) */
  maxClear: number;
}

export const zeroAttic = (): AtticAreas => ({ gross: 0, full: 0, half: 0, living: 0, maxClear: 0 });

/** Flächen eines Dachgeschosses aus der Funktion „Grundfläche mit Dachhöhe ≥ h“ */
function atticFrom(areaAbove: (h: number) => number, rise: number, buildup: number): AtticAreas {
  const full = areaAbove(2 + buildup), one = areaAbove(1 + buildup);
  const half = Math.max(0, one - full);
  return { gross: areaAbove(ATTIC_MIN_CLEAR + buildup), full, half, living: (full + half / 2) * ATTIC_NET_FACTOR, maxClear: Math.max(0, rise - buildup) };
}

/** Flächen des Dachgeschosses unter einem Dach aus Dreiecken (z über der Traufe) */
export function atticAreas(tris: readonly number[] | null, buildup = ATTIC_BUILDUP): AtticAreas {
  if (!tris?.length) return zeroAttic();
  let rise = 0;
  for (let i = 2; i < tris.length; i += 3) rise = Math.max(rise, tris[i]!);
  return atticFrom((h) => roofAreaAbove(tris, h), rise, buildup);
}

export const addAttic = (a: AtticAreas, b: AtticAreas): AtticAreas => ({ gross: a.gross + b.gross, full: a.full + b.full, half: a.half + b.half, living: a.living + b.living, maxClear: Math.max(a.maxClear, b.maxClear) });

// ---- Dachdreiecke eines Gebäudes (wie das 3D in SceneView) ----

const segDist = (p: Point2, a: Point2, b: Point2): number => {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 > 1e-12 ? Math.min(1, Math.max(0, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
};
const inPoly = (p: Point2, r: readonly Point2[]): boolean => {
  let ins = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!, b = r[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) ins = !ins;
  }
  return ins;
};

/**
 * Näherung für Walm- und Satteldächer über freien Polygonen, solange das Straight-Skeleton-Modul nicht geladen ist: Dachhöhe =
 * Abstand zum Umriss · tan(Neigung) (exakt für konvexe Walmdächer), Fläche per Raster (0,25 m).
 */
function polygonAtticApprox(poly: Point2[], roof: Exclude<Roof, { type: 'flat' }>, buildup: number): AtticAreas {
  const ring = cleanRing(poly);
  if (ring.length < 3) return zeroAttic();
  const tan = Math.tan((Math.min(75, Math.max(3, roof.angle)) * Math.PI) / 180);
  const xs = ring.map((p) => p.x), ys = ring.map((p) => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const cell = Math.max(0.25, Math.sqrt(((x1 - x0) * (y1 - y0)) / 60000));
  const zs: number[] = [];
  for (let x = x0 + cell / 2; x < x1; x += cell)
    for (let y = y0 + cell / 2; y < y1; y += cell) {
      const p = { x, y };
      if (!inPoly(p, ring)) continue;
      zs.push(ring.reduce((m, a, i) => Math.min(m, segDist(p, a, ring[(i + 1) % ring.length]!)), Infinity) * tan);
    }
  const rise = zs.length ? Math.max(...zs) : 0;
  return atticFrom((h) => zs.filter((z) => z >= h).length * cell * cell, rise, buildup);
}

/** Dach eines freien Polygons ohne Überstand (Traufe = Wandkrone); null, solange das Skeleton-Modul fehlt (Walm/Sattel) */
function polygonTris(poly: Point2[], roof: Roof): number[] | null {
  return polygonRoofTriangles(poly, roof, 0);
}

export interface BuildingAttic {
  total: AtticAreas;
  /** je Abschnitt (blockIndex; null = Gebäude ohne Abschnitte) */
  sections: { blockIndex: number | null; areas: AtticAreas }[];
  /** Näherung (Skeleton-Modul noch nicht geladen) */
  approximate: boolean;
}

/** oberstes Geschoss des Abschnitts im Geschossstapel verändert: dort bleibt das Dach flach (wie SceneView) */
function topModifiedOf(b: BuildingObject): (bi: number | null) => boolean {
  const st = stackParts(b as never);
  return (bi) => {
    if (!st) return false;
    const ps = st.parts.filter((p) => p.blockIndex === bi);
    const top = ps.reduce((m, p) => (p.floorTo > (m?.floorTo ?? -1) ? p : m), undefined as (typeof ps)[number] | undefined);
    return !!top?.modified;
  };
}

/**
 * Dachdreiecke je Abschnitt mit eingeschaltetem Dachgeschoss (z über der Traufe, gebäudelokal; Polygone ohne Überstand).
 * `tris` null bei freien Polygonen, solange das Skeleton-Modul fehlt.
 */
export function atticRoofs(b: BuildingObject): { blockIndex: number | null; roof: Roof; tris: number[] | null; poly?: Point2[] }[] {
  const d = b.detailing;
  const fp = b.footprint;
  const out: { blockIndex: number | null; roof: Roof; tris: number[] | null; poly?: Point2[] }[] = [];
  let topMod: ((bi: number | null) => boolean) | null = null;
  const modified = (bi: number | null) => (topMod ??= topModifiedOf(b))(bi);
  if (d.type === 'detailed') {
    if (fp.type !== 'polyline' || !d.blocks.some((bl) => atticOn(bl.roof))) return out;
    const tops = d.blocks.map((bl) => (bl.zOffset ?? 0) + (bl.numberOfFloors > 0 ? bl.firstFloorHeight + (bl.numberOfFloors - 1) * bl.floorHeight : 0));
    const caps = roofCaps(d.blocks.map((bl, bi) => ({ centerline: bl.centerline, roof: bl.roof, top: tops[bi]! })));
    d.blocks.forEach((bl, bi) => {
      if (!atticOn(bl.roof) || bl.numberOfFloors < 1 || modified(bi)) return;
      out.push({ blockIndex: bi, roof: bl.roof!, tris: roofTriangles(bl.centerline, bl.widths?.length ? bl.widths : fp.width, bl.roof, caps[bi]!.start, caps[bi]!.end) });
    });
    return out;
  }
  const roof = d.roof;
  if (!atticOn(roof) || modified(null)) return out;
  if (fp.type === 'polyline') {
    // wie SceneView: jede Seite rückt um ihre halbe Tiefe, das Dach hat je Seite deren Tiefe
    const ds = footprintDepths(fp);
    const half = typeof ds === 'number' ? ds / 2 : ds.map((x) => x / 2);
    const neg = typeof half === 'number' ? -half : half.map((x) => -x);
    const c = fp.alignment === 'left' ? offsetPolyline(fp.points, neg) : fp.alignment === 'right' ? offsetPolyline(fp.points, half) : fp.points;
    out.push({ blockIndex: null, roof: roof!, tris: roofTriangles(c, ds, roof) });
  } else {
    const poly = footprintPolygon(fp);
    out.push({ blockIndex: null, roof: roof!, tris: polygonTris(poly, roof!), poly });
  }
  return out;
}

/** Dachgeschoss eines Gebäudes (null = kein Abschnitt mit eingeschaltetem Dachgeschoss) */
export function buildingAttic(b: BuildingObject, buildup = ATTIC_BUILDUP): BuildingAttic | null {
  const roofs = atticRoofs(b);
  if (!roofs.length) return null;
  let total = zeroAttic();
  let approximate = false;
  const sections = roofs.map((r) => {
    let areas: AtticAreas;
    if (r.tris) areas = atticAreas(r.tris, buildup);
    else if (r.poly && r.roof.type !== 'flat' && approximateRoofKind(r.roof) !== 'mono' && !skeletonRoofsReady()) {
      areas = polygonAtticApprox(r.poly, r.roof, buildup);
      approximate = true;
    } else areas = zeroAttic();
    total = addAttic(total, areas);
    return { blockIndex: r.blockIndex, areas };
  });
  return { total, sections, approximate };
}

/**
 * Dach für Gauben und Dachflächenfenster der Fassade (facade3d `FacadeOptions.attic`): Dreiecke (z über der Traufe) und
 * Fensterart je Abschnitt; null, wenn dort kein Dachgeschoss mit Fenstern liegt.
 */
export function atticWindowsRoof(b: BuildingObject, blockIndex: number | null): { tris: number[]; win: Exclude<AtticWin, 'none'> } | null {
  const r = atticRoofs(b).find((x) => x.blockIndex === blockIndex);
  if (!r?.tris) return null;
  const win = atticWinOf(r.roof);
  return win === 'none' ? null : { tris: r.tris, win };
}
