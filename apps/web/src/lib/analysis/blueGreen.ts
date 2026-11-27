// Blau-grünes Gerüst (Planimetric-Ideen „Blue-Green Framework“): liest Wasser, Nässe (HAND/TWI aus dem Gelände),
// bestehendes Grün und Lebensräume (WorldCover, OSM) und leitet daraus eine Eignungskarte mit Vorschlägen ab:
//  - Schützen: Schutzgebiete, Feuchtgebiete, zusammenhängender Wald (≥ 1 ha),
//  - Ökopark/Retention: unbebaute, nasse Tieflagen (HAND < 1 m oder hoher TWI, ≥ 0,5 ha),
//  - Grünkorridore: Verbindung der Grünflächen über die günstigsten Wege (Kosten niedrig in Grün und nassen Tieflagen, hoch im
//    Bebauten; eigene geplante Gebäude sind nicht passierbar), als Minimalgerüst (Kruskal) zwischen den Flächen,
//  - Pocket-Park-Kandidaten: kleine unbebaute Flächen weit von größerem Grün, bevorzugt in warmer Umgebung.
// Nur Analyse und Vorschlag – es werden keine Gebäude, Parzellen oder Zonen erzeugt oder verschoben. Reine Rechnung ohne DOM.
import { components } from './geoGrid';
import { WC } from './heat';

/** OSM-Merkmale je Zelle als Bits */
export const OSM_BIT = { water: 1, wetland: 2, wood: 4, green: 8, protected: 16 } as const;

export interface BlueGreenInput {
  w: number;
  h: number;
  cx: number;
  cy: number;
  /** WorldCover-Klassen (0 = ohne Daten) */
  landcover: Uint8Array;
  /** OSM-Bits je Zelle (OSM_BIT) */
  osm?: Uint8Array | null;
  /** HAND (m), NaN = unbekannt */
  hand?: Float32Array | null;
  twi?: Float32Array | null;
  /** eigene Gebäude und versiegelte Flächen */
  built?: Uint8Array | null;
  /** Oberflächenwärme 0 … 1 (für die Reihung der Pocket-Parks) */
  heat?: Float32Array | null;
}

export const BG = { none: 0, water: 1, protect: 2, green: 3, ecoPark: 4, pocketPark: 5 } as const;
export type BlueGreenCategory = 'water' | 'protect' | 'green' | 'ecoPark' | 'pocketPark' | 'corridor';
export const BLUE_GREEN_CATEGORIES: readonly BlueGreenCategory[] = ['water', 'protect', 'ecoPark', 'green', 'corridor', 'pocketPark'];

export interface BlueGreenProposal {
  /** Schwerpunkt in Zellkoordinaten */
  i: number;
  j: number;
  areaM2: number;
}
export interface BlueGreenCorridor {
  /** Zellkoordinaten entlang des Wegs */
  path: [number, number][];
  lengthM: number;
}
export interface BlueGreenResult {
  w: number;
  h: number;
  /** BG-Code je Zelle */
  category: Uint8Array;
  protectedLand: BlueGreenProposal[];
  ecoParks: BlueGreenProposal[];
  corridors: BlueGreenCorridor[];
  pocketParks: BlueGreenProposal[];
}

export const BLUE_GREEN_RULES = {
  /** nass: HAND unter … m */
  wetHand: 1,
  /** oder TWI ab … */
  wetTwi: 10,
  /** Wald ab … m² gilt als schützenswert */
  protectWoodM2: 10_000,
  ecoParkM2: 5_000,
  /** Grünflächen ab … m² werden verbunden */
  patchM2: 5_000,
  maxPatches: 16,
  /** größte Kosten einer Verbindung (Kosten-Meter: 1 = Wald, 2 = offene Fläche, 6 = bebaut) */
  maxLinkCost: 2_500,
  pocketMinM2: 200,
  pocketMaxM2: 10_000,
  /** Abstand zu größerem Grün (≥ 1 ha), ab dem ein Pocket-Park sinnvoll ist */
  pocketGreenDistM: 150,
  maxPocketParks: 8
} as const;

const isTree = (c: number) => c === WC.tree || c === WC.mangrove;
const isWetland = (c: number) => c === WC.wetland || c === WC.mangrove;
const isOpen = (c: number) => c === WC.grass || c === WC.bare || c === WC.crop || c === WC.shrub || c === WC.moss;
const isVeg = (c: number) => c === WC.tree || c === WC.shrub || c === WC.grass || c === WC.wetland || c === WC.mangrove || c === WC.moss;

/** Binärer Min-Heap (Kosten, Zelle) für die Kostenausbreitung */
class Heap {
  k: number[] = [];
  v: number[] = [];
  get size() {
    return this.k.length;
  }
  push(key: number, val: number) {
    const { k, v } = this;
    let i = k.length;
    k.push(key);
    v.push(val);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (k[p] <= key) break;
      k[i] = k[p];
      v[i] = v[p];
      i = p;
    }
    k[i] = key;
    v[i] = val;
  }
  pop(): [number, number] {
    const { k, v } = this;
    const top: [number, number] = [k[0], v[0]];
    const key = k.pop()!;
    const val = v.pop()!;
    const n = k.length;
    if (n) {
      let i = 0;
      for (;;) {
        let c = 2 * i + 1;
        if (c >= n) break;
        if (c + 1 < n && k[c + 1] < k[c]) c++;
        if (k[c] >= key) break;
        k[i] = k[c];
        v[i] = v[c];
        i = c;
      }
      k[i] = key;
      v[i] = val;
    }
    return top;
  }
}

const NB = [
  [1, 0],
  [1, 1],
  [0, 1],
  [-1, 1],
  [-1, 0],
  [-1, -1],
  [0, -1],
  [1, -1]
] as const;

/** Schwerpunkte und Flächen der Gebiete mit mindestens `minCells` Zellen */
function proposals(label: Int32Array, sizes: number[], w: number, cellM2: number, keep: (id: number) => boolean): Map<number, BlueGreenProposal> {
  const sx = new Float64Array(sizes.length);
  const sy = new Float64Array(sizes.length);
  for (let k = 0; k < label.length; k++) {
    const id = label[k];
    if (!id) continue;
    sx[id] += k % w;
    sy[id] += Math.floor(k / w);
  }
  const out = new Map<number, BlueGreenProposal>();
  for (let id = 1; id < sizes.length; id++) if (keep(id)) out.set(id, { i: sx[id] / sizes[id], j: sy[id] / sizes[id], areaM2: sizes[id] * cellM2 });
  return out;
}

/** Abstand (m) jeder Zelle zur nächsten Zelle der Maske (Fasen-Abstandstransformation, zwei Durchgänge) */
export function distanceTo(mask: Uint8Array, w: number, h: number, cx: number, cy: number): Float32Array {
  const d = new Float32Array(w * h).fill(Infinity);
  for (let k = 0; k < mask.length; k++) if (mask[k]) d[k] = 0;
  const diag = Math.hypot(cx, cy);
  const relax = (k: number, i: number, j: number, di: number, dj: number, c: number) => {
    const ii = i + di;
    const jj = j + dj;
    if (ii < 0 || jj < 0 || ii >= w || jj >= h) return;
    const v = d[jj * w + ii] + c;
    if (v < d[k]) d[k] = v;
  };
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const k = j * w + i;
      relax(k, i, j, -1, 0, cx);
      relax(k, i, j, 0, -1, cy);
      relax(k, i, j, -1, -1, diag);
      relax(k, i, j, 1, -1, diag);
    }
  for (let j = h - 1; j >= 0; j--)
    for (let i = w - 1; i >= 0; i--) {
      const k = j * w + i;
      relax(k, i, j, 1, 0, cx);
      relax(k, i, j, 0, 1, cy);
      relax(k, i, j, 1, 1, diag);
      relax(k, i, j, -1, 1, diag);
    }
  return d;
}

export function blueGreenFramework(inp: BlueGreenInput, rules: Partial<Record<keyof typeof BLUE_GREEN_RULES, number>> = {}): BlueGreenResult {
  const R = { ...BLUE_GREEN_RULES, ...rules };
  const { w, h, cx, cy, landcover: lc } = inp;
  const n = w * h;
  const cellM2 = cx * cy;
  const osm = inp.osm ?? new Uint8Array(n);
  const built = (k: number) => !!inp.built?.[k];
  const sealed = (k: number) => built(k) || lc[k] === WC.built;
  const water = (k: number) => !built(k) && (lc[k] === WC.water || !!(osm[k] & OSM_BIT.water));
  const wet = (k: number) => {
    const hv = inp.hand?.[k];
    const tv = inp.twi?.[k];
    return (hv !== undefined && hv < R.wetHand) || (tv !== undefined && tv >= R.wetTwi);
  };
  const green = (k: number) => !sealed(k) && (isVeg(lc[k]) || !!(osm[k] & (OSM_BIT.green | OSM_BIT.wood | OSM_BIT.wetland)));

  const category = new Uint8Array(n);
  // Wasser
  for (let k = 0; k < n; k++) if (water(k)) category[k] = BG.water;

  // Schützen: Schutzgebiete, Feuchtgebiete, Wald ab 1 ha
  const woodMask = new Uint8Array(n);
  for (let k = 0; k < n; k++) woodMask[k] = !sealed(k) && !category[k] && (isTree(lc[k]) || !!(osm[k] & OSM_BIT.wood)) ? 1 : 0;
  const wood = components(woodMask, w, h);
  const protMask = new Uint8Array(n);
  for (let k = 0; k < n; k++) {
    if (category[k] || built(k)) continue;
    const big = wood.label[k] && wood.sizes[wood.label[k]] * cellM2 >= R.protectWoodM2;
    if (osm[k] & (OSM_BIT.protected | OSM_BIT.wetland) || isWetland(lc[k]) || big) protMask[k] = 1;
  }
  for (let k = 0; k < n; k++) if (protMask[k]) category[k] = BG.protect;
  const prot = components(protMask, w, h);
  const protectedLand = [...proposals(prot.label, prot.sizes, w, cellM2, (id) => prot.sizes[id] * cellM2 >= R.protectWoodM2).values()].sort((a, b) => b.areaM2 - a.areaM2);

  // Ökopark / Retention: unbebaute nasse Tieflagen außerhalb von Wasser und Schutzflächen
  const ecoMask = new Uint8Array(n);
  for (let k = 0; k < n; k++) ecoMask[k] = !category[k] && !sealed(k) && wet(k) ? 1 : 0;
  const eco = components(ecoMask, w, h);
  const ecoKeep = (id: number) => eco.sizes[id] * cellM2 >= R.ecoParkM2;
  for (let k = 0; k < n; k++) if (eco.label[k] && ecoKeep(eco.label[k])) category[k] = BG.ecoPark;
  const ecoParks = [...proposals(eco.label, eco.sizes, w, cellM2, ecoKeep).values()].sort((a, b) => b.areaM2 - a.areaM2);

  // bestehendes Grün
  for (let k = 0; k < n; k++) if (!category[k] && green(k)) category[k] = BG.green;

  // Grünkorridore: Kernflächen (Grün, Schutz, Ökopark, Wasser) ab patchM2, größte zuerst
  const coreMask = new Uint8Array(n);
  for (let k = 0; k < n; k++) coreMask[k] = category[k] ? 1 : 0;
  const core = components(coreMask, w, h);
  const ids = core.sizes
    .map((s, id) => [id, s] as const)
    .filter(([id, s]) => id > 0 && s * cellM2 >= R.patchM2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, R.maxPatches)
    .map(([id]) => id);
  const patchOf = new Int32Array(n);
  ids.forEach((id, p) => {
    for (let k = 0; k < n; k++) if (core.label[k] === id) patchOf[k] = p + 1;
  });
  const cost = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    let c: number;
    if (built(k)) c = Infinity;
    else if (lc[k] === WC.built) c = 6;
    else if (category[k] === BG.water) c = 4;
    else if (isTree(lc[k])) c = 1;
    else if (category[k]) c = 1.2;
    else if (isOpen(lc[k])) c = 2;
    else c = 4;
    if (wet(k) && Number.isFinite(c)) c *= 0.6;
    cost[k] = c;
  }
  const dist = new Float64Array(n).fill(Infinity);
  const lab = new Int32Array(n);
  const pred = new Int32Array(n).fill(-1);
  const heap = new Heap();
  for (let k = 0; k < n; k++)
    if (patchOf[k]) {
      dist[k] = 0;
      lab[k] = patchOf[k];
      heap.push(0, k);
    }
  const step = NB.map(([di, dj]) => Math.hypot(di * cx, dj * cy));
  while (heap.size) {
    const [d0, c] = heap.pop();
    if (d0 > dist[c]) continue;
    if (d0 > R.maxLinkCost) break;
    const ci = c % w;
    const cj = (c - ci) / w;
    for (let q = 0; q < 8; q++) {
      const i = ci + NB[q][0];
      const j = cj + NB[q][1];
      if (i < 0 || j < 0 || i >= w || j >= h) continue;
      const k = j * w + i;
      if (patchOf[k]) continue;
      const nd = d0 + ((cost[c] + cost[k]) / 2) * step[q] * (patchOf[c] ? 0.5 : 1);
      if (nd < dist[k]) {
        dist[k] = nd;
        lab[k] = lab[c];
        pred[k] = c;
        heap.push(nd, k);
      }
    }
  }
  // Kanten zwischen den Einflussgebieten: günstigste Berührung je Paar
  const links = new Map<string, { cost: number; a: number; b: number }>();
  for (let j = 0; j < h; j++)
    for (let i = 0; i < w; i++) {
      const a = j * w + i;
      if (!lab[a] || !Number.isFinite(dist[a])) continue;
      for (let q = 0; q < 4; q++) {
        const ii = i + NB[q][0];
        const jj = j + NB[q][1];
        if (ii < 0 || jj < 0 || ii >= w || jj >= h) continue;
        const b = jj * w + ii;
        if (!lab[b] || lab[b] === lab[a] || !Number.isFinite(dist[b])) continue;
        const c = dist[a] + dist[b] + ((cost[a] + cost[b]) / 2) * step[q];
        if (!Number.isFinite(c) || c > R.maxLinkCost) continue;
        const key = lab[a] < lab[b] ? `${lab[a]}-${lab[b]}` : `${lab[b]}-${lab[a]}`;
        const old = links.get(key);
        if (!old || c < old.cost) links.set(key, { cost: c, a, b });
      }
    }
  // Minimalgerüst (Kruskal)
  const parent = ids.map((_, p) => p + 1);
  parent.unshift(0);
  const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
  const corridors: BlueGreenCorridor[] = [];
  for (const l of [...links.values()].sort((p, q) => p.cost - q.cost)) {
    const ra = find(lab[l.a]);
    const rb = find(lab[l.b]);
    if (ra === rb) continue;
    parent[ra] = rb;
    const back = (k: number) => {
      const p: number[] = [];
      for (let c = k; c >= 0; c = pred[c]) p.push(c);
      return p;
    };
    const cells = [...back(l.a).reverse(), ...back(l.b)];
    const path = cells.map((k) => [k % w, Math.floor(k / w)] as [number, number]);
    let lengthM = 0;
    for (let s = 1; s < path.length; s++) lengthM += Math.hypot((path[s][0] - path[s - 1][0]) * cx, (path[s][1] - path[s - 1][1]) * cy);
    corridors.push({ path, lengthM });
  }

  // Pocket-Parks: kleine unbebaute Flächen fern von größerem Grün
  const bigGreen = new Uint8Array(n);
  for (let k = 0; k < n; k++) if (core.label[k] && core.sizes[core.label[k]] * cellM2 >= 10_000 && category[k] !== BG.water) bigGreen[k] = 1;
  const far = distanceTo(bigGreen, w, h, cx, cy);
  const candMask = new Uint8Array(n);
  for (let k = 0; k < n; k++)
    candMask[k] = !sealed(k) && !bigGreen[k] && category[k] !== BG.water && category[k] !== BG.protect && isOpen(lc[k]) && !(osm[k] & (OSM_BIT.green | OSM_BIT.wood)) ? 1 : 0;
  const cand = components(candMask, w, h);
  const candKeep = (id: number) => {
    const a = cand.sizes[id] * cellM2;
    return a >= R.pocketMinM2 && a <= R.pocketMaxM2;
  };
  const scored = [...proposals(cand.label, cand.sizes, w, cellM2, candKeep).entries()]
    .map(([id, p]) => {
      const k = Math.round(p.j) * w + Math.round(p.i);
      return { id, p, d: far[k], heat: inp.heat?.[k] ?? 0.5 };
    })
    .filter((s) => s.d >= R.pocketGreenDistM)
    .sort((a, b) => b.d / 300 + b.heat - (a.d / 300 + a.heat));
  const pocketParks: BlueGreenProposal[] = [];
  const chosen = new Set<number>();
  for (const s of scored) {
    if (pocketParks.length >= R.maxPocketParks) break;
    if (pocketParks.some((q) => Math.hypot((q.i - s.p.i) * cx, (q.j - s.p.j) * cy) < R.pocketGreenDistM)) continue;
    pocketParks.push(s.p);
    chosen.add(s.id);
  }
  for (let k = 0; k < n; k++) if (cand.label[k] && chosen.has(cand.label[k])) category[k] = BG.pocketPark;

  return { w, h, category, protectedLand, ecoParks, corridors, pocketParks };
}
