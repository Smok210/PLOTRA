// Erdgeschoss ohne Vorsprünge der plastischen Fassade (Nutzer 11.12.2026: „die Auskragungen bei Plastizität sollten erst ab dem 1. OG
// beginnen, da sie im EG zu komischen Ecken (z. B. am Müllraum) führen“): der Regelgrundriss eines Abschnitts mit Sprüngen (relief.ts,
// ausgerückt um d im Fassadenband) wird für das EG zurückgerückt – Außenwand, Fenster, Räume an der Fassade und das vertiefte Podest
// wandern um d zurück; Treppe und Aufzug eines ausgerückten Kerns standen schon an ihrer Stelle und bleiben.
import type { BuildingObject } from '../types';
import type { FpVariant } from './floorPlanDto';

type Pt = { x: number; y: number };
export interface Relief { side: 1 | -1; u0: number; u1: number; d: number; kind?: 'core' | 'unit' }
/** Lage der Sprünge eines Abschnitts (gebäudelokal) */
export interface Unrelief { c0: Pt; c1: Pt; width: number; relief: Relief[] }

/** Band ab Fassade, das mit dem Sprung wandert (wie RELIEF_FACADE_BAND der Engine) */
const BAND = 0.6;
const EPS = 1e-3;

function frame(u: Unrelief) {
  const dx = u.c1.x - u.c0.x, dy = u.c1.y - u.c0.y, L = Math.hypot(dx, dy) || 1;
  const d = { x: dx / L, y: dy / L }, n = { x: -d.y, y: d.x };
  return { local: (p: Pt) => ({ u: (p.x - u.c0.x) * d.x + (p.y - u.c0.y) * d.y, v: (p.x - u.c0.x) * n.x + (p.y - u.c0.y) * n.y }), n };
}

/**
 * Punkt zurückrücken: im Fassadenband eines Sprungs um d zurück. Punkte genau auf einer Sprungstelle (Stufe der Außenwand) nur, wenn
 * sie vor der Flucht ohne Sprung liegen – so fällt die Stufe auf die Flucht zurück. `core`: Treppe/Aufzug (ausgerückter Kern bleibt).
 */
export function unreliefPoint<T extends Pt>(p: T, un: Unrelief, core = false): T {
  const f = frame(un);
  const h = un.width / 2;
  const { u, v } = f.local(p);
  for (const r of un.relief) {
    if (core && r.kind === 'core') continue;
    if (u < r.u0 - EPS || u > r.u1 + EPS) continue;
    const vs = v * r.side;
    const onStep = u < r.u0 + EPS || u > r.u1 - EPS;
    if (onStep ? vs <= h + EPS : vs < h + r.d - BAND - EPS) continue;
    // (Punkte jenseits der Flucht ohne Sprung landen auf ihr, nie dahinter)
    const back = onStep ? Math.min(r.d, vs - h) : r.d;
    return { ...p, x: p.x - f.n.x * r.side * back, y: p.y - f.n.y * r.side * back };
  }
  return p;
}

const isPt = (v: unknown): v is Pt => !!v && typeof v === 'object' && typeof (v as Pt).x === 'number' && typeof (v as Pt).y === 'number';

/** aufeinanderfolgende gleiche und kollineare Punkte eines Rings entfernen */
function cleanRing(r: Pt[]): Pt[] {
  let out = r.filter((p, i) => { const q = r[(i + 1) % r.length]!; return Math.hypot(p.x - q.x, p.y - q.y) > 0.005; });
  for (let again = true; again && out.length > 3; ) {
    again = false;
    for (let i = 0; i < out.length; i++) {
      const a = out[(i + out.length - 1) % out.length]!, b = out[i]!, c = out[(i + 1) % out.length]!;
      if (Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) < 1e-4) { out = out.filter((_, k) => k !== i); again = true; break; }
    }
  }
  return out;
}

/** Variante des Regelgeschosses für das EG zurückrücken (Bauteilmodell `model` bleibt; Fenster daraus rückt groundFloorDraw zurück) */
export function unreliefVariant(v: FpVariant, un: Unrelief): FpVariant {
  const walk = (x: unknown, key: string, core: boolean): unknown => {
    if (key === 'model' || key === 'frame') return x;
    if (isPt(x)) return unreliefPoint(x, un, core);
    if (Array.isArray(x)) {
      if (key === 'walls') {
        return x
          .map((w) => walk(w, '', core) as { a?: Pt; b?: Pt })
          .filter((w) => !isPt(w?.a) || !isPt(w?.b) || Math.hypot(w.a.x - w.b.x, w.a.y - w.b.y) > 0.05);
      }
      return x.map((y) => walk(y, key, core));
    }
    if (x && typeof x === 'object') {
      const d = x as { s?: unknown; k?: unknown; p?: unknown };
      // Möbel wandern als Ganzes zurück (reliefDTO verschiebt sie starr)
      if (d.s === 'furniture' && Array.isArray(d.p) && d.p.every(isPt)) {
        const ps = d.p as Pt[];
        const hit = ps.map((q) => unreliefPoint(q, un, core)).find((q, i) => q !== ps[i]);
        if (!hit) return x;
        const i = ps.findIndex((q) => unreliefPoint(q, un, core) === hit);
        const dx = hit.x - ps[i]!.x, dy = hit.y - ps[i]!.y;
        return { ...d, p: ps.map((q) => ({ ...q, x: q.x + dx, y: q.y + dy })) };
      }
      const o: Record<string, unknown> = {};
      // Kernzeichnung (Treppe, Aufzug) bleibt wie in reliefDTO beim ausgerückten Kern stehen; Flächen des Kerns reichen dort bis an die
      // ausgerückte Außenwand und rücken mit ihr zurück
      const c = core || (d.s === 'core' && d.k !== 'poly');
      for (const [k, y] of Object.entries(x)) o[k] = walk(y, k, c || k === 'stair' || k === 'lift');
      return o;
    }
    return x;
  };
  const out = walk(v, '', false) as FpVariant;
  return { ...out, outline: cleanRing(out.outline as Pt[]) as FpVariant['outline'] };
}

/** Sprünge eines Abschnitts (null ohne Sprünge) */
export function unreliefOf(b: BuildingObject, blockIndex: number): Unrelief | null {
  if (b.detailing.type !== 'detailed') return null;
  const bl = b.detailing.blocks?.[blockIndex] as { centerline?: Pt[]; widths?: number[]; relief?: Relief[] } | undefined;
  if (!bl?.relief?.length || bl.centerline?.length !== 2) return null;
  return { c0: bl.centerline[0]!, c1: bl.centerline[1]!, width: bl.widths?.[0] ?? (b.footprint as { width?: number }).width ?? 0, relief: bl.relief };
}

const memo = new WeakMap<object, { un: string; v: FpVariant }>();
/** EG-Pläne der Gewerbe-Abschnitte ohne Vorsprünge; Abschnitte ohne Sprünge unverändert (gleiches Objekt) */
export function groundSources<T extends { blockIndex: number; variant: FpVariant }>(b: BuildingObject, plans: readonly T[], blocks: ReadonlySet<number>): (T & { unrelief?: Unrelief })[] {
  return plans.map((p) => {
    if (!blocks.has(p.blockIndex)) return p;
    const un = unreliefOf(b, p.blockIndex);
    if (!un) return p;
    const key = JSON.stringify(un);
    const c = memo.get(p.variant);
    const v = c?.un === key ? c.v : unreliefVariant(p.variant, un);
    if (c?.un !== key) memo.set(p.variant, { un: key, v });
    return { ...p, variant: v, unrelief: un };
  });
}
