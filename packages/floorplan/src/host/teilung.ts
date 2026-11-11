/**
 * Verankerte Teilung (Konzept Schritt 2a) → Generator-Eingabe.
 *
 * Die Engine schreibt je Block eine {@link Teilung} (Treppenkerne + Felder + Typ je Feld) in gebäude-lokalen Metern.
 * Hier wird sie über den {@link BlockFrame} des Adapters in das Plan-mm-System des Generators zurückgerechnet und in
 * den bereits committeten Vertrag {@link GenInput.fixedCores} + {@link GenInput.anchoredDivision} überführt.
 *
 * Dieses Modul importiert bewusst NICHT @plotra/engine – die {@link Teilung} ist strukturell typisiert (dieselbe Form,
 * die der Engine-Writer emittiert), damit die Host-Schicht paketfrei bleibt (wie der übrige Adapter).
 */
import type { AnchoredDivision, AnchoredField, FixedCore, Polygon, Vec2 } from '@/model';
import { AXIS_GRID_MM, GRID_MM } from '@/model';
import { ENGINE_UNIT_TO_ZI, type BlockFrame, type PtM } from './adapter';

/** Kern der Teilung, gebäude-lokale Meter (strukturell, deckt die Engine-Form). */
export interface TeilungCore {
  id: string;
  /** Kern-Rechteck als Polygon (Punkte gegen den Uhrzeigersinn) */
  rect: PtM[];
  kind: FixedCore['kind'];
}
/** Feld der Teilung (eine Einheit): eine oder mehrere Kacheln, fixer Engine-Wohnungstyp. */
export interface TeilungField {
  id: string;
  coreId: string;
  /** Engine-Wohnungstyp (Studio | 1-bed | 2-bed | 3-bed | 4-bed) */
  unitType: string;
  rects: PtM[][];
  nominalAreaM2: number;
}
/** Vom Baukörper geschriebene Teilung (gebäude-lokale Meter). */
export interface Teilung {
  schema: 'plotra-teilung/1';
  revision: number;
  cores: TeilungCore[];
  fields: TeilungField[];
  typologyId: string;
  variantId: string;
}

const snap = (mm: number): number => Math.round(mm / GRID_MM) * GRID_MM;

/**
 * Rückabbildung gebäude-lokale Meter → Plan-mm (Umkehrung von {@link planToBuilding}). `ex`/`ey` sind orthonormal,
 * also ist die Basis durch Skalarprodukt invertierbar.
 */
export function buildingToPlan(p: PtM, f: BlockFrame): Vec2 {
  const dx = p.x - f.origin.x;
  const dy = p.y - f.origin.y;
  const u = dx * f.ex.x + dy * f.ex.y; // Projektion auf +x
  const v = dx * f.ey.x + dy * f.ey.y; // Projektion auf +y
  return { x: snap((u - f.shift.x) * 1000), y: snap((v - f.shift.y) * 1000) };
}

/** Achsparalleles Hüllrechteck (Plan-mm, gegen den Uhrzeigersinn) über alle Punkte der Feld-Kacheln. */
function boundingPolygon(rectsPlan: Vec2[][]): Polygon {
  const pts = rectsPlan.flat();
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = Math.min(...ys);
  const y1 = Math.max(...ys);
  return { outer: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] };
}

/**
 * Teilung → verankerte Generator-Eingabe. Die Kern-Rechtecke werden als {@link FixedCore}-Polygone (Plan-mm)
 * übergeben; jedes Feld wird zu einem {@link AnchoredField} mit achsparallelem Feld-Rechteck (Plan-mm) und fixem
 * Zimmertyp ({@link ENGINE_UNIT_TO_ZI}). `tolMm` ist {@link AXIS_GRID_MM} (±1 Achsraster, 625 mm).
 * Felder mit unbekanntem Engine-Typ werden übersprungen.
 */
export function teilungToAnchored(teilung: Teilung, frame: BlockFrame): { fixedCores: FixedCore[]; anchoredDivision: AnchoredDivision } {
  const toPlanPoly = (rect: PtM[]): Polygon => ({ outer: rect.map((p) => buildingToPlan(p, frame)) });
  const fixedCores: FixedCore[] = teilung.cores.map((c) => ({ id: c.id, polygon: toPlanPoly(c.rect), kind: c.kind }));
  const fields: AnchoredField[] = [];
  for (const f of teilung.fields) {
    const unitType = ENGINE_UNIT_TO_ZI[f.unitType];
    if (!unitType) continue; // unbekannter Typ (dürfte nicht vorkommen) – Feld wird nicht verankert
    const rectsPlan = f.rects.map((r) => r.map((p) => buildingToPlan(p, frame)));
    if (!rectsPlan.some((r) => r.length)) continue;
    fields.push({ rect: boundingPolygon(rectsPlan), unitType });
  }
  return { fixedCores, anchoredDivision: { fields, tolMm: AXIS_GRID_MM } };
}
