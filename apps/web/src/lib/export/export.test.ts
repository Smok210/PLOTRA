import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dxfLayerName, dxfText, sitePlanDXF, writeDXF } from './dxf';
import { STAFFEL_BLOCK } from '../workspace/groundBlock';
import { floorPlanFiles, setFloorPlanDetail } from './dxfPlan';
import { asciiText, writeDxf2000 } from './dxfWriter';
import { attribValues, entitiesOn, scanDxf } from './dxfScan';
import { parseDxf } from '../cad/dxf';
import { formatNumber } from '../util/math';
import { buildingsCSV, toCSV } from './tables';
import { planWindow, roman, scaleBarLength, sitePlanModel, sitePlanSVG } from '../workspace/sitePlan';
import { parseFpModel, type FpVariant } from '../workspace/floorPlanDto';
import { applyPlanOps } from '../workspace/planEdit';
import { drawFromModel } from '../workspace/planModelDraw';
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
    const all = (o: Parameters<typeof floorPlanFiles>[1]) => floorPlanFiles(b, o).map((f) => f.data).join('');
    // ohne Detailgrundriss: Wohnungen schematisch, keine Wände
    const plain = floorPlanFiles(b, { label: (s) => s, detail: [], basement: null, ground: null });
    expect(plain.map((f) => f.tag)).toEqual(plain.map((f) => (f.floor === 0 ? 'EG' : `OG${f.floor}`)));
    expect(plain.map((f) => f.data).join('')).not.toContain('A-WAND-');
    const base = JSON.parse(readFileSync(new URL('../workspace/__fixtures__/planModel-zeile-neustadt.json', import.meta.url), 'utf8')) as FpVariant;
    const edited = applyPlanOps(base, [{ op: 'room.rename', id: 'r1', label: 'Duschbad' }]).variant;
    const files = floorPlanFiles(b, { floors: [1], label: (s) => s, detail: [{ blockIndex: 0, variant: edited }], basement: null, ground: null });
    expect(files).toHaveLength(1);
    // Staffelgeschoss: Plan mit STAFFEL_BLOCK + Abschnitt ersetzt den Abschnitt, statt schematisch zu bleiben (Nutzer 15.12.2026)
    const staffel = floorPlanFiles(b, { floors: [1], label: (s) => s, detail: [{ blockIndex: 0, variant: base }, { blockIndex: STAFFEL_BLOCK, variant: edited }], basement: null, ground: null })[0]!.data;
    expect(attribValues(scanDxf(staffel), 'NAME')).toContain('Duschbad');
    expect(entitiesOn(scanDxf(staffel), 'HATCH', 'A-WAND-AUSSEN').length).toBeGreaterThan(0);
    // EG mit Umgebung (Nutzer 15.12.2026): Lageplan-Objekte außer dem Haus selbst, Straßenachse beschnitten mit Namen, Flurstück
    const model = sitePlanModel([b as unknown as PlotraObject, { id: 'nb', type: 'building', footprint: sq(80, 0, 10), transformation: T, properties: { isVisible: true, isLocked: false }, detailing: { type: 'volume', height: 9, functionId: 'f' } } as unknown as PlotraObject], {});
    const env = { model, roads: [{ line: [{ x: -2000, y: 30 }, { x: 2000, y: 30 }], name: 'Leipziger Straße' }], parcels: [{ polygons: [[[{ x: -20, y: -20 }, { x: 70, y: -20 }, { x: 70, y: 20 }, { x: -20, y: 20 }]]] }], context: true };
    const eg = floorPlanFiles(b, { floors: [0, 1], label: (s) => s, detail: [], basement: null, ground: null, env });
    // eigene Datei vor den Geschossen (eigene Konstruktionsebene), die Geschosse ohne Umgebung
    expect(eg.map((f) => f.tag)).toEqual(['Umgebung', 'EG', 'OG1']);
    expect(eg[1]!.data).not.toContain('HK_');
    const egRecs = scanDxf(eg[0]!.data);
    expect(entitiesOn(egRecs, 'LWPOLYLINE', 'HK_STRASSENACHSE').length).toBe(1);
    expect(egRecs.some((r) => r.type === 'TEXT' && r.codes.some(([c, v]) => c === 1 && v.includes('Leipziger')))).toBe(true);
    expect(entitiesOn(egRecs, 'LWPOLYLINE', 'HK_FLURSTUECKE').length).toBe(1);
    expect(entitiesOn(egRecs, 'LWPOLYLINE', 'HK_GEBAEUDE').length).toBe(model.shapes.filter((x) => x.layer === 'building').length - 1);
    // beschnitten auf das Szenario mit Rand: keine Koordinate weit draußen
    const xs = entitiesOn(egRecs, 'LWPOLYLINE', 'HK_STRASSENACHSE')[0]!.codes.filter(([c]) => c === 10).map(([, v]) => Math.abs(parseFloat(v)));
    expect(Math.max(...xs)).toBeLessThan(300_000);
    // Lageplan in Millimetern (R2000) wie die Grundrisse
    expect(parseDxf(sitePlanDXF(model, { roads: env.roads })).unitToMetre).toBe(0.001);
    const dxf = files[0]!.data;
    expect(dxf).toContain('AC1015');
    const recs = scanDxf(dxf);
    // Beschriftung als Block mit Attributen
    expect(attribValues(recs, 'NAME')).toContain('Duschbad');
    expect(attribValues(recs, 'FLAECHE')).toContain(asciiText(`${formatNumber(edited.units[0]!.woflvM2, 1)} m²`));
    // Wände: je Wandart eine gefüllte Fläche in ihrer Klasse, kein zweiter Umriss darüber (Nutzer 15.12.2026)
    const wallLayers = ['A-WAND-AUSSEN', 'A-WAND-WTW', 'A-WAND-KERN', 'A-WAND-INNEN', 'A-WAND-BRUESTUNG'];
    const hatches = wallLayers.flatMap((l) => entitiesOn(recs, 'HATCH', l));
    expect(hatches.length).toBeGreaterThan(0);
    expect(wallLayers.flatMap((l) => entitiesOn(recs, 'LWPOLYLINE', l)).length).toBe(0);
    expect(recs.some((r) => r.codes.some(([c, v]) => c === 8 && v.endsWith('-SCHRAFF')))).toBe(false);
    // (vereinigt: weniger Ränder als Wandstücke der Zeichnung)
    const rings = hatches.reduce((n, h) => n + h.codes.filter(([c]) => c === 92).length, 0);
    expect(rings).toBeLessThan(drawFromModel(edited)!.walls.length);
    // Türen und Fenster als Blöcke; Raumflächen und Wohnungsgrenzen auf eigenen Klassen
    expect(entitiesOn(recs, 'INSERT', 'A-TUER').length).toBeGreaterThan(0);
    expect(entitiesOn(recs, 'INSERT', 'A-FENSTER').length).toBeGreaterThan(0);
    expect(recs.some((r) => r.type === 'BLOCK' && r.codes.some(([c, v]) => c === 2 && /^TUER_\d+[LR]/.test(v)))).toBe(true);
    // (die übrigen Abschnitte des Hauses schematisch dazu)
    expect(entitiesOn(recs, 'LWPOLYLINE', 'A-RAUM-FLAECHE').length).toBeGreaterThanOrEqual(edited.units.reduce((n, u) => n + u.rooms.length, 0));
    expect(entitiesOn(recs, 'LWPOLYLINE', 'A-WOHNUNG-GRENZE').length).toBeGreaterThanOrEqual(edited.units.length);
    // Millimeter, Gebäudeachse: gleiche Zeichnung lagerichtig gedreht ist eine andere Lage, gleiche Ausdehnung
    const cad = parseDxf(dxf);
    expect(cad.unitToMetre).toBe(0.001);
    expect(cad.paths.length).toBeGreaterThan(rings);
    // eigene Leser: Wandränder kommen aus der Schraffur
    expect(cad.paths.filter((p) => cad.layers[p.layer]?.name === 'A-WAND-AUSSEN').length).toBeGreaterThan(0);
    // Quelle des Arbeitsbereichs: ohne Argument gilt sie
    setFloorPlanDetail(() => [{ blockIndex: 0, variant: edited }]);
    try {
      expect(all({ floors: [1], basement: null, ground: null })).toContain('Duschbad');
    } finally {
      setFloorPlanDetail(null);
    }
    expect(all({ floors: [1], basement: null, ground: null })).not.toContain('Duschbad');
  });
  it('R2000 writer: unique handles, seed above all, owners known, attribs after inserts', () => {
    const dxf = writeDxf2000({
      layers: [{ name: 'W', color: 7, weight: 50 }, { name: 'R', color: 9, plot: false }],
      blocks: [{ name: 'B', ents: [{ t: 'line', layer: '0', a: { x: 0, y: 0 }, b: { x: 0, y: 900 } }, { t: 'arc', layer: '0', c: { x: 0, y: 0 }, r: 900, start: 0, end: 90 }], attdefs: [{ tag: 'NAME', prompt: 'Name', at: { x: 0, y: 0 }, h: 200, layer: 'R' }] }],
      ents: [
        { t: 'poly', layer: 'W', pts: [{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }], closed: true },
        { t: 'hatch', layer: 'W', rings: [[{ x: 0, y: 0 }, { x: 1000, y: 0 }, { x: 1000, y: 1000 }]] },
        { t: 'insert', layer: 'R', block: 'B', at: { x: 10, y: 20 }, rot: 30, attrs: { NAME: 'Küche' } }
      ]
    });
    const lines = dxf.split('\r\n');
    expect(lines.length % 2).toBe(1);
    const recs = scanDxf(dxf);
    const handles = recs.flatMap((r) => r.codes.filter(([c]) => (c === 5 && r.type !== 'SECTION') || (c === 105 && r.type === 'DIMSTYLE')).map(([, v]) => v)).filter((v) => /^[0-9A-F]+$/.test(v));
    expect(new Set(handles).size).toBe(handles.length);
    const seed = parseInt(lines[lines.indexOf('$HANDSEED') + 2]!, 16);
    expect(Math.max(...handles.map((h) => parseInt(h, 16)))).toBeLessThan(seed);
    const known = new Set([...handles, '0']);
    for (const r of recs) for (const [c, v] of r.codes) if (c === 330) expect(known.has(v)).toBe(true);
    const ins = recs.findIndex((r) => r.type === 'INSERT');
    expect(recs[ins + 1]!.type).toBe('ATTRIB');
    expect(recs[ins + 2]!.type).toBe('SEQEND');
    expect(attribValues(recs, 'NAME')).toEqual(['K\\U+00FCche']);
    // eigener Leser (Planimport): Linienzug, Block aufgelöst, Einheit mm
    const cad = parseDxf(dxf);
    expect(cad.unitToMetre).toBe(0.001);
    expect(cad.paths.length).toBeGreaterThanOrEqual(2);
    expect(cad.layers.find((l) => l.name === 'R')).toBeTruthy();
  });
});

describe('tables', () => {
  it('csv with BOM, semicolons and quoting', () => {
    expect(toCSV([['a;b', 1]])).toBe('﻿"a;b";1');
    const csv = buildingsCSV({ buildings: [{ buildingId: 'b1', gfa: 1000.456, nia: 800, units: 10, floors: 4 }] }, { building: 'Haus', floors: 'Geschosse', gfa: 'BGF', nia: 'NUF', units: 'WE', floor: '', unit: '', type: '', groundFloor: 'EG', unitType: (s) => s });
    expect(csv.split('\r\n')[1]).toBe('Haus 1;4;1000.46;800;10');
  });
});
