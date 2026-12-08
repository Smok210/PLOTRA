/**
 * Schiefe Ecken (Koordinator 17.11.2026, Bericht 51 Abschnitt 5 Punkt 2): Der Generator plant das Eckgelenk rechtwinklig, der
 * Host dreht danach den zweiten Schenkel um die Innenecke zurück (host/skew.ts). Starr (Stufe 1/2) gelingt das nur, wenn die
 * Grenze zwischen den beiden Lagen (Innenecke → Außenecke) durch Aufenthaltsräume oder das Treppenhaus läuft: Diele, Flur,
 * Bad, WC und Abstell nehmen keinen Keil auf. Eine Kette solcher Nebenräume, die beide Lagen verbindet (Schenkel/Fassade/Kern
 * der Lage A auf der einen, der Lage B auf der anderen Seite), lässt nur das Rückdrehen der Stufe 3.
 *
 * Kosten statt Verwerfung (kein Planverlust):
 *  - skewChain: je Kette aus Nebenräumen quer zur Lagengrenze; stärker, wenn die Kette ohne Diele/Flur besteht (dann scheitert
 *    auch Stufe 2, in der Diele und Flur trapezförmig werden dürfen);
 *  - skewCorner: der Eckraum an beiden Außenfassaden des Gelenks verliert beim Zurückdrehen einer spitzen Ecke an jeder Fassade
 *    einen Streifen bis zum vollen Versatz (Tiefe · tan Δ); er soll Fläche ≥ Mindestfläche + Versatzfläche haben.
 * Ohne Gelenk im Slot (SlotContext.skew fehlt) keine Wirkung: rechtwinklige Pläne bleiben unverändert.
 */
import type { Rect, RoomType, SkewSlotCtx, Transform2 } from '@/model';
import { applyD4Rect } from '@/geom';

/** Gelenk im Arbeitsrahmen einer Ableitung (wie SkewSlotCtx, mit t abgebildet) */
export type SkewFrame = SkewSlotCtx;

/** nehmen keinen Keil auf (host/skew.ts NEVER_X) */
const NEVER_X: ReadonlySet<RoomType> = new Set<RoomType>(['DIELE', 'FLUR', 'BAD', 'WC', 'ABSTELL']);
/** Stufe 2 erlaubt Diele/Flur als Trapez – ohne sie bleibt die Kette auch dort bestehen */
const STAGE2_X: ReadonlySet<RoomType> = new Set<RoomType>(['DIELE', 'FLUR']);
/** Räume berühren sich (Achsrechtecke, auch über Eck wie host/skew.ts ADJ) */
const TOUCH_MM = 100;
/** Bindung an Schenkel/Kern (host/skew.ts ADJ 0,45 m) */
const ANCHOR_MM = 450;
/** Bindung an eine Außenfassade des Gelenks (host/skew.ts FAC_TOL 0,6 m; Achsrechteck bis Außenkante: Wandstärke) */
const FACADE_MM = 700;
/** Keil bis zu dieser Breite nimmt eine Vorsatzschale am Nebenraum auf (host/skew.ts, Dok. 53 E1), m */
const VORSATZ_M = 0.25;
/** Kosten je Kette (Stufe 1 scheitert) und Zuschlag, wenn auch Stufe 2 scheitert */
export const SKEW_CHAIN_COST = 1.2;
export const SKEW_CHAIN_STAGE2_COST = 1.2;
/** Eckraum: Grundbetrag und je m² fehlender Reserve */
export const SKEW_CORNER_COST = 0.3;
export const SKEW_CORNER_PER_M2 = 0.12;
export const SKEW_CHAIN_TERM = 'skewChain';
export const SKEW_CORNER_TERM = 'skewCorner';

export function mapSkew(t: Transform2, s: SkewSlotCtx): SkewFrame {
  return { ...s, joint: applyD4Rect(t, s.joint), a: s.a.map((r) => applyD4Rect(t, r)), b: s.b.map((r) => applyD4Rect(t, r)), facA: applyD4Rect(t, s.facA), facB: applyD4Rect(t, s.facB), cores: s.cores.map((r) => applyD4Rect(t, r)), pi: applyD4Rect(t, s.pi) };
}

function dist(a: Rect, b: Rect): number {
  const dx = Math.max(0, a.x0 - b.x1, b.x0 - a.x1);
  const dy = Math.max(0, a.y0 - b.y1, b.y0 - a.y1);
  return Math.hypot(dx, dy);
}

function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return w > 0 && h > 0 ? w * h : 0;
}

export interface SkewRoom {
  tag: string;
  type: RoomType;
  rects: readonly Rect[];
  /** Nettofläche (mm²) */
  area: number;
  /** Mindestfläche ohne Gelenkreserve (mm²), 0 = keine */
  minA: number;
}

/**
 * Kostenterme einer Wohnung im Gelenk. Räume außerhalb des Gelenks sind an ihren Schenkel gebunden (Anker), nur Räume im
 * Gelenk bilden Ketten. Rückgabe: Terme > 0 (leer ohne Befund).
 */
export function skewJointTerms(rooms: readonly SkewRoom[], sk: SkewFrame): Record<string, number> {
  const out: Record<string, number> = {};
  const inJ = (r: SkewRoom) => r.rects.some((q) => overlapArea(q, sk.joint) > 0);
  // Berührung mit Keil über der Vorsatzschale: ein Teil der Berührfläche liegt weiter als VORSATZ_M / tan Δ von der Innenecke
  const r0 = sk.tan > 1e-6 ? (VORSATZ_M * 1000) / sk.tan : Number.POSITIVE_INFINITY;
  const P = { x: sk.pi.x0, y: sk.pi.y0 };
  const near = (r: SkewRoom, zs: readonly Rect[], tol: number) => r.rects.some((q) => zs.some((z) => {
    if (dist(q, z) > tol) return false;
    const c = { x0: Math.max(q.x0 - tol, z.x0), y0: Math.max(q.y0 - tol, z.y0), x1: Math.min(q.x1 + tol, z.x1), y1: Math.min(q.y1 + tol, z.y1) };
    const far = Math.max(Math.hypot(c.x0 - P.x, c.y0 - P.y), Math.hypot(c.x1 - P.x, c.y0 - P.y), Math.hypot(c.x0 - P.x, c.y1 - P.y), Math.hypot(c.x1 - P.x, c.y1 - P.y));
    return far > r0;
  }));
  // Kerne im Gelenk: der Host probiert beide Lagen – je möglicher Kernlage zählen, die günstigste gilt
  const frames: ('A' | 'B' | null)[] = sk.cores.length && sk.coreFrames.length ? sk.coreFrames : [null];
  let best: Record<string, number> | null = null;
  for (const cf of frames) {
    const a = cf === 'A' ? [...sk.a, ...sk.cores] : sk.a;
    const b = cf === 'B' ? [...sk.b, ...sk.cores] : sk.b;
    const t = chainTerms(rooms, a, b, sk, inJ, near);
    if (!best || (t[SKEW_CHAIN_TERM] ?? 0) < (best[SKEW_CHAIN_TERM] ?? 0)) best = t;
  }
  Object.assign(out, best ?? {});
  // Eckraum an beiden Außenfassaden (spitzes Gelenk: er schrumpft an beiden Fassaden)
  if (sk.shrink && sk.tan > 0) {
    const corner = rooms.filter((r) => inJ(r) && near(r, [sk.facA], FACADE_MM) && near(r, [sk.facB], FACADE_MM)).sort((p, q) => q.area - p.area)[0];
    if (corner && corner.minA > 0) {
      // Fassade A liegt links/rechts des Gelenks (senkrecht) oder darunter/darüber (waagrecht)
      const facAVertical = sk.facA.x1 <= sk.joint.x0 + 1 || sk.facA.x0 >= sk.joint.x1 - 1;
      const JW = sk.joint.x1 - sk.joint.x0;
      const JH = sk.joint.y1 - sk.joint.y0;
      const bb = corner.rects.reduce((m, q) => ({ x0: Math.min(m.x0, q.x0), y0: Math.min(m.y0, q.y0), x1: Math.max(m.x1, q.x1), y1: Math.max(m.y1, q.y1) }), { x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity });
      const w = Math.min(bb.x1, sk.joint.x1) - Math.max(bb.x0, sk.joint.x0);
      const h = Math.min(bb.y1, sk.joint.y1) - Math.max(bb.y0, sk.joint.y0);
      // Länge an Fassade A (La) bzw. B (Lb); der Versatz wächst linear mit dem Abstand zur Innenecke bis Tiefe · tan Δ
      const [La, spanA, Lb, spanB] = facAVertical ? [h, JH, w, JW] : [w, JW, h, JH];
      const strip = (L: number, span: number) => Math.max(0, L) * Math.max(0, span - Math.max(0, L) / 2);
      const versatz = sk.tan * (strip(La, spanA) + strip(Lb, spanB));
      const deficit = (corner.minA + versatz - corner.area) / 1e6;
      if (deficit > 0) out[SKEW_CORNER_TERM] = SKEW_CORNER_COST + SKEW_CORNER_PER_M2 * deficit;
    }
  }
  return out;
}

/** Ketten aus Nebenräumen im Gelenk (Zusammenhangskomponenten), die an Anker beider Lagen stoßen */
function chainTerms(rooms: readonly SkewRoom[], a: readonly Rect[], b: readonly Rect[], sk: SkewFrame, inJ: (r: SkewRoom) => boolean, near: (r: SkewRoom, zs: readonly Rect[], tol: number) => boolean): Record<string, number> {
  const touchA = (r: SkewRoom) => near(r, a, ANCHOR_MM) || near(r, [sk.facA], FACADE_MM);
  const touchB = (r: SkewRoom) => near(r, b, ANCHOR_MM) || near(r, [sk.facB], FACADE_MM);
  const chains = (set: ReadonlySet<RoomType>): number => {
    const ns = rooms.filter((r) => set.has(r.type) && inJ(r));
    const seen = new Set<number>();
    let n = 0;
    for (let i = 0; i < ns.length; i++) {
      if (seen.has(i)) continue;
      const comp: number[] = [i];
      seen.add(i);
      for (let k = 0; k < comp.length; k++) {
        const x = ns[comp[k] as number] as SkewRoom;
        for (let j = 0; j < ns.length; j++) {
          if (seen.has(j)) continue;
          const y = ns[j] as SkewRoom;
          if (x.rects.some((p) => y.rects.some((q) => dist(p, q) <= TOUCH_MM))) {
            seen.add(j);
            comp.push(j);
          }
        }
      }
      const rs = comp.map((c) => ns[c] as SkewRoom);
      if (rs.some(touchA) && rs.some(touchB)) n++;
    }
    return n;
  };
  const c1 = chains(NEVER_X);
  if (c1 > 0) {
    const strict = new Set([...NEVER_X].filter((t) => !STAGE2_X.has(t)));
    const c2 = chains(strict);
    return { [SKEW_CHAIN_TERM]: SKEW_CHAIN_COST * c1 + SKEW_CHAIN_STAGE2_COST * c2 };
  }
  return {};
}
