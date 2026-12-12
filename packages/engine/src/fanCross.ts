/**
 * Kreuzteilung eines Vieleck-Punkthauses (Dok. 69 §15, Nutzer 22.11.2026 „invertiert“): vier Wohnungen, die Trennwände stehen senkrecht
 * auf der Fassade und laufen als Kreuz durch die Kernmitte; jede Wohnung berührt den Kern um eine Kernecke (innen rechtwinklig,
 * L-förmig). Die Winkel des Vielecks liegen an der Fassade als stumpfe Ecken in Wohnräumen, nicht in Trennwandanschlüssen.
 *
 * Referenzen (SD v3, `Hektar/69_sdv3_punkthaus/`): Wohnungstrennwände zu 96 % senkrecht zur Fassade (an Schrägkanten 62 %), 49 % an
 * der Kantenmitte, nur 8 % auf schiefen Polygonecken; die Windmühle (Verlängerung der Kernseite) nur 5 %; Kreuz auf Kantenmitten z. B.
 * Plan 8244.
 *
 * Gesucht werden Kern (Windmühlen-Kern in Kreuz-Betriebsart: Vorraum an allen vier Ecken), Lage des Kerns (8 Symmetrien), Drehung
 * des Kreuzes (an Kantenrichtungen) und Mitte (Pol bzw. Schwerpunkt). Wertung: Kernfläche, Abweichung der Kreuzarme vom rechten
 * Winkel zur getroffenen Kante, Abstand von der Kantenmitte, Treffer auf Ecken, gleichmäßige Flächen.
 */
import { add, centroid, cleanPolygon, clipPolygon, dist, distToPolygonBoundary, ensureCCW, mul, pointInPolygon, polygonArea, sub, type V } from './geometry.js';
import { coreParams, pinwheelCores, transformCore, type PinwheelCoreLayout } from './pinwheelCore.js';
import { FAN_MIN_FACADE, FAN_NET_RATIO, PINWHEEL_MAX_NET, typeForArea, type FanDivision, type FanUnit } from './fan.js';

/** kleinste Wohnfläche eines Arms im Kreuz (m²): kleine Rundbauten und Quadrate um 16 m tragen vier 1-Zimmer-Wohnungen (Studio ab 35 m²) */
const CROSS_MIN_NET = 36;

/** Gewichte der Wertung */
const W_CORE = 0.25; // je m² Kern
const W_PERP = 0.3; // je Grad Abweichung eines Kreuzarms vom rechten Winkel zur getroffenen Kante
const W_MID = 4; // je Anteil Abweichung von der Kantenmitte (0 … 0,5)
const W_VERTEX = 8; // Treffer nahe einer Ecke (< 0,6 m)
const W_SPREAD = 10; // Flächenspreizung
const W_BIG = 0.5; // je m² Wohnfläche eines Arms über BIG_ARM_NET
const BIG_ARM_NET = 100;

const dot = (a: V, b: V) => a.x * b.x + a.y * b.y;
/** Flächenspreizung, ab der der Kern verschoben wird, und die Verschiebungen längs der Kreuzachsen (m) */
const SHIFT_SPREAD = 0.3;
const SHIFTS = [-4.5, -3, -1.5, 0, 1.5, 3, 4.5];
const spreadOf = (d: FanDivision): number => {
  const a = d.units.map((x) => x.grossArea);
  return (Math.max(...a) - Math.min(...a)) / (a.reduce((s0, x) => s0 + x, 0) / a.length);
};

/** erster Treffer des Strahls p + t·d mit dem Rand: Punkt, Kante, Lage auf der Kante (0…1) */
function rayHit(P: V[], p: V, d: V): { q: V; edge: number; t: number } | null {
  let best: { q: V; edge: number; t: number; s: number } | null = null;
  for (let i = 0; i < P.length; i++) {
    const a = P[i]!;
    const b = P[(i + 1) % P.length]!;
    const e = sub(b, a);
    const den = d.x * e.y - d.y * e.x;
    if (Math.abs(den) < 1e-12) continue;
    const w = sub(a, p);
    const s = (w.x * e.y - w.y * e.x) / den;
    const u = (w.x * d.y - w.y * d.x) / den;
    if (s > 1e-9 && u >= -1e-9 && u <= 1 + 1e-9 && (!best || s < best.s)) best = { q: add(p, mul(d, s)), edge: i, t: u, s };
  }
  return best ? { q: best.q, edge: best.edge, t: best.t } : null;
}

export function crossDivision(poly: V[], pole: V, mix: { name: string; percentage: number }[], floorHeights?: number[]): FanDivision | null {
  const P = ensureCCW(poly);
  const cores = pinwheelCores(coreParams(floorHeights ?? []), { mode: 'cross', slack: 10, max: 24 });
  if (!cores.length) return null;
  // Drehungen: Richtungen der Kanten (mod 90°)
  const rots: number[] = [];
  for (let i = 0; i < P.length; i++) {
    const a = P[i]!;
    const b = P[(i + 1) % P.length]!;
    if (dist(a, b) < 1.5) continue;
    const ang = (((Math.atan2(b.y - a.y, b.x - a.x) % (Math.PI / 2)) + Math.PI / 2) % (Math.PI / 2));
    if (!rots.some((r) => Math.abs(r - ang) < 0.01 || Math.abs(Math.abs(r - ang) - Math.PI / 2) < 0.01)) rots.push(ang);
  }
  const centers = [pole, centroid(P)].filter((q, i, arr) => i === 0 || dist(q, arr[0]!) > 0.3);
  let best: { div: FanDivision; score: number; lay: PinwheelCoreLayout; rot: number; c: V } | null = null;
  for (const core0 of cores)
    for (let k = 0; k < 8; k++) {
      const lay = transformCore(core0, k);
      for (const rot of rots)
        for (const c of centers) {
          const r = evaluate(P, c, rot, lay, mix);
          if (r && (!best || r.score < best.score - 1e-9)) best = { ...r, lay, rot, c };
        }
    }
  // ungleiche Arme (12.12.2026, Rest eines Fünfecks hinter dem Riegel: 110 / 60 / 60 / 110 m² – die großen Arme ohne Grundriss): den Kern
  // mit der besten Lage und Drehung längs der Kreuzachsen verschieben, bis die Flächen ausgeglichener sind
  if (best && spreadOf(best.div) > SHIFT_SPREAD) {
    const { lay, rot, c } = best;
    const u = { x: Math.cos(rot), y: Math.sin(rot) };
    const v = { x: -u.y, y: u.x };
    for (const dx of SHIFTS)
      for (const dy of SHIFTS) {
        if (!dx && !dy) continue;
        const r = evaluate(P, add(c, add(mul(u, dx), mul(v, dy))), rot, lay, mix);
        if (r && r.score < best.score - 1e-9) best = { ...r, lay, rot, c };
      }
  }
  return best?.div ?? null;
}

function evaluate(P: V[], c: V, rot: number, lay: PinwheelCoreLayout, mix: { name: string; percentage: number }[]): { div: FanDivision; score: number } | null {
  const u = { x: Math.cos(rot), y: Math.sin(rot) };
  const v = { x: -u.y, y: u.x };
  const hw = lay.w / 2;
  const hd = lay.h / 2;
  const W = (x: number, y: number): V => add(c, add(mul(u, x), mul(v, y)));
  const core = [W(-hw, -hd), W(hw, -hd), W(hw, hd), W(-hw, hd)];
  if (!core.every((q) => pointInPolygon(q, P) && distToPolygonBoundary(q, P) >= 4)) return null;
  // Kreuzarme: ±u, ±v aus der Mitte; senkrecht zur getroffenen Kante, nahe der Kantenmitte
  let score = W_CORE * lay.w * lay.h;
  for (const d of [u, v, mul(u, -1), mul(v, -1)]) {
    const hit = rayHit(P, c, d);
    if (!hit) return null;
    const a = P[hit.edge]!;
    const b = P[(hit.edge + 1) % P.length]!;
    const e = sub(b, a);
    const L = Math.hypot(e.x, e.y);
    const cos = Math.abs(dot(d, e)) / L;
    const dev = (Math.asin(Math.min(1, cos)) * 180) / Math.PI;
    score += W_PERP * dev + W_MID * Math.abs(hit.t - 0.5);
    if (Math.min(hit.t, 1 - hit.t) * L < 0.6) score += W_VERTEX;
  }
  // Wohnungen: Quadrant ∩ Umriss, Kernviertel als Kerbe
  const BIG = 1e3;
  const quads: { sx: number; sy: number }[] = [{ sx: 1, sy: 1 }, { sx: -1, sy: 1 }, { sx: -1, sy: -1 }, { sx: 1, sy: -1 }];
  const units: FanUnit[] = [];
  for (const { sx, sy } of quads) {
    const ex = mul(u, sx);
    const ey = mul(v, sy);
    const box = ensureCCW([c, add(c, mul(ex, BIG)), add(c, add(mul(ex, BIG), mul(ey, BIG))), add(c, mul(ey, BIG))]);
    const piece = cleanPolygon(clipPolygon(P, box));
    if (piece.length < 3) return null;
    // Ecke in der Kernmitte durch die Kerbe ersetzen: (hw, 0) → (hw, hd) → (0, hd) im Rahmen (ex, ey)
    const i0 = piece.findIndex((q) => dist(q, c) < 1e-6);
    if (i0 < 0) return null;
    const A = add(c, mul(ex, hw));
    const K = add(c, add(mul(ex, hw), mul(ey, hd)));
    const B = add(c, mul(ey, hd));
    const prev = piece[(i0 - 1 + piece.length) % piece.length]!;
    // Reihenfolge: kommt der Ring von der ex-Achse (prev auf ex-Achse), dann A, K, B, sonst B, K, A
    const lp = sub(prev, c);
    const onEx = Math.abs(dot(lp, ey)) < 1e-6;
    const notch = onEx ? [A, K, B] : [B, K, A];
    const ring = ensureCCW([...piece.slice(0, i0), ...notch, ...piece.slice(i0 + 1)]);
    const gross = polygonArea(ring);
    const net = gross * FAN_NET_RATIO;
    if (net < CROSS_MIN_NET || net > PINWHEEL_MAX_NET) return null;
    // Fassade: Kanten nicht auf den Achsen (Trennwände) und nicht an der Kerbe (Kern)
    let facade = 0;
    const loc = (q: V) => ({ x: dot(sub(q, c), ex), y: dot(sub(q, c), ey) });
    for (let i = 0; i < ring.length; i++) {
      const p = loc(ring[i]!);
      const q = loc(ring[(i + 1) % ring.length]!);
      const onAxis = (Math.abs(p.x) < 1e-6 && Math.abs(q.x) < 1e-6) || (Math.abs(p.y) < 1e-6 && Math.abs(q.y) < 1e-6);
      const onNotch = (Math.abs(p.x - hw) < 1e-6 && Math.abs(q.x - hw) < 1e-6 && Math.max(p.y, q.y) <= hd + 1e-6) || (Math.abs(p.y - hd) < 1e-6 && Math.abs(q.y - hd) < 1e-6 && Math.max(p.x, q.x) <= hw + 1e-6);
      if (!onAxis && !onNotch) facade += dist(ring[i]!, ring[(i + 1) % ring.length]!);
    }
    if (facade < FAN_MIN_FACADE) return null;
    // Tür: Vorraum-Stück der Kernecke (Kernrahmen unten links = (−hw, −hd)); im Rahmen (ex, ey) auf y = hd bzw. x = hw
    const cornerLocal = { x: sx > 0 ? lay.w : 0, y: sy > 0 ? lay.h : 0 };
    const cands = lay.contacts.filter((d) => d.corner && Math.abs(d.corner.x - cornerLocal.x) < 1e-6 && Math.abs(d.corner.y - cornerLocal.y) < 1e-6);
    if (!cands.length) return null;
    // Tür in der Mitte der halben Kernseite, so weit das Vorraum-Stück es erlaubt (Messung 22.11.2026: Türen an der Trennwand und direkt
    // an der inneren Ecke der L-Wohnung fanden keinen Grundriss, in der Mitte der halben Seite schon)
    const pt = (side: number, t: number): V => (side === 0 ? { x: t - hw, y: -hd } : side === 1 ? { x: hw, y: t - hd } : side === 2 ? { x: t - hw, y: hd } : { x: -hw, y: t - hd });
    const toArm = (q: V) => ({ x: q.x * sx, y: q.y * sy });
    // Türlagen (Messung 22.11.2026: je Wohnung passt mal die eine, mal die andere): (1) längstes Vorraum-Stück, Tür mittig darin;
    // (2) Mitte der halben Kernseite der Wohnung, so weit das Stück es erlaubt. Die Grundrisse probieren beide (Ersatzkette).
    const doorAt = (dd: (typeof cands)[number], m: number, len: number) => {
      const p0 = toArm(pt(dd.side, m - len / 2));
      const p1 = toArm(pt(dd.side, m + len / 2));
      const edge: 'x' | 'y' = Math.abs(p0.y - hd) < 1e-6 ? 'y' : 'x';
      const a = edge === 'y' ? p0.x : p0.y;
      const b = edge === 'y' ? p1.x : p1.y;
      return { edge, t0: Math.round(Math.min(a, b) * 1000) / 1000, t1: Math.round(Math.max(a, b) * 1000) / 1000 };
    };
    const longest = cands.slice().sort((x, y) => y.b - y.a - (x.b - x.a))[0]!;
    const lenL = Math.min(1.8, longest.b - longest.a);
    const doors = [doorAt(longest, (longest.a + longest.b) / 2, lenL)];
    let pick: { dd: (typeof cands)[number]; m: number; len: number; d: number } | null = null;
    for (const dd of cands) {
      const len = Math.min(1.8, dd.b - dd.a);
      // Ziel: Mitte der halben Kernseite der Wohnung (zwischen Kernecke und Seitenmitte, wo die Trennwand ansetzt)
      const target = dd.side === 0 || dd.side === 2 ? (cornerLocal.x + lay.w / 2) / 2 : (cornerLocal.y + lay.h / 2) / 2;
      const m = Math.max(dd.a + len / 2, Math.min(dd.b - len / 2, target));
      const d = Math.abs(m - target);
      if (!pick || d < pick.d) pick = { dd, m, len, d };
    }
    const second = doorAt(pick!.dd, pick!.m, pick!.len);
    if (!(second.edge === doors[0]!.edge && Math.abs(second.t0 - doors[0]!.t0) < 0.3)) doors.push(second);
    const entryEdge = doors[0]!.edge;
    const t0 = doors[0]!.t0;
    const t1 = doors[0]!.t1;
    const unitType = typeForArea(net, mix);
    units.push({
      polygon: ring,
      unitType,
      grossArea: Math.round(gross * 10) / 10,
      netArea: Math.round(net * 10) / 10,
      facade: Math.round(facade * 10) / 10,
      arm: { origin: c, ex, ey, coreLen: hw, coreDepth: hd, corner: true, entryEdge, entry: [t0, t1], entries: doors },
    });
  }
  const areas = units.map((x) => x.grossArea);
  const mean = areas.reduce((s, x) => s + x, 0) / areas.length;
  score += W_SPREAD * ((Math.max(...areas) - Math.min(...areas)) / mean);
  // Arme über BIG_ARM_NET m² Wohnfläche fanden selten einen Grundriss (Messung 12.12.2026: 4 Zi mit der Eck-Platte nie, Fünfeck Ø 30 m
  // mit 110 / 60 / 60 / 110 m² zwei Arme ohne Plan, bei 91 / 79 / 79 / 91 m² plant es)
  for (const x of units) score += W_BIG * Math.max(0, x.netArea - BIG_ARM_NET);
  const L = (q: { x: number; y: number }): V => W(q.x - hw, q.y - hd);
  const coreLayout = {
    kind: lay.kind,
    stair: lay.stair.map(L),
    lift: [{ x: lay.lift.x0, y: lay.lift.y0 }, { x: lay.lift.x1, y: lay.lift.y0 }, { x: lay.lift.x1, y: lay.lift.y1 }, { x: lay.lift.x0, y: lay.lift.y1 }].map(L),
    liftDoor: [L(lay.liftDoor[0]), L(lay.liftDoor[1])] as [V, V],
    treads: lay.treads.map(([p, q]) => [L(p), L(q)] as [V, V]),
  };
  return { div: { core, units, center: c, layout: 'cross', coreLayout }, score };
}
