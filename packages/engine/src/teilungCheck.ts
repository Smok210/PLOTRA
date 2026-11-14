/**
 * Machbarkeit an den echten Feldern der Teilung (Dok. 41 Schritt 1e): zählt die Felder, für die der Grundrissgenerator
 * nach Messung keinen Grundriss findet. Grundlage ist der Atlas auf echten Engine-Abschnitten (sectionAtlas.ts, alle
 * Feldarten, Gebäudetiefe 12–14,5 m); außerhalb dieser Tiefen gilt für durchgesteckte Felder die ältere Messung
 * (feasibilityAtlas.ts), übrige Felder zählen dort als machbar. Unbekannte Zellen zählen als machbar.
 */
import type { Teilung, TeilungFit } from './floorplan.js';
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
  /** Eckabschnitt: Anzahl verletzter Eckregeln (cornerDivision); 0 = regelkonforme Eckteilung */
  cornerViolations?: number;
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
  // außerhalb des gemessenen Breitenbereichs (bis 6 m darüber oder darunter): Status der äußersten gemessenen Breite –
  // ein noch breiteres bzw. schmaleres Feld verhält sich wie der Rand (z. B. 4-Zi-L-Feld mit 17 m)
  const all = [...row.ok, ...row.bad];
  if (all.length) {
    const lo = Math.min(...all);
    const hi = Math.max(...all);
    if (w > hi && w - hi <= 6) return has(row.ok, hi);
    if (w < lo && lo - w <= 6) return has(row.ok, lo);
  }
  return undefined;
}

/** Breiten-Spanne (m) der machbaren Zellen einer Feldart/eines Typs bei der nächstgelegenen gemessenen Tiefe; null = keine machbare Zelle; undefined = keine Messung */
export function sectionRange(kind: SectionKind, unitType: UnitType, depthM: number): [number, number] | null | undefined {
  const rows = SECTION_ATLAS[kind]?.[unitType];
  if (!rows || !rows.length) return undefined;
  let row = rows[0];
  for (const r of rows) if (Math.abs(r.depth - depthM) < Math.abs(row.depth - depthM) - 1e-9) row = r;
  if (Math.abs(row.depth - depthM) > 1.0) return undefined;
  if (!row.ok.length) return null;
  return [Math.min(...row.ok), Math.max(...row.ok)];
}

/** Feldart, Breite und Tiefe eines Felds wie in teilungInfeasibleFields; null, wenn der Block nicht gerade ist oder das Feld keine Kachel hat */
export function classifyField(i: TeilungCheckInput, field: Teilung['fields'][number]): { kind: SectionKind; widthM: number; depthM: number; through: boolean; atGable: boolean } | null {
  if (i.centerline.length !== 2) return null;
  const a = i.centerline[0];
  const b = i.centerline[1];
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < 1e-6) return null;
  const f = field;
  if (!f.rects.length) return null;
  const ux = (b.x - a.x) / len;
  const uy = (b.y - a.y) / len;
  const inner = i.width - 2 * i.outerWallThickness;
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
  // L-Feld am Längskern (schmaler Kern, Zweispänner) hat andere Grenzen als am Querkern → eigene Feldart 'Ll'
  const core = i.teilung.cores.find((c) => c.id === f.coreId) ?? i.teilung.cores[0];
  let coreW = Infinity;
  let coreSide = false;
  if (core) {
    let c0 = Infinity, c1 = -Infinity, cv0 = Infinity, cv1 = -Infinity;
    for (const p of core.rect) {
      const u = (p.x - a.x) * ux + (p.y - a.y) * uy;
      const v = -(p.x - a.x) * uy + (p.y - a.y) * ux;
      c0 = Math.min(c0, u); c1 = Math.max(c1, u); cv0 = Math.min(cv0, v); cv1 = Math.max(cv1, v);
    }
    coreW = c1 - c0;
    // Feld auf der Fassadenseite des Kerns (überlappt den Kern in der Tiefe) oder davor an der Gegenfassade
    coreSide = Math.min(v1, cv1) - Math.max(v0, cv0) > 0.5;
  }
  const kind: SectionKind = f.rects.length >= 2 ? (coreW < 4 ? 'Ll' : 'L') : through ? (atGable ? 'head' : 'dual') : atGable ? 'corner' : 'single';
  // der Generator misst bis zur Wandachse: Tiefe + 0,3 (durchgesteckt, beide Fassaden) bzw. + 0,15 (eine Fassade)
  // Tiefe wie sie der Generator sieht (bis zur Wandachse der Fassade; die Mittelwand legt er an die Kernkante):
  // durchgesteckt + 0,3; neben dem Kern − 0,15 (die 0,3 m Kernwand der Engine entfällt); vor dem Kern + 0,45
  const depthM = through || f.rects.length >= 2 ? depth + 0.3 : coreSide ? depth - 0.15 : depth + 0.45;
  return { kind, widthM: w, depthM, through, atGable };
}

/** Schreibt `fit` an jedes Feld der Teilung, für das eine Messung vorliegt (Gebäudetiefe im gemessenen Bereich). */
export function annotateTeilungFit(i: TeilungCheckInput): void {
  // Laubengang: die Messungen gelten für Spänner-Felder (Kern am Podest), nicht für Wohnungen an der Galerie
  if (i.teilung.access === 'laubengang') return;
  if (i.centerline.length === 3) {
    // Eckabschnitte: regelkonforme Eckteilung (cornerDivision, Regeln A–D) plant der Generator (Eckprüfstand 5/5);
    // nur die Rückfall-Teilung mit verletzten Eckregeln bekommt die rote Ampel
    if ((i.cornerViolations ?? 0) > 0) for (const f of i.teilung.fields) f.fit = { ok: false, kind: 'Ecke', widthM: 0, depthM: 0, range: null };
    return;
  }
  if (i.centerline.length !== 2) return;
  if (!(i.width >= SECTION_ATLAS_WIDTH[0] - 1e-6 && i.width <= SECTION_ATLAS_WIDTH[1] + 1e-6)) return;
  const r2 = (x: number): number => Math.round(x * 100) / 100;
  for (const f of i.teilung.fields) {
    const c = classifyField(i, f);
    if (!c) continue;
    const res = sectionFeasible(c.kind, f.unitType as UnitType, c.widthM, c.depthM);
    if (res === undefined) continue;
    const fit: TeilungFit = { ok: res, kind: c.kind, widthM: r2(c.widthM), depthM: r2(c.depthM), range: sectionRange(c.kind, f.unitType as UnitType, c.depthM) ?? null };
    f.fit = fit;
  }
}

/** Anzahl der Felder, für die nach Messung kein Grundriss gefunden wird (0 = alle geprüften Felder machbar). */
export function teilungInfeasibleFields(i: TeilungCheckInput): number {
  // Laubengang: die Ampel steht schon am Feld (planBlock, Messung laubengang.ts)
  if (i.teilung.access === 'laubengang') return i.teilung.fields.filter((f) => f.fit && !f.fit.ok).length;
  const measured = i.width >= SECTION_ATLAS_WIDTH[0] - 1e-6 && i.width <= SECTION_ATLAS_WIDTH[1] + 1e-6;
  let bad = 0;
  for (const f of i.teilung.fields) {
    const c = classifyField(i, f);
    if (!c) continue;
    if (measured) {
      const res = sectionFeasible(c.kind, f.unitType as UnitType, c.widthM, c.depthM);
      if (res === false) bad++;
      continue;
    }
    if (f.rects.length !== 1 || !c.through) continue;
    const range = atlasRange(c.atGable ? 'head' : 'dual', f.unitType as UnitType, i.width);
    if (range === undefined) continue;
    if (range === null || c.widthM < range[0] - ATLAS_GRID / 2 || c.widthM > range[1] + ATLAS_GRID / 2) bad++;
  }
  return bad;
}
