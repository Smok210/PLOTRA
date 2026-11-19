// Standort-Tool (Dok. 59): Beispielplan für Tests und Vorschau – prozedural erzeugt nach dem Generator im Mockup
// (59_standort_tool_mockups.html): schräges Straßenraster, Fluss mit zwei Brücken, zwei Parks, Grundstück im Zentrum.
// Ausgabe exakt im Datenvertrag SiteMap (lokale Meter, x Ost, y Nord, Ursprung = Grundstücksschwerpunkt). Deterministisch.
import type { PoiCategory, PoiGroup } from '../siteAnalysis.svelte';
import type { BuildingUse, Flat, Isochrone, MapPoi, MapRoute, Reach, SiteMap, StructAxis, StructNode, TravelMode } from '../siteMapTypes';
import { ISO_MINUTES, SITE_MAP_RADIUS, SITE_MAP_REVISION, SPEED_KMH } from '../siteMapTypes';

type P = [number, number];
interface Node {
  i: number;
  j: number;
  p: P;
  side: number;
  adj: [Node, number, boolean][];
  d: number;
  prev: Node | 'O' | null;
}

export interface SampleOptions {
  seed?: number;
  /** Häuser je Blockseite bei Randbebauung (mehr = mehr Gebäude, für Leistungstests) */
  housesPerSide?: number;
}

export function sampleSiteMap(opts: SampleOptions = {}): SiteMap {
  let seed = opts.seed ?? 4711;
  const hps = Math.max(1, opts.housesPerSide ?? 4);
  const rnd = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const MPX = 3;
  const CX = 500;
  const CY = 350;
  const dist = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const lerp = (a: P, b: P, f: number): P => [a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f];
  const centroid = (ps: P[]): P => [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length];

  /* ---------- Stadt im Bildraster des Mockups (px, y nach unten) ---------- */
  const ang = -0.33;
  const ca = Math.cos(ang);
  const sa = Math.sin(ang);
  const SU = 82;
  const SV = 64;
  const N = 12;
  const A: P = [1080, 300];
  const B: P = [220, 800];
  const ABL = Math.hypot(B[0] - A[0], B[1] - A[1]);
  const NRM: P = [-(B[1] - A[1]) / ABL, (B[0] - A[0]) / ABL];
  const rd = (p: P) => (p[0] - A[0]) * NRM[0] + (p[1] - A[1]) * NRM[1];
  const RH = 30;
  const LIMIT = SITE_MAP_RADIUS / MPX + 40;
  const nodes = new Map<string, Node>();
  const key = (i: number, j: number) => `${i},${j}`;
  for (let i = -N; i <= N; i++)
    for (let j = -N; j <= N; j++) {
      const u = (i - 0.5) * SU;
      const v = (j - 0.5) * SV;
      const fixed = (i === 0 || i === 1) && (j === 0 || j === 1);
      const p: P = [CX + u * ca - v * sa + (fixed ? 0 : (rnd() - 0.5) * 16), CY + u * sa + v * ca + (fixed ? 0 : (rnd() - 0.5) * 14)];
      if (dist(p, [CX, CY]) > LIMIT) continue;
      if (Math.abs(rd(p)) < RH + 12) continue;
      nodes.set(key(i, j), { i, j, p, side: Math.sign(rd(p)), adj: [], d: Infinity, prev: null });
    }
  const edges: { a: Node; b: Node; main: boolean; bridge: boolean; len: number; j0: boolean }[] = [];
  const addEdge = (a: Node, b: Node, main: boolean, bridge = false, j0 = false) => {
    const len = dist(a.p, b.p) * MPX;
    edges.push({ a, b, main, bridge, len, j0 });
    a.adj.push([b, len, main]);
    b.adj.push([a, len, main]);
  };
  for (const n of nodes.values()) {
    const r = nodes.get(key(n.i + 1, n.j));
    if (r && r.side === n.side) addEdge(n, r, n.j % 4 === 0, false, n.j === 0);
    const d = nodes.get(key(n.i, n.j + 1));
    if (d && d.side === n.side) addEdge(n, d, n.i % 4 === 0);
  }
  const bridgePairs: [Node, Node][] = [];
  for (const tt of [0.3, 0.62]) {
    const m = lerp(A, B, tt);
    const best: Record<number, Node | null> = { 1: null, [-1]: null };
    for (const s of [1, -1]) {
      const tg: P = [m[0] + NRM[0] * 55 * s, m[1] + NRM[1] * 55 * s];
      let bd = 1e9;
      for (const n of nodes.values()) {
        if (n.side !== s) continue;
        const dd = dist(n.p, tg);
        if (dd < bd) {
          bd = dd;
          best[s] = n;
        }
      }
    }
    const b1 = best[1];
    const b2 = best[-1];
    if (b1 && b2) {
      addEdge(b1, b2, true, true);
      bridgePairs.push([b1, b2]);
    }
  }
  const PARKS = [
    { c: [240, 205] as P, r: 92, name: 'Stadtpark', ha: 6.2 },
    { c: [150, 560] as P, r: 108, name: 'Volkspark', ha: 9.8 }
  ];
  const inset = (ps: P[], d: number) => {
    const c = centroid(ps);
    return ps.map((p) => {
      const L = dist(p, c);
      return lerp(c, p, Math.max(0, (L - d) / L));
    });
  };
  const scaleQ = (ps: P[], s: number) => {
    const c = centroid(ps);
    return ps.map((p) => lerp(c, p, s));
  };
  const bil = (q: P[], u: number, v: number) => lerp(lerp(q[0], q[1], u), lerp(q[3], q[2], u), v);

  type Block = { n: Node; pts: P[]; c: P; type: string; use: string };
  const blocks: Block[] = [];
  for (const n of nodes.values()) {
    const q = [n, nodes.get(key(n.i + 1, n.j)), nodes.get(key(n.i + 1, n.j + 1)), nodes.get(key(n.i, n.j + 1))];
    if (q.some((x) => !x || x.side !== n.side)) continue;
    const pts = q.map((x) => x!.p);
    const c = centroid(pts);
    let type: string;
    if (n.i === 0 && n.j === 0) type = 'plot';
    else if (PARKS.some((Pk) => dist(c, Pk.c) < Pk.r)) type = 'park';
    else if (Math.abs(rd(c)) < RH + 64) type = 'bank';
    else {
      const r = rnd();
      type = r < 0.56 ? 'perim' : r < 0.74 ? 'rows' : r < 0.85 ? 'solo' : r < 0.92 ? 'green' : 'plaza';
    }
    const ur = rnd();
    const use = ['park', 'bank', 'green'].includes(type) ? 'green' : type === 'plot' ? 'plot' : ur < 0.55 ? 'wohnen' : ur < 0.8 ? 'misch' : ur < 0.92 ? 'gewerbe' : 'gemein';
    blocks.push({ n, pts, c, type, use });
  }
  const plotB = blocks.find((b) => b.type === 'plot')!;
  const O = plotB.c;
  const M = (p: P): P => [Math.round((p[0] - O[0]) * MPX * 10) / 10, Math.round(-(p[1] - O[1]) * MPX * 10) / 10];
  const flat = (ps: P[]): Flat => ps.flatMap((p) => M(p));

  /* ---------- kürzeste Wege vom Grundstück ---------- */
  for (const nk of [key(0, 0), key(1, 0), key(1, 1), key(0, 1)]) {
    const n = nodes.get(nk)!;
    n.d = dist(O, n.p) * MPX * 0.4;
    n.prev = 'O';
  }
  {
    const all = [...nodes.values()];
    const done = new Set<Node>();
    for (;;) {
      let u: Node | null = null;
      for (const n of all) if (!done.has(n) && n.d < Infinity && (!u || n.d < u.d)) u = n;
      if (!u) break;
      done.add(u);
      for (const [v, len] of u.adj)
        if (u.d + len < v.d) {
          v.d = u.d + len;
          v.prev = u;
        }
    }
  }
  const nearestNode = (p: P) => {
    let bd = 1e9;
    let bn: Node = plotB.n;
    for (const n of nodes.values()) {
      if (n.d === Infinity) continue;
      const dd = dist(n.p, p);
      if (dd < bd) {
        bd = dd;
        bn = n;
      }
    }
    return bn;
  };
  const pathTo = (p: P): P[] => {
    const n = nearestNode(p);
    const pts: P[] = [p];
    let c: Node | 'O' | null = n;
    while (c && c !== 'O') {
      pts.push(c.p);
      c = c.prev;
    }
    pts.push(O);
    return pts.reverse();
  };

  /* ---------- Gebäude ---------- */
  const useMap: Record<string, BuildingUse> = { wohnen: 'residential', misch: 'mixed', gewerbe: 'commercial', gemein: 'public' };
  const buildings: SiteMap['base']['buildings'] = [];
  const green: SiteMap['base']['green'] = [];
  const trees: number[] = [];
  const addB = (ring: P[], use: BuildingUse) => buildings.push({ ring: ring.flatMap((p) => M(p).map((v) => Math.round(v * 2) / 2)), use, levels: 3 + Math.floor(rnd() * 4) });
  for (const b of blocks) {
    const q = inset(b.pts, 13);
    const use = useMap[b.use] ?? 'residential';
    if (b.type === 'perim') {
      const inner = scaleQ(q, 0.5);
      for (let k = 0; k < 4; k++) {
        const o0 = q[k];
        const o1 = q[(k + 1) % 4];
        const i0 = inner[k];
        const i1 = inner[(k + 1) % 4];
        for (let h = 0; h < hps; h++) {
          const t0 = h / hps;
          const t1 = (h + 1) / hps - 0.004;
          addB([lerp(o0, o1, t0), lerp(o0, o1, t1), lerp(i0, i1, t1), lerp(i0, i1, t0)], use);
        }
      }
    } else if (b.type === 'rows') {
      for (let r = 0; r < 3; r++) {
        const a = 0.08 + r * 0.32;
        addB([bil(q, 0.1, a), bil(q, 0.9, a), bil(q, 0.9, a + 0.17), bil(q, 0.1, a + 0.17)], use);
      }
    } else if (b.type === 'solo') addB([bil(q, 0.22, 0.22), bil(q, 0.78, 0.22), bil(q, 0.78, 0.78), bil(q, 0.22, 0.78)], use);
    if (['park', 'bank', 'green'].includes(b.type)) {
      const pk = PARKS.find((Pk) => dist(b.c, Pk.c) < Pk.r);
      green.push({ ring: flat(inset(b.pts, 8)), kind: b.type === 'park' ? 'park' : b.type === 'bank' ? 'grass' : 'playground', name: pk?.name });
      const nT = b.type === 'green' ? 5 : b.type === 'bank' ? 7 : 11;
      for (let k = 0; k < nT; k++) trees.push(...M(bil(q, 0.1 + rnd() * 0.8, 0.1 + rnd() * 0.8)));
    }
  }
  const plotPoly = inset(plotB.pts, 10);
  // Straßenbäume an Hauptstraßen
  for (const e of edges) if (e.main && !e.bridge) for (const tt of [0.25, 0.5, 0.75]) trees.push(...M(lerp(e.a.p, e.b.p, tt)).map((v, i) => v + (i ? -12 : 12)));

  /* ---------- Straßen, Fluss, Bahn ---------- */
  const streets: SiteMap['base']['streets'] = edges.map((e) => ({
    pts: flat([e.a.p, e.b.p]),
    cls: e.bridge ? 'secondary' : e.j0 ? 'primary' : e.main ? 'secondary' : rnd() < 0.15 ? 'service' : 'residential',
    bridge: e.bridge || undefined
  }));
  // Wege durch die Parks
  for (const Pk of PARKS) streets.push({ pts: flat([[Pk.c[0] - Pk.r * 0.7, Pk.c[1] - 20], [Pk.c[0], Pk.c[1] + 15], [Pk.c[0] + Pk.r * 0.7, Pk.c[1] - 10]]), cls: 'path' });
  const riverPts: P[] = [lerp(A, B, -0.3), lerp(A, B, 1.3)];
  const off = (ps: P[], d: number) => ps.map((p): P => [p[0] + NRM[0] * d, p[1] + NRM[1] * d]);
  const water: Flat[] = [flat([...off(riverPts, 26), ...off(riverPts, -26).reverse()])];
  const waterLines: SiteMap['base']['waterLines'] = [{ pts: flat([[620, 760], [600, 690], [640, 640], [610, 590]]), kind: 'stream', width: 4 }];
  const railPts: P[] = [[-200, -40], [300, -120], [900, -260], [1300, -340]];
  const tramNodes = [...nodes.values()].filter((n) => n.j === 0 && n.side === 1).sort((a, b) => a.i - b.i);
  const rail: SiteMap['base']['rail'] = [
    { pts: flat(tramNodes.map((n) => n.p)), kind: 'tram', ref: '4' },
    { pts: flat(railPts), kind: 'rail', ref: 'S1' }
  ];
  const contours: SiteMap['base']['contours'] = [];
  for (let k = 1; k < 16; k++) {
    const pts: P[] = [];
    for (let a = 0; a <= 64; a++) {
      const tt = (a / 64) * Math.PI * 2;
      const r = k * 34 * (1 + 0.12 * Math.sin(3 * tt + k * 0.7) + 0.06 * Math.cos(5 * tt));
      pts.push([360 + Math.cos(tt) * r * 1.25, 240 + Math.sin(tt) * r]);
    }
    contours.push({ pts: flat(pts), z: 120 - k });
  }

  /* ---------- Ziele ---------- */
  const CATS: { c: PoiCategory; g: PoiGroup; names: string[] }[] = [
    { c: 'kita', g: 'education', names: ['Kita Löwenzahn', 'Kita Am Ufer', 'Kita Regenbogen', 'Kita Sonnenschein'] },
    { c: 'primary_school', g: 'education', names: ['Grundschule am Park', '33. Grundschule'] },
    { c: 'secondary_school', g: 'education', names: ['Oberschule Nord', 'Gymnasium am Fluss'] },
    { c: 'supermarket', g: 'supply', names: ['Vollsortimenter', 'Discounter', 'Bio-Markt'] },
    { c: 'bakery', g: 'supply', names: ['Bäckerei Krause', 'Backstube'] },
    { c: 'drugstore', g: 'supply', names: ['Drogerie'] },
    { c: 'gp', g: 'supply', names: ['Hausarztpraxis', 'Gemeinschaftspraxis'] },
    { c: 'doctor', g: 'supply', names: ['Kinderarzt'] },
    { c: 'pharmacy', g: 'supply', names: ['Linden-Apotheke', 'Apotheke am Markt'] },
    { c: 'hospital', g: 'supply', names: ['Klinikum'] },
    { c: 'carsharing', g: 'mobility', names: ['Carsharing-Station'] },
    { c: 'playground', g: 'leisure', names: ['Spielplatz', 'Spielplatz', 'Spielplatz'] },
    { c: 'sport', g: 'leisure', names: ['Sporthalle', 'Schwimmhalle'] },
    { c: 'culture', g: 'leisure', names: ['Stadtteilbibliothek', 'Kino'] }
  ];
  const raw: { c: PoiCategory; g: PoiGroup; p: P; name: string; areaHa?: number }[] = [];
  const hosts = blocks
    .filter((b) => ['perim', 'rows', 'solo', 'plaza'].includes(b.type) && dist(b.c, O) < 380)
    .map((b) => [rnd(), b] as const)
    .sort((a, b) => a[0] - b[0])
    .map((x) => x[1]);
  let hi = 0;
  for (const c of CATS)
    for (const name of c.names) {
      const b = hosts[hi++];
      if (!b) break;
      raw.push({ c: c.c, g: c.g, p: bil(inset(b.pts, 16), 0.3 + rnd() * 0.4, 0.3 + rnd() * 0.4), name });
    }
  const tramStops = tramNodes.filter((n) => ((n.i % 3) + 3) % 3 === 2 && dist(n.p, O) < 480);
  const stopNames = ['Brunnenplatz', 'Hafenstraße', 'Am Markt', 'Lindenhof', 'Mühlweg', 'Kirchgasse', 'Feldrain'];
  tramStops.forEach((n, k) => raw.push({ c: 'tram', g: 'mobility', p: [n.p[0] + 6, n.p[1] - 10], name: stopNames[k % stopNames.length] }));
  const busCand = [...nodes.values()]
    .filter((n) => n.i % 4 === 0 && n.j !== 0 && dist(n.p, O) < 420)
    .map((n) => [rnd(), n] as const)
    .sort((a, b) => a[0] - b[0])
    .slice(0, 6);
  busCand.forEach(([, n], k) => raw.push({ c: 'bus', g: 'mobility', p: [n.p[0] + 9, n.p[1] + 5], name: ['Schulweg', 'Uferstraße', 'Kirchplatz', 'Gartenweg', 'Feldstraße', 'Am Hang'][k] }));
  raw.push({ c: 'rail', g: 'mobility', p: [300, -112], name: 'Bahnhof Nord' });
  for (const Pk of PARKS) {
    const pb = blocks.filter((b) => b.type === 'park' && dist(b.c, Pk.c) < Pk.r).sort((a, b) => dist(a.c, O) - dist(b.c, O))[0];
    if (pb) raw.push({ c: 'park', g: 'green', p: pb.c, name: Pk.name, areaHa: Pk.ha });
  }
  const bank = blocks.filter((b) => b.type === 'bank' && b.n.side === 1).sort((a, b) => dist(a.c, O) - dist(b.c, O))[0];
  if (bank) raw.push({ c: 'park', g: 'green', p: bank.c, name: 'Uferwiesen', areaHa: 4.1 });
  raw.push({ c: 'water', g: 'green', p: lerp(A, B, 0.45), name: 'Fluss', areaHa: 38 });
  raw.push({ c: 'forest', g: 'green', p: [-60, 120], name: 'Stadtwald', areaHa: 22 });

  const plotEdgeDist = (p: P) => Math.max(0, dist(p, O) * MPX - 45);
  const pois: MapPoi[] = raw.map((r, k) => ({
    id: `n${100000 + k}`,
    category: r.c,
    group: r.g,
    name: r.name,
    at: M(r.p),
    air: Math.round(plotEdgeDist(r.p)),
    areaHa: r.areaHa
  }));
  const netOf = raw.map((r) => {
    const n = nearestNode(r.p);
    return n.d + dist(r.p, n.p) * MPX;
  });

  /* ---------- Reichweite ---------- */
  const isoRing = (Tm: number): Flat => {
    const pts: P[] = [];
    for (const n of nodes.values()) if (n.d <= Tm) pts.push(n.p);
    for (const e of edges)
      for (const [u, v] of [
        [e.a, e.b],
        [e.b, e.a]
      ])
        if (u.d <= Tm && v.d > Tm) pts.push(lerp(u.p, v.p, (Tm - u.d) / e.len));
    const K = 96;
    const R = new Array<number>(K).fill(0);
    for (const p of pts) {
      const a = Math.atan2(p[1] - O[1], p[0] - O[0]);
      const k = ((Math.round((a / (2 * Math.PI)) * K) % K) + K) % K;
      R[k] = Math.max(R[k], dist(p, O));
    }
    const R0 = R.slice();
    for (let k = 0; k < K; k++)
      if (!R0[k]) {
        let l = 1;
        while (!R0[(k - l + K) % K] && l < K) l++;
        let r = 1;
        while (!R0[(k + r) % K] && r < K) r++;
        R[k] = ((R0[(k - l + K) % K] || 20) * r + (R0[(k + r) % K] || 20) * l) / (l + r);
      }
    let S = R;
    for (let it = 0; it < 4; it++) S = S.map((_, k) => (S[(k - 1 + K) % K] + 2 * S[k] + S[(k + 1) % K]) / 4);
    return flat(S.map((r, k): P => [O[0] + Math.cos((k / K) * 2 * Math.PI) * (r + 16), O[1] + Math.sin((k / K) * 2 * Math.PI) * (r + 16)]));
  };
  const reachFor = (mode: TravelMode): Reach => {
    const v = (SPEED_KMH[mode] * 1000) / 60;
    // Rad: Netz wie zu Fuß, aber Parkwege langsamer (einfacher Zuschlag)
    const f = mode === 'bike' ? 1.05 : 1;
    const isochrones: Isochrone[] = ISO_MINUTES[mode].map((m) => ({ minutes: m, rings: [isoRing((m * v) / f)] }));
    const poiNet: Record<string, number> = {};
    const maxM = SITE_MAP_RADIUS * 1.4;
    pois.forEach((p, k) => {
      const net = Math.round(netOf[k] * f);
      if (net <= maxM) poiNet[p.id] = net;
    });
    const routes: MapRoute[] = [];
    const cats = [...new Set(pois.map((p) => p.category))];
    for (const c of cats) {
      const best = pois
        .map((p, k) => ({ p, k }))
        .filter((x) => x.p.category === c && poiNet[x.p.id] !== undefined)
        .sort((a, b) => poiNet[a.p.id] - poiNet[b.p.id])[0];
      if (!best) continue;
      const length = poiNet[best.p.id];
      const air = Math.max(1, best.p.air);
      routes.push({ category: c, poiId: best.p.id, pts: flat(pathTo(raw[best.k].p)), length, air, detour: Math.round(Math.max(1, length / air) * 100) / 100, minutes: Math.round((length / v) * 10) / 10 });
    }
    return { mode, speedKmh: SPEED_KMH[mode], isochrones, routes, poiNet };
  };

  /* ---------- Struktur ---------- */
  const inside = (p: P) => dist(p, O) * MPX < 1450;
  const axes: StructAxis[] = [];
  let ax = 0;
  for (const dir of ['i', 'j'] as const) {
    const ks = new Set([...nodes.values()].map((n) => n[dir]).filter((k) => k % 4 === 0));
    for (const k of ks) {
      const ns = [...nodes.values()].filter((n) => n[dir] === k).sort((a, b) => (dir === 'i' ? a.j - b.j : a.i - b.i));
      let seg: Node[] = [];
      const flush = () => {
        if (seg.length > 1) {
          const inn = seg.filter((n) => inside(n.p));
          if (inn.length > 1)
            axes.push({
              id: `ax${ax++}`,
              pts: flat(inn.map((n) => n.p)),
              cls: dir === 'j' && k === 0 ? 'primary' : 'secondary',
              name: dir === 'j' && k === 0 ? 'Hauptstraße' : dir === 'i' && k === 0 ? 'Lindenallee' : undefined,
              cutStart: seg.indexOf(inn[0]) > 0 || !inside(seg[0].p) || dist(seg[0].p, O) * MPX > 1300,
              cutEnd: seg.indexOf(inn[inn.length - 1]) < seg.length - 1 || dist(seg[seg.length - 1].p, O) * MPX > 1300
            });
        }
        seg = [];
      };
      for (const n of ns) {
        const pv = seg[seg.length - 1];
        if (pv && (pv.side !== n.side || Math.abs(dir === 'i' ? n.j - pv.j : n.i - pv.i) > 1)) flush();
        seg.push(n);
      }
      flush();
    }
  }
  for (const [a, b] of bridgePairs) axes.push({ id: `ax${ax++}`, pts: flat([a.p, b.p]), cls: 'tertiary', name: 'Brücke', cutStart: false, cutEnd: false });
  const sNodes: StructNode[] = [...nodes.values()]
    .filter((n) => n.i % 4 === 0 && n.j % 4 === 0 && inside(n.p))
    .map((n) => ({ id: `k${n.i}_${n.j}`, at: M(n.p), degree: n.adj.filter((x) => x[2]).length }))
    .filter((n) => n.degree >= 3);
  const corrPx: { pts: P[]; label: string; links: string[] }[] = [
    { pts: [[150, 560], [290, 470], [420, 505], [560, 560]], label: 'Grünzug Volkspark – Ufer', links: ['Volkspark', 'Uferwiesen'] },
    { pts: [[240, 205], [330, 280], [420, 318]], label: 'Stadtpark', links: ['Stadtpark'] },
    { pts: off([lerp(A, B, 0.08), lerp(A, B, 0.4), lerp(A, B, 0.8)], 78), label: 'Uferweg', links: ['Uferwiesen'] }
  ];
  const stops = tramStops.map((n, k) => ({ id: `ts${k}`, at: M(n.p), kind: 'tram' as const, name: stopNames[k % stopNames.length] }));
  const busLineNodes = [...nodes.values()].filter((n) => n.i === 4 && n.side === 1).sort((a, b) => a.j - b.j);
  const busStops = busLineNodes.filter((n) => n.j % 3 === 0).map((n, k) => ({ id: `bs${k}`, at: M(n.p), kind: 'bus' as const, name: `Bus ${k + 1}` }));
  const nearestStopNet = Math.min(...pois.filter((p) => p.category === 'tram').map((p) => netOf[pois.indexOf(p)]));
  const walkV = (SPEED_KMH.walk * 1000) / 60;
  const facts = {
    axesAtPlot: 2,
    nearestNode: { distance: Math.round(Math.min(...sNodes.map((n) => Math.hypot(n.at[0], n.at[1])))) },
    nearestStop: { kind: 'tram' as const, name: stopNames[0], net: Math.round(nearestStopNet) },
    nodesIn10min: [...nodes.values()].filter((n) => n.i % 4 === 0 && n.j % 4 === 0 && n.d <= 10 * walkV).length,
    corridorsWithin400: 2,
    nearestBridge: { net: Math.round(Math.min(...bridgePairs.map(([a, b]) => Math.min(a.d, b.d)))) }
  };

  /* ---------- Schichten-Kennzahlen ---------- */
  const share: Record<BuildingUse, number> = { residential: 0, mixed: 0, commercial: 0, public: 0, other: 0 };
  let tot = 0;
  for (const b of buildings) {
    const cx = b.ring[0];
    const cy = b.ring[1];
    if (Math.hypot(cx, cy) > 500) continue;
    let a = 0;
    const n = b.ring.length / 2;
    for (let i = 0, j = n - 1; i < n; j = i++) a += b.ring[2 * j] * b.ring[2 * i + 1] - b.ring[2 * i] * b.ring[2 * j + 1];
    share[b.use] += Math.abs(a / 2);
    tot += Math.abs(a / 2);
  }
  for (const k of Object.keys(share) as BuildingUse[]) share[k] = tot ? Math.round((share[k] / tot) * 100) / 100 : 0;

  return {
    revision: SITE_MAP_REVISION,
    computedAt: '2026-11-18T12:00:00.000Z',
    base: {
      origin: [13.7373, 51.0504],
      radius: SITE_MAP_RADIUS,
      plot: flat(plotPoly),
      buildings,
      streets,
      rail,
      water,
      waterLines,
      green,
      trees,
      contours
    },
    pois,
    reach: { walk: reachFor('walk'), bike: reachFor('bike') },
    structure: {
      axes,
      nodes: sNodes,
      transit: {
        lines: [
          { kind: 'tram', pts: flat(tramNodes.map((n) => n.p)), ref: '4' },
          { kind: 'rail', pts: flat(railPts), ref: 'S1' },
          { kind: 'bus', pts: flat(busLineNodes.map((n) => n.p)), ref: '62' }
        ],
        stops: [...stops, ...busStops, { id: 'rs0', at: M([300, -112]), kind: 'rail', name: 'Bahnhof Nord' }]
      },
      corridors: corrPx.map((c, k) => ({ id: `gz${k}`, pts: flat(c.pts), label: c.label, links: c.links })),
      barriers: [
        { kind: 'water', pts: flat(riverPts) },
        { kind: 'rail', pts: flat(railPts) }
      ],
      bridges: bridgePairs.map(([a, b]) => ({ at: M(lerp(a.p, b.p, 0.5)) })),
      facts
    },
    layers: { useShare500: share, greenShare500: 0.31, terrainRange: 2.4 },
    sources: [{ id: 'osm', name: 'OpenStreetMap', attribution: '© OpenStreetMap-Mitwirkende', license: 'ODbL', stand: '2026-11-18' }]
  };
}
