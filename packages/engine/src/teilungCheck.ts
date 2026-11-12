/**
 * Machbarkeit an den echten Feldern der Teilung (Dok. 41 Schritt 1e): zählt die durchgesteckten Felder (eine Kachel über
 * die volle Gebäudetiefe), deren Fassadenbreite außerhalb der gemessenen Spanne des Grundrissgenerators liegt
 * (feasibilityAtlas.ts). L-Felder am Kern und Wohnungen vor dem Kern werden hier noch nicht geprüft (keine Messung in
 * der passenden Feldform) und zählen als machbar.
 */
import type { Teilung } from './floorplan.js';
import { ATLAS_GRID } from './feasibilityAtlas.js';
import { atlasRange, type UnitType } from './typologies.js';

interface P2 { x: number; y: number }

export interface TeilungCheckInput {
  teilung: Teilung;
  /** Mittellinie des Blocks, gebäudelokale Meter (nur gerade Blöcke mit zwei Punkten werden geprüft) */
  centerline: P2[];
  /** Gebäudetiefe (m) */
  width: number;
  outerWallThickness: number;
  /** Giebel (freie Stirnseite) am Anfang / Ende der Mittellinie */
  startGable: boolean;
  endGable: boolean;
}

/** Anzahl der durchgesteckten Felder außerhalb der gemessenen Breiten-Spanne (0 = alle geprüften Felder machbar). */
export function teilungInfeasibleFields(i: TeilungCheckInput): number {
  if (i.centerline.length !== 2) return 0;
  const a = i.centerline[0];
  const b = i.centerline[1];
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 1e-6) return 0;
  const ux = (b.x - a.x) / len;
  const uy = (b.y - a.y) / len;
  const inner = i.width - 2 * i.outerWallThickness;
  let bad = 0;
  for (const f of i.teilung.fields) {
    if (f.rects.length !== 1) continue;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const p of f.rects[0]) {
      const dx = p.x - a.x;
      const dy = p.y - a.y;
      const u = dx * ux + dy * uy;
      const v = -dx * uy + dy * ux;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    if (v1 - v0 < inner - 0.3) continue; // nicht durchgesteckt (Wohnung vor dem Kern)
    const atStart = i.startGable && u0 <= i.outerWallThickness + 0.3;
    const atEnd = i.endGable && u1 >= len - i.outerWallThickness - 0.3;
    const range = atlasRange(atStart || atEnd ? 'head' : 'dual', f.unitType as UnitType, i.width);
    if (range === undefined) continue;
    const w = u1 - u0;
    if (range === null || w < range[0] - ATLAS_GRID / 2 || w > range[1] + ATLAS_GRID / 2) bad++;
  }
  return bad;
}
