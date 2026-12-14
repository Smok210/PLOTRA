import { describe, expect, it } from 'vitest';
import { DEFAULT_BLOCK_PLAN_CONFIG, getVariants, planBlock } from '../src/index.js';
import { cornerPairOk, cornerLegMaxFirst, cornerLegMaxSecond, segmentRun } from '../src/segmentation.js';
import { GENERIC_ID, chooseFamily, usesGeneric } from '../src/typologies.js';

const cfg = DEFAULT_BLOCK_PLAN_CONFIG;
const cornerPlan = (a: number, b: number, width = 13, vi = 0) =>
  planBlock({
    centerline: [{ x: 0, y: a }, { x: 0, y: 0 }, { x: b, y: 0 }], width, typologyId: 'AF3_c_corner', variantId: String(vi + 1), units: getVariants('AF3_c_corner')[vi].units,
    numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3, floorFunctionIds: Array(5).fill('apartments'), startGable: false, endGable: false,
    blockIndex: 0, buildingId: 't', cfg,
  });

/** geringste Zahl verletzter Eckregeln über die ersten Eckvarianten (die Variantenwahl nimmt die beste) */
const minViolations = (a: number, b: number, width = 13): number =>
  Math.min(...['AF3_c_corner', 'AF3_cm_corner'].flatMap((typ) => getVariants(typ).slice(0, 20).map((_, vi) => cornerPlanT(typ, a, b, width, vi).cornerViolations)));
const cornerPlanT = (typ: string, a: number, b: number, width: number, vi: number) =>
  planBlock({
    centerline: [{ x: 0, y: a }, { x: 0, y: 0 }, { x: b, y: 0 }], width, typologyId: typ, variantId: String(vi + 1), units: getVariants(typ)[vi]!.units,
    numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3, floorFunctionIds: Array(5).fill('apartments'), startGable: false, endGable: false,
    blockIndex: 0, buildingId: 't', cfg,
  });

describe('Eckschenkel: Fenster je Schenkelpaar und Tiefe (Messung 12.11.2026)', () => {
  it('bei Tiefe 13 m: (17; 12,5) und (16,5; 13,5) ohne regelkonforme Teilung, (16,35; 12,5) und (14; 12) mit (Messung 13.11.2026, Eingänge am Podest)', () => {
    // die Segmentierung meidet diese Paare weiter; die Eckteilung findet seit 13.12.2026 (Leipziger 1: Schnitte im Stück vor dem Kern als
    // Rückfall, cornerDivision leftCuts) auch dort eine regelkonforme Teilung – der Prüfstand gezeichnet plant beide (Eckmess L)
    for (const [a, b] of [[17, 12.5], [16.5, 13.5]] as const) {
      expect(cornerPairOk(13, a, b)).toBe(false);
      expect(minViolations(a, b), `${a}/${b}`).toBe(0);
    }
    for (const [a, b] of [[16.35, 12.5], [14, 12]] as const) {
      expect(cornerPairOk(13, a, b)).toBe(true);
      expect(minViolations(a, b), `${a}/${b}`).toBe(0);
    }
  });
  it('das Fenster hängt von der Tiefe ab: tiefere Gebäude, kürzere Schenkel', () => {
    expect(cornerLegMaxSecond(13, 12)).toBe(12.5);
    expect(cornerLegMaxSecond(14, 12)).toBeLessThan(12.5);
    expect(cornerLegMaxFirst(14)).toBeLessThan(cornerLegMaxFirst(13));
    expect(minViolations(16, 12.5, 13.5)).toBe(0); // seit 13.12.2026 mit Schnitten vor dem Kern (siehe oben)
  });
  it('Schenkel unter 10,5 m haben keine Eckteilung mit Kern in der Innenecke', () => {
    expect(cornerPairOk(13, 9, 11.35)).toBe(false);
    expect(cornerPairOk(13, 11.35, 10)).toBe(false);
    expect(cornerPairOk(13, 11.35, 11.35)).toBe(true);
  });
  it('segmentRun kürzt am freien Ende, wenn das Paar nicht teilbar ist (L-Lauf 18,5 + 13,5 m)', () => {
    const pts = [{ x: 0, y: 18.5 }, { x: 0, y: 0 }, { x: 13.5, y: 0 }];
    const blocks = segmentRun(pts, false, 13, cfg, { start: true, end: true })!;
    expect(blocks.length).toBe(1);
    const c = blocks[0].centerline;
    const a = Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y);
    const b = Math.hypot(c[2].x - c[1].x, c[2].y - c[1].y);
    expect(cornerPairOk(13, a, b), `${a}/${b}`).toBe(true);
    expect(a).toBeLessThanOrEqual(12 + 1e-6); // Giebel am ersten Schenkel
    expect(b).toBeLessThanOrEqual(12.5 + 1e-6); // Giebel am zweiten Schenkel
  });
  it('lange Läufe behalten den Sollschenkel, der Rest wird gerader Abschnitt', () => {
    const pts = [{ x: 0, y: 60 }, { x: 0, y: 0 }, { x: 40, y: 0 }];
    const blocks = segmentRun(pts, false, 13, cfg, { start: true, end: true })!;
    const corner = blocks.find((b) => b.corner)!;
    const c = corner.centerline;
    expect(Math.hypot(c[1].x - c[0].x, c[1].y - c[0].y)).toBeCloseTo(11.35, 2);
    expect(Math.hypot(c[2].x - c[1].x, c[2].y - c[1].y)).toBeCloseTo(11.35, 2);
    expect(blocks.filter((b) => !b.corner).length).toBeGreaterThan(1);
  });
});

describe('Gebäudetiefe 11,5 m (durchgesteckte Wohnungen ab 11 m)', () => {
  it('11,5 m ist nicht mehr Generic; gerade Abschnitte und Eckmodule bekommen eine Familie', () => {
    expect(usesGeneric(11.5)).toBe(false);
    expect(usesGeneric(10.9)).toBe(true);
    expect(chooseFamily({ width: 11.5, length: 21, startGable: false, endGable: false, corner: false })).not.toBe(GENERIC_ID);
    expect(chooseFamily({ width: 11.5, length: 12.5, startGable: false, endGable: false, corner: false })).toBe('AO2_k');
    expect(chooseFamily({ width: 11.5, length: 22.7, startGable: false, endGable: false, corner: true })).toMatch(/corner$/);
  });
  it('Eckmodul bei 11,5 m: Teilung mit Eckkern und regelkonform', () => {
    const p = cornerPlan(11.35, 11.35, 11.5);
    expect(p.teilung?.cores.length).toBe(1);
    expect(p.cornerViolations).toBe(0);
  });
});
