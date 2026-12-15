// UG bearbeiten (Nutzer 10.12.2026: „Im Untergeschoss lässt sich gar nichts bearbeiten“), Grundgerüst basementModel.ts auf dem
// Prüfstand Neustadt 848/a: 1. UG als Variante mit Bauteilmodell – Graph fähig, Wände der Nebenräume verschiebbar, Einheiten
// Tiefgarage/Nebenräume/Schleusen, Türen; das Grundrissblatt zeigt das UG mit Editor statt des UG-Blatts.
import { describe, expect, it, vi } from 'vitest';
import { render } from 'svelte/server';
import { readFileSync } from 'node:fs';
import type { BuildingObject } from '../lib/types';
import type { FpVariant } from '../lib/workspace/floorPlanDto';

vi.setConfig({ testTimeout: 180_000 });
const fx = JSON.parse(readFileSync(new URL('../lib/workspace/__fixtures__/neustadt-848a-eg-ug.json', import.meta.url), 'utf8')) as { objects: BuildingObject[]; plans: Record<string, { blockIndex: number; variant: FpVariant }[]> };
vi.mock('../lib/workspace/effectivePlans.svelte', () => {
  const effectivePlans = (o: { id: string }) => (fx.plans[o.id] ?? []).map((p) => ({ ...p, base: p.variant, plan: null, frozenOnly: false }));
  return { effectivePlans, plansOnFloor: effectivePlans, hasEdits: () => false };
});
import Host from './__test__/PlanSheetHost.svelte';
import { plan } from '../lib/workspace/planState.svelte';
import { basementPlansOf, UG_BLOCK } from '../lib/workspace/basementModel';
import { basementLevels, basementPlan, garageIdUnder, planCoreRings } from '../lib/workspace/basementPlan';
import { coreAxis, offsetConvex } from '../lib/workspace/groundFloorPlan';
import { floorPlanFiles } from '../lib/export/dxfPlan';
import { entitiesOn, scanDxf } from '../lib/export/dxfScan';
import { garageOwner, levelPlanSpots, planSpotDelta, ugPlansOf } from '../lib/workspace/planSpots.svelte';
import { outerWallThickness } from '../lib/workspace/outerWall';
import { parseFpModel } from '../lib/workspace/floorPlanDto';
import { graphMismatches } from '../lib/workspace/planGraphOps';
import { applyPlanOps, checkPlanEdit, dtoRoomOf, furnitureRect } from '../lib/workspace/planEdit';
import { wallChain, wallMoveRange } from '../lib/workspace/planWall';
import { drawFromModel } from '../lib/workspace/planModelDraw';
import { planEditor } from '../lib/workspace/planEditor.svelte';
import { computeScenarioStatistics } from '../lib/workspace/statistics';
import { addPlacement, catalogFor } from '../lib/workspace/planFurniture';

const bid = Object.keys(fx.plans)[0]!;
const b = fx.objects.find((o) => o.id === bid)!;
const plansOf = (o: BuildingObject) => fx.plans[o.id] ?? [];

describe('UG Neustadt 848/a als bearbeitbarer Grundriss', () => {
  it('1. UG: Graph fähig, Einheiten, Türen, Wände der Nebenräume verschiebbar', () => {
    const u = basementPlansOf(b, fx.objects as never, plansOf, 1)!;
    expect(u.variants.map((x) => x.blockIndex)).toEqual([UG_BLOCK]);
    const v = u.variants[0]!.variant;
    const p = parseFpModel(v)![0]!;
    expect(graphMismatches(p, v.units)).toEqual([]);
    expect(v.units.map((x) => x.name)).toEqual(['Tiefgarage', 'Nebenräume', 'Schleusen']);
    expect(p.rooms.filter((r) => r.type === 'SCHLEUSE' && r.unitId).length).toBe(u.lv.rooms.filter((r) => r.kind === 'airlock').length);
    expect(p.doors.length).toBeGreaterThan(5);
    expect(drawFromModel(v)!.walls.length).toBeGreaterThan(50);
    // aufgeräumt (Nutzer 11.12.2026: „Vor- und Rücksprünge, doppelte Wände“): vorher 154 Wandstücke, davon 66 kürzer als 70 cm –
    // Stummel an Kernecken, Keile zwischen fast gleichlaufenden Raumkanten, Stirnwände 25 cm neben der Kernwandflucht
    expect(p.walls.length).toBeLessThan(110);
    expect(p.walls.filter((w) => Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) < 0.7).length).toBeLessThan(15);
    // Kernwände auf der Achse der Engine-Zeichnung (Nutzer 10.12.: „Treppenhäuser wirken dicker“): jede gezeichnete Kernwand liegt
    // in einer 25-cm-Wand des Modells, die Zeichnung trägt sie nicht ein zweites Mal
    const coreWalls = p.walls.filter((w) => w.thickness === 0.25 && w.kind === 'aussen');
    const inWall = (x: number, y: number) => coreWalls.some((w) => {
      const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1], L = Math.hypot(dx, dy);
      const s = ((x - w.a[0]) * dx + (y - w.a[1]) * dy) / L, d = Math.abs((x - w.a[0]) * dy - (y - w.a[1]) * dx) / L;
      return s > -0.14 && s < L + 0.14 && d < 0.126;
    });
    const thick = (pts: readonly (readonly number[])[]) => Math.min(...pts.map((q, i) => Math.hypot(q[0]! - pts[(i + 1) % pts.length]![0]!, q[1]! - pts[(i + 1) % pts.length]![1]!)));
    const wc = u.lv.coreDraw.filter((c) => c.style === 'wallCore' && thick(c.pts) > 0.24);
    expect(wc.length).toBeGreaterThan(10);
    for (const c of wc) {
      const cx = c.pts.reduce((t, q) => t + q[0]!, 0) / c.pts.length, cy = c.pts.reduce((t, q) => t + q[1]!, 0) / c.pts.length;
      expect(inWall(cx, cy), JSON.stringify(c.pts)).toBe(true);
    }
    // die Umrisswände zeichnet nur noch das Modell; innere Kernwände (Treppe/Aufzug) bleiben
    const drawnCore = (v.drawing ?? []).filter((x) => x.s === 'wallCore');
    expect(drawnCore.length).toBeGreaterThan(0);
    for (const c of drawnCore) expect(inWall(c.p.reduce((t, q) => t + q.x, 0) / c.p.length, c.p.reduce((t, q) => t + q.y, 0) / c.p.length)).toBe(false);
    let tried = 0, moved = 0;
    for (const w of p.walls.filter((x) => x.kind === 'innen' || x.kind === 'trenn')) {
      const c = wallChain(p, w.id, { line: false });
      if (!c) continue;
      const [lo, hi] = wallMoveRange(p, c);
      const d = hi > 0.3 ? 0.3 : lo < -0.3 ? -0.3 : 0;
      if (!d) continue;
      tried++;
      const ops = [{ op: 'wall.move' as const, id: w.id, delta: d }];
      const r = applyPlanOps(v, ops);
      if (!r.skipped) moved++;
      // Stellplätze an der Außenwand ragen nach einer Wandverschiebung nicht aus dem Garagenraum (Browserprüfung 10.12.)
      if (tried <= 5) expect(checkPlanEdit(r, ops).filter((i) => i.code === 'MOEBEL-AUSSERHALB')).toEqual([]);
    }
    expect(tried).toBeGreaterThan(20);
    expect(moved).toBe(tried);
    // Stellplätze als Bauteile: Umriss wie der Platz, verschieben und löschen wie Möbel, ohne Befund
    const spots = p.furniture.filter((f) => f.type === 'STELLPLATZ');
    // (seit wt/performance e9361a0f ohne unerreichbare und verbaute Plätze: 25 im Layout, 2 unter Räumen)
    expect(spots.length).toBeGreaterThan(20);
    expect(spots.length).toBeGreaterThanOrEqual(u.lv.garages.reduce((t, g) => t + g.spots.length, 0) - 3);
    const all = u.lv.garages.flatMap((g) => g.spots);
    for (const f of spots.slice(0, 10)) {
      const r = furnitureRect(p, f)!;
      // gleiche Größe wie ein Platz des Generators, höchstens 1 m abgerückt (von Wänden weg, basementModel.ts placeSpot)
      const dims = (q: readonly (readonly number[])[]) => [Math.hypot(q[1]![0]! - q[0]![0]!, q[1]![1]! - q[0]![1]!), Math.hypot(q[2]![0]! - q[1]![0]!, q[2]![1]! - q[1]![1]!)].sort((a, b) => a - b);
      const mid = (q: readonly (readonly number[])[]) => [q.reduce((a, c) => a + c[0]!, 0) / 4, q.reduce((a, c) => a + c[1]!, 0) / 4];
      const [rw, rd] = dims(r), rc = mid(r);
      expect(all.some((sp) => { const [w, d] = dims(sp), c = mid(sp); return Math.abs(w - rw) < 0.02 && Math.abs(d - rd) < 0.02 && Math.hypot(c[0]! - rc[0]!, c[1]! - rc[1]!) <= 1.01; })).toBe(true);
    }
    const f0 = spots[0]!;
    expect(applyPlanOps(v, [{ op: 'furniture.move', id: f0.id, t: f0.t + 1, offset: f0.offset, rotation: f0.rotation, refWallId: f0.refWallId }]).skipped).toBe(0);
    expect(applyPlanOps(v, [{ op: 'furniture.remove', id: f0.id }]).skipped).toBe(0);
    // DXF im bearbeiteten Stand: Stellplätze aus dem Modell (ein gelöschter fehlt), Wände des UG, Nebenräume als Räume
    const bp = basementPlan(b, fx.objects as never, plansOf(b), plansOf);
    const count = (dxf: string, layer: string) => entitiesOn(scanDxf(dxf), 'LWPOLYLINE', layer).length;
    const gv = (vv: FpVariant) => (_: BuildingObject, f: number) => (f === -1 ? [{ blockIndex: UG_BLOCK, variant: vv }] : null);
    const ug = (g: ReturnType<typeof gv>) => floorPlanFiles(b, { floors: [-1], label: (x) => x, detail: [], basement: bp, ground: g })[0]!.data;
    const dxf0 = ug(gv(v));
    const dxf1 = ug(gv(applyPlanOps(v, [{ op: 'furniture.remove', id: f0.id }]).variant));
    expect(count(dxf0, 'A-STELLPLATZ')).toBe(spots.length);
    expect(count(dxf1, 'A-STELLPLATZ')).toBe(spots.length - 1);
    // Wände des UG vereinigt mit Schraffur
    expect(entitiesOn(scanDxf(dxf0), 'HATCH', 'A-WAND-AUSSEN').length).toBeGreaterThan(0);
    expect(drawFromModel(v)!.symbols.length).toBe(spots.length);
    const chk = checkPlanEdit(applyPlanOps(v, []), []);
    expect(chk.map((i) => i.code)).toEqual([]);
    // neuer Stellplatz aus dem Katalog: im Garagenraum an einer Wand, ohne Befund
    const g = p.rooms.find((r) => r.type === 'GARAGE')!;
    const e = catalogFor(true)[0]!;
    expect(catalogFor(true).every((x) => x.type === 'STELLPLATZ')).toBe(true);
    expect(catalogFor(false).some((x) => x.type === 'STELLPLATZ')).toBe(false);
    const poly = dtoRoomOf(v, p, g.id)!.room.polygon;
    const pl = addPlacement(p, poly, g.at, e.w, e.d, e.type)!;
    expect(pl).toBeTruthy();
    const added = applyPlanOps(v, [{ op: 'furniture.add', id: 'nf1', type: e.type, w: e.w, d: e.d, t: pl.t, offset: pl.offset, rotation: pl.rotation, refWallId: pl.refWallId }]);
    expect(added.skipped).toBe(0);
    expect(added.parts![0]!.furniture.filter((f) => f.type === 'STELLPLATZ').length).toBe(spots.length + 1);
    // Stellplatzbilanz: ein Platz weniger im UG → Statistik ein Platz weniger
    const before = computeScenarioStatistics(fx.objects as never).quantities.numberOfParkingSpots;
    planEditor.begin(bid, UG_BLOCK, v);
    planEditor.push(bid, UG_BLOCK, { op: 'furniture.remove', id: f0.id });
    expect(planEditor.spotDelta(bid)).toBe(-1);
    expect(computeScenarioStatistics(fx.objects as never, 0.5, (id) => planEditor.spotDelta(id)).quantities.numberOfParkingSpots).toBe(before - 1);
    // Zahl nach dem Plan (Nutzer 10.12.: „Stellplatzzahl angleichen“): die Ebene zählt die Plätze im bearbeiteten Plan, die Bilanz
    // weicht für das erste Haus über der Garage um Plan − Engine ab
    const lp = levelPlanSpots(b, u.lv, outerWallThickness(plansOf(b)))!;
    expect(lp).toEqual({ spots: spots.length - 1, edited: true });
    const first = fx.objects.find((o) => o.type === 'building' && garageIdUnder(o, fx.objects as never) === garageIdUnder(b, fx.objects as never))!;
    const bpAll = basementPlan(b, fx.objects as never, plansOf(b), plansOf)!;
    const engine = bpAll.levels.filter((l) => l.garages.length).reduce((t, l) => t + l.spots, 0);
    const planned = bpAll.levels.filter((l) => l.garages.length).reduce((t, l) => t + (levelPlanSpots(b, l, outerWallThickness(plansOf(b)))?.spots ?? l.spots), 0);
    expect(planSpotDelta(b, fx.objects as never)).toBe(first.id === b.id ? planned - engine : -1);
    if (first.id === b.id) expect(computeScenarioStatistics(fx.objects as never, 0.5, (id) => { const o = fx.objects.find((x) => x.id === id)!; return o.type === 'building' ? planSpotDelta(o, fx.objects as never) : 0; }).quantities.numberOfParkingSpots).toBe(before + planned - engine);
    // Parken-Panel: die bearbeiteten Plätze gehören der Tiefgarage unter dem Haus
    const gid = garageIdUnder(b, fx.objects as never);
    expect((fx.objects as { id: string; type: string }[]).some((o) => o.id === gid && o.type === 'parking')).toBe(true);
    // Kerne und Räume der Nachbarhäuser bleiben fest
    expect(p.walls.filter((w) => w.kind === 'kern').length).toBe(0);
  });

  it('Grundrissblatt im 1. UG: Tiefgarage, Schleuse, Rampe', () => {
    plan.buildingId = bid;
    plan.floor = -1;
    const body = render(Host, { props: { ws: { objects: fx.objects, panelOpen: false, selected: null, readOnly: false, contextBuildings: { entities: [] }, referencePoint: null, unitAreaSpans: [], divisionMeshes: new Map(), projectId: 'p', evaluationId: 'e' } as never } }).body;
    expect(body).not.toContain('NaN');
    expect(body).toContain('Tiefgarage');
    expect(body).toContain('Schleuse');
    expect(body).toContain('data-fp-kind="furniture"');
  });

  it('generierte Anlage mit drei UG: jede Ebene bearbeitbar, 2. UG nur Garage und Kerne', async () => {
    const eng = await import('@plotra/engine');
    const rect = (w: number, h: number) => [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }];
    const zone = { id: 'zone-ug', type: 'zone', footprint: { type: 'polygon', polygon: rect(80, 60) }, transformation: { position: { x: 120, y: -40 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Zone' } };
    const objs = eng.generateOnParcel({ generativeZone: zone as never, inputs: { plannedParking: true, parkingSolution: ['undergroundParking'], targetParkingRatio: 1, maxUndergroundLevels: 3, setbackRules: { enabled: false } } as never, plotraObjects: [], seed: 7 }).plotraObjects as unknown as BuildingObject[];
    const houses = objs.filter((o) => o.type === 'building' && o.detailing.type === 'detailed' && basementLevels(o, objs as never) > 0);
    expect(houses.length).toBeGreaterThan(0);
    for (const h of houses) {
      for (let l = 1; l <= basementLevels(h, objs as never); l++) {
        const u = basementPlansOf(h, objs as never, () => [], l)!;
        expect(u.variants[0]!.blockIndex).toBe(UG_BLOCK + l - 1);
        const v = u.variants[0]!.variant;
        const p = parseFpModel(v)![0]!;
        expect(graphMismatches(p, v.units)).toEqual([]);
        expect(p.rooms.some((r) => r.type === 'GARAGE')).toBe(true);
        if (l > 1) expect(p.rooms.every((r) => r.type === 'GARAGE' || r.type === 'LANDING')).toBe(true);
      }
    }
  });

  it('gemeinsame Tiefgarage: Stellplätze führt das erste Haus, die anderen zeigen seinen Stand (auch bearbeitet)', () => {
    for (const k of Object.keys(planEditor.entries)) delete planEditor.entries[k];
    const objs = fx.objects as never;
    const gid = garageIdUnder(b, objs);
    const over = fx.objects.filter((o) => o.type === 'building' && garageIdUnder(o, objs) === gid);
    expect(over.length).toBeGreaterThan(1);
    const [owner, other] = [over[0]!, over[1]!];
    expect(garageOwner(owner, objs)).toBeNull();
    expect(garageOwner(other, objs)?.id).toBe(owner.id);
    const uo = ugPlansOf(owner, objs, 1)!;
    const n = parseFpModel(uo.variants[0]!.variant)![0]!.furniture.filter((f) => f.type === 'STELLPLATZ').length;
    const ux = ugPlansOf(other, objs, 1)!;
    expect(ux.owner?.id).toBe(owner.id);
    const vx = ux.variants[0]!.variant;
    // keine Stellplätze als Bauteile, gezeichnet genau die des ersten Hauses (in Weltkoordinaten deckungsgleich)
    expect(parseFpModel(vx)![0]!.furniture.some((f) => f.type === 'STELLPLATZ')).toBe(false);
    const fixed = (vx.drawing ?? []).filter((d) => d.s === 'furniture' && !d.e);
    expect(fixed.length).toBe(n);
    expect(levelPlanSpots(other, ux.lv, 0.5, objs)).toEqual({ spots: n, edited: false });
    const sumDelta = () => over.reduce((t, o) => t + planSpotDelta(o, objs), 0);
    const d0 = sumDelta();
    expect(planSpotDelta(other, objs)).toBe(0);
    // ein Platz im ersten Haus gelöscht: alle Häuser zeigen und zählen einen weniger
    const vo = uo.variants[0]!.variant;
    const f0 = parseFpModel(vo)![0]!.furniture.find((f) => f.type === 'STELLPLATZ')!;
    planEditor.begin(owner.id, UG_BLOCK, vo);
    planEditor.push(owner.id, UG_BLOCK, { op: 'furniture.remove', id: f0.id });
    const ux2 = ugPlansOf(other, objs, 1)!;
    expect((ux2.variants[0]!.variant.drawing ?? []).filter((d) => d.s === 'furniture' && !d.e).length).toBe(n - 1);
    expect(levelPlanSpots(other, ux2.lv, 0.5, objs)).toEqual({ spots: n - 1, edited: true });
    expect(sumDelta()).toBe(d0 - 1);
    // DXF des anderen Hauses: die übernommenen Plätze auf dem Stellplatz-Layer
    const bpx = basementPlan(other, objs, plansOf(other), plansOf);
    const dxf = floorPlanFiles(other, { floors: [-1], label: (x) => x, detail: [], basement: bpx, ground: (_, f) => (f === -1 ? ux2.variants : null) })[0]!.data;
    expect(entitiesOn(scanDxf(dxf), 'LWPOLYLINE', 'A-STELLPLATZ').length).toBe(n - 1);
  });

  it('Treppenraum im UG wie in den Obergeschossen: Umriss eine Wandstärke vor der Achse der Kernwände (Nutzer 11.12.2026)', () => {
    const plans = plansOf(b);
    const rings = planCoreRings(plans);
    const og = plans.flatMap((p) => (p.variant.cores ?? []).map((c) => coreAxis(p.variant, c)!)).map((a) => offsetConvex(a.ring, 0.25));
    expect(rings).toHaveLength(og.length);
    rings.forEach((r, i) => {
      // jede Ecke des Regelgeschoss-Achsrings + 25 cm liegt auf dem UG-Umriss (bis 1 cm)
      for (const p of og[i]!) {
        const d = Math.min(...r.map((q, k) => { const s = r[(k + 1) % r.length]!; const dx = s[0] - q[0], dy = s[1] - q[1], l = dx * dx + dy * dy; const t = Math.max(0, Math.min(1, ((p[0] - q[0]) * dx + (p[1] - q[1]) * dy) / l)); return Math.hypot(p[0] - q[0] - dx * t, p[1] - q[1] - dy * t); }));
        expect(d).toBeLessThan(0.01);
      }
    });
  });
});
