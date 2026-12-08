// Schulweg-Sicherheit (Eignungsprofil Stufe 3, Dok. 60 §4.4): Querungen von Hauptstraßen auf dem berechneten Fußweg vom
// Grundstücksrand zur nächsten Grundschule (Standort-Plan, eigene Wegeberechnung) und ob dort eine Querungshilfe liegt (Ampel,
// Zebrastreifen bzw. markierter Überweg, Mittelinsel – Knoten aus der Plan-Datei, planCrossingsAround).
//
// Verfahren (alles in lokalen Metern des Standort-Plans):
// 1. Hauptstraßen = Straßen der Klassen primary (inkl. trunk), secondary, tertiary, ohne Brücken und Tunnel (dort quert man nicht
//    ebenerdig). Die OSM-Wegstücke werden zu durchgehenden Zügen verbunden: an jedem Knoten werden die Arme paarweise mit der
//    geradesten Fortsetzung (Knick unter 45°) zusammengehängt – so endet eine Straße nicht an jeder Teilung des OSM-Wegs.
// 2. Der Weg wird alle 1 m abgetastet. Je Straßenzug zählt die Seite (links/rechts) der Abtastpunkte, die höchstens 30 m vom Zug
//    entfernt sind und deren Lotfußpunkt nicht auf einem Zugende liegt; Punkte näher als 1,5 m (auf der Straße – Gehweg nicht
//    eigens erfasst) zählen nicht. Wechselt die Seite, ohne dass der Weg dazwischen den 30-m-Streifen verlässt, ist das eine
//    Querung; Ort = Abtastpunkt mit dem kleinsten Abstand dazwischen. Ein Weg, der auf der Straße entlangläuft und auf derselben
//    Seite wieder abzweigt, quert also nicht; zweigt er auf der anderen Seite ab, quert er (irgendwo muss er hinüber).
// 3. Querungen derselben Straße (gleicher Name bzw. beide ohne Namen) näher als 30 m beieinander sind eine (Richtungsfahrbahnen,
//    geteilte OSM-Wege); gesichert nur, wenn jede Teilquerung gesichert ist. Zwei verschiedene Straßen an einer Kreuzung sind zwei
//    Querungen.
// 4. Liegt an der Querungsstelle (≤ 2 m) ein Weg mit Brücke oder Tunnel einer anderen Klasse (Fußgängerbrücke, Unterführung),
//    ist sie höhenfrei und zählt nicht.
// 5. Querungshilfe: Querungsknoten ≤ 20 m oder Ampelknoten (highway=traffic_signals, Kreuzungsampel) ≤ 30 m von der Stelle –
//    eine gesicherte Querung so nah nutzt man, auch wenn der kürzeste Weg knapp daneben über die Straße führt.
//    Gesichert = Ampel, markiert oder Mittelinsel; Querungsknoten ohne Hilfe bzw. kein Knoten = ungesichert.
import type { Point2 } from '../geo.js';
import type { StreetClass } from './mapTypes.js';
import { CROSSING_ISLAND, CROSSING_MARKED, CROSSING_SIGNALS } from './planDb.js';

/** Straßen, deren Querung zählt */
export const MAIN_ROAD_CLASSES: readonly StreetClass[] = ['primary', 'secondary', 'tertiary'];
/** Abtastschritt entlang des Wegs (m) */
const STEP_M = 1;
/** Breite des Streifens um eine Hauptstraße, in dem die Seite verfolgt wird (m) */
const BAND_M = 30;
/** näher als das liegt der Punkt auf der Straße (m) */
const ON_ROAD_M = 1.5;
/** Querungen näher als das sind eine (m) */
const MERGE_M = 30;
/** Abstand Querungsknoten bzw. Ampelknoten zur Querungsstelle (m) */
const CROSSING_NODE_M = 20;
const SIGNAL_NODE_M = 30;

export interface SchoolRouteStreet {
  pts: Point2[];
  cls: StreetClass;
  name?: string;
  bridge?: boolean;
  tunnel?: boolean;
}

/** Querungsknoten in lokalen Metern mit Bits (planDb.crossingFlags) */
export interface CrossingNode {
  p: Point2;
  flags: number;
}

export type CrossingAid = 'signals' | 'marked' | 'island' | 'none';

export interface RouteCrossing {
  at: Point2;
  /** Name der gequerten Straße (falls bekannt) */
  street?: string;
  cls: StreetClass;
  aid: CrossingAid;
}

export interface SchoolRouteCrossings {
  crossings: RouteCrossing[];
  secured: number;
  unsecured: number;
}

const sub = (a: Point2, b: Point2): Point2 => ({ x: a.x - b.x, y: a.y - b.y });
const cross = (a: Point2, b: Point2) => a.x * b.y - a.y * b.x;
const dist = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);

/** Weg in gleichmäßige Abtastpunkte (inklusive Anfang und Ende) */
export function resample(pts: readonly Point2[], step = STEP_M): Point2[] {
  if (pts.length < 2) return [...pts];
  const out: Point2[] = [pts[0]!];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    const l = dist(a, b);
    let d = step - carry;
    while (d <= l) {
      out.push({ x: a.x + ((b.x - a.x) * d) / l, y: a.y + ((b.y - a.y) * d) / l });
      d += step;
    }
    carry = l - (d - step);
  }
  const last = pts[pts.length - 1]!;
  if (dist(out[out.length - 1]!, last) > 1e-6) out.push(last);
  return out;
}

interface Chain {
  pts: Point2[];
  cls: StreetClass;
  name?: string;
}

/** Hauptstraßen-Stücke zu Zügen verbinden (geradeste Fortsetzung je Knoten, Knick unter 45°) */
export function mainRoadChains(streets: readonly SchoolRouteStreet[]): Chain[] {
  const pieces = streets.filter((s) => MAIN_ROAD_CLASSES.includes(s.cls) && !s.bridge && !s.tunnel && s.pts.length >= 2);
  const key = (p: Point2) => `${Math.round(p.x * 10)},${Math.round(p.y * 10)}`;
  // Arm = (Stück, Ende 0 Anfang / 1 Ende)
  const arms = new Map<string, { piece: number; end: 0 | 1 }[]>();
  pieces.forEach((s, i) => {
    for (const end of [0, 1] as const) {
      const k = key(end === 0 ? s.pts[0]! : s.pts[s.pts.length - 1]!);
      (arms.get(k) ?? arms.set(k, []).get(k)!).push({ piece: i, end });
    }
  });
  /** Richtung vom Knoten in das Stück (über die ersten ~5 m) */
  const dirOf = (piece: number, end: 0 | 1): Point2 => {
    const p = end === 0 ? pieces[piece]!.pts : [...pieces[piece]!.pts].reverse();
    const o = p[0]!;
    let q = p[1]!;
    for (const x of p.slice(1)) {
      q = x;
      if (dist(o, x) >= 5) break;
    }
    const l = dist(o, q) || 1;
    return { x: (q.x - o.x) / l, y: (q.y - o.y) / l };
  };
  // link[piece][end] = verbundener Arm
  const link: ({ piece: number; end: 0 | 1 } | null)[][] = pieces.map(() => [null, null]);
  for (const list of arms.values()) {
    if (list.length < 2) continue;
    const pairs: { a: number; b: number; s: number }[] = [];
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (list[i]!.piece === list[j]!.piece) continue;
        const da = dirOf(list[i]!.piece, list[i]!.end);
        const db = dirOf(list[j]!.piece, list[j]!.end);
        pairs.push({ a: i, b: j, s: -(da.x * db.x + da.y * db.y) });
      }
    }
    pairs.sort((x, y) => y.s - x.s);
    const used = new Set<number>();
    for (const pr of pairs) {
      if (pr.s < Math.cos(Math.PI / 4) || used.has(pr.a) || used.has(pr.b)) continue;
      used.add(pr.a);
      used.add(pr.b);
      const A = list[pr.a]!;
      const B = list[pr.b]!;
      link[A.piece]![A.end] = B;
      link[B.piece]![B.end] = A;
    }
  }
  const seen = new Set<number>();
  const chains: Chain[] = [];
  for (let i = 0; i < pieces.length; i++) {
    if (seen.has(i)) continue;
    // zum Anfang des Zugs laufen (Ringe: abbrechen, wenn wieder bei i)
    let start = i;
    let startEnd: 0 | 1 = 0;
    for (let guard = 0; guard < pieces.length; guard++) {
      const prev: { piece: number; end: 0 | 1 } | null = link[start]![startEnd] ?? null;
      if (!prev || prev.piece === i) break;
      start = prev.piece;
      startEnd = prev.end === 0 ? 1 : 0;
    }
    // vom Anfang aus vorwärts sammeln
    const pts: Point2[] = [];
    let cur = start;
    let entry: 0 | 1 = startEnd;
    const first = pieces[start]!;
    for (let guard = 0; guard <= pieces.length && !seen.has(cur); guard++) {
      seen.add(cur);
      const p = entry === 0 ? pieces[cur]!.pts : [...pieces[cur]!.pts].reverse();
      pts.push(...(pts.length ? p.slice(1) : p));
      const exit: 0 | 1 = entry === 0 ? 1 : 0;
      const nxt = link[cur]![exit];
      if (!nxt) break;
      cur = nxt.piece;
      entry = nxt.end;
    }
    chains.push({ pts, cls: first.cls, ...(first.name ? { name: first.name } : {}) });
  }
  return chains;
}

/** Abstand, Seite (+1 links / −1 rechts) und ob der Lotfußpunkt auf einem Zugende liegt */
function sideOf(p: Point2, line: readonly Point2[]): { d: number; side: number; atEnd: boolean } {
  let best = { d: Infinity, side: 0, atEnd: true };
  for (let i = 0; i + 1 < line.length; i++) {
    const a = line[i]!;
    const b = line[i + 1]!;
    const ab = sub(b, a);
    const l2 = ab.x * ab.x + ab.y * ab.y;
    if (l2 < 1e-9) continue;
    const t = ((p.x - a.x) * ab.x + (p.y - a.y) * ab.y) / l2;
    const tc = Math.max(0, Math.min(1, t));
    const q = { x: a.x + ab.x * tc, y: a.y + ab.y * tc };
    const d = dist(p, q);
    if (d < best.d) {
      const atEnd = (i === 0 && t < 0) || (i === line.length - 2 && t > 1);
      best = { d, side: Math.sign(cross(ab, sub(p, a))), atEnd };
    }
  }
  return best;
}

function aidAt(at: Point2, nodes: readonly CrossingNode[]): CrossingAid {
  let flags = 0;
  for (const n of nodes) {
    const d = dist(n.p, at);
    if (d <= CROSSING_NODE_M) flags |= n.flags;
    else if (d <= SIGNAL_NODE_M && n.flags & CROSSING_SIGNALS) flags |= CROSSING_SIGNALS;
  }
  if (flags & CROSSING_SIGNALS) return 'signals';
  if (flags & CROSSING_MARKED) return 'marked';
  if (flags & CROSSING_ISLAND) return 'island';
  return 'none';
}

/** Querungen von Hauptstraßen entlang eines Wegs (lokale Meter) mit Querungshilfe */
export function countRouteCrossings(route: readonly Point2[], streets: readonly SchoolRouteStreet[], nodes: readonly CrossingNode[]): SchoolRouteCrossings {
  const samples = resample(route);
  const chains = mainRoadChains(streets);
  const raw: { at: Point2; k: number; chain: Chain }[] = [];
  for (const ch of chains) {
    // grobe Vorauswahl: Rechteck des Zugs plus Streifen
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of ch.pts) {
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x);
      y1 = Math.max(y1, p.y);
    }
    let lastSide = 0;
    let bestK = -1;
    let bestD = Infinity;
    for (let k = 0; k < samples.length; k++) {
      const p = samples[k]!;
      if (p.x < x0 - BAND_M || p.x > x1 + BAND_M || p.y < y0 - BAND_M || p.y > y1 + BAND_M) {
        lastSide = 0;
        continue;
      }
      const s = sideOf(p, ch.pts);
      if (s.d > BAND_M || s.atEnd) {
        lastSide = 0;
        bestD = Infinity;
        continue;
      }
      if (s.d < bestD) {
        bestD = s.d;
        bestK = k;
      }
      if (s.d <= ON_ROAD_M || s.side === 0) continue;
      if (lastSide !== 0 && s.side !== lastSide) raw.push({ at: samples[bestK]!, k: bestK, chain: ch });
      if (s.side !== lastSide) {
        // neue Seite: Suche nach dem nächsten Punkt beginnt hier
        bestD = s.d;
        bestK = k;
      }
      lastSide = s.side;
    }
  }
  raw.sort((a, b) => a.k - b.k);
  // höhenfreie Querungen (Brücke/Tunnel eines anderen Wegs an der Stelle) entfallen
  const levelled = streets.filter((s) => (s.bridge || s.tunnel) && !MAIN_ROAD_CLASSES.includes(s.cls));
  const graded = raw.filter((c) => !levelled.some((s) => sideOf(c.at, s.pts).d <= 2));
  const merged: { at: Point2; chain: Chain; aids: CrossingAid[] }[] = [];
  for (const c of graded) {
    const aid = aidAt(c.at, nodes);
    // dieselbe Straße (gleicher Name bzw. beide ohne Namen) innerhalb MERGE_M: Richtungsfahrbahnen bzw. Teilstücke einer Querung
    const prev = [...merged].reverse().find((m) => (m.chain.name ?? '') === (c.chain.name ?? '') && dist(m.at, c.at) < MERGE_M);
    if (prev) prev.aids.push(aid);
    else merged.push({ at: c.at, chain: c.chain, aids: [aid] });
  }
  const rank: CrossingAid[] = ['signals', 'marked', 'island', 'none'];
  const crossings: RouteCrossing[] = merged.map((m) => {
    // zusammengelegte Querung (z. B. zwei Richtungsfahrbahnen): gesichert nur, wenn jede Teilquerung gesichert ist
    const aid = m.aids.includes('none') ? 'none' : rank.find((r) => m.aids.includes(r))!;
    return { at: { x: Math.round(m.at.x * 10) / 10, y: Math.round(m.at.y * 10) / 10 }, cls: m.chain.cls, ...(m.chain.name ? { street: m.chain.name } : {}), aid };
  });
  const unsecured = crossings.filter((c) => c.aid === 'none').length;
  return { crossings, secured: crossings.length - unsecured, unsecured };
}
