/**
 * Zonierung des Raumprogramms (Dok. 121 §8.3, Stufe N5): Stacking (Räume/Bereiche auf Geschosse) und Blocking (Bereiche als
 * Flächen im Geschoss, schematischer Grundriss).
 *
 * Stacking:
 *  - „muss“-Kanten sind hart: Räume, die über eine bestätigte muss-Kante verbunden sind, bilden einen Block und kommen in ein Geschoss.
 *  - Ein Bereich bleibt möglichst in einem Geschoss; ist er größer als der Platz, wird er blockweise auf benachbarte Geschosse geteilt.
 *  - Erdgeschoss-Wunsch aus der Spalte „Geschoss“ (EG, 1. OG …) und aus der Raumart (Foyer, Speisen, Küche, Gruppenräume einer
 *    Kita) – öffentliche Bereiche unten.
 *  - Vom Nutzer gesetzte Geschosse (Program.stack) gelten fest.
 *
 * Blocking: Streifen quer zur Hauptrichtung des Geschossumrisses, Fläche je Bereich anteilig, Reihenfolge so, dass Bereiche mit
 * Kanten (muss 3, soll 1, nicht −3) nebeneinander liegen. Vom Nutzer verschobene Grenzen (Program.blocking) gelten als Flächenanteile.
 */
import { clipPolygon, dominantAngle, ensureCCW, polygonArea, rotate, type V } from './geometry.js';
import { programBereiche, programSums, roomTypeOf, type Program, type ProgramRoom } from './program.js';
import { buildingTotals } from './statistics.js';
import { zoneNufByFloor } from './office.js';
import { footprintOutline } from './stack.js';
import type { Building } from './types.js';
import { floorUsesOf, useOf } from './uses.js';

export interface StackFloor {
  /** Geschoss (0 = EG) */
  index: number;
  /** verfügbare NUF des Geschosses */
  nuf: number;
}

export interface StackResult {
  /** Raum-ID → Geschoss */
  floorOf: Record<string, number>;
  /** NUF je Geschoss (gleiche Reihenfolge wie floors) */
  load: number[];
  /** muss-Kanten, deren Räume in verschiedenen Geschossen liegen */
  violations: { id: string; a: string; b: string }[];
  /** Geschosse, deren Last den Platz übersteigt (Index in floors) */
  overflow: number[];
  /** Räume, die in keinem Geschoss Platz fanden (liegen im vollsten Geschoss und zählen zum Überlauf) */
  unplaced: string[];
}

const areaOf = (r: ProgramRoom) => Math.max(0, r.anzahl) * Math.max(0, r.flaecheM2);

/** Geschossangabe aus der Tabelle → Index (EG/Erdgeschoss 0, „1. OG“/„OG 1“ 1, UG/KG −1); null = keine */
export function parseFloor(s: string | undefined): number | null {
  if (!s) return null;
  const t = s.toLowerCase().replace(/\s+/g, ' ').trim();
  if (/^(eg|erdgeschoss|ground|gf|rdc|pb|0)\b/.test(t)) return 0;
  if (/^(ug|kg|untergeschoss|keller|basement|-1)\b/.test(t)) return -1;
  const m = /(\d+)\s*\.?\s*(og|obergeschoss|stock|etage|floor)|(og|obergeschoss)\s*(\d+)/.exec(t);
  if (m) return Number(m[1] ?? m[4]);
  if (/^\d+$/.test(t)) return Number(t);
  return null;
}

/** Raumarten, die ins Erdgeschoss wollen (Zugang, Anlieferung, Kinder) */
const GROUND_TYPES = new Set(['FOYER', 'SPEISEN', 'KUECHE', 'GRUPPENRAUM', 'SCHLAFRAUM']);

/** Wunschgeschoss eines Bereichs: Angabe aus der Tabelle (Mehrheit nach Fläche), sonst EG bei öffentlichen Raumarten, sonst null */
function bereichWish(rooms: ProgramRoom[]): number | null {
  const votes = new Map<number, number>();
  for (const r of rooms) {
    const f = parseFloor(r.geschoss);
    if (f !== null) votes.set(Math.max(0, f), (votes.get(Math.max(0, f)) ?? 0) + areaOf(r));
  }
  if (votes.size) return [...votes.entries()].sort((a, b) => b[1] - a[1])[0]![0];
  const total = rooms.reduce((s, r) => s + areaOf(r), 0);
  const ground = rooms.filter((r) => r.raumart && GROUND_TYPES.has(r.raumart)).reduce((s, r) => s + areaOf(r), 0);
  return total > 0 && ground / total >= 0.35 ? 0 : null;
}

/** Blöcke über muss-Kanten (Union-Find); Vorschläge zählen erst nach Bestätigung */
export function mussBlocks(p: Program): string[][] {
  const parent = new Map<string, string>(p.rooms.map((r) => [r.id, r.id]));
  const find = (x: string): string => {
    let y = x;
    while (parent.get(y) !== y) y = parent.get(y)!;
    parent.set(x, y);
    return y;
  };
  for (const e of p.edges) if (e.staerke === 'muss' && !e.vorschlag && parent.has(e.a) && parent.has(e.b)) parent.set(find(e.a), find(e.b));
  const groups = new Map<string, string[]>();
  for (const r of p.rooms) {
    const k = find(r.id);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(r.id);
  }
  return [...groups.values()];
}

export const OVERFLOW_TOLERANCE = 1.03;

export function stackProgram(p: Program, floors: StackFloor[], fixed: Record<string, number> = p.stack ?? {}): StackResult {
  const byId = new Map(p.rooms.map((r) => [r.id, r]));
  const n = floors.length;
  const load = new Array<number>(n).fill(0);
  const floorOf: Record<string, number> = {};
  const unplaced: string[] = [];
  if (!n) return { floorOf, load, violations: [], overflow: [], unplaced: p.rooms.map((r) => r.id) };
  const slot = (index: number) => {
    const k = floors.findIndex((f) => f.index === index);
    return k >= 0 ? k : index < floors[0]!.index ? 0 : n - 1;
  };
  // Blöcke mit Bereich (der flächengrößte im Block)
  const blocks = mussBlocks(p).map((ids) => {
    const rooms = ids.map((id) => byId.get(id)!);
    const per = new Map<string, number>();
    for (const r of rooms) per.set(r.bereich, (per.get(r.bereich) ?? 0) + areaOf(r));
    const bereich = [...per.entries()].sort((a, b) => b[1] - a[1])[0]![0];
    const fix = ids.map((id) => fixed[id]).find((f) => f !== undefined);
    return { ids, area: rooms.reduce((s, r) => s + areaOf(r), 0), bereich, fix };
  });
  const place = (b: (typeof blocks)[number], k: number) => {
    for (const id of b.ids) floorOf[id] = floors[k]!.index;
    load[k] = load[k]! + b.area;
  };
  // 1. feste Blöcke
  for (const b of blocks) if (b.fix !== undefined) place(b, slot(b.fix));
  const free = blocks.filter((b) => b.fix === undefined);
  // 2. Bereiche: zuerst mit Erdgeschoss-/Geschosswunsch, dann nach Fläche
  const bereiche = programBereiche(p).map((x) => {
    const rooms = p.rooms.filter((r) => r.bereich === x.name);
    // Eingang zuerst: wollen mehrere Bereiche ins EG und passt nicht alles, bekommt das Foyer den Platz
    const entrance = rooms.some((r) => r.raumart === 'FOYER') ? 0 : 1;
    return { name: x.name, wish: bereichWish(rooms), entrance, blocks: free.filter((b) => b.bereich === x.name).sort((a, c) => c.area - a.area) };
  });
  bereiche.sort((a, b) => (a.wish === null ? 1 : 0) - (b.wish === null ? 1 : 0) || (a.wish ?? 0) - (b.wish ?? 0) || a.entrance - b.entrance || b.blocks.reduce((s, x) => s + x.area, 0) - a.blocks.reduce((s, x) => s + x.area, 0));
  const room = (k: number) => floors[k]!.nuf - load[k]!;
  // Hotel (16.12.2026): das EG trägt Lobby, Frühstück und Küche – Gästezimmer nur in den Obergeschossen (Wohnheim: Zimmer auch im EG)
  const guestOnly = (ids: string[]) => p.nutzung === 'hotel' && n > 1 && ids.every((id) => byId.get(id)?.raumart === 'GASTZIMMER');
  const allowed = (ids: string[], k: number) => !(guestOnly(ids) && floors[k]!.index === 0);
  // Nachbarschaften (soll/muss, auch Vorschläge) zu schon gesetzten Räumen je Geschoss
  const linksTo = (ids: string[], k: number) => {
    const set = new Set(ids);
    let w = 0;
    for (const e of p.edges) {
      const ia = set.has(e.a), ib = set.has(e.b);
      if (ia === ib) continue;
      const other = ia ? e.b : e.a;
      if (floorOf[other] !== floors[k]!.index) continue;
      w += e.staerke === 'muss' ? 3 : e.staerke === 'soll' ? 1 : -3;
    }
    return w;
  };
  for (const B of bereiche) {
    if (!B.blocks.length) continue;
    const total = B.blocks.reduce((s, x) => s + x.area, 0);
    const wishK = B.wish !== null ? slot(B.wish) : null;
    const ids = B.blocks.flatMap((b) => b.ids);
    // ganzer Bereich in ein Geschoss, wenn er passt
    let bestK = -1, bestS = Infinity;
    for (let k = 0; k < n; k++) {
      if (room(k) + 1e-6 < total || !allowed(ids, k)) continue;
      const s = (wishK !== null ? Math.abs(k - wishK) * 10 : k * 0.5) - linksTo(ids, k) * 2 + (room(k) - total) / Math.max(1, floors[k]!.nuf) * 0.2;
      if (s < bestS) (bestS = s), (bestK = k);
    }
    if (bestK >= 0) {
      for (const b of B.blocks) place(b, bestK);
      continue;
    }
    // sonst blockweise, ausgehend vom Wunschgeschoss bzw. vom Geschoss mit dem meisten Platz, Nachbargeschosse zuerst
    let home = wishK ?? [...Array(n).keys()].sort((a, c) => room(c) - room(a))[0]!;
    for (const b of B.blocks) {
      const order = [...Array(n).keys()].sort((a, c) => Math.abs(a - home) - Math.abs(c - home) || a - c);
      const k = order.find((j) => room(j) + 1e-6 >= b.area && allowed(b.ids, j));
      if (k === undefined) {
        const most = [...Array(n).keys()].filter((j) => allowed(b.ids, j)).sort((a, c) => room(c) - room(a))[0] ?? [...Array(n).keys()].sort((a, c) => room(c) - room(a))[0]!;
        place(b, most);
        unplaced.push(...b.ids);
      } else {
        place(b, k);
        home = k;
      }
    }
  }
  const violations = p.edges
    .filter((e) => e.staerke === 'muss' && !e.vorschlag && floorOf[e.a] !== undefined && floorOf[e.b] !== undefined && floorOf[e.a] !== floorOf[e.b])
    .map((e) => ({ id: e.id, a: e.a, b: e.b }));
  // Planungstoleranz 3 %: der Volumenvorschlag trifft die BGF nur auf wenige Prozent, Blöcke lassen sich nicht beliebig teilen
  const overflow = load.map((l, k) => (l > floors[k]!.nuf * OVERFLOW_TOLERANCE ? k : -1)).filter((k) => k >= 0);
  return { floorOf, load, violations, overflow, unplaced };
}

/** Bereichsflächen je Geschoss aus der Stapelung */
export function floorBereiche(p: Program, floorOf: Record<string, number>): Map<number, { bereich: string; area: number; rooms: string[] }[]> {
  const out = new Map<number, Map<string, { bereich: string; area: number; rooms: string[] }>>();
  for (const r of p.rooms) {
    const f = floorOf[r.id];
    if (f === undefined) continue;
    if (!out.has(f)) out.set(f, new Map());
    const m = out.get(f)!;
    const x = m.get(r.bereich) ?? { bereich: r.bereich, area: 0, rooms: [] };
    x.area += areaOf(r);
    x.rooms.push(r.id);
    m.set(r.bereich, x);
  }
  return new Map([...out.entries()].map(([f, m]) => [f, [...m.values()]]));
}

// ── Blocking ─────────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface BlockingSaved {
  /** Reihenfolge der Bereiche längs des Geschosses */
  order: string[];
  /** Grenzen als kumulierte Flächenanteile (0…1), eine weniger als Bereiche */
  cuts: number[];
}

export interface BlockingResult {
  order: string[];
  cuts: number[];
  /** je Bereich die Fläche(n) im Geschossumriss */
  parts: { bereich: string; polygon: V[]; area: number; target: number }[];
  /** Grenzlinien (für Griffe), je Schnitt zwei Punkte quer über den Umriss */
  lines: [V, V][];
  /** Drehung der Hauptrichtung (Grad) */
  angle: number;
}

/** Gewicht der Nachbarschaft zweier Bereiche im Geschoss */
function bereichWeights(p: Program, rooms: Map<string, string[]>): (a: string, b: string) => number {
  const bOf = new Map<string, string>();
  for (const [b, ids] of rooms) for (const id of ids) bOf.set(id, b);
  const w = new Map<string, number>();
  for (const e of p.edges) {
    const a = bOf.get(e.a), b = bOf.get(e.b);
    if (!a || !b || a === b) continue;
    const k = a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`;
    w.set(k, (w.get(k) ?? 0) + (e.staerke === 'muss' ? 3 : e.staerke === 'soll' ? 1 : -3));
  }
  return (a, b) => w.get(a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`) ?? 0;
}

/** Reihenfolge mit größter Summe der Nachbarschaftsgewichte benachbarter Bereiche (bis 7 Bereiche vollständig, sonst gierig) */
export function linearOrder(names: string[], weight: (a: string, b: string) => number): string[] {
  if (names.length <= 2) return [...names];
  const score = (o: string[]) => o.reduce((s, x, i) => (i ? s + weight(o[i - 1]!, x) : s), 0);
  if (names.length <= 7) {
    let best = [...names], bs = score(best);
    const perm = (rest: string[], acc: string[]) => {
      if (!rest.length) {
        const s = score(acc);
        if (s > bs + 1e-9) (bs = s), (best = [...acc]);
        return;
      }
      for (let i = 0; i < rest.length; i++) perm([...rest.slice(0, i), ...rest.slice(i + 1)], [...acc, rest[i]!]);
    };
    perm(names.slice(1), [names[0]!]);
    // auch Anfänge mit anderen Bereichen (perm hält den ersten fest – gespiegelte Folgen sind gleichwertig, andere Anfänge nicht)
    for (let s = 1; s < names.length; s++) perm(names.filter((_, i) => i !== s), [names[s]!]);
    return best;
  }
  const left = new Set(names);
  const out = [names[0]!];
  left.delete(names[0]!);
  while (left.size) {
    const last = out[out.length - 1]!;
    const next = [...left].sort((a, b) => weight(last, b) - weight(last, a))[0]!;
    out.push(next);
    left.delete(next);
  }
  return out;
}

/** Fläche des Umrisses zwischen x0 und x1 im gedrehten Rahmen */
const sliceArea = (q: V[], x0: number, x1: number, y0: number, y1: number) => {
  const c = clipPolygon(q, [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]);
  return c.length >= 3 ? polygonArea(c) : 0;
};

/**
 * Schematischer Grundriss eines Geschosses: Bereiche als Streifen quer zur Hauptrichtung des Umrisses. `saved` (Reihenfolge und
 * Grenzen des Nutzers) gilt, solange es dieselben Bereiche sind.
 */
export function blockFloor(outline: V[], parts: { bereich: string; area: number; rooms: string[] }[], p: Program, saved?: BlockingSaved): BlockingResult {
  const poly = ensureCCW(outline);
  const angle = dominantAngle(poly);
  const q = poly.map((v) => rotate(v, -angle));
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const v of q) (minX = Math.min(minX, v.x)), (maxX = Math.max(maxX, v.x)), (minY = Math.min(minY, v.y)), (maxY = Math.max(maxY, v.y));
  const names = parts.filter((x) => x.area > 0).map((x) => x.bereich);
  const total = parts.reduce((s, x) => s + x.area, 0);
  const same = !!saved && saved.order.length === names.length && saved.order.every((b) => names.includes(b)) && saved.cuts.length === Math.max(0, names.length - 1);
  const order = same ? saved!.order : linearOrder(names, bereichWeights(p, new Map(parts.map((x) => [x.bereich, x.rooms]))));
  const areaOfB = new Map(parts.map((x) => [x.bereich, x.area]));
  let cuts: number[];
  if (same) cuts = saved!.cuts.map((c) => Math.max(0.01, Math.min(0.99, c)));
  else {
    cuts = [];
    let acc = 0;
    for (let i = 0; i < order.length - 1; i++) cuts.push((acc += (areaOfB.get(order[i]!) ?? 0) / Math.max(1e-9, total)));
  }
  // Flächenanteil → x (Bisektion über die geschnittene Fläche)
  const full = polygonArea(q);
  const xAt = (share: number) => {
    let lo = minX, hi = maxX;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (sliceArea(q, minX - 1, mid, minY - 1, maxY + 1) / full < share) lo = mid;
      else hi = mid;
    }
    return (lo + hi) / 2;
  };
  const xs = [minX - 1, ...cuts.map(xAt), maxX + 1];
  const back = (v: V) => rotate(v, angle);
  const out: BlockingResult['parts'] = [];
  order.forEach((b, i) => {
    const c = clipPolygon(q, [{ x: xs[i]!, y: minY - 1 }, { x: xs[i + 1]!, y: minY - 1 }, { x: xs[i + 1]!, y: maxY + 1 }, { x: xs[i]!, y: maxY + 1 }]);
    if (c.length >= 3) out.push({ bereich: b, polygon: c.map(back), area: polygonArea(c), target: areaOfB.get(b) ?? 0 });
  });
  // Grenzlinie nur innerhalb des Umrisses (äußerste Schnittpunkte der Senkrechten mit den Kanten)
  const span = (x: number): [number, number] => {
    let lo = Infinity, hi = -Infinity;
    for (let k = 0; k < q.length; k++) {
      const a = q[k]!, b = q[(k + 1) % q.length]!;
      if ((a.x - x) * (b.x - x) > 0 || a.x === b.x) continue;
      const y = a.y + ((x - a.x) / (b.x - a.x)) * (b.y - a.y);
      (lo = Math.min(lo, y)), (hi = Math.max(hi, y));
    }
    return lo <= hi ? [lo, hi] : [minY, maxY];
  };
  const lines = cuts.map((_, i) => {
    const [lo, hi] = span(xs[i + 1]!);
    return [back({ x: xs[i + 1]!, y: lo }), back({ x: xs[i + 1]!, y: hi })] as [V, V];
  });
  return { order, cuts, parts: out, lines, angle };
}

/** Tageslicht-Bedarf eines Bereichs (Anteil der Fläche mit Tageslicht) – für die Anzeige im Schema */
export const daylightShare = (p: Program, bereich: string): number => {
  const rs = p.rooms.filter((r) => r.bereich === bereich);
  const t = rs.reduce((s, r) => s + areaOf(r), 0);
  const d = rs.filter((r) => r.tageslicht ?? roomTypeOf(r.raumart)?.tageslicht).reduce((s, r) => s + areaOf(r), 0);
  return t > 0 ? d / t : 0;
};

// ── Geschosse aus den Gebäuden ───────────────────────────────────────────────────────────────────────────────────────────

/** Geschosszahl eines Gebäudes (Einfach: Geschossliste, Grundriss: höchster Abschnitt, Volumen: Höhe / 3 m) */
export function buildingFloorCount(b: Building): number {
  const d = b.detailing;
  if (d.type === 'basic') return d.floors.length;
  if (d.type === 'detailed') return Math.max(1, ...d.blocks.map((k) => k.numberOfFloors));
  return Math.max(1, Math.round(d.height / 3));
}

/**
 * verfügbare NUF je Geschoss über alle Gebäude: mit Zonenplan (Büro, Gemeinbedarf) die Arbeits- und Mittelzonen ohne Flure, in die
 * das Programm Räume legt (N6); sonst die NUF des Gebäudes gleich auf seine Geschosse verteilt
 */
export function programFloors(buildings: Building[], use?: string): StackFloor[] {
  const per = new Map<number, number>();
  // Nutzungsmix (Dok. 125 Stufe 5): mit `use` nur der Anteil je Geschoss, den Abschnitte dieser Nutzung haben – ein Haus mit
  // Kita- und Wohnabschnitten gibt dem Kita-Programm nur die Kita-Abschnitte. Hat kein Haus die Nutzung, zählt alles (wie bisher)
  const own = use ? buildings.some((b) => floorUsesOf(b as never).some((u) => u.use === use)) : false;
  for (const b of buildings) {
    const fu = own ? floorUsesOf(b as never) : null;
    const frac = (k: number): number => {
      if (!fu) return 1;
      const at = fu.filter((u) => u.floor === k);
      const tot = at.reduce((t, u) => t + u.weight, 0);
      return tot > 0 ? at.filter((u) => u.use === use).reduce((t, u) => t + u.weight, 0) / tot : 0;
    };
    const add = (k: number, a: number) => {
      const f = frac(k);
      if (f > 0) per.set(k, (per.get(k) ?? 0) + a * f);
    };
    const z = b.detailing.type === 'detailed' ? zoneNufByFloor(b.detailing.meshDatas as never) : null;
    if (z) {
      // Zonenpläne gibt es nur in Büro- und Gemeinbedarfsabschnitten: der Anteil nur unter diesen (Wohnabschnitte tragen keine Zonen)
      const zoned = (u: string) => u === use || ZONED_USES.has(u);
      for (const [k, a] of z) {
        if (!fu) { per.set(k, (per.get(k) ?? 0) + a); continue; }
        const at = fu.filter((u) => u.floor === k && zoned(u.use));
        const tot = at.reduce((t, u) => t + u.weight, 0);
        const f = tot > 0 ? at.filter((u) => u.use === use).reduce((t, u) => t + u.weight, 0) / tot : 0;
        if (f > 0) per.set(k, (per.get(k) ?? 0) + a * f);
      }
      continue;
    }
    const n = buildingFloorCount(b);
    const nia = buildingTotals(b).nia ?? 0;
    for (let k = 0; k < n; k++) add(k, nia / n);
  }
  return [...per.entries()].sort((a, b) => a[0] - b[0]).map(([index, nuf]) => ({ index, nuf }));
}

/** Nutzungen mit Zonenplan (Arbeits-/Mittelzonen, zoneNufByFloor) */
const ZONED_USES = new Set(['office', 'civic']);
/** Zonen-NUF (ohne Flure) zu NUF: gemessen am Kita-Abschnitt 0,60 BGF → 0,75 NUF × 0,80 (16.12.2026) */
const ZONE_EFFICIENCY = 0.8;

/** Anteil der Programmnutzung, ab dem das Programm die ganze Zone füllt (bisheriger Baukörper nach M1–M6) */
export const PROGRAM_MIX_MAX = 0.85;

/**
 * Programm als Anteil der Zone (Dok. 125 Stufe 5): braucht das Programm (NUF + 5 % Rasterverschnitt, über NUF/BGF seiner Nutzung)
 * weniger als 85 % der BGF, die die Zone mit ihrer GFZ trägt, wird es ein Nutzungsmix – Programmnutzung mit ihrem Anteil, der Rest
 * in der Nutzung der Variante (Vorgabe Wohnen). Sonst null: das Programm füllt die Zone wie bisher.
 */
export function programMix(p: Program, zoneArea: number, far: number, restUse = 'apartments'): { use: string; share: number; min?: boolean }[] | null {
  const nuf = programSums(p).nuf;
  if (!(nuf > 0) || !(zoneArea > 0) || !(far > 0) || !p.nutzung || p.nutzung === restUse) return null;
  const prof = useOf(p.nutzung);
  if (!prof || prof.family === 'halle') return null;
  // mit Zonenplan legt das Programm Räume nur in die Zonen (ohne Flure): entsprechend mehr BGF
  const eff = ZONED_USES.has(p.nutzung) ? ZONE_EFFICIENCY : 1;
  const share = (nuf * 1.05) / (prof.niaToGfa || 0.7) / eff / (far * zoneArea);
  if (share >= PROGRAM_MIX_MAX) return null;
  const s = Math.max(5, Math.ceil(share * 100));
  // das Programm braucht seine Fläche: Untergrenze statt Toleranz nach unten (min)
  return [{ use: restUse, share: 100 - s }, { use: p.nutzung, share: s, min: true }];
}

/** Flächenanteil des Umrisses links (in Hauptrichtung `angle`) vom Punkt – zum Ziehen einer Grenze im Schema */
export function cutShareAt(outline: V[], angle: number, at: V): number {
  const q = ensureCCW(outline).map((v) => rotate(v, -angle));
  const x = rotate(at, -angle).x;
  let minX = Infinity, minY = Infinity, maxY = -Infinity;
  for (const v of q) (minX = Math.min(minX, v.x)), (minY = Math.min(minY, v.y)), (maxY = Math.max(maxY, v.y));
  const full = polygonArea(q);
  return full > 0 ? sliceArea(q, minX - 1, x, minY - 1, maxY + 1) / full : 0;
}

/** Geschosse, die für die Bilanz fehlen (NUF je Geschoss im Mittel der vorhandenen); null ohne Gebäude oder ohne Fehlmenge */
export function floorsMissing(soll: number, floors: StackFloor[]): number | null {
  const ist = floors.reduce((s, f) => s + f.nuf, 0);
  if (!floors.length || ist >= soll) return null;
  return Math.ceil((soll - ist) / (ist / floors.length) - 1e-9);
}

/** Umriss eines Gebäudes (Polygon oder Band um die Mittellinie) */
export const buildingOutline = (b: Building): V[] => footprintOutline(b.footprint);


// ── Baukörper aus dem Programm (Dok. 121 §2.3/§8.5, Muster M1–M6) ─────────────────────────────────────────────────────────────
export type OfficeOrganisation = 'zellen' | 'kombi' | 'open';
export interface ProgramMassing {
  /** Organisationsform aus den Arbeitsräumen: Zellen (Einzel-/Doppelbüros), Kombi/Team, Open Space */
  organisation: OfficeOrganisation;
  /** Gebäudetiefe (Außenmaß): Zweibund 13,5 m, Kombi/Dreibund 16 m (viel NUF ohne Tageslicht), Open Space 18,5 m */
  depth: number;
  /** Geschosse über Gelände (EG mitgezählt) */
  floors: number;
  /** Regelgeschoss-NUF, die der Körper anstrebt */
  plateNuf: number;
  shapes: ('slab' | 'L' | 'U' | 'O')[];
  /** Zimmergeschoss (Hotel/Wohnheim) statt Bürokörper */
  lodging?: boolean;
  /** Generator-Vorgaben (Formen, Tiefen, Geschosszahl) */
  inputs: Record<string, unknown>;
}

/**
 * Muster für den Bürokörper eines Raumprogramms:
 * - M1 Regelgeschoss: 600–1.200 m² NUF je Geschoss, zwei bis vier Mieteinheiten je Kern, statt vieler kleiner Punkthäuser
 * - M2 Tiefe nach Tageslichtbedarf: Zweibund 13,5 m; Kombi/Dreibund 16 m erst ab 40 % NUF ohne Tageslicht (Mittelzone); Open Space 18,5 m
 * - M3 Geschosse: 3 bis 6 über Gelände (Treppen statt Hochhauskern, kurze vertikale Wege)
 * - M4 Figur nach Größe: Riegel/Winkel bis ~4.000 m² NUF, darüber auch U und Hof (Atrium), keine Punkthäuser
 * - M5 Rasterverschnitt: Ziel-NUF 5 % über dem Programm (Räume auf Achsen, Reste als Reserve)
 */
/** Fläche je Meter Zimmerachse (Zimmer + Bad) im 16,5-m-Mittelflurgeschoss, gemessen an den Zimmergrundrissen (16.12.2026) */
export const LODGING_MODULE_DEPTH = 6.9;

export function programMassing(p: Program): ProgramMassing {
  const nuf = programSums(p).nuf;
  // Hotel/Wohnheim (16.12.2026): Mittelflur-Zimmergeschoss 16,5 m (Zimmer 6,5 m + Flur 1,8 m + Bad je Seite), Riegel/Winkel,
  // 3–6 Geschosse (Beherbergung > 12 Betten ist Sonderbau; über 22 m Hochhaus – vermeiden); Lobby/Frühstück im EG
  if (p.nutzung === 'hotel' || p.nutzung === 'student') {
    // Fläche nach Zimmermodulen statt Programm-m²: ein Modul (Zimmer + Bad, Raster des Generators) hat ≈ 25 m² (Hotel) bzw.
    // 23 m² (Wohnheim); Suiten/Zweier-Apartments belegen zwei Module. Das Hotel-EG trägt Lobby/Frühstück statt Zimmer
    const hotel = p.nutzung === 'hotel';
    let modules = 0, common = 0;
    for (const r of p.rooms) {
      if (r.raumart === 'GASTZIMMER') modules += r.anzahl * (/suite|familien|zweier|wg|zweibett/i.test(r.name) ? 2 : 1);
      else common += r.anzahl * r.flaecheM2;
    }
    // Zimmerachse aus der Sollfläche der Standardzimmer (Zimmer + Bad ≈ Achse × 6,9 m bei 16,5 m Tiefe), 2,90–4,50 m
    const std = p.rooms.filter((r) => r.raumart === 'GASTZIMMER' && !/suite|familien|zweier|wg|zweibett|barrierefrei|rollstuhl/i.test(r.name));
    const stdN = std.reduce((t, r) => t + r.anzahl, 0);
    const stdArea = stdN ? std.reduce((t, r) => t + r.anzahl * r.flaecheM2, 0) / stdN : 0;
    const axis = stdArea ? Math.max(2.9, Math.min(4.5, Math.round((stdArea / LODGING_MODULE_DEPTH) * 20) / 20)) : hotel ? 3.6 : 3.45;
    // Strecken zwischen Kernen und Ecken werden nie unter 0,85 Achsen geteilt: im Mittel etwas breiter als die Regelachse
    // Wohnheim: Erdgeschoss-Module für Eingang/Waschküche und die BF-Quote je Geschoss brauchen mehr Fläche (Prüfstand 93/96 statt 86/96);
    // am Winkel mit Querflur (16.12.2026) sind die verdeckten Zimmer Nebenräume – das Wohnheim (kein Lobby-EG) braucht dafür mehr Fläche
    const roomNia = modules * axis * (hotel ? 1.03 : 1.32) * LODGING_MODULE_DEPTH;
    // barrierefreie Zimmer: Achse aus ihrer Sollfläche (mind. Regelachse + 0,80 m, 3,90–5,20 m); Zimmermix = Anteil Paarzimmer
    const bfRooms = p.rooms.filter((r) => r.raumart === 'GASTZIMMER' && /barrierefrei|rollstuhl/i.test(r.name));
    const bfN = bfRooms.reduce((t, r) => t + r.anzahl, 0);
    const bfAxis = bfN ? Math.max(3.9, axis + 0.8, Math.min(5.2, Math.round((bfRooms.reduce((t, r) => t + r.anzahl * r.flaecheM2, 0) / bfN / LODGING_MODULE_DEPTH) * 20) / 20)) : undefined;
    const pairN = p.rooms.filter((r) => r.raumart === 'GASTZIMMER' && /suite|familien|zweier|wg|zweibett/i.test(r.name)).reduce((t, r) => t + r.anzahl, 0);
    const allN = p.rooms.filter((r) => r.raumart === 'GASTZIMMER').reduce((t, r) => t + r.anzahl, 0);
    const mix = allN ? Math.min(0.6, Math.round(((2 * pairN) / (allN + pairN)) * 100) / 100) : 0;
    // ≈ 520 m² Zimmerfläche je Geschoss (Riegel/Winkel bis ≈ 60 m Flurlänge, Kerne ≤ 35 m Rettungsweg)
    const roomFloors = Math.max(2, Math.min(hotel ? 5 : 6, Math.round(roomNia / 520)));
    const floors = Math.min(6, roomFloors + (hotel ? 1 : 0));
    // Ziel-NUF des Generators: Zimmer sind ≈ 85 % der Geschossfläche eines Zimmergeschosses (Rest Flur-Nischen, Nebenräume);
    // das Hotel-EG zählt als volles Geschoss ohne Zimmer – Gemeinschaftsflächen liegen dort und sind darin enthalten
    const target = Math.round(hotel ? (roomNia / 0.85) * (floors / (floors - 1)) : roomNia * 0.85 + common);
    const shapes: ProgramMassing['shapes'] = roomNia > 4500 ? ['slab', 'L', 'U'] : ['slab', 'L'];
    return {
      organisation: 'zellen',
      depth: 16.5,
      floors,
      plateNuf: Math.round(target / floors),
      shapes,
      lodging: true,
      inputs: {
        pointHouseBuildings: false,
        slabBuildings: true,
        lShapedBuildings: shapes.includes('L'),
        uShapedBuildings: shapes.includes('U'),
        oShapedBuildings: false,
        slabDepth: 16.5,
        lDepth: 16.5,
        uDepth: 16.5,
        averageNumberOfFloorsMin: floors,
        averageNumberOfFloorsMax: floors,
        targetNia: target,
        keepFloors: true,
        lodgingAxis: axis,
        ...(bfAxis ? { lodgingBfAxis: bfAxis } : {}),
        // Erdgeschoss ohne Paare (Hotel: Lobby; Wohnheim: Eingang/Waschküche): Anteil auf die Obergeschosse umlegen
        ...(mix > 0 ? { lodgingMix: hotel ? mix : Math.min(0.6, Math.round(mix * (floors / (floors - 1)) * 100) / 100) } : {}),
      },
    };
  }
  let cell = 0, team = 0, open = 0;
  for (const r of p.rooms) {
    if (r.raumart !== 'BUERO') continue;
    const a = r.flaecheM2 * r.anzahl;
    if (r.flaecheM2 <= 25) cell += a;
    else if (r.flaecheM2 < 80) team += a;
    else open += a;
  }
  const work = cell + team + open || 1;
  const organisation: OfficeOrganisation = open / work > 0.4 ? 'open' : cell / work >= 0.5 ? 'zellen' : 'kombi';
  // Tiefe: was keine Fassade braucht (Besprechung innen, Lager, Technik, WC), füllt die Mittelzone eines Kombi-/Dreibunds; braucht
  // fast alles Tageslicht, ist der Zweibund günstiger (mehr Fassade je m² NUF) – Open Space nur bei großen Arbeitsflächen
  let inner = 0;
  for (const r of p.rooms) if (!(r.tageslicht ?? roomTypeOf(r.raumart)?.tageslicht)) inner += r.flaecheM2 * r.anzahl;
  const innerShare = nuf > 0 ? inner / nuf : 0;
  // Vorgabe des Programms im 8,10-m-Stützenraster; der Generator erprobt zusätzlich die anderen Bürotiefen (generate.ts OFFICE_DEPTHS)
  const depth = organisation === 'open' ? 18.9 : innerShare > 0.4 ? 16.2 : 13.5;
  // Gemeinbedarf (Kita, Schule): niedrig, Gruppenräume nah am Garten – 1 bis 3 Geschosse
  const civic = p.nutzung === 'civic';
  const floors = civic ? Math.max(1, Math.min(3, Math.round(nuf / 600))) : Math.max(3, Math.min(6, Math.round(nuf / 800)));
  const plateNuf = Math.round(nuf / floors);
  const shapes: ProgramMassing['shapes'] = nuf > 4000 ? ['slab', 'L', 'U', 'O'] : ['slab', 'L'];
  return {
    organisation,
    depth,
    floors,
    plateNuf,
    shapes,
    inputs: {
      pointHouseBuildings: false,
      slabBuildings: shapes.includes('slab'),
      lShapedBuildings: shapes.includes('L'),
      uShapedBuildings: shapes.includes('U'),
      oShapedBuildings: shapes.includes('O'),
      slabDepth: depth,
      lDepth: depth,
      uDepth: depth,
      oDepth: depth,
      averageNumberOfFloorsMin: floors,
      averageNumberOfFloorsMax: floors + 1,
      targetNia: Math.round(nuf * 1.05),
      keepFloors: true,
    },
  };
}
