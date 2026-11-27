/**
 * Aufzugstür (Nutzer 26.11.2026): jeder Aufzug bekommt eine Tür mit 0,90 m lichter Breite in der Schachtwand zum Podest, davor eine
 * freie Bewegungsfläche von 1,50 m Durchmesser (DIN 18040-2 4.3.3, Rollstuhl). Geometrie aus Schacht (`liftRect`, innen) und Podest
 * (`landing`) des Kerns, LOCAL in mm.
 */
import type { CoreLayout, Mm, Rect, Vec2 } from '@/model';

/** lichte Breite der Aufzugstür */
export const LIFT_DOOR_MM = 900;
/** Durchmesser der freien Bewegungsfläche vor der Tür */
export const LIFT_TURN_MM = 1500;
/** größter Abstand Schacht ↔ Podest (Schachtwand dazwischen) */
const MAX_WALL_MM = 400;

export interface LiftDoor {
  /** Seite des Schachts mit der Tür (S = y0, N = y1, W = x0, E = x1) */
  side: 'S' | 'N' | 'W' | 'E';
  /** Türmitte auf der Schachtkante (innen) */
  center: Vec2;
  /** Mitte der Strecke längs der Kante (x bei S/N, y bei W/E) */
  t: Mm;
  /** Kante des Schachts (y bei S/N, x bei W/E) und Kante des Podests auf der Türseite */
  edge: Mm;
  landingEdge: Mm;
  /** freie Tiefe und Breite des Podests vor der Tür (um die Türmitte) */
  depth: Mm;
  width: Mm;
}

/** Tür des Aufzugs eines Kerns: die Schachtseite mit der längsten Überdeckung zum Podest; null ohne Aufzug bzw. ohne Podest daneben */
export function liftDoorOf(core: Pick<CoreLayout, 'liftRect' | 'landing'>): LiftDoor | null {
  const L = core.liftRect, P = core.landing;
  if (!L || !P) return null;
  const cands: LiftDoor[] = [];
  const along = (a0: Mm, a1: Mm, b0: Mm, b1: Mm): [Mm, Mm] => [Math.max(a0, b0), Math.min(a1, b1)];
  const push = (side: LiftDoor['side'], gap: Mm, ov: [Mm, Mm], edge: Mm, landingEdge: Mm, depth: Mm, span: [Mm, Mm]) => {
    if (gap < -1 || gap > MAX_WALL_MM || ov[1] - ov[0] < LIFT_DOOR_MM) return;
    const t = Math.round((ov[0] + ov[1]) / 2);
    const width = 2 * Math.min(t - span[0], span[1] - t);
    const center = side === 'S' || side === 'N' ? { x: t, y: edge } : { x: edge, y: t };
    cands.push({ side, center, t, edge, landingEdge, depth, width });
  };
  push('N', P.y0 - L.y1, along(L.x0, L.x1, P.x0, P.x1), L.y1, P.y0, P.y1 - P.y0, [P.x0, P.x1]);
  push('S', L.y0 - P.y1, along(L.x0, L.x1, P.x0, P.x1), L.y0, P.y1, P.y1 - P.y0, [P.x0, P.x1]);
  push('E', P.x0 - L.x1, along(L.y0, L.y1, P.y0, P.y1), L.x1, P.x0, P.x1 - P.x0, [P.y0, P.y1]);
  push('W', L.x0 - P.x1, along(L.y0, L.y1, P.y0, P.y1), L.x0, P.x1, P.x1 - P.x0, [P.y0, P.y1]);
  if (!cands.length) return null;
  // die Seite mit der größten freien Fläche davor
  cands.sort((a, b) => Math.min(b.depth, b.width) - Math.min(a.depth, a.width) || a.side.localeCompare(b.side));
  return cands[0]!;
}

/** Strecke der Türöffnung längs der Kante (lichte Breite) */
export function liftDoorSpan(d: LiftDoor): [Mm, Mm] {
  return [d.t - LIFT_DOOR_MM / 2, d.t + LIFT_DOOR_MM / 2];
}

/** ist ein Rechteck (Schacht, Podest) gültig */
export const rectOk = (r: Rect | undefined): r is Rect => !!r && r.x1 > r.x0 && r.y1 > r.y0;
