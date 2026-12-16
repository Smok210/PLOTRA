// Grundrisse der Nutzungen mit einem Baukörper (Prüfauftrag „alle Typologien an Nutzungen und Gebäudeformen“, 16.12.2026): Parkhaus,
// Technik und Hallen (Logistik, Produktion, Rechenzentrum) – bisher ohne Grundriss. Der gezeichnete Umriss bleibt ganz (generate.ts,
// VOLUME_USE); je Geschoss ein schematischer Plan im Rahmen der längsten Kante:
// - Parkhaus: Treppenhäuser an den Ecken (zweites ab 40 m Länge, Rettungsweg ≤ 30 m), gerade Rampe an der Längsseite, Stellplätze aus
//   dem Garagenlöser (garageLayout, 2,50 × 5,00 m, Gasse 6,50 m)
// - Technik: Technikraum, ab 10 m Länge Schaltraum (Elektro) am Ende
// - Halle: Halle bzw. Datenhalle, an einer Stirnseite ein Streifen 6 m mit Büro, Sozial-/Umkleideraum, WC bzw. beim Rechenzentrum
//   Technik und Elektro
// Ausgabe als OfficeLayout wie Büro/Beherbergung/Reihenhaus.
import { clipPolygon, ensureCCW, pointInPolygon, polygonArea, rotate } from './geometry.js';
import { garageLayout, mainAngle } from './garage.js';
import { placeAlongWalls, planarWalls, type OfficeDoor, type OfficeFurniture, type OfficeLayout, type OfficeRoom, type OfficeWall, type OfficeWindow } from './officeRooms.js';

type V = { x: number; y: number };
const r4 = (n: number) => Math.round(n * 10000) / 10000;
const rp = (p: V): V => ({ x: r4(p.x), y: r4(p.y) });

export type VolumeKind = 'parking' | 'technical' | 'logistics' | 'production' | 'datacenter';
export const VOLUME_KINDS: readonly VolumeKind[] = ['parking', 'technical', 'logistics', 'production', 'datacenter'];
export const isVolumeKind = (id: string | undefined): id is VolumeKind => !!id && (VOLUME_KINDS as readonly string[]).includes(id);

/** Stellplatz und Gasse im Parkhaus (GaVO, Mittelgarage): 2,50 × 5,00 m, Fahrgasse 6,50 m */
const SPOT = { spotWidth: 2.5, spotDepth: 5.0, aisleWidth: 6.5 };
const CORE = { w: 3.2, d: 6.0 };
const RAMP = { w: 3.5, l: 20 };

/** Rahmen: Drehung, die die längste Kante auf +x legt, und Umrisslage darin */
function frameOf(poly: readonly V[]) {
  const P = ensureCCW([...poly]);
  const ang = mainAngle(P);
  const F = P.map((p) => rotate(p, -ang));
  const xs = F.map((p) => p.x), ys = F.map((p) => p.y);
  let x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  const back = (p: V) => rp(rotate(p, ang));
  const rect = (a: number, b: number, c: number, d: number) => [back({ x: a, y: c }), back({ x: b, y: c }), back({ x: b, y: d }), back({ x: a, y: d })];
  // Länge immer längs x
  if (y1 - y0 > x1 - x0) [x0, x1, y0, y1] = [x0, x1, y0, y1];
  return { P, ang, x0, x1, y0, y1, back, rect };
}
const inside = (q: readonly V[], P: readonly V[]) => q.every((p) => pointInPolygon(p, P as V[]) || P.some((a, i) => { const b = P[(i + 1) % P.length]!; const dx = b.x - a.x, dy = b.y - a.y, L = Math.hypot(dx, dy) || 1; const t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / (L * L); const cx = a.x + t * dx, cy = a.y + t * dy; return t > -1e-6 && t < 1 + 1e-6 && Math.hypot(p.x - cx, p.y - cy) < 0.02; }));
const mid = (a: V, b: V): V => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dirOf = (a: V, b: V): V => { const L = Math.hypot(b.x - a.x, b.y - a.y) || 1; return { x: (b.x - a.x) / L, y: (b.y - a.y) / L }; };
const toward = (p: V, q: V, d: number): V => { const e = dirOf(p, q); return rp({ x: p.x + e.x * d, y: p.y + e.y * d }); };
const centroidOf = (r: readonly V[]): V => ({ x: r.reduce((s, p) => s + p.x, 0) / r.length, y: r.reduce((s, p) => s + p.y, 0) / r.length });

/** Grundriss eines Geschosses (`floor` 0-basiert von `floors`) eines Baukörpers dieser Nutzung; null, wenn der Umriss nicht passt */
export function volumeLayout(poly: readonly V[], kind: VolumeKind, floor: number, floors: number): OfficeLayout | null {
  if (poly.length < 3 || polygonArea([...poly]) < 20) return null;
  return kind === 'parking' ? parkingDeck(poly, floor, floors) : strips(poly, kind, floor);
}

/** Außenwände des Umrisses */
const outerWalls = (P: readonly V[]): OfficeWall[] => P.map((a, i) => ({ a: rp(a), b: rp(P[(i + 1) % P.length]!), t: 0.3, kind: 'aussen' as const }));

function parkingDeck(poly: readonly V[], floor: number, floors: number): OfficeLayout | null {
  const f = frameOf(poly);
  const { P, x0, x1, y0, y1 } = f;
  const L = x1 - x0, D = y1 - y0;
  if (D < SPOT.spotDepth + SPOT.aisleWidth) return null;
  // Treppenhäuser: an einer Ecke, die im Umriss liegt; ab 40 m Länge ein zweites an der gegenüberliegenden Ecke
  const corners: [number, number, number, number][] = [[x0, x0 + CORE.w, y0, y0 + CORE.d], [x1 - CORE.w, x1, y1 - CORE.d, y1], [x1 - CORE.w, x1, y0, y0 + CORE.d], [x0, x0 + CORE.w, y1 - CORE.d, y1]];
  const cores: V[][] = [];
  for (const c0 of corners) {
    // schiefe Ecke: Kern längs nach innen schieben, bis er ganz im Umriss liegt (an der Längswand bleibt er)
    const sx = c0[0] === x0 ? 1 : -1;
    let q: V[] | null = null;
    for (let s = 0; s <= 12 && !q; s += 0.25) { const t = f.rect(c0[0] + sx * s, c0[1] + sx * s, c0[2], c0[3]); if (inside(t, P)) q = t; }
    // runde und stark schiefe Umrisse: zusätzlich quer nach innen (diagonal zur Mitte)
    const sy = c0[2] === y0 ? 1 : -1;
    for (let s = 0.5; s <= Math.min(L, D) / 2 && !q; s += 0.5) for (let u = 0; u <= s && !q; u += 0.5) { const t = f.rect(c0[0] + sx * s, c0[1] + sx * s, c0[2] + sy * u, c0[3] + sy * u); if (inside(t, P)) q = t; }
    if (!q) continue;
    if (cores.some((o) => Math.hypot(centroidOf(q!).x - centroidOf(o).x, centroidOf(q!).y - centroidOf(o).y) < 30)) continue;
    cores.push(q);
    if (cores.length >= (L > 40 ? (D > 40 ? 4 : 2) : 1)) break;
  }
  if (!cores.length) return null;
  // langes Deck (Rettungsweg ≤ 30 m zum Treppenraum, MGarVO § 15): weitere Treppenhäuser an der Längswand, höchstens 55 m auseinander
  if (L > 50) {
    const n = Math.ceil(L / 50) - 1;
    for (let k = 1; k <= n; k++) {
      const xc = x0 + (L * k) / (n + 1);
      const sides: [number, number][] = [[y0, y0 + CORE.d], [y1 - CORE.d, y1]];
      // tiefe Decks (über 40 m): an beiden Längswänden, sonst abwechselnd
      const pick = D > 40 ? sides : k % 2 ? sides.slice(0, 1) : sides.slice(1);
      for (const [c, d] of pick) {
        const q = f.rect(xc - CORE.w / 2, xc + CORE.w / 2, c, d);
        if (inside(q, P)) cores.push(q);
      }
    }
  }
  // Rampe an der Längsseite in der Mitte (jedes Deck außer einem eingeschossigen)
  // Rampe: der Garagenlöser liest die erste Kante als Stirnseite; beide Fahrrichtungen und beide Längsseiten probieren, die mit den
  // meisten Plätzen gilt (ohne passende Lage: Deck ohne Rampe, Zufahrt von außen)
  const cands: (V[] | null)[] = [];
  if (floors > 1 && L >= RAMP.l + 2 * CORE.w + 4) {
    const xm = (x0 + x1) / 2;
    for (const [c, d] of [[y1 - RAMP.w, y1], [y0, y0 + RAMP.w]] as const) {
      const q = f.rect(xm - RAMP.l / 2, xm + RAMP.l / 2, c, d);
      if (!inside(q, P)) continue;
      cands.push([q[3]!, q[0]!, q[1]!, q[2]!], [q[1]!, q[2]!, q[3]!, q[0]!]);
    }
  }
  // Rechenzeit (Deck 120 × 60 m: 5–7 s je Lauf): bis 3.000 m² gilt die Rampenlage mit den meisten Plätzen, darüber die erste mit Plätzen
  const quick = polygonArea(P) > 3000;
  let ramp: V[] | null = null;
  let lay: ReturnType<typeof garageLayout> | null = null;
  for (const q of cands) {
    const l = garageLayout([...P], cores, q, SPOT);
    if (l.spots.length > 0 && (!lay || l.spots.length > lay.spots.length)) { ramp = q; lay = l; if (quick) break; }
  }
  if (!lay) lay = garageLayout([...P], cores, null, SPOT);
  const rooms: OfficeRoom[] = [];
  const doors: OfficeDoor[] = [];
  const furniture: OfficeFurniture[] = [];
  cores.forEach((c, i) => rooms.push({ ring: c, kind: 'program', unit: 900 + i, workplaces: 0, area: r4(polygonArea(c)), window: false, name: 'Treppenhaus', raumart: 'LANDING' }));
  if (ramp) rooms.push({ ring: ramp, kind: 'program', unit: 950, workplaces: 0, area: r4(polygonArea(ramp)), window: false, name: floor === 0 ? 'Ein- und Ausfahrt' : 'Rampe', raumart: 'RAMPE' });
  rooms.push({ ring: P.map(rp), kind: 'program', unit: 0, workplaces: 0, area: r4(polygonArea(P) - cores.reduce((s, c) => s + polygonArea(c), 0) - (ramp ? polygonArea(ramp) : 0)), window: false, name: floor === 0 ? 'Parkebene EG' : `Parkdeck ${floor}`, raumart: 'GARAGE' });
  // Tür des Treppenhauses zur Parkfläche: Mitte der Innenkante (die längere Kante, die nicht am Umriss liegt)
  for (const c of cores) {
    let best: { at: V; dir: V; into: V } | null = null, bl = 0;
    for (let k = 0; k < 4; k++) {
      const a = c[k]!, b = c[(k + 1) % 4]!, m = mid(a, b);
      const into = toward(m, centroidOf(c), -0.6);
      if (!pointInPolygon(into, P) || pointInPolygon(into, c)) continue;
      const l = Math.hypot(b.x - a.x, b.y - a.y);
      if (l > bl) { bl = l; best = { at: rp(m), dir: dirOf(a, b), into }; }
    }
    if (best) doors.push({ ...best, width: 1.0, kind: 'treppenhaus' });
  }
  // Stellplätze als Markierung (Rechteck 2,50 × 5,00 m), Rückseite an der Platzrückseite
  for (const sp of lay.spots) {
    const [a, b, c, d] = sp as [V, V, V, V];
    const w = Math.hypot(b.x - a.x, b.y - a.y), dep = Math.hypot(d.x - a.x, d.y - a.y);
    const back = mid(d, c), e = dirOf(c, d);
    const rot = Math.round((Math.atan2(e.y, e.x) * 180) / Math.PI * 100) / 100;
    furniture.push({ type: 'stellplatz', back: rp(back), rotation: rot, w: r4(w), d: r4(dep), at: rp(centroidOf(sp)) });
  }
  const walls: OfficeWall[] = [
    ...outerWalls(P),
    ...cores.flatMap((c) => c.map((a, i) => ({ a, b: c[(i + 1) % 4]!, t: 0.25, kind: 'kern' as const }))),
    ...(ramp ? ramp.map((a, i) => ({ a, b: ramp![(i + 1) % 4]!, t: 0.2, kind: 'innen' as const })) : []),
  ];
  return { rooms, walls, doors, windows: [], furniture, findings: [], workplaces: 0 };
}

/** Halle und Technik: Hauptraum und ein Streifen an einer Stirnseite, im Streifen Nebenräume nebeneinander */
function strips(poly: readonly V[], kind: Exclude<VolumeKind, 'parking'>, floor: number): OfficeLayout | null {
  const f = frameOf(poly);
  const { P, x0, x1, y0, y1 } = f;
  const L = x1 - x0, D = y1 - y0;
  const MAIN: Record<string, [string, string]> = { technical: ['Technikraum', 'TECHNIK'], logistics: ['Lagerhalle', 'NEBENRAUM'], production: ['Produktionshalle', 'NEBENRAUM'], datacenter: [floor === 0 ? 'Datenhalle' : `Datenhalle ${floor + 1}`, 'NEBENRAUM'] };
  // Streifen an der Stirnseite: Tiefe und Nebenräume (Name, Raumart, Anteil der Streifenbreite)
  const side: { depth: number; parts: [string, string, number][] } | null =
    kind === 'technical' ? (L >= 10 ? { depth: Math.min(4, L * 0.3), parts: [['Schaltraum', 'TECHNIK', 1]] } : null)
    : kind === 'datacenter' ? (L >= 24 ? { depth: 8, parts: [['Elektro/USV', 'TECHNIK', 0.5], ['Kälte', 'TECHNIK', 0.3], ['Leitwarte', 'BUERO', 0.2]] } : null)
    : L >= 24 && D >= 10 ? { depth: 6, parts: [['Büro', 'BUERO', 0.35], ['Sozialraum', 'NEBENRAUM', 0.3], ['Umkleide', 'NEBENRAUM', 0.2], ['WC', 'WC', 0.15]] }
    // kleinere oder schiefe Hallen (T, Keil): wenigstens Sozialraum und WC (ArbStättV), Streifen nach der Länge
    : polygonArea(P) >= 250 && L >= 14 && D >= 6 ? { depth: Math.min(5, L * 0.25), parts: [['Sozialraum', 'NEBENRAUM', 0.6], ['WC', 'WC', 0.4]] } : null;
  const big = (n: number) => f.rect(x0 - 1, x0 + n, y0 - 1, y1 + 1);
  const rest = (n: number) => f.rect(x0 + n, x1 + 1, y0 - 1, y1 + 1);
  const rooms: OfficeRoom[] = [];
  const doors: OfficeDoor[] = [];
  const windows: OfficeWindow[] = [];
  const furniture: OfficeFurniture[] = [];
  const add = (ring: V[], name: string, raumart: string, unit: number, window: boolean) => {
    const r = ring.map(rp);
    if (r.length < 3 || polygonArea(r) < 1) return null;
    rooms.push({ ring: r, kind: 'program', unit, workplaces: 0, area: r4(polygonArea(r)), window, name, raumart });
    return r;
  };
  const mainRing = side ? clipPolygon([...P], rest(side.depth)) : [...P];
  const main = add(mainRing, MAIN[kind]![0], MAIN[kind]![1], 0, kind !== 'technical');
  if (!main) return null;
  if (side) {
    // Streifen nach seiner tatsächlichen Länge teilen (T, Keil, Rundbau: nur ein Teil der Stirnseite liegt im Umriss)
    const stripPts = clipPolygon([...P], big(side.depth)).map((p) => rotate(p, -f.ang));
    const sy0 = stripPts.length ? Math.max(y0, Math.min(...stripPts.map((p) => p.y))) : y0;
    const sy1 = stripPts.length ? Math.min(y1, Math.max(...stripPts.map((p) => p.y))) : y1;
    let yy = sy0;
    side.parts.forEach(([name, ra, share], i) => {
      const y2 = i === side.parts.length - 1 ? y1 + 1 : yy + (sy1 - sy0) * share;
      const ring = clipPolygon(clipPolygon([...P], big(side.depth)), f.rect(x0 - 1, x0 + side.depth + 0.001, i === 0 ? y0 - 1 : yy, y2));
      const r = add(ring, name, ra, 100 + i, ra === 'BUERO');
      if (r) {
        // Tür zur Halle an der Trennlinie x0 + Tiefe, in der Mitte des Raums
        const ym = (Math.max(yy, y0) + Math.min(y2, y1)) / 2;
        const at = f.back({ x: x0 + side.depth, y: ym });
        if (pointInPolygon(f.back({ x: x0 + side.depth + 0.5, y: ym }), P)) doors.push({ at, dir: dirOf(f.back({ x: 0, y: 0 }), f.back({ x: 0, y: 1 })), width: ra === 'WC' ? 0.8 : 1.0, into: f.back({ x: x0 + side.depth - 0.5, y: ym }), kind: 'innen' });
      }
      yy = y2;
    });
  }
  // Tor bzw. Eingang an der langen Außenseite (Hallen: Sektionaltor 4 m, Technik: Tür 1,25 m), Fenster als Lichtband
  const gate = kind === 'technical' ? 1.25 : kind === 'datacenter' ? 2.0 : 4.0;
  const mx = side ? (x0 + side.depth + x1) / 2 : (x0 + x1) / 2;
  const gAt = f.back({ x: mx, y: y0 });
  if (pointInPolygon(f.back({ x: mx, y: y0 + 0.5 }), P) && floor === 0) doors.push({ at: gAt, dir: dirOf(f.back({ x: 0, y: 0 }), f.back({ x: 1, y: 0 })), width: gate, into: f.back({ x: mx, y: y0 + 1 }), kind: 'treppenhaus' });
  if (kind === 'logistics' || kind === 'production') for (let x = (side ? x0 + side.depth : x0) + 6; x < x1 - 3; x += 6) { const p = f.back({ x, y: y1 }); if (pointInPolygon(f.back({ x, y: y1 - 0.5 }), P)) windows.push({ at: p, dir: dirOf(f.back({ x: 0, y: 0 }), f.back({ x: 1, y: 0 })), width: 3.0 }); }
  for (const r of rooms) if (r.raumart === 'BUERO') { const c = centroidOf(r.ring); const q = rp(rotate(c, -f.ang)); const p = f.back({ x: x0, y: q.y }); windows.push({ at: p, dir: dirOf(f.back({ x: 0, y: 0 }), f.back({ x: 0, y: 1 })), width: 1.5 }); }
  // Einrichtung: Regale in der Lagerhalle, Rackreihen in der Datenhalle, Schreibtisch im Büro, WC, Bänke
  const FURN: Record<string, [string, number, number][]> = { Büro: [['schreibtisch', 1.6, 0.8], ['schreibtisch', 1.6, 0.8], ['regal', 1.2, 0.4]], WC: [['wc', 0.4, 0.6], ['waschtisch', 0.6, 0.45]], Sozialraum: [['kuechenzeile', 2.4, 0.6], ['esstisch', 1.6, 0.9]], Umkleide: [['einbauschrank', 2.0, 0.5]], Leitwarte: [['schreibtisch', 1.6, 0.8]] };
  for (const r of rooms) for (const [t, w, d] of FURN[r.name ?? ''] ?? []) placeAlongWalls(r.ring, furniture, doors, windows, t, w, d, 0.8);
  if (kind === 'logistics' || kind === 'datacenter') rackRows(main, f, side?.depth ?? 0, kind, furniture);
  // Technik: Anlagenblöcke (Lüftung/Heizung/Speicher) in Reihen mit Wartungsgang; Schaltraum: Schaltschränke an der Wand
  if (kind === 'technical') {
    grid(main, f, side?.depth ?? 0, { type: 'anlage', w: 2.4, d: 1.6, gapX: 1.2, gapY: 1.2, edge: 1.0 }, furniture);
    for (const r of rooms) if (r.name === 'Schaltraum') for (let i = 0; i < 6; i++) placeAlongWalls(r.ring, furniture, doors, windows, 'schaltschrank', 0.8, 0.6, 1.2);
  }
  // Produktion: Maschinen im Raster mit Fahrgängen, Werkbänke an den Wänden
  if (kind === 'production') {
    grid(main, f, side?.depth ?? 0, { type: 'maschine', w: 4.0, d: 2.5, gapX: 3.0, gapY: 2.5, edge: 2.5 }, furniture);
    for (let i = 0; i < 6; i++) placeAlongWalls(main, furniture, doors, windows, 'werkbank', 2.0, 0.8, 1.0);
  }
  const walls = planarWalls(rooms, [{ quad: P.map(rp), facade: P.map((_, i) => i) }], [], [], doors);
  return { rooms, walls, doors, windows, furniture, findings: [], workplaces: 0 };
}

/** Regal- bzw. Rackreihen quer zur Halle: Lager 1,10 m tief doppelt, Gang 3,20 m (Schmalgangstapler); Rechenzentrum Racks 1,2 m, Gang 1,2/1,8 m */
function rackRows(ring: readonly V[], f: ReturnType<typeof frameOf>, sideDepth: number, kind: 'logistics' | 'datacenter', furniture: OfficeFurniture[]) {
  const { x0, x1, y0, y1 } = f;
  const depth = kind === 'logistics' ? 2.2 : 1.2, aisle = kind === 'logistics' ? 3.2 : 1.5, edge = kind === 'logistics' ? 4.0 : 1.5;
  const len = kind === 'logistics' ? 2.7 : 0.6;
  for (let x = x0 + sideDepth + edge; x + depth <= x1 - edge; x += depth + aisle) {
    for (let y = y0 + edge + (kind === 'logistics' ? 6 : 0); y + len <= y1 - edge; y += len) {
      const q = [f.back({ x, y }), f.back({ x: x + depth, y }), f.back({ x: x + depth, y: y + len }), f.back({ x, y: y + len })];
      if (!q.every((p) => pointInPolygon(p, ring as V[]))) continue;
      const back = mid(q[0]!, q[3]!), e = dirOf(q[3]!, q[0]!);
      furniture.push({ type: kind === 'logistics' ? 'regal' : 'serverrack', back: rp(back), rotation: Math.round((Math.atan2(e.y, e.x) * 180) / Math.PI * 100) / 100, w: len, d: depth, at: rp(centroidOf(q)) });
    }
  }
}

/** gleichmäßiges Raster von Einbauten (Technik, Produktion) im Hauptraum; nur Stücke, die ganz im Raum liegen */
function grid(ring: readonly V[], f: ReturnType<typeof frameOf>, sideDepth: number, g: { type: string; w: number; d: number; gapX: number; gapY: number; edge: number }, furniture: OfficeFurniture[]) {
  const { x0, x1, y0, y1 } = f;
  for (let x = x0 + sideDepth + g.edge; x + g.w <= x1 - g.edge; x += g.w + g.gapX) {
    for (let y = y0 + g.edge; y + g.d <= y1 - g.edge; y += g.d + g.gapY) {
      const q = [f.back({ x, y }), f.back({ x: x + g.w, y }), f.back({ x: x + g.w, y: y + g.d }), f.back({ x, y: y + g.d })];
      if (!q.every((p) => pointInPolygon(p, ring as V[]))) continue;
      const e = dirOf(q[0]!, q[1]!);
      furniture.push({ type: g.type, back: rp(mid(q[0]!, q[1]!)), rotation: Math.round((Math.atan2(e.y, e.x) * 180) / Math.PI * 100) / 100, w: g.w, d: g.d, at: rp(centroidOf(q)) });
    }
  }
}
