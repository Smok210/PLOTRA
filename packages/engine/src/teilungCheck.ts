/**
 * Machbarkeit an den echten Feldern der Teilung (Dok. 41 Schritt 1e): zählt die Felder, für die der Grundrissgenerator
 * nach Messung keinen Grundriss findet. Grundlage ist der Atlas auf echten Engine-Abschnitten (sectionAtlas.ts, alle
 * Feldarten, Gebäudetiefe 12–14,5 m); außerhalb dieser Tiefen gilt für durchgesteckte Felder die ältere Messung
 * (feasibilityAtlas.ts), übrige Felder zählen dort als machbar. Unbekannte Zellen zählen als machbar.
 */
import type { Teilung } from './floorplan.js';
import { ATLAS_GRID } from './feasibilityAtlas.js';
import { SECTION_ATLAS, SECTION_ATLAS_GRID, SECTION_ATLAS_WIDTH, type SectionKind } from './sectionAtlas.js';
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

const bucket = (x: number): number => Math.round((Math.round(x / SECTION_ATLAS_GRID) * SECTION_ATLAS_GRID) * 1000) / 1000;

/** true = machbar, false = nicht machbar, undefined = keine Messung für diese Zelle */
export function sectionFeasible(kind: SectionKind, unitType: UnitType, widthM: number, depthM: number): boolean | undefined {
  const rows = SECTION_ATLAS[kind]?.[unitType];
  if (!rows || !rows.length) return undefined;
  let row = rows[0];
  for (const r of rows) if (Math.abs(r.depth - depthM) < Math.abs(row.depth - depthM) - 1e-9) row = r;
  if (Math.abs(row.depth - depthM) > 1.0) return undefined;
  const w = bucket(widthM);
  const has = (list: number[], v: number): boolean => list.some((q) => Math.abs(q - v) < 1e-6);
  if (has(row.ok, w)) return true;
  if (has(row.bad, w)) return false;
  // Nachbarzelle (ein Rasterschritt), sonst unbekannt
  for (const v of [w - SECTION_ATLAS_GRID, w + SECTION_ATLAS_GRID]) {
    if (has(row.ok, v)) return true;
    if (has(row.bad, v)) return false;
  }
  return undefined;
}

/** Anzahl der Felder, für die nach Messung kein Grundriss gefunden wird (0 = alle geprüften Felder machbar). */
export function teilungInfeasibleFields(i: TeilungCheckInput): number {
  if (i.centerline.length !== 2) return 0;
  const a = i.centerline[0];
  const b = i.centerline[1];
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 1e-6) return 0;
  const ux = (b.x - a.x) / len;
  const uy = (b.y - a.y) / len;
  const inner = i.width - 2 * i.outerWallThickness;
  const measured = i.width >= SECTION_ATLAS_WIDTH[0] - 1e-6 && i.width <= SECTION_ATLAS_WIDTH[1] + 1e-6;
  let bad = 0;
  for (const f of i.teilung.fields) {
    if (!f.rects.length) continue;
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const rect of f.rects) for (const p of rect) {
      const dx = p.x - a.x;
      const dy = p.y - a.y;
      const u = dx * ux + dy * uy;
      const v = -dx * uy + dy * ux;
      u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v);
    }
    const w = u1 - u0;
    const depth = v1 - v0;
    const through = depth >= inner - 0.3;
    const atGable = (i.startGable && u0 <= i.outerWallThickness + 0.3) || (i.endGable && u1 >= len - i.outerWallThickness - 0.3);
    const kind: SectionKind = f.rects.length >= 2 ? 'L' : through ? (atGable ? 'head' : 'dual') : atGable ? 'corner' : 'single';
    if (measured) {
      // der Generator misst bis zur Wandachse: Tiefe + 0,3 (durchgesteckt) bzw. + 0,25 (vor dem Kern)
      const res = sectionFeasible(kind, f.unitType as UnitType, w, depth + (through || f.rects.length >= 2 ? 0.3 : 0.25));
      if (res === false) bad++;
      continue;
    }
    if (f.rects.length !== 1 || !through) continue;
    const range = atlasRange(atGable ? 'head' : 'dual', f.unitType as UnitType, i.width);
    if (range === undefined) continue;
    if (range === null || w < range[0] - ATLAS_GRID / 2 || w > range[1] + ATLAS_GRID / 2) bad++;
  }
  return bad;
}
