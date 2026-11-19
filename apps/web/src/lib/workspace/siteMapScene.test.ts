import { describe, expect, it } from 'vitest';
import { sampleSiteMap } from './__fixtures__/siteMap.sample';
import { circleFlat, sceneContent, SCENE_MAX_PINS, type SceneSpec } from './siteMapScene';
import { EMPTY_EDITS } from './siteMapTypes';
import type { PoiGroup } from './siteAnalysis.svelte';

const map = sampleSiteMap();
const all: PoiGroup[] = ['education', 'supply', 'mobility', 'leisure', 'green'];
const spec = (p: Partial<SceneSpec>): SceneSpec => ({ view: 'reach', mode: 'walk', groups: all, poi: null, ...p });

describe('In 3D zeigen: Inhalt je Ansicht', () => {
  it('Erreichbarkeit: Isochronen der festgehaltenen Fortbewegung und die Ziele darin', () => {
    const w = sceneContent(map, EMPTY_EDITS, spec({}));
    const b = sceneContent(map, EMPTY_EDITS, spec({ mode: 'bike' }));
    expect(w.isos.map((i) => i.minutes)).toEqual([...map.reach.walk.isochrones.map((i) => i.minutes)].sort((x, y) => y - x));
    expect(b.isos.map((i) => i.minutes)).toEqual([...map.reach.bike.isochrones.map((i) => i.minutes)].sort((x, y) => y - x));
    expect(w.pins.length).toBeGreaterThan(0);
    expect(w.pins.length).toBeLessThanOrEqual(SCENE_MAX_PINS);
    expect(w.routes).toEqual([]);
    expect(w.axes).toEqual([]);
    // Themenfilter
    const g = sceneContent(map, EMPTY_EDITS, spec({ groups: ['green'] }));
    expect(g.pins.every((p) => p.group === 'green')).toBe(true);
  });
  it('Wege: je Thema; gewähltes Ziel mit eigenem Weg hervorgehoben, die übrigen blass', () => {
    const r = sceneContent(map, EMPTY_EDITS, spec({ view: 'routes' }));
    expect(r.routes.length).toBe(map.reach.walk.routes.filter((x) => map.pois.find((p) => p.id === x.poiId)).length);
    expect(r.routes.every((x) => !x.faint && !x.selected)).toBe(true);
    expect(r.isos).toEqual([]);
    const target = map.reach.walk.routes[0].poiId;
    const s = sceneContent(map, EMPTY_EDITS, spec({ view: 'routes', poi: target }));
    const sel = s.routes.filter((x) => x.selected);
    expect(sel).toHaveLength(1);
    expect(sel[0].poiId).toBe(target);
    expect(s.routes.filter((x) => !x.selected).every((x) => x.faint)).toBe(true);
    // kein Doppel des gewählten Wegs
    expect(s.routes.filter((x) => x.poiId === target)).toHaveLength(1);
  });
  it('Netz & Struktur: Achsen und Grünzüge mit den Änderungen des Nutzers', () => {
    const n = sceneContent(map, EMPTY_EDITS, spec({ view: 'network' }));
    expect(n.axes.length).toBe(map.structure.axes.length);
    expect(n.corridors.length).toBe(map.structure.corridors.length);
    expect(n.nodes.length).toBe(map.structure.nodes.length);
    expect(n.isos).toEqual([]);
    const ax = map.structure.axes[0];
    const moved = [0, 0, 1, 1];
    const e = sceneContent(map, { ...EMPTY_EDITS, hidden: [ax.id], moved: map.structure.axes[1] ? { [map.structure.axes[1].id]: moved } : {} }, spec({ view: 'network' }));
    expect(e.axes.some((a) => a.id === ax.id)).toBe(false);
    if (map.structure.axes[1]) expect(e.axes.find((a) => a.id === map.structure.axes[1].id)?.pts).toEqual(moved);
  });
  it('Schichten: 10-Minuten-Gebiet zu Fuß, unabhängig von der Fortbewegung', () => {
    const l = sceneContent(map, EMPTY_EDITS, spec({ view: 'layers', mode: 'bike' }));
    expect(l.isos.map((i) => i.minutes)).toEqual(map.reach.walk.isochrones.some((i) => i.minutes === 10) ? [10] : []);
  });
  it('Luftlinien-Ringe nur in der Erreichbarkeit und nur zugeschaltet', () => {
    expect(sceneContent(map, EMPTY_EDITS, spec({ view: 'reach' })).rings).toEqual([]);
    expect(sceneContent(map, EMPTY_EDITS, spec({ view: 'reach', rings: true })).rings).toEqual([250, 500, 1000]);
    expect(sceneContent(map, EMPTY_EDITS, spec({ view: 'routes', rings: true })).rings).toEqual([]);
  });
  it('Kreis als Ring', () => {
    const c = circleFlat(100, 4);
    expect(c).toEqual([0, 100, 100, 0, 0, -100, -100, -0]);
  });
});
