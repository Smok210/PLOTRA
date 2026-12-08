// Fassadenabschnitte eines Gebäudes in Projekt-Koordinaten (Dok. 49): aus Mittellinie und Tiefe je Segment der Blöcke
// (detailing.blocks[i].centerline / widths, sonst footprint.width), gedreht und verschoben mit building.transformation.
// Vereinfachung: Längsseiten als parallele Versätze je Segment ohne Gehrung (für Stützpunkte vor der Fassade genügt das);
// Stirnseiten quer am Anfang/Ende der Mittellinie.

import type { Point2 } from '../geo.js';
import type { FacadeSegment } from './types.js';

interface BlockLike {
  centerline?: Point2[];
  widths?: number[];
  numberOfFloors?: number;
  firstFloorHeight?: number;
  floorHeight?: number;
}

const sub = (a: Point2, b: Point2): Point2 => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Point2, b: Point2): Point2 => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Point2, k: number): Point2 => ({ x: a.x * k, y: a.y * k });
const unit = (a: Point2): Point2 => {
  const l = Math.hypot(a.x, a.y) || 1;
  return { x: a.x / l, y: a.y / l };
};
/** Linksnormale der Laufrichtung */
const leftOf = (d: Point2): Point2 => ({ x: -d.y, y: d.x });

/** Gebäude-lokal → Projekt-Koordinaten (Drehung gegen den Uhrzeigersinn in Grad, dann Verschiebung) */
export function toProject(p: Point2, t: { position?: Point2; rotation?: number } | undefined): Point2 {
  const r = (((t?.rotation ?? 0) as number) * Math.PI) / 180;
  const c = Math.cos(r);
  const s = Math.sin(r);
  const o = t?.position ?? { x: 0, y: 0 };
  return { x: o.x + p.x * c - p.y * s, y: o.y + p.x * s + p.y * c };
}

/** Fassadenabschnitte aller Blöcke eines Gebäudes (Engine-Building mit detailing 'detailed'); leer ohne Blöcke. */
export function buildingFacades(building: Record<string, unknown>): FacadeSegment[] {
  const det = building['detailing'] as { type?: string; blocks?: BlockLike[] } | undefined;
  const fp = building['footprint'] as { width?: number } | undefined;
  const t = building['transformation'] as { position?: Point2; rotation?: number } | undefined;
  const blocks = det?.type === 'detailed' && Array.isArray(det.blocks) ? det.blocks : [];
  const out: FacadeSegment[] = [];
  blocks.forEach((bl, blockIndex) => {
    const raw = bl.centerline ?? [];
    const cl = raw.map((p) => toProject(p, t));
    if (cl.length < 2) return;
    const floors = Math.max(1, Math.round(bl.numberOfFloors ?? 1));
    const ffh = bl.firstFloorHeight ?? 3;
    const fh = bl.floorHeight ?? 3;
    const base = { blockIndex, numberOfFloors: floors, floorHeight: fh, zFirst: floors > 1 ? ffh : 0, zTop: ffh + (floors - 1) * fh };
    const wOf = (i: number) => bl.widths?.[i] ?? bl.widths?.[0] ?? fp?.width ?? 12;
    for (let i = 0; i + 1 < cl.length; i++) {
      const p = cl[i]!;
      const q = cl[i + 1]!;
      const d = unit(sub(q, p));
      const n = leftOf(d);
      const h = wOf(i) / 2;
      const center = { a: { x: raw[i]!.x, y: raw[i]!.y }, b: { x: raw[i + 1]!.x, y: raw[i + 1]!.y } };
      out.push({ ...base, side: 'left', seg: i, a: add(p, mul(n, h)), b: add(q, mul(n, h)), outward: n, center });
      out.push({ ...base, side: 'right', seg: i, a: add(p, mul(n, -h)), b: add(q, mul(n, -h)), outward: mul(n, -1), center });
    }
    const end = (p: Point2, d: Point2, w: number, side: 'start' | 'end') => {
      const n = leftOf(d);
      out.push({ ...base, side, seg: 0, a: add(p, mul(n, -w / 2)), b: add(p, mul(n, w / 2)), outward: side === 'end' ? d : mul(d, -1) });
    };
    end(cl[0]!, unit(sub(cl[1]!, cl[0]!)), wOf(0), 'start');
    end(cl[cl.length - 1]!, unit(sub(cl[cl.length - 1]!, cl[cl.length - 2]!)), wOf(cl.length - 2), 'end');
  });
  return out;
}

/** Grundflächen der Blöcke (Rechteck je Segment) in Projekt-Koordinaten */
export function buildingFootprints(building: Record<string, unknown>): Point2[][] {
  const segs = buildingFacades(building);
  const polys: Point2[][] = [];
  for (const l of segs.filter((s) => s.side === 'left')) {
    const r = segs.find((s) => s.side === 'right' && s.blockIndex === l.blockIndex && s.seg === l.seg);
    if (r) polys.push([r.a, r.b, l.b, l.a]);
  }
  return polys;
}

/** Schnittpunkt der Geraden p + s·d und q + t·e; null bei (fast) parallelen Geraden */
function intersectLines(p: Point2, d: Point2, q: Point2, e: Point2): Point2 | null {
  const den = d.x * e.y - d.y * e.x;
  if (Math.abs(den) < 1e-6) return null;
  const s = ((q.x - p.x) * e.y - (q.y - p.y) * e.x) / den;
  return add(p, mul(d, s));
}

/**
 * Baukörper der Blöcke als Prismen in Projekt-Koordinaten (Besonnung, Dok. 49 UMW-B5): Umriss aus der Mittellinie mit
 * Gehrung an den Knicken (wie der Umriss der App, polylineToPolygon) und Traufhöhe je Block.
 */
export function buildingPrisms(building: Record<string, unknown>): { blockIndex: number; polygon: Point2[]; height: number }[] {
  const det = building['detailing'] as { type?: string; blocks?: BlockLike[] } | undefined;
  const fp = building['footprint'] as { width?: number } | undefined;
  const t = building['transformation'] as { position?: Point2; rotation?: number } | undefined;
  const blocks = det?.type === 'detailed' && Array.isArray(det.blocks) ? det.blocks : [];
  const out: { blockIndex: number; polygon: Point2[]; height: number }[] = [];
  blocks.forEach((bl, blockIndex) => {
    const cl = (bl.centerline ?? []).map((p) => toProject(p, t));
    if (cl.length < 2) return;
    const floors = Math.max(1, Math.round(bl.numberOfFloors ?? 1));
    const height = (bl.firstFloorHeight ?? 3) + (floors - 1) * (bl.floorHeight ?? 3);
    const wOf = (i: number) => bl.widths?.[i] ?? bl.widths?.[0] ?? fp?.width ?? 12;
    const side = (sign: 1 | -1): Point2[] => {
      const pts: Point2[] = [];
      for (let i = 0; i < cl.length; i++) {
        const segIn = i > 0 ? i - 1 : null;
        const segOut = i < cl.length - 1 ? i : null;
        const off = (s: number) => {
          const d = unit(sub(cl[s + 1]!, cl[s]!));
          return { d, o: mul(leftOf(d), (sign * wOf(s)) / 2) };
        };
        if (segIn !== null && segOut !== null) {
          const a = off(segIn);
          const b = off(segOut);
          const x = intersectLines(add(cl[i]!, a.o), a.d, add(cl[i]!, b.o), b.d);
          pts.push(x ?? add(cl[i]!, b.o));
        } else {
          const s = (segOut ?? segIn)!;
          pts.push(add(cl[i]!, off(s).o));
        }
      }
      return pts;
    };
    out.push({ blockIndex, polygon: [...side(1), ...side(-1).reverse()], height });
  });
  return out;
}
