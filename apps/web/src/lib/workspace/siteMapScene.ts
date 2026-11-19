// Standort-Tool (Dok. 59): Inhalt von „In 3D zeigen“ je Ansicht. Reine Funktion (ohne Svelte, testbar), Planmeter.
// Die 3D-Szene (workspace/location/SiteMapScene.svelte) rechnet in Szenenmeter um und zeichnet. Gezeigt wird der beim
// Übergeben festgehaltene Stand (siteMap.scene: Ansicht, Fortbewegung, Themen, gewähltes Ziel) – nicht die spätere Bedienung.
//   reach   Isochronen der Fortbewegung und die Ziele darin als Punkte (Mockup: „legt Reichweiten und Ziele in die Szene“)
//   routes  Weg je Thema zum nächsten Ziel; mit gewähltem Ziel dessen eigener Weg hervorgehoben, die übrigen blass
//   network Hauptachsen und Grünzüge mit den Änderungen des Nutzers, Knoten, Straßenbahn- und Bahnlinien
//   layers  das 10-Minuten-Gebiet zu Fuß (Ausschnitt der Schichten)
//   scan    Ringe 250/500/1000 m (Luftlinie) und die Ziele darin
import type { PoiCategory, PoiGroup } from './siteAnalysis.svelte';
import type { Flat, MapPoi, SiteMap, SiteMapEdits, TravelMode } from './siteMapTypes';
import { applyEdits, poisInReach, routeFor, SCAN_RINGS } from './siteMapDraw';

export type SceneView = 'reach' | 'routes' | 'network' | 'layers' | 'scan';
export interface SceneSpec {
  view: SceneView;
  mode: TravelMode;
  groups: PoiGroup[];
  poi: string | null;
}
export interface SceneRoute {
  poiId: string;
  group: PoiGroup;
  category: PoiCategory;
  minutes: number;
  length: number;
  pts: Flat;
  /** eigener Weg des gewählten Ziels */
  selected: boolean;
  /** blass zeichnen (ein anderes Ziel ist gewählt) */
  faint: boolean;
}
export interface ScenePin {
  id: string;
  group: PoiGroup;
  category: PoiCategory;
  name?: string;
  at: [number, number];
}
export interface SceneContent {
  isos: { minutes: number; rings: Flat[] }[];
  routes: SceneRoute[];
  pins: ScenePin[];
  axes: { id: string; pts: Flat; name?: string }[];
  corridors: { id: string; pts: Flat; label?: string }[];
  nodes: [number, number][];
  transit: Flat[];
  /** Radien (m) um den Grundstücksschwerpunkt (Planursprung) */
  rings: number[];
}

/** höchstens so viele Zielpunkte in der Szene (jeder kostet eine Projektion je Bild) */
export const SCENE_MAX_PINS = 160;

const pin = (p: MapPoi): ScenePin => ({ id: p.id, group: p.group, category: p.category, name: p.name, at: p.at });

export function sceneContent(map: SiteMap, edits: SiteMapEdits, spec: SceneSpec): SceneContent {
  const out: SceneContent = { isos: [], routes: [], pins: [], axes: [], corridors: [], nodes: [], transit: [], rings: [] };
  const reach = map.reach[spec.mode];
  const byId = new Map(map.pois.map((p) => [p.id, p]));
  const sel = spec.poi ? byId.get(spec.poi) : undefined;
  const isos = (r = reach) => [...r.isochrones].sort((a, b) => b.minutes - a.minutes).map((i) => ({ minutes: i.minutes, rings: i.rings }));

  if (spec.view === 'reach') {
    out.isos = isos();
    out.pins = poisInReach(map.pois, reach, spec.groups).slice(0, SCENE_MAX_PINS).map(pin);
    if (sel && !out.pins.some((p) => p.id === sel.id) && reach.poiNet[sel.id] !== undefined) out.pins.push(pin(sel));
    const r = sel ? routeFor(reach, sel) : undefined;
    if (sel && r) out.routes.push({ poiId: sel.id, group: sel.group, category: r.category, minutes: r.minutes, length: r.length, pts: r.pts, selected: true, faint: false });
  } else if (spec.view === 'routes') {
    const own = sel ? routeFor(reach, sel) : undefined;
    for (const r of reach.routes) {
      const p = byId.get(r.poiId);
      if (!p || !spec.groups.includes(p.group) || r.poiId === own?.poiId) continue;
      out.routes.push({ poiId: r.poiId, group: p.group, category: r.category, minutes: r.minutes, length: r.length, pts: r.pts, selected: false, faint: !!own });
    }
    if (sel && own) out.routes.push({ poiId: sel.id, group: sel.group, category: own.category, minutes: own.minutes, length: own.length, pts: own.pts, selected: true, faint: false });
  } else if (spec.view === 'network') {
    const e = applyEdits(map.structure, edits);
    out.axes = e.axes.map((a) => ({ id: a.id, pts: a.pts, name: a.name }));
    out.corridors = e.corridors.map((c) => ({ id: c.id, pts: c.pts, label: c.label }));
    out.nodes = map.structure.nodes.map((n) => n.at);
    out.transit = map.structure.transit.lines.filter((l) => l.kind !== 'bus').map((l) => l.pts);
  } else if (spec.view === 'layers') {
    // Schichten arbeiten immer mit dem 10-Minuten-Gebiet zu Fuß
    const ten = map.reach.walk.isochrones.find((i) => i.minutes === 10);
    if (ten) out.isos = [{ minutes: 10, rings: ten.rings }];
  } else {
    out.rings = [...SCAN_RINGS];
    const max = SCAN_RINGS[SCAN_RINGS.length - 1];
    out.pins = map.pois
      .filter((p) => spec.groups.includes(p.group) && Math.hypot(p.at[0], p.at[1]) <= max)
      .sort((a, b) => a.air - b.air)
      .slice(0, SCENE_MAX_PINS)
      .map(pin);
  }
  return out;
}

/** Kreis um den Planursprung als Ring (Planmeter) */
export function circleFlat(r: number, n = 72): Flat {
  const out: Flat = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 2 * Math.PI;
    out.push(Math.round(Math.sin(a) * r * 10) / 10, Math.round(Math.cos(a) * r * 10) / 10);
  }
  return out;
}
