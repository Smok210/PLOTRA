// Explosionsaxonometrie (Planimetric „Exploded axonometry“, 27.11.2026): reine Rechenregeln ohne Szene.
// Jedes Geschoss eines eigenen Gebäudes wird um Geschossindex × Ebenenabstand angehoben. Die Szene baut dafür nichts neu:
// explodeView.ts ordnet die vorhandenen Meshes und Linien nach ihrer Höhe einem Geschoss zu, schneidet nur geschossübergreifende
// Körper (Baukörper, Treppenhauskern, Wandschicht) an den Geschossgrenzen auf und verschiebt die Teile.
//
// Koordinaten wie in der Szene: gebäudelokal, y = Höhe über dem Gebäudefuß (three.js), x/z = Grundriss.
import * as THREE from 'three';
import { stackParts } from '@plotra/engine/stack';
import type { BuildingObject } from '../types';

/** Geschossgrenzen eines Abschnitts: z[0] = Fuß, z[n] = Oberkante; `base` = globaler Index des untersten Geschosses */
export interface StoreyLevels {
  z: number[];
  base: number;
}

/** Ebenenabstand des Schiebereglers (m je Geschoss) */
export const EXPLODE_MIN = 0;
export const EXPLODE_MAX = 10;
export const EXPLODE_DEFAULT = 4;

const EPS = 0.02;

/** Grenzen aus Fußhöhe und Geschosshöhen */
export function levelsFrom(z0: number, heights: readonly number[], base = 0): StoreyLevels {
  const z = [z0];
  for (const h of heights) z.push(z[z.length - 1]! + Math.max(0.01, h));
  return { z, base };
}

/**
 * Geschossgrenzen je Hausabschnitt (Schlüssel = blockIndex; −1 = ganzes Gebäude: für Teile ohne Abschnitt, Linien und
 * Wandschicht; bei detaillierten Gebäuden die des höchsten Abschnitts). Gestapelte Gebäude (Dok. 68) mit den Geschosshöhen
 * ihrer Teile. Abschnitte auf einem Sockel (zOffset) zählen ihre Geschosse ab der Sockelhöhe weiter.
 */
export function buildingStoreyLevels(b: BuildingObject): Map<number, StoreyLevels> {
  const out = new Map<number, StoreyLevels>();
  const d = b.detailing;
  let st: ReturnType<typeof stackParts> = null;
  try {
    st = stackParts(b as never);
  } catch {
    st = null;
  }
  const fromStack = (bi: number | null): StoreyLevels | null => {
    const ps = (st?.parts ?? []).filter((p) => p.blockIndex === bi).sort((a, c) => a.floorFrom - c.floorFrom);
    if (!ps.length) return null;
    const hs: number[] = [];
    for (const p of ps) hs.push(...p.floorHeights);
    return levelsFrom(ps[0]!.z0, hs, ps[0]!.floorFrom);
  };
  if (d.type === 'detailed' && d.blocks.length) {
    let best: StoreyLevels | null = null;
    d.blocks.forEach((bl, bi) => {
      const z0 = bl.zOffset ?? 0;
      const fh = bl.floorHeight > 0 ? bl.floorHeight : 3;
      const lv =
        fromStack(bi) ??
        levelsFrom(z0, Array.from({ length: Math.max(1, bl.numberOfFloors) }, (_, f) => (f === 0 ? bl.firstFloorHeight : bl.floorHeight) || fh), Math.max(0, Math.round(z0 / fh)));
      out.set(bi, lv);
      if (!best || lv.z[lv.z.length - 1]! > best.z[best.z.length - 1]!) best = lv;
    });
    out.set(-1, best ?? levelsFrom(0, [3]));
  } else if (d.type === 'basic') {
    out.set(-1, fromStack(null) ?? levelsFrom(0, d.floors.length ? d.floors.map((f) => f.height) : [3]));
  } else if (d.type === 'volume') {
    const h = Math.max(0.5, d.height);
    const n = Math.max(1, Math.round(h / 3));
    out.set(-1, levelsFrom(0, Array.from({ length: n }, () => h / n)));
  } else out.set(-1, levelsFrom(0, [3]));
  return out;
}

/** Anzahl der Geschosse */
export const storeyCount = (lv: StoreyLevels) => Math.max(1, lv.z.length - 1);

/** lokaler Geschossindex einer Höhe (unter dem Fuß → 0, über der Oberkante → oberstes Geschoss, z. B. Dach) */
export function storeyAt(lv: StoreyLevels, y: number): number {
  const n = storeyCount(lv);
  for (let k = 1; k < n; k++) if (y < lv.z[k]!) return k - 1;
  return n - 1;
}

/** Anhebung eines Geschosses (lokaler Index) beim Ebenenabstand `spacing` */
export const storeyLift = (lv: StoreyLevels, k: number, spacing: number) => (lv.base + k) * spacing;

/** liegt ein Höhenbereich ganz in einem Geschoss? → Index, sonst null (muss geschnitten werden) */
export function singleStorey(lv: StoreyLevels, yMin: number, yMax: number): number | null {
  const a = storeyAt(lv, yMin + EPS);
  const b = storeyAt(lv, Math.max(yMin + EPS, yMax - EPS));
  return a === b ? a : null;
}

/** innere Grenzen zwischen yMin und yMax (Schnitthöhen) */
function cutsBetween(lv: StoreyLevels, yMin: number, yMax: number): number[] {
  return lv.z.slice(1, -1).filter((z) => z > yMin + EPS && z < yMax - EPS);
}

/**
 * Liniensegmente (x0,y0,z0,x1,y1,z1 …) nach Geschossen aufteilen: senkrechte und schräge Segmente an den Geschossgrenzen
 * schneiden, jedes Stück dem Geschoss seiner Mitte zuordnen. Waagrechte Kanten genau auf einer Grenze gehören beiden
 * Geschossen (Oberkante des unteren und Unterkante des oberen) – so bleibt jedes angehobene Geschoss ringsum umrissen.
 */
export function splitSegmentsByStorey(segs: ArrayLike<number>, lv: StoreyLevels): Map<number, number[]> {
  const out = new Map<number, number[]>();
  const push = (k: number, s: number[]) => {
    let a = out.get(k);
    if (!a) out.set(k, (a = []));
    a.push(...s);
  };
  const inner = lv.z.slice(1, -1);
  for (let i = 0; i + 5 < segs.length; i += 6) {
    const p = [segs[i]!, segs[i + 1]!, segs[i + 2]!];
    const q = [segs[i + 3]!, segs[i + 4]!, segs[i + 5]!];
    if (Math.abs(p[1]! - q[1]!) < 1e-4) {
      const y = p[1]!;
      const k = storeyAt(lv, y);
      push(k, [...p, ...q]);
      // auf einer Grenze: auch Oberkante des Geschosses darunter
      if (k > 0 && inner.some((z) => Math.abs(z - y) < EPS)) push(k - 1, [...p, ...q]);
      continue;
    }
    const [lo, hi] = p[1]! < q[1]! ? [p, q] : [q, p];
    const ts = [0, ...inner.filter((z) => z > lo[1]! + 1e-4 && z < hi[1]! - 1e-4).map((z) => (z - lo[1]!) / (hi[1]! - lo[1]!)), 1];
    for (let j = 0; j + 1 < ts.length; j++) {
      const at = (t: number) => [lo[0]! + (hi[0]! - lo[0]!) * t, lo[1]! + (hi[1]! - lo[1]!) * t, lo[2]! + (hi[2]! - lo[2]!) * t];
      const a = at(ts[j]!);
      const b = at(ts[j + 1]!);
      push(storeyAt(lv, (a[1]! + b[1]!) / 2), [...a, ...b]);
    }
  }
  return out;
}

type V = [number, number, number];

/** Dreieck an der waagrechten Ebene y = h beschneiden; keep = +1: oben behalten, −1: unten */
function clipTri(poly: V[], h: number, keep: 1 | -1): { out: V[]; seg: [V, V] | null } {
  const out: V[] = [];
  const cuts: V[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const da = keep * (a[1] - h);
    const db = keep * (b[1] - h);
    if (da >= -1e-6) out.push(a);
    if (da >= -1e-6 !== db >= -1e-6) {
      const t = da / (da - db);
      const p: V = [a[0] + (b[0] - a[0]) * t, h, a[2] + (b[2] - a[2]) * t];
      out.push(p);
      cuts.push(p);
    }
  }
  return { out: out.length >= 3 ? out : [], seg: cuts.length === 2 ? [cuts[0]!, cuts[1]!] : null };
}

/** Schnittsegmente zu geschlossenen Ringen verketten (Endpunkte auf 1 mm gerundet); offene Züge entfallen */
export function chainRings(segs: [V, V][]): V[][] {
  const key = (p: V) => `${Math.round(p[0] * 1000)},${Math.round(p[2] * 1000)}`;
  const adj = new Map<string, { p: V; to: { k: string; i: number }[] }>();
  segs.forEach(([a, b], i) => {
    const ka = key(a);
    const kb = key(b);
    if (ka === kb) return;
    if (!adj.has(ka)) adj.set(ka, { p: a, to: [] });
    if (!adj.has(kb)) adj.set(kb, { p: b, to: [] });
    adj.get(ka)!.to.push({ k: kb, i });
    adj.get(kb)!.to.push({ k: ka, i });
  });
  const used = new Set<number>();
  const rings: V[][] = [];
  for (const [start, node] of adj) {
    for (const first of node.to) {
      if (used.has(first.i)) continue;
      const ring: V[] = [node.p];
      used.add(first.i);
      let cur = first.k;
      let guard = 0;
      while (cur !== start && guard++ < 100000) {
        const n = adj.get(cur)!;
        ring.push(n.p);
        const next = n.to.find((e) => !used.has(e.i));
        if (!next) break;
        used.add(next.i);
        cur = next.k;
      }
      if (cur === start && ring.length >= 3) rings.push(ring);
    }
  }
  return rings;
}

const area2 = (r: V[]) => r.reduce((s, p, i) => s + p[0] * r[(i + 1) % r.length]![2] - r[(i + 1) % r.length]![0] * p[2], 0);
function inRing(x: number, z: number, r: V[]): boolean {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!;
    const b = r[j]!;
    if (a[2] > z !== b[2] > z && x < ((b[0] - a[0]) * (z - a[2])) / (b[2] - a[2]) + a[0]) c = !c;
  }
  return c;
}

/** Deckel einer waagrechten Schnittebene: Ringe mit Löchern (Innenhöfe) triangulieren, Normale ±y */
function capTriangles(rings: V[][], up: boolean, out: V[][]) {
  const sorted = [...rings].sort((a, b) => Math.abs(area2(b)) - Math.abs(area2(a)));
  // Verschachtelungstiefe: gerade = Umriss, ungerade = Loch (gehört zum kleinsten umgebenden Umriss)
  const depth = sorted.map((r, i) => sorted.slice(0, i).filter((o) => inRing(r[0]![0], r[0]![2], o)).length);
  sorted.forEach((outer, i) => {
    if (depth[i]! % 2) return;
    const holes = sorted.filter((h, j) => j > i && depth[j] === depth[i]! + 1 && inRing(h[0]![0], h[0]![2], outer));
    const pts = [outer, ...holes];
    const v2 = (r: V[]) => r.map((p) => new THREE.Vector2(p[0], p[2]));
    let faces: number[][];
    try {
      faces = THREE.ShapeUtils.triangulateShape(v2(outer), holes.map(v2));
    } catch {
      return;
    }
    const all = pts.flat();
    for (const [a, b, c] of faces) {
      const A = all[a!]!;
      const B = all[b!]!;
      const C = all[c!]!;
      // Normale y-Anteil = (B−A) × (C−A) · ŷ = dz1·dx2 − dx1·dz2
      const ny = (B[2] - A[2]) * (C[0] - A[0]) - (B[0] - A[0]) * (C[2] - A[2]);
      out.push(ny >= 0 === up ? [A, B, C] : [A, C, B]);
    }
  });
}

/**
 * Dreiecksnetz (nicht indiziert, Positionen) auf die Schicht y0 ≤ y ≤ y1 beschneiden. `caps`: geschlossene Körper erhalten
 * an den Schnitten Deckel (sonst sähe man in die angehobenen Geschosse hinein); offene Netze (Wandschicht) bleiben offen.
 * Unendliche Grenzen schneiden nicht. Ergebnis null, wenn nichts übrig bleibt.
 */
export function sliceSlab(pos: ArrayLike<number>, y0: number, y1: number, caps: boolean): Float32Array | null {
  let tris: V[][] = [];
  for (let i = 0; i + 8 < pos.length; i += 9) tris.push([0, 1, 2].map((k) => [pos[i + k * 3]!, pos[i + k * 3 + 1]!, pos[i + k * 3 + 2]!] as V));
  for (const [h, keep] of [
    [y0, 1],
    [y1, -1]
  ] as [number, 1 | -1][]) {
    if (!Number.isFinite(h)) continue;
    const next: V[][] = [];
    const segs: [V, V][] = [];
    for (const t of tris) {
      const ds = t.map((p) => keep * (p[1] - h));
      if (ds.every((d) => d >= -1e-6)) {
        next.push(t);
        continue;
      }
      if (ds.every((d) => d < -1e-6)) continue;
      const { out, seg } = clipTri(t, h, keep);
      for (let k = 1; k + 1 < out.length; k++) next.push([out[0]!, out[k]!, out[k + 1]!]);
      if (seg) segs.push(seg);
    }
    // Deckel: unten (keep oben) zeigt nach unten, oben nach oben
    if (caps && segs.length) capTriangles(chainRings(segs), keep === -1, next);
    tris = next;
  }
  if (!tris.length) return null;
  const arr = new Float32Array(tris.length * 9);
  tris.forEach((t, i) => t.forEach((p, k) => arr.set(p, i * 9 + k * 3)));
  return arr;
}

/** Netz geschossweise schneiden: lokaler Geschossindex → Positionen (nur Geschosse, die das Netz berührt) */
export function sliceByStorey(pos: ArrayLike<number>, lv: StoreyLevels, caps: boolean): Map<number, Float32Array> {
  let yMin = Infinity;
  let yMax = -Infinity;
  for (let i = 1; i < pos.length; i += 3) {
    yMin = Math.min(yMin, pos[i]!);
    yMax = Math.max(yMax, pos[i]!);
  }
  const out = new Map<number, Float32Array>();
  if (!Number.isFinite(yMin)) return out;
  const cuts = cutsBetween(lv, yMin, yMax);
  const bounds = [-Infinity, ...cuts, Infinity];
  for (let j = 0; j + 1 < bounds.length; j++) {
    const a = bounds[j]!;
    const b = bounds[j + 1]!;
    const part = sliceSlab(pos, a, b, caps);
    if (!part) continue;
    const mid = Number.isFinite(a) ? (Number.isFinite(b) ? (a + b) / 2 : a + EPS) : Number.isFinite(b) ? b - EPS : yMin;
    out.set(storeyAt(lv, mid), part);
  }
  return out;
}

/** gleitender Übergang des Ebenenabstands (je Bild): nähert `current` an `target` an, rastet nahe am Ziel ein */
export function easeSpacing(current: number, target: number, dtMs: number, tauMs = 90): number {
  const k = 1 - Math.exp(-Math.max(0, dtMs) / tauMs);
  const v = current + (target - current) * k;
  return Math.abs(target - v) < 0.01 ? target : v;
}
