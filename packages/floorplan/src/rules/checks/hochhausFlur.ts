/**
 * Dok. 78 G3 – Flurregeln im Hochhaus (Weg B mit Hochhauskern): Stichflur (Nr. 4.3.3), Rettungsweg bis Vorraum (Nr. 4.3.2),
 * Feuerwehraufzug in Reichweite (Nr. 6.1.1.2), Flurbreite (Nr. 4.1.2), Wohnungstür am notwendigen Flur (Nr. 4.3.1).
 *
 * Wege im Flur: Rasterweg (FLUR_CELL_MM, 4er-Nachbarschaft = Lauflinie ohne Diagonalen) über die Flurflächen der Ebene
 * (CORRIDOR und Flurstreifen der Hochhauskerne). Ziel ist die Flurtür des Vorraums – „bis zum Vorraum“ (Nr. 4.3.2),
 * nicht die Treppe. Wege in der Wohnung: die vorhandene Messung (graph/floor escapeDistances) bis zur Wohnungstür.
 */
import type { CoreLayout, Rect, RuleInput, Vec2 } from '@/model';
import type { RuleOutcome } from './types';
import { fm } from './util';
import { smokeSections } from './law';
import { ringSmokeDoors } from '@/gen/floor/hochhausCore';

export const FLUR_CELL_MM = 250;

interface Grid {
  x0: number;
  y0: number;
  nx: number;
  ny: number;
  walk: Uint8Array;
}

function gridOf(rects: readonly Rect[]): Grid | null {
  if (!rects.length) return null;
  const x0 = Math.min(...rects.map((r) => r.x0));
  const y0 = Math.min(...rects.map((r) => r.y0));
  const x1 = Math.max(...rects.map((r) => r.x1));
  const y1 = Math.max(...rects.map((r) => r.y1));
  const nx = Math.max(1, Math.ceil((x1 - x0) / FLUR_CELL_MM));
  const ny = Math.max(1, Math.ceil((y1 - y0) / FLUR_CELL_MM));
  const walk = new Uint8Array(nx * ny);
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const cx = x0 + (i + 0.5) * FLUR_CELL_MM;
      const cy = y0 + (j + 0.5) * FLUR_CELL_MM;
      // Rand eingeschlossen (Dok. 81 §21): liegt ein Flurstück um ein halbes Raster versetzt (Ring neben K3-T im Punkthaus), fiele der
      // Mittelpunkt auf die Stoßkante zweier Stücke und die Zellreihe wäre nicht begehbar – der Flur zerfiele
      if (rects.some((r) => cx >= r.x0 && cx <= r.x1 && cy >= r.y0 && cy <= r.y1)) walk[j * nx + i] = 1;
    }
  }
  return { x0, y0, nx, ny, walk };
}

/** nächste begehbare Zelle zu einem Punkt (Türen liegen in der Wandachse neben dem Flur), höchstens maxMm entfernt */
function cellOf(g: Grid, p: Vec2, maxMm = 600): number | null {
  let best: number | null = null;
  let bd = Infinity;
  const r = Math.ceil(maxMm / FLUR_CELL_MM) + 1;
  const ci = Math.floor((p.x - g.x0) / FLUR_CELL_MM);
  const cj = Math.floor((p.y - g.y0) / FLUR_CELL_MM);
  for (let j = cj - r; j <= cj + r; j++) {
    for (let i = ci - r; i <= ci + r; i++) {
      if (i < 0 || j < 0 || i >= g.nx || j >= g.ny || !g.walk[j * g.nx + i]) continue;
      const d = Math.abs(g.x0 + (i + 0.5) * FLUR_CELL_MM - p.x) + Math.abs(g.y0 + (j + 0.5) * FLUR_CELL_MM - p.y);
      if (d < bd && d <= maxMm + FLUR_CELL_MM) {
        bd = d;
        best = j * g.nx + i;
      }
    }
  }
  return best;
}

/** Abstand jeder Zelle zur nächsten Quelle (mm), Infinity = nicht erreichbar */
function bfs(g: Grid, sources: readonly number[]): Float64Array {
  const d = new Float64Array(g.nx * g.ny).fill(Infinity);
  const q: number[] = [];
  for (const s of sources) {
    d[s] = 0;
    q.push(s);
  }
  for (let h = 0; h < q.length; h++) {
    const c = q[h] as number;
    const i = c % g.nx;
    const j = (c - i) / g.nx;
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      const a = i + di;
      const b = j + dj;
      if (a < 0 || b < 0 || a >= g.nx || b >= g.ny) continue;
      const n = b * g.nx + a;
      if (!g.walk[n] || d[n] !== Infinity) continue;
      d[n] = (d[c] as number) + FLUR_CELL_MM;
      q.push(n);
    }
  }
  return d;
}

const mid = (s: { a: Vec2; b: Vec2 }): Vec2 => ({ x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 });

export interface HochhausFlurContext {
  grid: Grid;
  /** Flurtüren der Vorräume vor dem Treppenraum bzw. vor dem Feuerwehraufzug (LOCAL) */
  stairDoors: Vec2[];
  fireDoors: Vec2[];
  flurRects: Rect[];
  /** Flur bildet einen Ring (zwei Fluchtrichtungen) */
  ring: boolean;
  /** Weg A: der Flur ist der offene Gang (Galerie), Ziel die Tür des Sicherheitstreppenraums */
  gang: boolean;
  /** K1-M (Dok. 81 §11): Mittelgang mit Stichfluren zum offenen Gang – Ziel des Stichs ist die Tür des Durchgangs zum Gang */
  gangEntries: Vec2[];
  /** Weg C (Dok. 81 Phase G): Flurtür des Treppen-Vorraums je Treppenraum, wenn zwei Kerne mit eigenem Treppenraum am Flur liegen */
  /** Dok. 81 §24: am Laubengang bis zu drei Treppenräume – alle Treppenraumtüren (mindestens zwei) */
  stairPair: Vec2[] | null;
}

/** Flur der Ebene mit Hochhauskern; null ohne Hochhauskern */
export function hochhausFlur(ri: RuleInput): HochhausFlurContext | null {
  const cores = ri.floor.cores.filter((c): c is CoreLayout & { hochhaus: NonNullable<CoreLayout['hochhaus']> } => !!c.hochhaus);
  if (!cores.length) return null;
  const hhIds = new Set(cores.map((c) => c.id));
  // Weg A (K1-G): der offene Gang – die Galerie – ist der Flur; Ziel sind Treppenraumtür und Fahrschachttür am Gang
  const gang = cores.some((c) => c.placement.baustein.hochhaus!.lobbies.some((l) => l.open));
  const flurRects = ri.floor.circulation.filter((c) => c.kind === 'CORRIDOR' || (gang && c.kind === 'GALLERY') || (c.kind === 'LANDING' && hhIds.has(c.coreId))).map((c) => c.rect);
  // K1-M (Dok. 81 §11): der Durchgang im Kern vom Mittelgang zum offenen Gang gehört zum notwendigen Flur – über die Kernwände
  // hinaus bis an Mittelgang und Gang verlängert, damit der Weg durch die Türen zusammenhängt
  for (const c of cores) {
    const meta = c.placement.baustein.hochhaus!.lobbies;
    c.hochhaus.lobbies.forEach((r, i) => {
      if (!meta[i]?.passage) return;
      const e = 300;
      flurRects.push(r.y1 - r.y0 >= r.x1 - r.x0 ? { x0: r.x0, y0: r.y0 - e, x1: r.x1, y1: r.y1 + e } : { x0: r.x0 - e, y0: r.y0, x1: r.x1 + e, y1: r.y1 });
    });
  }
  const grid = gridOf(flurRects);
  if (!grid) return null;
  const stairDoors: Vec2[] = [];
  const fireDoors: Vec2[] = [];
  const gangEntries: Vec2[] = [];
  for (const c of cores) {
    const parts = c.placement.baustein.hochhaus!;
    c.hochhaus.doors.forEach((d, k) => {
      const lob = parts.lobbies[parts.doors[k]?.lobby ?? -1];
      // K3-S (Dok. 81 §22): Treppenraumtüren unmittelbar am notwendigen Flur
      if (d.kind === 'treppe' && parts.doors[k]?.lobby === -1) {
        stairDoors.push(mid(d.seg));
        return;
      }
      if (lob?.passage && parts.doors[k]?.onGang) gangEntries.push(mid(d.seg));
      if (lob?.open) {
        if (d.kind === 'treppe') stairDoors.push(mid(d.seg));
        if (d.kind === 'fwa') fireDoors.push(mid(d.seg));
        return;
      }
      if (d.kind !== 'flur') return;
      if (lob?.stair) stairDoors.push(mid(d.seg));
      if (lob?.fireLift) fireDoors.push(mid(d.seg));
    });
  }
  // Ring: der Flur umschließt den Kern (Rasterzellen um den Kern auf allen vier Seiten begehbar)
  const ring = cores.some((c) => {
    const r = c.placement.rect;
    const probe = (p: Vec2) => {
      const k = cellOf(grid, p, 300);
      return k !== null;
    };
    const m = 400;
    return probe({ x: (r.x0 + r.x1) / 2, y: r.y0 - m }) && probe({ x: (r.x0 + r.x1) / 2, y: r.y1 + m }) && probe({ x: r.x0 - m, y: (r.y0 + r.y1) / 2 }) && probe({ x: r.x1 + m, y: (r.y0 + r.y1) / 2 });
  });
  // Weg C: je Kern die Flurtür seines Treppen-Vorraums bzw. am Laubengang (Dok. 81 §18) die Treppenraumtür am offenen Gang; zwei Kerne
  // mit eigenem Treppenraum = Treppenpaar
  // K3-S: beide Treppenraumtüren eines Kerns bilden das Treppenpaar
  const direct = cores.flatMap((c) => c.hochhaus.doors.filter((d, i) => d.kind === 'treppe' && c.placement.baustein.hochhaus!.doors[i]?.lobby === -1).map((d) => mid(d.seg)));
  const perCore = direct.length === 2 ? direct : cores.map((c) => {
    const parts = c.placement.baustein.hochhaus!;
    const lobOf = (i: number) => parts.lobbies[parts.doors[i]?.lobby ?? -1];
    let k = c.hochhaus.doors.findIndex((d, i) => d.kind === 'flur' && !!lobOf(i)?.stair && !lobOf(i)?.open);
    if (k < 0) k = c.hochhaus.doors.findIndex((d, i) => d.kind === 'treppe' && !!lobOf(i)?.open && !lobOf(i)?.recessed);
    return k >= 0 ? mid(c.hochhaus.doors[k]!.seg) : null;
  }).filter((p): p is Vec2 => !!p);
  const stairPair: Vec2[] | null = perCore.length >= 2 ? perCore : null;
  return { grid, stairDoors, fireDoors, flurRects, ring, gang, gangEntries, stairPair };
}

/**
 * Weg C: Flurstücke mit nur einer Fluchtrichtung. Ein Flurpunkt liegt zwischen den Treppenräumen, wenn sein Weg zu beiden Vorraumtüren
 * zusammen so lang ist wie der Weg zwischen ihnen; sonst ist er (d1 + d2 − D) / 2 vom Weg zwischen den Treppen entfernt – das ist die
 * Länge seines Stichs. Liefert den längsten Stich (mm) und die Lauflinie zwischen den Vorraumtüren (mm); null ohne Treppenpaar.
 */
export function pairStub(f: HochhausFlurContext): { stub: number; between: number } | null {
  if (!f.stairPair) return null;
  const cells = f.stairPair.map((p) => cellOf(f.grid, p));
  if (cells.some((c) => c === null)) return null;
  const ds = (cells as number[]).map((c) => bfs(f.grid, [c]));
  // Dok. 81 §24: bei mehr als zwei Treppenräumen gilt für jeden Flurpunkt das günstigste Paar (der Punkt liegt zwischen zwei von ihnen)
  const pairs: [number, number, number][] = [];
  for (let i = 0; i < ds.length; i++) for (let j = i + 1; j < ds.length; j++) {
    const D = ds[i]![cells[j] as number] as number;
    if (Number.isFinite(D)) pairs.push([i, j, D]);
  }
  if (!pairs.length) return null;
  let stub = 0;
  for (let k = 0; k < f.grid.walk.length; k++) {
    if (!f.grid.walk[k]) continue;
    let best = Infinity;
    for (const [i, j, D] of pairs) {
      const a = ds[i]![k] as number;
      const b = ds[j]![k] as number;
      if (Number.isFinite(a) && Number.isFinite(b)) best = Math.min(best, (a + b - D) / 2);
    }
    if (Number.isFinite(best)) stub = Math.max(stub, best);
  }
  return { stub, between: Math.min(...pairs.map((p) => p[2])) };
}

const pass = (message_de: string, o: Partial<RuleOutcome> = {}): RuleOutcome => ({ status: 'pass', message_de, ...o });
const fail = (message_de: string, o: Partial<RuleOutcome> = {}): RuleOutcome => ({ status: 'fail', message_de, ...o });

/** Flurabstand von einem Punkt zu den nächsten Zieltüren (mm) */
function flurDist(f: HochhausFlurContext, from: Vec2, targets: readonly Vec2[]): number {
  const src = cellOf(f.grid, from);
  const tgt = targets.map((t) => cellOf(f.grid, t)).filter((x): x is number => x !== null);
  if (src === null || !tgt.length) return Infinity;
  const d = bfs(f.grid, tgt);
  return d[src] as number;
}

export function checkFlurStich(ri: RuleInput, maxM: number): RuleOutcome[] | null {
  const f = hochhausFlur(ri);
  if (!f) return null;
  const tgt = f.stairDoors.map((t) => cellOf(f.grid, t)).filter((x): x is number => x !== null);
  if (!tgt.length) return [fail('Flurtür des Treppen-Vorraums liegt nicht am Flur.')];
  const d = bfs(f.grid, tgt);
  let worst = 0;
  for (let k = 0; k < d.length; k++) if (f.grid.walk[k] && Number.isFinite(d[k] as number)) worst = Math.max(worst, d[k] as number);
  const v = worst / 1000;
  // Ring um den Kern: zwei Fluchtrichtungen zum Vorraum – ANNAHME (Prüfbericht Dok. 80: beide Richtungen führen zum selben Vorraum,
  // vom Büro bzw. Prüfingenieur zu bestätigen); gemessen und als Reserve gemeldet wird der kürzeste Weg vom fernsten Flurpunkt
  // Weg A: der offene Gang ist kein notwendiger Flur; Stichflure dürfen zu ihm führen (Nr. 4.3.3 Satz 2), seine Länge begrenzt die
  // Richtlinie nicht – maßgebend ist der Rettungsweg bis zum Sicherheitstreppenraum (HH-RW-35, mit dem Gang gerechnet)
  // K1-M: der Mittelgang ist notwendiger Flur mit einer Fluchtrichtung zum offenen Gang (Nr. 4.3.3 Satz 2) – gemessen bis zur Tür
  // des Durchgangs am Gang
  if (f.gangEntries.length) {
    const tg = f.gangEntries.map((t) => cellOf(f.grid, t)).filter((x): x is number => x !== null);
    const dg = tg.length ? bfs(f.grid, tg) : null;
    let w = 0;
    if (dg) for (let k = 0; k < dg.length; k++) if (f.grid.walk[k] && Number.isFinite(dg[k] as number)) w = Math.max(w, dg[k] as number);
    const vg = w / 1000;
    return [(dg && vg <= maxM ? pass : fail)(dg ? `Längster Stichflur bis zur Tür des Durchgangs am offenen Gang ${fm(vg)} (höchstens ${fm(maxM)}, Nr. 4.3.3).` : 'Durchgang zum offenen Gang liegt nicht am Flur.', { measured: vg, required: maxM, unit: 'm' })];
  }
  if (f.gang) return [pass(`Offener Gang statt Stichflur (Nr. 4.3.3 Satz 2, Annahme: Länge nicht begrenzt, maßgebend 35 m bis zum Sicherheitstreppenraum); fernster Gangpunkt ${fm(v)} bis zur Treppenraumtür.`, { measured: v, required: maxM, unit: 'm' })];
  // Weg C: Flur zwischen zwei Treppenräumen – zwei Fluchtrichtungen; Stich nur hinter den Treppenräumen (Nr. 4.3.3)
  const pair = pairStub(f);
  if (pair) {
    const vs = pair.stub / 1000;
    return [(vs <= maxM ? pass : fail)(`Flur zwischen zwei Treppenräumen (${fm(pair.between / 1000)} Lauflinie zwischen den Vorraumtüren): zwei Fluchtrichtungen; längster Stich hinter einem Treppenraum ${fm(vs)} (höchstens ${fm(maxM)}, Nr. 4.3.3).`, { measured: vs, required: maxM, unit: 'm' })];
  }
  if (f.ring) return [pass(`Notwendiger Flur als Ring um den Kern: zwei Fluchtrichtungen zum Vorraum (Annahme, mit dem Prüfer zu klären); fernster Flurpunkt ${fm(v)} bis zur Tür des Vorraums.`, { measured: v, required: maxM, unit: 'm' })];
  return [(v <= maxM ? pass : fail)(`Längster Stich${f.gang ? ' am offenen Gang bis zur Tür des Sicherheitstreppenraums' : 'flur bis zur Tür des Vorraums'} ${fm(v)} (höchstens ${fm(maxM)}).`, { measured: v, required: maxM, unit: 'm' })];
}

export function checkRw35(ri: RuleInput, maxM: number): RuleOutcome[] | null {
  const f = hochhausFlur(ri);
  if (!f) return null;
  const out: RuleOutcome[] = [];
  for (const e of [...ri.escape].sort((a, b) => (a.unitId < b.unitId ? -1 : 1))) {
    const u = ri.floor.units.find((x) => x.id === e.unitId);
    const door = u?.doors.find((d) => d.id === u.entranceDoorId) ?? u?.doors.find((d) => d.kind === 'entrance');
    if (!u || !door) continue;
    // Weg in der Wohnung: Messpfad bis zur Wohnungstür (Lauflinie über die Türen)
    let inner = 0;
    for (let k = 0; k + 1 < e.path.length; k++) {
      const a = e.path[k] as Vec2;
      const b = e.path[k + 1] as Vec2;
      inner += Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
      if (b.x === door.center.x && b.y === door.center.y) break;
    }
    const flur = flurDist(f, door.center, f.stairDoors);
    const v = (inner + flur) / 1000;
    out.push((Number.isFinite(v) && v <= maxM ? pass : fail)(
      Number.isFinite(flur) ? `Wohnung ${u.id}: Rettungsweg bis zum ${f.gang ? 'Sicherheitstreppenraum' : 'Vorraum'} ${fm(v)} (Wohnung ${fm(inner / 1000)}, ${f.gang ? 'offener Gang' : 'Flur'} ${fm(flur / 1000)}; höchstens ${fm(maxM)}).` : `Wohnung ${u.id}: Wohnungstür nicht über den ${f.gang ? 'offenen Gang' : 'Flur'} mit dem ${f.gang ? 'Treppenraum' : 'Vorraum'} verbunden.`,
      { elementIds: [u.id], ...(Number.isFinite(v) ? { measured: Math.round(v * 100) / 100 } : {}), required: maxM, unit: 'm', idSuffix: u.id },
    ));
  }
  return out;
}

export function checkFwa50(ri: RuleInput, maxM: number): RuleOutcome[] | null {
  const f = hochhausFlur(ri);
  if (!f) return null;
  let worst = 0;
  let who = '';
  for (const e of ri.escape) {
    const u = ri.floor.units.find((x) => x.id === e.unitId);
    const door = u?.doors.find((d) => d.id === u.entranceDoorId) ?? u?.doors.find((d) => d.kind === 'entrance');
    if (!u || !door) continue;
    let inner = 0;
    for (let k = 0; k + 1 < e.path.length; k++) {
      const a = e.path[k] as Vec2;
      const b = e.path[k + 1] as Vec2;
      inner += Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
      if (b.x === door.center.x && b.y === door.center.y) break;
    }
    const v = inner + flurDist(f, door.center, f.fireDoors);
    if (v > worst) {
      worst = v;
      who = u.id;
    }
  }
  const v = worst / 1000;
  return [(Number.isFinite(v) && v <= maxM ? pass : fail)(`Längste Lauflinie zum ${f.gang ? 'Feuerwehraufzug am offenen Gang' : 'Vorraum des Feuerwehraufzugs'} ${Number.isFinite(v) ? fm(v) : 'nicht verbunden'} (Wohnung ${who}; höchstens ${fm(maxM)}).`, { ...(Number.isFinite(v) ? { measured: Math.round(v * 100) / 100 } : {}), required: maxM, unit: 'm' })];
}

export function checkFlurBreite(ri: RuleInput, minM: number): RuleOutcome[] | null {
  const f = hochhausFlur(ri);
  if (!f) return null;
  const out: RuleOutcome[] = [];
  for (const c of ri.floor.cores.filter((x) => !!x.hochhaus)) {
    const fw = c.flightWidth / 1000;
    out.push((fw >= minM - 1e-9 ? pass : fail)(`Kern ${c.id}: Laufbreite der Treppe ${fm(fw)} (mindestens ${fm(minM)}).`, { measured: fw, required: minM, unit: 'm', idSuffix: `${c.id}:treppe` }));
  }
  f.flurRects.forEach((r, i) => {
    const w = Math.min(r.x1 - r.x0, r.y1 - r.y0) / 1000;
    out.push((w >= minM - 1e-9 ? pass : fail)(`${f.gang ? 'Offener Gang' : 'Flurstück'} ${i + 1}: Breite ${fm(w)} (mindestens ${fm(minM)}).`, { measured: w, required: minM, unit: 'm', idSuffix: `flur:${i}` }));
  });
  return out;
}

export function checkFlurPflicht(ri: RuleInput): RuleOutcome[] | null {
  const f = hochhausFlur(ri);
  if (!f) return null;
  return [...ri.floor.units].sort((a, b) => (a.id < b.id ? -1 : 1)).map((u) => {
    const door = u.doors.find((d) => d.id === u.entranceDoorId) ?? u.doors.find((d) => d.kind === 'entrance');
    const ok = !!door && cellOf(f.grid, door.center) !== null;
    const at = f.gang ? 'offenen Gang' : 'notwendigen Flur';
    return (ok ? pass : fail)(ok ? `Wohnung ${u.id}: Wohnungstür am ${at}.` : `Wohnung ${u.id}: Wohnungstür nicht am ${at}.`, { elementIds: [u.id], idSuffix: u.id });
  });
}

export function checkTuerWohnung(ri: RuleInput, minM: number): RuleOutcome[] | null {
  if (!hochhausFlur(ri)) return null;
  return [...ri.floor.units].sort((a, b) => (a.id < b.id ? -1 : 1)).map((u) => {
    const door = u.doors.find((d) => d.id === u.entranceDoorId) ?? u.doors.find((d) => d.kind === 'entrance');
    const w = (door?.clearWidth ?? 0) / 1000;
    return (w >= minM - 1e-9 ? pass : fail)(`Wohnung ${u.id}: Wohnungstür ${fm(w)} licht (mindestens ${fm(minM)}).`, { elementIds: [u.id], measured: w, required: minM, unit: 'm', idSuffix: u.id });
  });
}

export function checkFlurZiel(ri: RuleInput): RuleOutcome[] | null {
  const f = hochhausFlur(ri);
  if (!f) return null;
  const tgt = f.stairDoors.map((t) => cellOf(f.grid, t)).filter((x): x is number => x !== null);
  const d = tgt.length ? bfs(f.grid, tgt) : null;
  let cut = 0;
  for (let k = 0; k < f.grid.walk.length; k++) if (f.grid.walk[k] && (!d || !Number.isFinite(d[k] as number))) cut++;
  return [cut === 0 ? pass(f.gang ? 'Der offene Gang führt zum Sicherheitstreppenraum.' : 'Jedes Flurstück führt zum Vorraum des Treppenraums.') : fail(`${Math.round((cut * FLUR_CELL_MM * FLUR_CELL_MM) / 1e6)} m² Flur ohne Verbindung zum Vorraum.`)];
}

/** HH-W-STICH-RESERVE / HH-W-RW-RESERVE: nah an der Grenze (eigene Annahme: über 90 % der Grenze) */
export function checkReserve(base: RuleOutcome[] | null, limit: number, warnAt: number, what: string): RuleOutcome[] | null {
  if (!base) return null;
  const vals = base.filter((o) => typeof o.measured === 'number').map((o) => o.measured as number);
  if (!vals.length) return [pass(`${what}: keine Messung (keine Wohnung).`)];
  const v = Math.max(...vals);
  return [(v <= warnAt ? pass : fail)(`${what} höchstens ${fm(v)} – ${v <= warnAt ? 'ausreichend Abstand zur' : 'nah an der'} Grenze ${fm(limit)} (Warnung ab ${fm(warnAt)}).`, { measured: v, required: warnAt, unit: 'm' })];
}

/** HH-W-RAUCHABSCHNITT: zusammenhängender notwendiger Flur länger als 30 m → Rauchschutztür (Soll-Vorschrift) */
export function checkRauchabschnitt(ri: RuleInput, maxM: number): RuleOutcome[] | null {
  const f = hochhausFlur(ri);
  if (!f) return null;
  // Länge = halber Umfang der Flurflächen (Streifen: Länge + Breite), Summe über die Streifen
  const len = f.flurRects.reduce((a, r) => a + Math.max(r.x1 - r.x0, r.y1 - r.y0), 0) / 1000;
  // Weg C: Rauchschutztür im Flur zwischen den Treppenräumen (Zeichnung rauchschutzPrims) – zwei Rauchabschnitte mit je einem Treppenraum
  // Dok. 81 §21: Flurring mit zwei Treppenräumen – zwei Rauchschutztüren; Länge je Abschnitt aus den Rasterzellen (Fläche / Flurbreite)
  const rd = ringSmokeDoors(ri.floor.circulation, ri.floor.cores);
  if (rd.length === 2) {
    const g = f.grid;
    const walk = Uint8Array.from(g.walk);
    for (const d of rd) {
      for (let j = 0; j < g.ny; j++) for (let i = 0; i < g.nx; i++) {
        const cx = g.x0 + (i + 0.5) * FLUR_CELL_MM;
        const cy = g.y0 + (j + 0.5) * FLUR_CELL_MM;
        const along = d.horiz ? cx : cy;
        const across = d.horiz ? cy : cx;
        const [a0, a1] = d.horiz ? [d.rect.y0, d.rect.y1] : [d.rect.x0, d.rect.x1];
        if (Math.abs(along - d.m) <= FLUR_CELL_MM / 2 && across >= a0 && across <= a1) walk[j * g.nx + i] = 0;
      }
    }
    const width = Math.min(...rd.map((d) => (d.horiz ? d.rect.y1 - d.rect.y0 : d.rect.x1 - d.rect.x0)));
    const seen = new Uint8Array(walk.length);
    const secs: number[] = [];
    for (let k = 0; k < walk.length; k++) {
      if (!walk[k] || seen[k]) continue;
      let n = 0;
      const q = [k];
      seen[k] = 1;
      for (let h = 0; h < q.length; h++) {
        const c = q[h]!;
        n++;
        const i = c % g.nx;
        const j = (c - i) / g.nx;
        for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
          const a = i + di;
          const b = j + dj;
          if (a < 0 || b < 0 || a >= g.nx || b >= g.ny) continue;
          const m = b * g.nx + a;
          if (walk[m] && !seen[m]) { seen[m] = 1; q.push(m); }
        }
      }
      secs.push((n * FLUR_CELL_MM * FLUR_CELL_MM) / width / 1000);
    }
    const worst = Math.max(...secs);
    return [(secs.length === 2 && worst <= maxM ? pass : fail)(`Notwendiger Flur als Ring rund ${fm(len)} lang, zwei Rauchschutztüren: ${secs.length} Rauchabschnitte von rund ${secs.map((x) => fm(x)).join(' und ')}, je einer mit einem Treppenraum (Soll höchstens ${fm(maxM)}).`, { measured: Math.round(worst * 100) / 100, required: maxM, unit: 'm' })];
  }
  const sec = smokeSections(ri);
  if (sec) {
    const worst = Math.max(...sec) / 1000;
    return [(worst <= maxM ? pass : fail)(`Notwendiger Flur rund ${fm(len)} lang, Rauchschutztür zwischen den Treppenräumen: Rauchabschnitte ${sec.map((x) => fm(x / 1000)).join(' und ')} (Soll höchstens ${fm(maxM)}).`, { measured: Math.round(worst * 100) / 100, required: maxM, unit: 'm' })];
  }
  if (f.gang) return [pass(`Offener Gang rund ${fm(len)} lang: im Freien, kein Rauchabschnitt nötig.`, { measured: Math.round(len * 100) / 100, required: maxM, unit: 'm' })];
  return [(len <= maxM ? pass : fail)(`Notwendiger Flur rund ${fm(len)} lang${len <= maxM ? '' : ' – Rauchschutztür vorsehen (Rauchabschnitt)'} (Soll höchstens ${fm(maxM)}).`, { measured: Math.round(len * 100) / 100, required: maxM, unit: 'm' })];
}

/** HH-W-KERNANTEIL: Kern und Flur über 20 % der Geschossfläche (eigene Annahme) */
export function checkKernanteil(ri: RuleInput, maxShare: number): RuleOutcome[] | null {
  const f = hochhausFlur(ri);
  if (!f) return null;
  const area = (r: Rect) => ((r.x1 - r.x0) * (r.y1 - r.y0)) / 1e6;
  const hhIds = new Set(ri.floor.cores.filter((c) => !!c.hochhaus).map((c) => c.id));
  const coreA = ri.floor.cores.filter((c) => hhIds.has(c.id)).reduce((a, c) => a + area(c.placement.rect), 0);
  const corrA = ri.floor.circulation.filter((c) => c.kind === 'CORRIDOR').reduce((a, c) => a + area(c.rect), 0);
  const plate = ri.plate.innerLocal;
  let gross = 0;
  const o = plate.outer;
  for (let i = 0; i < o.length; i++) {
    const a = o[i]!;
    const b = o[(i + 1) % o.length]!;
    gross += a.x * b.y - b.x * a.y;
  }
  gross = Math.abs(gross) / 2e6;
  const share = gross > 0 ? (coreA + corrA) / gross : 0;
  return [(share <= maxShare ? pass : fail)(`Kern und Flur ${Math.round(coreA + corrA)} m² = ${Math.round(share * 100)} % der Geschossfläche innen (Warnung über ${Math.round(maxShare * 100)} %).`, { measured: Math.round(share * 1000) / 1000, required: maxShare, unit: 'ratio' })];
}

/** HH-W-WE-JE-KERN: unter 6 Wohnungen je Hochhauskern und Geschoss (eigene Annahme) */
export function checkWeJeKern(ri: RuleInput, min: number): RuleOutcome[] | null {
  if (!hochhausFlur(ri)) return null;
  const n = ri.floor.cores.filter((c) => !!c.hochhaus).length;
  const per = ri.floor.units.length / Math.max(1, n);
  return [(per >= min ? pass : fail)(`${ri.floor.units.length} Wohnungen an ${n} Hochhauskern(en) je Geschoss${per >= min ? '' : ' – der Kern trägt wenige Wohnungen'} (Warnung unter ${min}).`, { measured: Math.round(per * 10) / 10, required: min })];
}

/** HH-FWA-NAEHE: Flurtür des Feuerwehraufzug-Vorraums nah an der des Treppen-Vorraums (Annahme 10 m Lauflinie) */
export function checkFwaNaehe(ri: RuleInput, maxM: number): RuleOutcome[] | null {
  const f = hochhausFlur(ri);
  if (!f) return null;
  // gemeinsamer Vorraum: dieselbe Tür
  let worst = 0;
  for (const fd of f.fireDoors) worst = Math.max(worst, f.stairDoors.some((s) => s.x === fd.x && s.y === fd.y) ? 0 : flurDist(f, fd, f.stairDoors));
  const v = worst / 1000;
  if (f.gang) return [(v <= maxM ? pass : fail)(`Feuerwehraufzug ${fm(v)} Lauflinie von der Tür des Sicherheitstreppenraums am offenen Gang (Annahme höchstens ${fm(maxM)}).`, { measured: v, required: maxM, unit: 'm' })];
  return [(v <= maxM ? pass : fail)(`Vorraum des Feuerwehraufzugs ${fm(v)} Lauflinie von der Tür des Treppen-Vorraums (Annahme höchstens ${fm(maxM)}).`, { measured: v, required: maxM, unit: 'm' })];
}
