// Standort-Tool (Dok. 59): kompakte Zusammenfassung des 2D-Analyseplans für den KI-Assistenten (Werkzeug get_site_map) –
// Netzminuten und -meter statt Luftlinie, Zählungen je Reichweite, Achsen, Linien, Befunde. Reine Funktion auf SiteMap.
import { ISO_MINUTES, type Flat, type MapPoi, type SiteMap, type SiteMapEdits, type TravelMode } from './mapTypes.js';
import { metresPerMinute, type XY } from './routing.js';
import { distToPlot } from './structure.js';
import type { PoiGroup } from './types.js';

const pts = (f: Flat): XY[] => {
  const out: XY[] = [];
  for (let i = 0; i + 1 < f.length; i += 2) out.push({ x: f[i]!, y: f[i + 1]! });
  return out;
};
const r1 = (v: number) => Math.round(v * 10) / 10;
const GROUPS: PoiGroup[] = ['education', 'supply', 'mobility', 'leisure', 'green'];
/** Achse berührt das Grundstück (wie structure.facts.axesAtPlot) */
const AT_PLOT_M = 30;

export interface SiteMapSummary {
  radiusM: number;
  osmDate?: string;
  speedsKmh: Record<TravelMode, number>;
  /**
   * nächstes Ziel je Kategorie. `name`/`airM` gehören zum Ziel des Fußwegs (ohne Fußweg: zum Rad-Ziel). Ist das nächste Ziel
   * mit dem Rad ein anderes, trägt `bike` dessen eigenen Namen und Luftlinie – Meter und Name stammen nie von verschiedenen Zielen.
   */
  nearest: Record<string, { name?: string; walk?: { minutes: number; metres: number; detour: number }; bike?: { minutes: number; metres: number; name?: string; airM?: number }; airM: number }>;
  withinIsochrones: Record<TravelMode, { minutes: number; total: number; byTheme: Record<PoiGroup, number> }[]>;
  axes: { name?: string; class: string; touchesSite: boolean }[];
  nodes: { count: number; nearestM?: number; within10minWalk: number };
  transit: {
    lines: { kind: string; ref?: string }[];
    /** false: die Datengrundlage kennt keine Linienverläufe – Buslinien und Liniennummern fehlen, nicht „keine Buslinie“ */
    routeData?: boolean;
    nearestStops: { kind: string; name?: string; walkM: number; walkMinutes: number }[];
  };
  greenCorridors: { label?: string; links: string[] }[];
  barriers: Record<string, number>;
  bridges: { count: number; nearestWalkM?: number };
  shares500m: { buildingUse: Record<string, number>; green: number };
  teamEdits?: { hiddenSuggestions: number; movedSuggestions: number; sketches: number; notes: string[] };
  sources: string[];
}

/** Zusammenfassung; `edits`: Änderungen des Teams (ausgeblendete/verschobene Vorschläge, Skizzen, Notizen) im Rahmen von `map` */
export function siteMapSummary(map: SiteMap, edits?: SiteMapEdits): SiteMapSummary {
  const plot = pts(map.base.plot);
  const byId = new Map<string, MapPoi>(map.pois.map((p) => [p.id, p]));
  const walk = map.reach.walk, bike = map.reach.bike;
  const mpm = { walk: metresPerMinute('walk'), bike: metresPerMinute('bike') };

  const nearest: SiteMapSummary['nearest'] = {};
  const walkPoi = new Map<string, string>();
  for (const r of walk.routes) {
    const p = byId.get(r.poiId);
    walkPoi.set(r.category, r.poiId);
    nearest[r.category] = { ...(p?.name ? { name: p.name } : {}), walk: { minutes: r.minutes, metres: r.length, detour: r.detour }, airM: r.air };
  }
  for (const r of bike.routes) {
    const p = byId.get(r.poiId);
    const n = nearest[r.category];
    if (!n) {
      nearest[r.category] = { ...(p?.name ? { name: p.name } : {}), bike: { minutes: r.minutes, metres: r.length }, airM: r.air };
      continue;
    }
    // anderes Ziel als zu Fuß (z. B. Rad erreicht ein weiter entferntes schneller): eigener Name und eigene Luftlinie
    const same = walkPoi.get(r.category) === r.poiId;
    n.bike = same ? { minutes: r.minutes, metres: r.length } : { minutes: r.minutes, metres: r.length, ...(p?.name ? { name: p.name } : {}), airM: r.air };
  }

  const within = (mode: TravelMode) =>
    ISO_MINUTES[mode].map((minutes) => {
      const limit = minutes * mpm[mode];
      const byTheme = Object.fromEntries(GROUPS.map((g) => [g, 0])) as Record<PoiGroup, number>;
      let total = 0;
      for (const [id, net] of Object.entries(map.reach[mode].poiNet)) {
        if (net > limit) continue;
        const p = byId.get(id);
        if (!p) continue;
        byTheme[p.group]++;
        total++;
      }
      return { minutes, total, byTheme };
    });

  const s = map.structure;
  // Änderungen des Teams wie im Plan (siteMapDraw.applyEdits): ausgeblendete Achsen/Grünzüge fehlen, verschobene mit neuen Punkten
  const hidden = new Set(edits?.hidden ?? []);
  const moved = edits?.moved ?? {};
  const shown = <T extends { id: string; pts: Flat }>(list: T[]): T[] => list.filter((x) => !hidden.has(x.id)).map((x) => (moved[x.id] ? { ...x, pts: moved[x.id]! } : x));
  const axes = shown(s.axes)
    .map((a) => ({ name: a.name, class: a.cls, touchesSite: pts(a.pts).some((q) => distToPlot(q, plot) <= AT_PLOT_M), d: Math.min(...pts(a.pts).map((q) => distToPlot(q, plot))) }))
    .sort((a, b) => a.d - b.d)
    // gleichnamige Teilstücke einmal
    .filter((a, i, all) => !a.name || all.findIndex((b) => b.name === a.name) === i)
    .slice(0, 12)
    .map(({ d: _d, ...a }) => ({ ...(a.name ? { name: a.name } : {}), class: a.class, touchesSite: a.touchesSite }));

  const lineKeys = new Set<string>();
  const lines: SiteMapSummary['transit']['lines'] = [];
  for (const l of s.transit.lines) {
    const k = `${l.kind}|${l.ref ?? ''}`;
    if (lineKeys.has(k)) continue;
    lineKeys.add(k);
    lines.push({ kind: l.kind, ...(l.ref ? { ref: l.ref } : {}) });
  }
  const nearestStops = s.transit.stops
    .map((st) => ({ st, net: walk.poiNet[st.id] }))
    .filter((x): x is { st: (typeof s.transit.stops)[number]; net: number } => x.net !== undefined)
    .sort((a, b) => a.net - b.net)
    .filter((x, i, all) => !x.st.name || all.findIndex((y) => y.st.name === x.st.name && y.st.kind === x.st.kind) === i)
    .slice(0, 6)
    .map(({ st, net }) => ({ kind: st.kind, ...(st.name ? { name: st.name } : {}), walkM: net, walkMinutes: r1(net / mpm.walk) }));

  const barriers: Record<string, number> = {};
  for (const b of s.barriers) barriers[b.kind] = (barriers[b.kind] ?? 0) + 1;

  const out: SiteMapSummary = {
    radiusM: map.base.radius,
    ...(map.sources[0]?.stand ? { osmDate: map.sources[0].stand } : {}),
    speedsKmh: { walk: walk.speedKmh, bike: bike.speedKmh },
    nearest,
    withinIsochrones: { walk: within('walk'), bike: within('bike') },
    axes,
    nodes: { count: s.nodes.length, ...(s.facts.nearestNode ? { nearestM: s.facts.nearestNode.distance } : {}), within10minWalk: s.facts.nodesIn10min },
    transit: { lines: lines.slice(0, 40), nearestStops, ...(s.transit.routeData !== undefined ? { routeData: s.transit.routeData } : {}) },
    greenCorridors: shown(s.corridors).map((c) => ({ ...(c.label ? { label: c.label } : {}), links: c.links })),
    barriers,
    bridges: { count: s.bridges.length, ...(s.facts.nearestBridge ? { nearestWalkM: s.facts.nearestBridge.net } : {}) },
    shares500m: { buildingUse: map.layers.useShare500, green: map.layers.greenShare500 },
    sources: map.sources.map((x) => x.attribution),
  };
  if (edits && (edits.hidden.length || Object.keys(edits.moved).length || edits.sketches.length)) {
    out.teamEdits = {
      hiddenSuggestions: edits.hidden.length,
      movedSuggestions: Object.keys(edits.moved).length,
      sketches: edits.sketches.length,
      notes: edits.sketches.filter((x) => x.kind === 'text' && x.text).map((x) => x.text!.slice(0, 120)).slice(0, 20),
    };
  }
  return out;
}
