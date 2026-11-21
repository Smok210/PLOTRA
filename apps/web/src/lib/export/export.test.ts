import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dxfLayerName, dxfText, floorPlanDXF, setFloorPlanDetail, sitePlanDXF, writeDXF } from './dxf';
import { buildingsCSV, toCSV } from './tables';
import { planWindow, roman, scaleBarLength, sitePlanModel, sitePlanSVG } from '../workspace/sitePlan';
import { parseFpModel, type FpVariant } from '../workspace/floorPlanDto';
import { applyPlanOps } from '../workspace/planEdit';
import type { BuildingObject, PlotraObject } from '../types';

const T = { position: { x: 0, y: 0 }, rotation: 0 };
const sq = (x: number, y: number, s: number) => ({ type: 'polygon' as const, polygon: [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }] });
const objects = [
  { id: 'site', type: 'zone', footprint: sq(0, 0, 100), transformation: T, properties: { type: 'site-boundary', isVisible: true, isLocked: false } },
  { id: 'b1', type: 'building', footprint: sq(10, 10, 20), transformation: T, properties: { isVisible: true, isLocked: false }, detailing: { type: 'volume', height: 12, functionId: 'f' } },
  { id: 'hidden', type: 'building', footprint: sq(60, 60, 20), transformation: T, properties: { isVisible: false, isLocked: false }, detailing: { type: 'volume', height: 12, functionId: 'f' } },
  { id: 't1', type: 'tree', transformation: { position: { x: 50, y: 50 }, rotation: 0 }, properties: { isVisible: true, isLocked: false } }
] as unknown as PlotraObject[];

describe('site plan model', () => {
  const m = sitePlanModel(objects, { floors: new Map([['b1', 4]]), context: [{ id: 'c1', polygon: sq(120, 0, 10).polygon, height: 9, base: 0 }, { id: 'far', polygon: sq(900, 900, 10).polygon, height: 9, base: 0 }, { id: 'under', polygon: sq(15, 15, 5).polygon, height: 9, base: 0 }] });
  it('keeps visible objects, bounds from the site boundary, nearby context only', () => {
    expect(m.shapes.map((s) => s.id)).toEqual(['c1', 'b1', 'site']);
    expect(m.bounds).toEqual({ minX: 0, minY: 0, maxX: 100, maxY: 100 });
    // Außenanlagen (Dok. 73) ersetzen den Generator-Baum auf dem Grundstück durch Hofbäume; ausgeschaltet bleibt er allein
    expect(m.trees.length).toBeGreaterThan(1);
    const off = objects.map((o) => (o.id === 'site' ? { ...o, properties: { ...o.properties, outdoor: { enabled: false } } } : o)) as typeof objects;
    expect(sitePlanModel(off).trees).toHaveLength(1);
    expect(m.shapes.find((s) => s.id === 'b1')?.floors).toBe(4);
  });
  it('window has the requested aspect and contains the site', () => {
    const w = planWindow(m.bounds, 1.5);
    expect(w.w / w.h).toBeCloseTo(1.5);
    expect(w.x).toBeLessThan(0);
    expect(w.x + w.w).toBeGreaterThan(100);
  });
  it('draws svg with floors, scale bar and north arrow', () => {
    const svg = sitePlanSVG(m, { title: 'Plan <A>' });
    expect(svg).toContain('>IV</text>');
    expect(svg).toContain('id="scale"');
    expect(svg).toContain('id="north"');
    expect(svg).toContain('Plan &lt;A&gt;');
    expect(sitePlanSVG(m, { standalone: true })).toContain('xmlns="http://www.w3.org/2000/svg"');
  });
  it('helpers', () => {
    expect(roman(4)).toBe('IV');
    expect(roman(12)).toBe('XII');
    expect(roman(0)).toBe('');
    expect(scaleBarLength(140)).toBe(25);
    expect(scaleBarLength(40)).toBe(5);
  });
});

describe('dxf', () => {
  it('writes a valid R12 skeleton with layers and closed polylines', () => {
    const dxf = writeDXF([{ kind: 'polyline', layer: 'A', pts: [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }] }, { kind: 'text', layer: 'T', x: 0, y: 0, height: 1, text: 'Größe' }], [{ name: 'A', color: 3 }]);
    const lines = dxf.split('\r\n');
    expect(lines.length % 2).toBe(1); // code/value pairs + trailing newline
    expect(dxf).toContain('AC1009');
    expect(dxf.trimEnd().endsWith('EOF')).toBe(true);
    expect(dxf.match(/VERTEX/g)).toHaveLength(3);
    expect(dxf).toContain('Gr\\U+00F6\\U+00DFe');
    // layer table: 0, A (declared) and T (used, undeclared)
    expect(dxf.match(/\r\nLAYER\r\n/g)).toHaveLength(4);
  });
  it('site plan: layers per kind, context only on request', () => {
    const m = sitePlanModel(objects, { floors: new Map([['b1', 4]]), context: [{ id: 'c1', polygon: sq(120, 0, 10).polygon, height: 9, base: 0 }] });
    const dxf = sitePlanDXF(m);
    expect(dxf).toContain('HK_GEBAEUDE');
    expect(dxf).toContain('HK_GRUNDSTUECK');
    expect(dxf).toContain('HK_BAEUME');
    expect(dxf).not.toContain('HK_UMGEBUNG');
    expect(sitePlanDXF(m, { context: true })).toContain('HK_UMGEBUNG');
  });
  it('names and text', () => {
    expect(dxfLayerName('Grün & Straße')).toBe('GRUN_STRASSE');
    expect(dxfText('abc')).toBe('abc');
  });
  it('floor plans: sections with a detailed (edited) plan are written from it – units, rooms and walls of the model', async () => {
    const eng = await import('@plotra/engine');
    const raw = {
      id: 'b1', type: 'building',
      footprint: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: 48, y: 0 }], width: 13, alignment: 'center' },
      transformation: { position: { x: 0, y: 0 }, rotation: 0 },
      detailing: { type: 'detailed', blocks: [], facadeAlignment: 'center' },
      properties: {}
    };
    const b = eng.regenerateBuilding({ building: raw as never, options: { changedParameter: 'width' } }).plotraObjects[0] as unknown as BuildingObject;
    const plain = floorPlanDXF(b, 'all', (s) => s, []);
    expect(plain).not.toContain('HK_WAENDE');
    const base = JSON.parse(readFileSync(new URL('../workspace/__fixtures__/planModel-zeile-neustadt.json', import.meta.url), 'utf8')) as FpVariant;
    const edited = applyPlanOps(base, [{ op: 'room.rename', id: 'r1', label: 'Duschbad' }]).variant;
    const dxf = floorPlanDXF(b, [1], (s) => s, [{ blockIndex: 0, variant: edited }]);
    expect(dxf).toContain('HK_WAENDE');
    expect(dxf).toContain('Duschbad');
    expect(dxf).toContain(`Studio ${edited.units[0]!.woflvM2.toFixed(1)} m2`);
    // eine Wand je Modellwand mit Stärke, ein Raum je Raumpolygon
    const walls = (dxf.match(/POLYLINE\r\n  8\r\nHK_WAENDE\r\n/g) ?? []).length;
    expect(walls).toBe(parseFpModel(edited)![0]!.walls.filter((w) => w.thickness > 0).length);
    // Quelle des Arbeitsbereichs: ohne Argument gilt sie
    setFloorPlanDetail(() => [{ blockIndex: 0, variant: edited }]);
    try {
      expect(floorPlanDXF(b, [1])).toContain('Duschbad');
    } finally {
      setFloorPlanDetail(null);
    }
    expect(floorPlanDXF(b, [1])).not.toContain('Duschbad');
  });
});

describe('tables', () => {
  it('csv with BOM, semicolons and quoting', () => {
    expect(toCSV([['a;b', 1]])).toBe('﻿"a;b";1');
    const csv = buildingsCSV({ buildings: [{ buildingId: 'b1', gfa: 1000.456, nia: 800, units: 10, floors: 4 }] }, { building: 'Haus', floors: 'Geschosse', gfa: 'BGF', nia: 'NUF', units: 'WE', floor: '', unit: '', type: '', groundFloor: 'EG', unitType: (s) => s });
    expect(csv.split('\r\n')[1]).toBe('Haus 1;4;1000.46;800;10');
  });
});
