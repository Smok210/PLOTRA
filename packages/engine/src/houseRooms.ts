// Reihen- und Einfamilienhaus (unabhängige Paritätsprüfung 15.12.2026: die Nutzung 'house' war nur Baukörper): je Abschnitt eine Reihe
// von Häusern rund 6 m breit, gespiegelt mit der Treppe an der gemeinsamen Trennwand. Schematischer Grundriss je Geschoss:
// - EG: Diele mit Hauseingang, Gäste-WC, Küche, Wohnen/Essen zum Garten
// - OG und darüber: Zimmer zur Straße, Bad, Flur, Zimmer zum Garten (ab 7,20 m Hausbreite zwei Zimmer zum Garten)
// Ausgabe wie Büro/Beherbergung (OfficeLayout), damit Planblatt, Editor und Export sie ohne Sonderweg zeigen.
import { boxQuads, placeAlongWalls, planarWalls, type MeshLike, type OfficeDoor, type OfficeFurniture, type OfficeLayout, type OfficeRoom, type OfficeWindow } from './officeRooms.js';

type V = { x: number; y: number };
const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: V, b: V): V => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: V, k: number): V => ({ x: a.x * k, y: a.y * k });
const len = (a: V) => Math.hypot(a.x, a.y);
const dot = (a: V, b: V) => a.x * b.x + a.y * b.y;
const r4 = (n: number) => Math.round(n * 10000) / 10000;
const rp = (p: V): V => ({ x: r4(p.x), y: r4(p.y) });
const areaOf = (r: readonly V[]) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p.x * q.y - q.x * p.y; }, 0)) / 2;

/** Zielbreite eines Reihenhauses (m) und Grenzen */
export const HOUSE_WIDTH = 6.25;
const HOUSE_MIN = 5.0;
/** Treppe: Laufbreite mit Wand, Lauflänge (gerade, einläufig) */
const STAIR_W = 1.1;
const STAIR_L = 4.6;
/** kleinste Haustiefe für diesen Grundriss */
export const HOUSE_DEPTH_MIN = 8.5;

/** Hausbreiten einer Reihe der Länge L: gleich breit, je rund 6,25 m, mindestens 5 m */
export function houseWidths(L: number): number[] {
  let n = Math.max(1, Math.round(L / HOUSE_WIDTH));
  while (n > 1 && L / n < HOUSE_MIN) n--;
  return Array.from({ length: n }, () => L / n);
}

/**
 * Grundrisse der Reihenhäuser eines Geschosses je Abschnitt aus den Geschossflächen (GFA) der Meshes. `blocks`: Abschnitte mit der
 * Nutzung 'house' (die Meshes tragen die Nutzung nicht). Leer ohne passende Fläche.
 */
export function houseBlockLayouts(meshDatas: readonly MeshLike[], floor: number, blocks: readonly number[]): Map<number, OfficeLayout> {
  const out = new Map<number, OfficeLayout>();
  for (const bi of blocks) {
    const m = meshDatas.find((x) => x.properties.type === 'GFA' && x.properties.floorIndex === floor && x.properties.blockIndex === bi);
    const quad = m ? boxQuads(m.mesh.positions)[0] : undefined;
    if (!quad || quad.length !== 4) continue;
    const lay = houseRow(quad, floor, bi);
    if (lay) out.set(bi, lay);
  }
  return out;
}

/** Reihe in einem Viereck (Rechteck des Abschnitts): Längsrichtung = längere Kante, Vorderseite = erste lange Kante */
export function houseRow(quad: readonly V[], floor: number, bi = 0): OfficeLayout | null {
  const e01 = len(sub(quad[1]!, quad[0]!)), e12 = len(sub(quad[2]!, quad[1]!));
  const along = e01 >= e12 ? [...quad] : [quad[1]!, quad[2]!, quad[3]!, quad[0]!];
  // Einzelhaus, tiefer als breit (7,50 × 10 m): Reihe quer zur langen Seite
  return rowIn(along, floor, bi) ?? rowIn([along[1]!, along[2]!, along[3]!, along[0]!], floor, bi);
}

function rowIn(q: readonly V[], floor: number, bi: number): OfficeLayout | null {
  const a = q[0]!, L = len(sub(q[1]!, a));
  const e = mul(sub(q[1]!, a), 1 / L);
  let l = { x: -e.y, y: e.x };
  const D = Math.abs(dot(sub(q[3]!, a), l));
  if (dot(sub(q[3]!, a), l) < 0) l = mul(l, -1);
  if (D < HOUSE_DEPTH_MIN - 1e-6 || L < HOUSE_MIN - 1e-6) return null;
  const rooms: OfficeRoom[] = [];
  const doors: OfficeDoor[] = [];
  const windows: OfficeWindow[] = [];
  const furniture: OfficeFurniture[] = [];
  const zones: { quad: V[]; facade: number[] }[] = [];
  const widths = houseWidths(L);
  let u0 = 0;
  widths.forEach((W, k) => {
    const unit = bi * 1000 + k;
    // gespiegelt: Treppe abwechselnd links und rechts an der Trennwand
    const flip = k % 2 === 1;
    const P = (u: number, v: number): V => rp(add(a, add(mul(e, u0 + (flip ? W - u : u)), mul(l, v))));
    const ring = (pts: [number, number][]) => { const r = pts.map(([u, v]) => P(u, v)); return flip ? r.reverse() : r; };
    const room = (pts: [number, number][], name: string, raumart: string, window: boolean) => {
      const r = ring(pts);
      rooms.push({ ring: r, kind: 'program', unit, workplaces: 0, area: r4(areaOf(r)), window, name, raumart });
      return r;
    };
    const dirU = flip ? mul(e, -1) : e;
    const door = (u: number, v: number, alongU: boolean, intoU: number, intoV: number, w = 0.9) => doors.push({ at: P(u, v), dir: alongU ? dirU : l, width: w, into: P(intoU, intoV), kind: 'innen' });
    const win = (u0w: number, u1w: number, v: number) => { const w = Math.min(u1w - u0w - 0.6, 2.4); if (w >= 0.6) windows.push({ at: P((u0w + u1w) / 2, v), dir: dirU, width: r4(w) }); };
    const f = (type: string, u: number, v: number, w: number, d: number, back: 'v0' | 'v1' | 'u0' | 'u1') => {
      // Rückseite an der Wand back; die Tiefe zeigt in den Raum
      const at = P(u, v);
      const along = back === 'v0' || back === 'v1' ? dirU : l;
      const inward = back === 'v0' ? l : back === 'v1' ? mul(l, -1) : back === 'u0' ? dirU : mul(dirU, -1);
      // Längsrichtung so, dass links die Raumseite liegt
      const ex = dot({ x: -along.y, y: along.x }, inward) > 0 ? along : mul(along, -1);
      furniture.push({ type, back: rp(sub(at, mul(inward, d / 2))), rotation: Math.round((Math.atan2(ex.y, ex.x) * 180) / Math.PI), w, d, at });
    };
    const t = STAIR_W, s0 = 1.4, s1 = s0 + STAIR_L;
    // Treppe (Flur mit Lauf)
    room([[0, s0], [t, s0], [t, s1], [0, s1]], 'Treppe', 'FLUR', false);
    if (floor === 0) {
      const wc = Math.min(1.5, W * 0.25);
      room([[0, 0], [W - wc, 0], [W - wc, 3.0], [t, 3.0], [t, s0], [0, s0]], 'Diele', 'DIELE', false);
      room([[W - wc, 0], [W, 0], [W, 3.0], [W - wc, 3.0]], 'WC', 'WC', true);
      room([[t, 3.0], [W, 3.0], [W, s1], [t, s1]], 'Küche', 'KUECHE', false);
      room([[0, s1], [W, s1], [W, D], [0, D]], 'Wohnen/Essen', 'WOHNEN', true);
      // Hauseingang, Türen
      doors.push({ at: P((t + W - wc) / 2, 0), dir: dirU, width: 1.0, into: P((t + W - wc) / 2, 0.5), kind: 'treppenhaus' });
      door(W - wc, 1.5, false, W - wc / 2, 1.5, 0.8);
      door((t + W) / 2, 3.0, true, (t + W) / 2, 3.5);
      door((t + W) / 2, s1, true, (t + W) / 2, s1 + 0.5);
      door(t / 2, s0, true, t / 2, s0 + 0.5);
      win(W - wc, W, 0);
      win(0, W, D);
      // Möbel
      f('esstisch', W / 2 + 0.6, s1 + 1.3, 1.6, 0.9, 'v0');
      for (const du of [-0.4, 0.4]) { f('stuhl', W / 2 + 0.6 + du, s1 + 0.55, 0.45, 0.45, 'v0'); f('stuhl', W / 2 + 0.6 + du, s1 + 2.05, 0.45, 0.45, 'v1'); }
    } else {
      const fr = 3.8;
      const bath0 = t + 1.1;
      const back = s1 + 1.1;
      room([[0, 0], [W, 0], [W, fr], [t, fr], [t, s0], [0, s0]], 'Zimmer', 'SCHLAFEN', true);
      room([[bath0, fr], [W, fr], [W, s1], [bath0, s1]], 'Bad', 'BAD', false);
      room([[t, fr], [bath0, fr], [bath0, s1], [W, s1], [W, back], [0, back], [0, s1], [t, s1]], 'Flur', 'FLUR', false);
      const two = W >= 7.2;
      if (two) {
        room([[0, back], [W / 2, back], [W / 2, D], [0, D]], 'Zimmer', 'ZIMMER', true);
        room([[W / 2, back], [W, back], [W, D], [W / 2, D]], 'Zimmer', 'ZIMMER', true);
      } else room([[0, back], [W, back], [W, D], [0, D]], 'Zimmer', 'ZIMMER', true);
      door((t + W) / 2, fr, true, (t + W) / 2, fr - 0.5);
      door(bath0, (fr + s1) / 2, false, bath0 + 0.5, (fr + s1) / 2, 0.8);
      if (two) { door(W / 4, back, true, W / 4, back + 0.5); door((3 * W) / 4, back, true, (3 * W) / 4, back + 0.5); }
      else door(W / 2, back, true, W / 2, back + 0.5);
      door(t / 2, s1, true, t / 2, s1 + 0.5);
      win(t, W, 0);
      if (two) { win(0, W / 2, D); win(W / 2, W, D); } else win(0, W, D);
    }
    // Fassaden: vorn und hinten; Giebel nur am Reihenende
    const hq = [P(0, 0), P(W, 0), P(W, D), P(0, D)];
    const fac = [0, 2];
    if (k === 0) fac.push(flip ? 1 : 3);
    if (k === widths.length - 1) fac.push(flip ? 3 : 1);
    zones.push({ quad: hq, facade: fac });
    u0 += W;
  });
  // Möbel an den Wänden (Türaufschlag und Fenster frei): je Raumart in dieser Reihenfolge, Ersatzmaße falls der Platz nicht reicht
  const FURNISH: Record<string, [string, [number, number][]][]> = {
    WC: [['wc', [[0.4, 0.6]]], ['waschtisch', [[0.5, 0.4], [0.4, 0.3]]]],
    KUECHE: [['kuechenzeile', [[2.8, 0.6], [2.4, 0.6], [1.8, 0.6], [1.2, 0.6]]], ['kuehlschrank', [[0.6, 0.6]]]],
    WOHNEN: [['sofa', [[2.0, 0.9], [1.6, 0.85]]], ['sideboard', [[1.6, 0.45], [1.2, 0.45]]]],
    BAD: [['dusche', [[0.9, 0.9], [0.8, 0.8]]], ['wc', [[0.4, 0.6]]], ['waschtisch', [[0.6, 0.45], [0.5, 0.4]]]],
    SCHLAFEN: [['bett-doppel', [[1.8, 2.0], [1.6, 2.0], [1.4, 2.0]]], ['kleiderschrank', [[1.6, 0.6], [1.2, 0.6], [1.0, 0.6]]]],
    ZIMMER: [['bett-einzel', [[0.9, 2.0]]], ['schreibtisch', [[1.2, 0.7], [1.0, 0.6]]], ['kleiderschrank', [[1.0, 0.6], [0.8, 0.6]]]],
  };
  for (const r of rooms) for (const [type, sizes] of FURNISH[r.raumart ?? ''] ?? []) for (const [w, d] of sizes) if (placeAlongWalls(r.ring, furniture, doors, windows, type, w, d, type.startsWith('bett') ? 0.7 : 0.6)) break;
  const walls = planarWalls(rooms, zones, [], [], doors);
  return { rooms, walls, doors, windows, furniture, findings: [], workplaces: 0 };
}
