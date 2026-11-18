// Live-Maße beim Bearbeiten (Grundriss-Editor): aus der Operation, die gerade gezogen wird, und dem Modell mit dieser Vorschau.
//  - Wand (verschieben und einfügen): lichte Tiefe der Räume beiderseits, senkrecht zur Wand in ihrer Mitte
//  - Möbel: Abstand jeder Seite zur nächsten Wandfläche davor (bis MAX_REACH_M)
//  - Tür und Fenster: Pfeiler links und rechts (lichter Abstand zur nächsten Öffnung, anstoßenden Wand bzw. zum Wandende)
// Ergebnis in gebäudelokalen Metern; gezeichnet von PlanLiveDims.svelte.

import { fpModelToBuilding, fpWallPoint, type FpModel, type FpModelPt, type FpModelWall, type FpUnit, type PtM } from './floorPlanDto';
import type { PlanOp } from './planEditTypes';
import { furnitureRect } from './planEdit';
import { roomDepths } from './planWall';
import { openingPiers, windowPartner } from './planOpening';

/** Maßkette: von a nach b, Wert in m */
export interface LiveDim { a: PtM; b: PtM; value: number }

/** weiter entfernte Wände zeigen die Möbelmaße nicht mehr */
export const MAX_REACH_M = 4;
/** Abstand der Pfeilermaße von der Wandfläche */
const PIER_OFF_M = 0.3;

const r3 = (n: number): number => Math.round(n * 1000) / 1000;

function axis(w: FpModelWall): { len: number; ex: number; ey: number } {
  const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1];
  const len = Math.hypot(dx, dy) || 1;
  return { len, ex: dx / len, ey: dy / len };
}

/** Seite (+1 links der Achse a→b, −1 rechts), auf der ein Punkt liegt */
function sideOf(w: FpModelWall, p: FpModelPt | undefined): 1 | -1 {
  if (!p) return 1;
  const { ex, ey } = axis(w);
  return (p[0] - w.a[0]) * -ey + (p[1] - w.a[1]) * ex >= 0 ? 1 : -1;
}

/** Pfeilermaße einer Öffnung auf ihrer Wand, auf der Seite `side` neben der Wand */
function pierDims(part: FpModel, wallId: string, t: number, width: number, exclude: Set<string>, side: 1 | -1): LiveDim[] {
  const w = part.walls.find((x) => x.id === wallId);
  const pr = w ? openingPiers(part, wallId, t, width, exclude) : null;
  if (!w || !pr) return [];
  const off = side * (w.thickness / 2 + PIER_OFF_M);
  const B = (tt: number) => fpModelToBuilding(part.frame, fpWallPoint(w, tt, off));
  const out: LiveDim[] = [];
  if (pr.left > 0.0005) out.push({ a: B(pr.lo), b: B(t - width / 2), value: pr.left });
  if (pr.right > 0.0005) out.push({ a: B(t + width / 2), b: B(pr.hi), value: pr.right });
  return out;
}

/** Abstand vom Punkt p in Richtung d (Einheitsvektor) bis zur nächsten Wandfläche; null ohne Treffer in Reichweite */
function rayToWall(part: FpModel, p: FpModelPt, d: FpModelPt): number | null {
  let best = Infinity;
  for (const w of part.walls) {
    if (!(w.thickness > 0) || w.kind === 'virtuell') continue;
    const { len, ex, ey } = axis(w);
    const den = d[0] * -ey + d[1] * ex; // Anteil des Strahls quer zur Wand
    if (Math.abs(den) < 1e-6) continue;
    // Seite liegt an der Wand an (Rückseite an der Bezugswand): diese Wand zählt nicht, sonst träfe der Strahl ihre Rückfläche
    const px = p[0] - w.a[0], py = p[1] - w.a[1], ps = px * ex + py * ey;
    if (Math.abs(px * -ey + py * ex) <= w.thickness / 2 + 0.005 && ps >= -w.thickness / 2 && ps <= len + w.thickness / 2) continue;
    for (const face of [w.thickness / 2, -w.thickness / 2]) {
      // Fläche: a + n·face + e·s, s ∈ [0, len]
      const ox = w.a[0] - ey * face - p[0], oy = w.a[1] + ex * face - p[1];
      const k = (ox * -ey + oy * ex) / den;
      if (k < 0.005 || k >= best) continue;
      const hx = p[0] + d[0] * k - w.a[0], hy = p[1] + d[1] * k - w.a[1];
      const s = hx * ex + hy * ey;
      if (s < -w.thickness / 2 || s > len + w.thickness / 2) continue;
      best = k;
    }
  }
  return best <= MAX_REACH_M ? best : null;
}

/** Live-Maße zur gezogenen Operation `op` im Modell `parts` (mit dieser Operation angewandt) */
export function liveDims(parts: readonly FpModel[], units: readonly FpUnit[], op: PlanOp | null): LiveDim[] {
  if (!op) return [];
  switch (op.op) {
    case 'wall.move':
    case 'wall.add': {
      const part = parts.find((p) => p.walls.some((w) => w.id === op.id));
      const w = part?.walls.find((x) => x.id === op.id);
      if (!part || !w) return [];
      const { len, ex, ey } = axis(w);
      const dep = roomDepths(part, units, w.id);
      const out: LiveDim[] = [];
      for (const [side, x] of [[1, dep.left], [-1, dep.right]] as const) {
        if (!x) continue;
        const face = side * (w.thickness / 2);
        const a = fpWallPoint(w, len / 2, face);
        const b: FpModelPt = [a[0] - ey * side * x.depth, a[1] + ex * side * x.depth];
        out.push({ a: fpModelToBuilding(part.frame, a), b: fpModelToBuilding(part.frame, b), value: x.depth });
      }
      return out;
    }
    case 'furniture.move':
    case 'furniture.add':
    case 'furniture.swap': {
      const part = parts.find((p) => p.furniture.some((f) => f.id === op.id));
      const f = part?.furniture.find((x) => x.id === op.id);
      const rect = part && f ? furnitureRect(part, f) : null;
      if (!part || !rect) return [];
      const c: FpModelPt = [rect.reduce((s, p) => s + p[0], 0) / 4, rect.reduce((s, p) => s + p[1], 0) / 4];
      const out: LiveDim[] = [];
      for (let i = 0; i < 4; i++) {
        const p = rect[i]!, q = rect[(i + 1) % 4]!;
        const m: FpModelPt = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2];
        const l = Math.hypot(m[0] - c[0], m[1] - c[1]) || 1;
        const d: FpModelPt = [(m[0] - c[0]) / l, (m[1] - c[1]) / l];
        const k = rayToWall(part, m, d);
        if (k === null) continue;
        out.push({ a: fpModelToBuilding(part.frame, m), b: fpModelToBuilding(part.frame, [m[0] + d[0] * k, m[1] + d[1] * k]), value: r3(k) });
      }
      return out;
    }
    case 'door.move':
    case 'door.add':
    case 'door.rehost':
    case 'door.set': {
      const part = parts.find((p) => p.doors.some((d) => d.id === op.id));
      const d = part?.doors.find((x) => x.id === op.id);
      if (!part || !d) return [];
      const w = part.walls.find((x) => x.id === d.wallId);
      const into = d.swingInto ? part.rooms.find((r) => r.id === d.swingInto)?.at : undefined;
      return w ? pierDims(part, d.wallId, d.t, d.width, new Set([d.id]), sideOf(w, into)) : [];
    }
    case 'window.move':
    case 'window.add':
    case 'window.resize': {
      const part = parts.find((p) => p.windows.some((f) => f.id === op.id));
      const f = part?.windows.find((x) => x.id === op.id);
      if (!part || !f) return [];
      const w = part.walls.find((x) => x.id === f.wallId);
      const partner = windowPartner(part, f);
      const room = f.roomId ? part.rooms.find((r) => r.id === f.roomId)?.at : undefined;
      return w ? pierDims(part, f.wallId, f.t, f.width, new Set(partner ? [f.id, partner.id] : [f.id]), sideOf(w, room)) : [];
    }
    default:
      return [];
  }
}
