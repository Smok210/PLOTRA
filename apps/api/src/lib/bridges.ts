// Brückendecks für die 3D-Szene (Prototyp 29.11.2026).
// Lage aus OpenStreetMap: Brückenumrisse (man_made=bridge) und, wo keiner gezeichnet ist, Brückenwege (bridge=*) mit
// geschätzter Breite. Höhe aus dem amtlichen Oberflächenmodell (DOM1) entlang der Brückenachse: je Querschnitt ein
// niedriges Quantil der DOM-Höhen (Fahrzeuge, Oberleitung und Geländer fallen heraus), geglättet. Das Geländemodell
// (DGM1) enthält unter der Brücke schon die Fahrbahn der Unterführung, das Deck schwebt also frei darüber.
// Alle Höhen absolut (m ü. NHN, DHHN2016) wie das DGM, das die Szene als Relief bekommt.
import type { LonLat } from './geo.js';

export interface HeightGrid {
  /** Höhen in m, zeilenweise, Norden oben; NaN = keine Angabe */
  data: Float32Array;
  width: number;
  height: number;
  /** [W, S, O, N] in Grad; Zeilen linear in der Breite (über ≈ 1 km genau genug) */
  bounds: [number, number, number, number];
}

export type DeckKind = 'rail' | 'road' | 'path';

export interface BridgeDeck {
  id: string;
  kind: DeckKind;
  name?: string;
  /** Umriss [lon, lat], gegen den Uhrzeigersinn, ohne Schlusspunkt */
  ring: LonLat[];
  /** Achse: Ursprung und Richtung (Einheitsvektor Ost/Nord in Metern) */
  axis: { origin: LonLat; dir: [number, number] };
  /** Oberkante Deck entlang der Achse: s (m ab Ursprung) → z (m ü. NHN) */
  profile: [number, number][];
  /** Konstruktionshöhe unter der Oberkante (m) */
  thickness: number;
  /** Höhe der Brüstung bzw. des Geländers (m) */
  parapet: number;
  /** größte lichte Höhe über dem Gelände (m) – nur zur Anzeige / Prüfung */
  clearance: number;
  source: 'osm-outline' | 'osm-way';
}

interface OsmEl {
  type: 'way' | 'relation';
  id: number;
  tags?: Record<string, string>;
  geometry?: { lat: number; lon: number }[];
  members?: { role: string; type: string; geometry?: { lat: number; lon: number }[] }[];
}

const UA = 'plotra/1.0 (bridge decks)';
const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.private.coffee/api/interpreter', 'https://overpass.kumi.systems/api/interpreter', 'https://maps.mail.ru/osm/tools/overpass/api/interpreter'];

export async function fetchBridgeOsm(b: [number, number, number, number], fetchFn: typeof fetch = fetch): Promise<OsmEl[] | null> {
  const bb = `${b[1]},${b[0]},${b[3]},${b[2]}`;
  const q = `[out:json][timeout:40];(way["man_made"="bridge"](${bb});relation["man_made"="bridge"](${bb});way["bridge"]["bridge"!="no"]["highway"](${bb});way["bridge"]["bridge"!="no"]["railway"](${bb}););out tags geom;`;
  // überlastete Server antworten sofort mit 429/502/504: mit wachsender Pause erneut versuchen
  for (let round = 0; round < 4; round++)
  for (const url of OVERPASS) {
    if (round) await new Promise((r) => setTimeout(r, 1500 * 2 ** round));
    try {
      const r = await fetchFn(url, { method: 'POST', headers: { 'User-Agent': UA, 'Content-Type': 'application/x-www-form-urlencoded' }, body: `data=${encodeURIComponent(q)}`, signal: AbortSignal.timeout(25_000) });
      if (!r.ok) continue;
      const j = (await r.json()) as { elements?: OsmEl[] };
      if (Array.isArray(j.elements)) return j.elements;
    } catch {
      /* nächster Server */
    }
  }
  return null;
}

/* ---------------- Geometrie in lokalen Metern ---------------- */

type P = [number, number];
// dieselbe Abbildung wie die Szene (apps/web/src/lib/util/geo.ts lonLatToLocal), sonst verschiebt sich das Profil
const M_LAT = (6378137 * Math.PI) / 180;
const mLon = (lat: number) => M_LAT * Math.cos((lat * Math.PI) / 180);

function inRing(p: P, r: P[]): boolean {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i]!;
    const [xj, yj] = r[j]!;
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

const area = (r: P[]) => r.reduce((a, p, i) => a + p[0] * r[(i + 1) % r.length]![1] - r[(i + 1) % r.length]![0] * p[1], 0) / 2;

/** Hauptachse eines Punkthaufens (Kovarianz) → Einheitsvektor */
function principal(pts: P[]): P {
  const cx = pts.reduce((a, p) => a + p[0], 0) / pts.length;
  const cy = pts.reduce((a, p) => a + p[1], 0) / pts.length;
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of pts) {
    sxx += (x - cx) ** 2;
    syy += (y - cy) ** 2;
    sxy += (x - cx) * (y - cy);
  }
  const a = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return [Math.cos(a), Math.sin(a)];
}

/** Puffer einer Linie (lokale Meter) zu einem Umriss: rechts hin, links zurück, mit Gehrung */
export function bufferLine(line: P[], half: number): P[] {
  const n = line.length;
  if (n < 2) return [];
  const normal = (i: number): P => {
    const a = line[Math.max(0, i - 1)]!;
    const b = line[Math.min(n - 1, i + 1)]!;
    const dx = b[0] - a[0];
    const dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    return [-dy / l, dx / l];
  };
  const left: P[] = [];
  const right: P[] = [];
  for (let i = 0; i < n; i++) {
    const [nx, ny] = normal(i);
    const p = line[i]!;
    left.push([p[0] + nx * half, p[1] + ny * half]);
    right.push([p[0] - nx * half, p[1] - ny * half]);
  }
  return [...right, ...left.reverse()];
}

/** geschätzte Deckbreite eines Brückenwegs (m) */
export function wayWidth(t: Record<string, string>): number {
  const w = parseFloat((t.width ?? t['est_width'] ?? '').replace(',', '.'));
  if (w > 0.5 && w < 60) return w;
  if (t.railway) return t.railway === 'tram' ? 6 : 5.5; // ein Gleis mit Randweg und Kappen
  const lanes = parseFloat(t.lanes ?? '');
  const hw = t.highway ?? '';
  if (lanes > 0) return lanes * 3.25 + 3;
  if (['footway', 'path', 'cycleway', 'steps', 'pedestrian', 'bridleway'].includes(hw)) return hw === 'pedestrian' ? 6 : 3.5;
  if (['motorway', 'trunk'].includes(hw)) return 14;
  if (['primary', 'secondary'].includes(hw)) return 12;
  if (['service', 'track'].includes(hw)) return 5;
  return 9;
}

const kindOf = (t: Record<string, string>): DeckKind => {
  if (t.railway || t['bridge:support'] === 'rail' || /rail|eisenbahn/i.test(t['bridge:name'] ?? '')) return 'rail';
  const hw = t.highway ?? '';
  return ['footway', 'path', 'cycleway', 'steps', 'pedestrian', 'bridleway'].includes(hw) ? 'path' : 'road';
};

function quantile(v: number[], q: number): number {
  const s = v.filter(Number.isFinite).sort((a, b) => a - b);
  if (!s.length) return NaN;
  const k = (s.length - 1) * q;
  const i = Math.floor(k);
  return s[i]! + (s[Math.min(s.length - 1, i + 1)]! - s[i]!) * (k - i);
}

function sampler(g: HeightGrid) {
  const [w, s, e, n] = g.bounds;
  return (lon: number, lat: number): number => {
    const fx = ((lon - w) / (e - w)) * g.width - 0.5;
    const fy = ((n - lat) / (n - s)) * g.height - 0.5;
    const x0 = Math.floor(fx);
    const y0 = Math.floor(fy);
    if (x0 < 0 || y0 < 0 || x0 + 1 >= g.width || y0 + 1 >= g.height) return NaN;
    const tx = fx - x0;
    const ty = fy - y0;
    const H = (x: number, y: number) => g.data[y * g.width + x]!;
    return (H(x0, y0) * (1 - tx) + H(x0 + 1, y0) * tx) * (1 - ty) + (H(x0, y0 + 1) * (1 - tx) + H(x0 + 1, y0 + 1) * tx) * ty;
  };
}

/**
 * Deck-Oberkante entlang der Achse aus DOM und DGM.
 * Je Station (1 m) alle Rasterpunkte des Umrisses in diesem Querstreifen; Oberkante = 30-%-Quantil des DOM
 * (unter dem Median: Züge, Autos, Masten heben das DOM nur stellenweise). Ohne DOM: Gerade zwischen den Geländehöhen an
 * den Enden (Widerlager). Danach Median über 7 m und gleitender Mittelwert über 5 m.
 */
export function deckProfile(ringM: P[], dir: P, sample: { dom: (x: number, y: number) => number; dgm: (x: number, y: number) => number }): { profile: [number, number][]; clearance: number } | null {
  const along = ringM.map((p) => p[0] * dir[0] + p[1] * dir[1]);
  const across = ringM.map((p) => -p[0] * dir[1] + p[1] * dir[0]);
  const s0 = Math.min(...along);
  const s1 = Math.max(...along);
  const t0 = Math.min(...across);
  const t1 = Math.max(...across);
  if (s1 - s0 < 2) return null;
  const n = Math.max(2, Math.round(s1 - s0) + 1);
  const raw: number[] = [];
  const ground: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = s0 + ((s1 - s0) * i) / (n - 1);
    const dom: number[] = [];
    const dgm: number[] = [];
    for (let t = t0; t <= t1; t += 0.7) {
      const p: P = [dir[0] * s - dir[1] * t, dir[1] * s + dir[0] * t];
      if (!inRing(p, ringM)) continue;
      dom.push(sample.dom(p[0], p[1]));
      dgm.push(sample.dgm(p[0], p[1]));
    }
    raw.push(quantile(dom, 0.3));
    ground.push(quantile(dgm, 0.5));
  }
  // Enden: Gelände (Widerlager), fehlende DOM-Werte linear füllen
  const ends = [ground.find(Number.isFinite), [...ground].reverse().find(Number.isFinite)];
  if (!Number.isFinite(ends[0]!) || !Number.isFinite(ends[1]!)) return null;
  const top = raw.map((v, i) => (Number.isFinite(v) ? v : ends[0]! + ((ends[1]! - ends[0]!) * i) / (n - 1)));
  const med = top.map((_, i) => quantile(top.slice(Math.max(0, i - 3), i + 4), 0.5));
  const avg = med.map((_, i) => {
    const w = med.slice(Math.max(0, i - 2), i + 3);
    return w.reduce((a, b) => a + b, 0) / w.length;
  });
  // ein Deck liegt nie unter dem Gelände an seinen Enden (sonst wäre es keine Brücke, sondern Damm)
  let clearance = 0;
  avg.forEach((z, i) => {
    if (Number.isFinite(ground[i]!)) clearance = Math.max(clearance, z - ground[i]!);
  });
  return { profile: avg.map((z, i) => [Math.round((s0 + ((s1 - s0) * i) / (n - 1)) * 100) / 100, Math.round(z * 100) / 100]), clearance: Math.round(clearance * 10) / 10 };
}

const ringOf = (g: { lat: number; lon: number }[]): LonLat[] => {
  const r = g.map((p) => [p.lon, p.lat] as LonLat);
  if (r.length > 1 && r[0]![0] === r[r.length - 1]![0] && r[0]![1] === r[r.length - 1]![1]) r.pop();
  return r;
};

/** Brückendecks im Ausschnitt aus OSM-Elementen und den Höhenrastern */
export function bridgeDecks(els: OsmEl[], dgm: HeightGrid, dom: HeightGrid | null, bounds: [number, number, number, number]): BridgeDeck[] {
  const ref: LonLat = [(bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2];
  const kx = mLon(ref[1]);
  const toM = (p: LonLat): P => [(p[0] - ref[0]) * kx, (p[1] - ref[1]) * M_LAT];
  const toLL = (p: P): LonLat => [ref[0] + p[0] / kx, ref[1] + p[1] / M_LAT];
  const sDgm = sampler(dgm);
  const sDom = dom ? sampler(dom) : null;
  const at = {
    dgm: (x: number, y: number) => sDgm(...toLL([x, y])),
    dom: (x: number, y: number) => (sDom ? sDom(...toLL([x, y])) : NaN),
  };
  const outlines: { id: string; ring: P[]; tags: Record<string, string> }[] = [];
  for (const e of els) {
    if (e.tags?.man_made !== 'bridge') continue;
    if (e.type === 'way' && e.geometry && e.geometry.length >= 4) outlines.push({ id: `w${e.id}`, ring: ringOf(e.geometry).map(toM), tags: e.tags });
    if (e.type === 'relation')
      for (const m of e.members ?? []) if (m.role === 'outer' && m.geometry && m.geometry.length >= 4) outlines.push({ id: `r${e.id}`, ring: ringOf(m.geometry).map(toM), tags: e.tags });
  }
  const ways = els.filter((e) => e.type === 'way' && e.tags?.bridge && e.tags.man_made !== 'bridge' && (e.geometry?.length ?? 0) >= 2);
  const decks: BridgeDeck[] = [];
  const used = new Set<number>();
  const make = (id: string, ring: P[], dir: P, tags: Record<string, string>, source: BridgeDeck['source']) => {
    if (area(ring) < 0) ring.reverse();
    const prof = deckProfile(ring, dir, at);
    if (!prof) return;
    const kind = kindOf(tags);
    decks.push({
      id,
      kind,
      name: tags.name ?? tags['bridge:name'],
      ring: ring.map(toLL).map(([x, y]) => [Math.round(x * 1e7) / 1e7, Math.round(y * 1e7) / 1e7] as LonLat),
      // Profil-s ist auf den Ausschnittsmittelpunkt bezogen (s = (p − Ursprung) · dir in Metern)
      axis: { origin: ref, dir: [Math.round(dir[0] * 1e6) / 1e6, Math.round(dir[1] * 1e6) / 1e6] },
      profile: prof.profile,
      thickness: kind === 'rail' ? 1.6 : kind === 'road' ? 1.2 : 0.8,
      parapet: kind === 'path' ? 1.2 : 1.0,
      clearance: prof.clearance,
      source,
    });
  };
  for (const o of outlines) {
    // Achse: Richtung der Brückenwege im Umriss, sonst die Hauptachse des Umrisses
    const inside = ways.filter((w) => w.geometry!.some((g) => inRing(toM([g.lon, g.lat]), o.ring)));
    inside.forEach((w) => used.add(w.id));
    const pts = inside.length ? inside.flatMap((w) => w.geometry!.map((g) => toM([g.lon, g.lat]))) : o.ring;
    let dir = principal(pts.length >= 2 ? pts : o.ring);
    if (inside.length === 1 && inside[0]!.geometry!.length >= 2) {
      const g = inside[0]!.geometry!;
      const a = toM([g[0]!.lon, g[0]!.lat]);
      const b2 = toM([g[g.length - 1]!.lon, g[g.length - 1]!.lat]);
      const l = Math.hypot(b2[0] - a[0], b2[1] - a[1]) || 1;
      dir = [(b2[0] - a[0]) / l, (b2[1] - a[1]) / l];
    }
    const tags = { ...(inside[0]?.tags ?? {}), ...o.tags };
    if (inside.some((w) => w.tags?.railway)) tags.railway = tags.railway ?? 'rail';
    make(o.id, [...o.ring], dir, tags, 'osm-outline');
  }
  for (const w of ways) {
    if (used.has(w.id)) continue;
    const t = w.tags!;
    if (t.railway && !['rail', 'light_rail', 'tram', 'subway', 'narrow_gauge', 'disused', 'abandoned'].includes(t.railway)) continue;
    const line = w.geometry!.map((g) => toM([g.lon, g.lat]));
    const a = line[0]!;
    const b2 = line[line.length - 1]!;
    const l = Math.hypot(b2[0] - a[0], b2[1] - a[1]);
    if (l < 4) continue;
    make(`w${w.id}`, bufferLine(line, wayWidth(t) / 2), [(b2[0] - a[0]) / l, (b2[1] - a[1]) / l], t, 'osm-way');
  }
  // Decks ohne nennenswerte lichte Höhe sind Durchlässe oder Fehlzuordnungen: weglassen
  return decks.filter((d) => d.clearance >= 2);
}
