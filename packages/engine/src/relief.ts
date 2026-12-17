/**
 * Plastische Fassade (Dok. 68 §5.4, Stufe 5): Vorsprünge eines geraden Spänner-Abschnitts aus seiner Typologie.
 *
 * Regel (Nutzer 21.11.2026): Die Wohnungsgrenzen bleiben führend, ausgerückt werden nur
 * - der **Treppenkern** an seiner Fassade (schmales senkrechtes Band, genau so breit wie der Kern) und
 * - die **Mittelwohnung** – die Wohnung, die nur an einer Längsseite liegt, dem Kern gegenüber (Dreispänner, Vierspänner).
 * Kern und Mittelwohnung liegen an gegenüberliegenden Fassaden, die Sprünge wechseln also von selbst die Seite.
 * - `light`: Kern ausrücken; liegt kein Kern an der Fassade, die Mittelwohnung;
 * - `strong`: Kern und Mittelwohnung.
 * Keine Rücksprünge mehr. Nie an Giebeln, Ecken, Gelenk-Übergängen, Laubengängen; die Mittelwohnung ändert sich höchstens um 10 %
 * (Mix ±10 %). Vorsprünge bleiben ≤ 1,5 m tief; der Kern bleibt je Fassadenseite ≤ ⅓ der Länge (Vorbau nach § 6 Abs. 6 Nr. 2 MBO),
 * die Mittelwohnung ≤ ½ (breiter wäre sie kein Erker mehr).
 * Messung SD v3 (Dok. 68 §3.5): Versprünge in 82 % der Pläne, Tiefe Median 1,41 m, etwa ein Sprung je 25 m.
 *
 * Geometrie: Lokale Koordinaten u längs c0→c1, v quer (links positiv), halbe Tiefe h. Ein Sprung {side, u0, u1, d} verschiebt
 * alles ab der Innenseite der Außenwand (|v| ≥ h − 0,6 m auf dieser Seite) zwischen u0 und u1 um d nach außen. Räume an der Fassade
 * werden um d tiefer, Fenster, Freisitze und Außenwand wandern mit; Treppe und Aufzug eines ausgerückten Kerns bleiben stehen
 * (`kind: 'core'`), das Treppenhaus wird nur vor der Treppe tiefer.
 */
import { add, dist, dot, mul, norm, sub, type V } from './geometry.js';
import type { LineData, MeshData } from './types.js';

export type Plasticity = 'off' | 'light' | 'strong';

export interface Relief {
  /** +1 = linke Seite der Mittellinie (Richtung c0→c1), −1 = rechte */
  side: 1 | -1;
  u0: number;
  u1: number;
  /** Versatz nach außen (m), negativ = Rücksprung */
  d: number;
  /** was ausrückt: Treppenkern oder Wohnung (fehlt bei älteren Gebäuden = Wohnung) */
  kind?: 'core' | 'unit';
}

/** Band ab Fassade, das mit dem Sprung wandert (Außenwand + Innenputz) */
export const RELIEF_FACADE_BAND = 0.6;
/** Kern: leicht ausrücken (schmales Band) */
export const RELIEF_CORE = 0.5;
/** Mittelwohnung: kleiner Erker, durch die 10-%-Grenze ggf. flacher */
export const RELIEF_MID = 0.9;
/** kürzere Sprünge entfallen (wirken als Fehler, nicht als Plastizität) */
const RELIEF_MIN = 0.3;

export const plasticityOf = (p: unknown): Plasticity => (p === 'light' || p === 'strong' ? p : 'off');

interface Frame {
  c0: V;
  d: V;
  n: V;
  L: number;
}
const frameOf = (c0: V, c1: V): Frame => {
  const d = norm(sub(c1, c0));
  return { c0, d, n: { x: -d.y, y: d.x }, L: dist(c0, c1) };
};
const local = (f: Frame, p: V) => ({ u: dot(sub(p, f.c0), f.d), v: dot(sub(p, f.c0), f.n) });

/**
 * Sprünge eines geraden Abschnitts aus seiner Teilung. `fields` = Wohnungen mit Kacheln, `cores` = Kern-Rechtecke (gebäude-lokal,
 * wie `centerline`). `keepOff` = Abstand zu den Enden (Giebel, Gelenk-Übergang).
 */
export function planRelief(input: {
  centerline: V[];
  width: number;
  fields: { rects: V[][]; nominalAreaM2?: number }[];
  cores?: V[][];
  level: Plasticity;
  /** nicht mehr ausgewertet (früher: Seitenwechsel nach Abschnittsindex) */
  blockIndex?: number;
  keepOff?: { start: number; end: number };
  /** Verbund (Dok. 69): verdeckte Strecken (Seite wie `side`, längs u0…u1) – dort springt keine Wohnung (Fuge an der Fassade) */
  blocked?: { side: 1 | -1; u0: number; u1: number }[];
}): Relief[] {
  const { centerline: cl, width, level } = input;
  if (level === 'off' || cl.length !== 2 || !input.fields.length) return [];
  const f = frameOf(cl[0]!, cl[1]!);
  const h = width / 2;
  const ks = input.keepOff?.start ?? 1.5;
  const ke = input.keepOff?.end ?? 1.5;
  // Verbund (Dok. 69): auf verdeckten Strecken (Fuge an der Fassade) springt nichts
  const free = (side: 1 | -1, u0: number, u1: number) => !(input.blocked ?? []).some((b) => b.side === side && u0 < b.u1 + 1 && u1 > b.u0 - 1);
  const inside = (u0: number, u1: number) => u0 >= ks - 1e-6 && u1 <= f.L - ke + 1e-6;
  // Wohnungen: Spanne je Fassadenseite
  const units = input.fields.map((fd) => {
    const pts = fd.rects.flat().map((p) => local(f, p));
    const area = fd.rects.reduce((s, r) => s + polyArea(r), 0);
    const spans: { side: 1 | -1; u0: number; u1: number }[] = [];
    for (const side of [1, -1] as const) {
      const onSide = pts.filter((p) => p.v * side > h - 1.5);
      if (onSide.length < 2) continue;
      const u0 = Math.min(...onSide.map((p) => p.u));
      const u1 = Math.max(...onSide.map((p) => p.u));
      if (u1 - u0 >= 3.5) spans.push({ side, u0, u1 });
    }
    return { area, spans };
  });
  // Kerne an einer Fassade: Seite, an der das Kern-Rechteck die Außenwand berührt
  const cores = (input.cores ?? []).flatMap((rect) => {
    const pts = rect.map((p) => local(f, p));
    if (pts.length < 3) return [];
    const u0 = Math.min(...pts.map((p) => p.u));
    const u1 = Math.max(...pts.map((p) => p.u));
    const out: { side: 1 | -1; u0: number; u1: number }[] = [];
    for (const side of [1, -1] as const) if (Math.max(...pts.map((p) => p.v * side)) > h - 1.0) out.push({ side, u0, u1 });
    // ein Kern, der die ganze Tiefe einnimmt, hat keine Gegenseite für die Mittelwohnung – er rückt nicht aus
    return out.length === 1 ? out : [];
  });
  const out: Relief[] = [];
  const used = { 1: 0, [-1]: 0 } as Record<1 | -1, number>;
  // je Fassadenseite höchstens ⅓ der Länge (Vorbau nach § 6 Abs. 6 Nr. 2); die Mittelwohnung darf bis zur Hälfte – breiter ist sie
  // kein Erker mehr. Was über ⅓ hinausgeht, zählt bei den Abstandsflächen voll (der Generator lässt solche Gebäude glatt, wenn es
  // dadurch mehr Verstöße gäbe)
  const fits = (side: 1 | -1, u0: number, u1: number, share = 1 / 3) => used[side] + (u1 - u0) <= f.L * share + 1e-6;
  const push = (side: 1 | -1, u0: number, u1: number, d: number, kind: 'core' | 'unit') => {
    used[side] += u1 - u0;
    out.push({ side, u0: r2(u0), u1: r2(u1), d: r2(d), kind });
  };
  // Kern
  for (const c of cores) if (c.u1 - c.u0 >= 2 && inside(c.u0, c.u1) && free(c.side, c.u0, c.u1) && fits(c.side, c.u0, c.u1)) push(c.side, c.u0, c.u1, RELIEF_CORE, 'core');
  const coreOut = out.length > 0;
  // Mittelwohnung: nur an einer Längsseite; dem Kern gegenüber (größte Überdeckung mit dem Kern), ohne Kern die mittigste
  if (level === 'strong' || !coreOut) {
    const singles = units.filter((x) => x.spans.length === 1).map((x) => ({ ...x.spans[0]!, area: x.area }));
    const ok = singles.filter((x) => inside(x.u0, x.u1) && free(x.side, x.u0, x.u1));
    const overlap = (x: (typeof ok)[number]) =>
      Math.max(0, ...cores.filter((c) => c.side === -x.side).map((c) => Math.min(x.u1, c.u1) - Math.max(x.u0, c.u0)));
    const mids = cores.length
      ? ok.filter((x) => overlap(x) > 0.5)
      : ok.length
        ? [ok.reduce((b, x) => (Math.abs((x.u0 + x.u1) / 2 - f.L / 2) < Math.abs((b.u0 + b.u1) / 2 - f.L / 2) ? x : b))]
        : [];
    for (const m of mids) {
      if (!fits(m.side, m.u0, m.u1, 1 / 2)) continue;
      // höchstens 10 % mehr Fläche (Mix ±10 %, Teilungskonzept)
      const w = m.u1 - m.u0;
      const d = Math.min(RELIEF_MID, m.area > 0 ? (0.1 * m.area) / w : RELIEF_MID);
      if (d >= RELIEF_MIN) push(m.side, m.u0, m.u1, d, 'unit');
    }
  }
  return out;
}

/**
 * Vor- und Rücksprünge eines gezeichneten Umrisses, die die Polygon-Zerlegung geglättet hat (decompose.ts `FacadeRun`, Dok. 69
 * §12): Strecke a→b auf der geglätteten Fassade (gleiche Koordinaten wie die Mittellinie), ursprünglicher Versatz `d` nach außen.
 */
export interface FacadeRunLike {
  a: V;
  b: V;
  d: number;
}

/**
 * Sprünge eines geraden Abschnitts aus den geglätteten Fassadensprüngen seines Umrisses: Strecken, die längs (≤ ~8°) an einer
 * Längsfassade des Abschnitts liegen (Abstand halbe Tiefe ± `tol`), werden auf die Abschnittslänge zugeschnitten (ohne `keepOff`
 * an den Enden) und behalten ihren Versatz. Anders als `planRelief` hängt das nicht an der Stufe der Plastizität – es ist die
 * gezeichnete Form – und nicht an Wohnungsgrenzen; die Mix-Grenze ±10 % gilt nicht.
 */
export function reliefFromRuns(input: {
  centerline: V[];
  width: number;
  runs: readonly FacadeRunLike[];
  keepOff?: { start: number; end: number };
  tol?: number;
}): Relief[] {
  const cl = input.centerline;
  if (cl.length !== 2 || !input.runs.length) return [];
  const f = frameOf(cl[0]!, cl[1]!);
  if (f.L < 1e-6) return [];
  const h = input.width / 2;
  const tol = input.tol ?? 1;
  const ks = input.keepOff?.start ?? 0;
  const ke = input.keepOff?.end ?? 0;
  const out: Relief[] = [];
  for (const r of input.runs) {
    if (Math.abs(r.d) < 0.25) continue;
    const a = local(f, r.a);
    const b = local(f, r.b);
    if (Math.sign(a.v) !== Math.sign(b.v) || Math.abs(Math.abs(a.v) - h) > tol || Math.abs(Math.abs(b.v) - h) > tol) continue;
    if (Math.abs(a.v - b.v) > 0.15 * Math.abs(b.u - a.u) + 0.1) continue; // nicht längs
    const u0 = Math.max(ks, Math.min(a.u, b.u));
    const u1 = Math.min(f.L - ke, Math.max(a.u, b.u));
    if (u1 - u0 < 0.75) continue;
    const side: 1 | -1 = a.v > 0 ? 1 : -1;
    // überlappende Strecken derselben Seite: die längere bleibt
    const clash = out.findIndex((o) => o.side === side && u0 < o.u1 && u1 > o.u0);
    if (clash >= 0) {
      if (out[clash]!.u1 - out[clash]!.u0 >= u1 - u0) continue;
      out.splice(clash, 1);
    }
    out.push({ side, u0: r2(u0), u1: r2(u1), d: r2(r.d) });
  }
  return out.sort((x, y) => x.side - y.side || x.u0 - y.u0);
}

/**
 * Sprünge der gezeichneten Form (`own`, reliefFromRuns) mit den geplanten der Plastizität (`planned`, planRelief) zusammenführen:
 * Die gezeichneten haben Vorrang; ein geplanter Sprung, der auf derselben Seite bis auf 1 m an einen gezeichneten heranreicht,
 * entfällt.
 */
export function mergeRelief(own: readonly Relief[], planned: readonly Relief[]): Relief[] {
  if (!own.length) return [...planned];
  const keep = planned.filter((p) => !own.some((o) => o.side === p.side && p.u0 < o.u1 + 1 && p.u1 > o.u0 - 1));
  return [...own, ...keep].sort((x, y) => x.side - y.side || x.u0 - y.u0);
}

const r2 = (x: number) => Math.round(x * 100) / 100;
function polyArea(p: V[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) {
    const a = p[i]!;
    const b = p[(i + 1) % p.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

/** Versatz eines Punkts: liegt er im Fassadenband einer Sprungseite innerhalb (u0, u1), wandert er um d nach außen */
export function reliefShift(f: Frame, h: number, relief: readonly Relief[], p: V, uRef?: number): V {
  const { u, v } = local(f, p);
  const uu = uRef ?? u;
  for (const r of relief) {
    if (uu <= r.u0 + 1e-3 || uu >= r.u1 - 1e-3) continue;
    if (v * r.side < h - RELIEF_FACADE_BAND) continue;
    return add(p, mul(f.n, r.side * r.d));
  }
  return p;
}

/** Umriss eines geraden Abschnitts mit Sprüngen (gegen den Uhrzeigersinn, gebäude-lokal) */
export function reliefOutline(c0: V, c1: V, width: number, relief: readonly Relief[]): V[] {
  const f = frameOf(c0, c1);
  const h = width / 2;
  const P = (u: number, v: number): V => add(f.c0, add(mul(f.d, u), mul(f.n, v)));
  // rechte Seite (v = −h) von u = 0 nach L, dann linke (v = +h) von L nach 0
  const sideRun = (side: 1 | -1): V[] => {
    const rs = relief.filter((r) => r.side === side).sort((a, b) => a.u0 - b.u0);
    const pts: V[] = [];
    for (const r of rs) {
      const vv = side * (h + r.d);
      pts.push(P(r.u0, side * h), P(r.u0, vv), P(r.u1, vv), P(r.u1, side * h));
    }
    return pts;
  };
  const right = sideRun(-1);
  const left = sideRun(1).reverse();
  return [P(0, -h), ...right, P(f.L, -h), P(f.L, h), ...left, P(0, h)];
}

/**
 * Meshes und Linien eines Abschnitts an die Sprünge anpassen. Meshes wandern als Ganzes nach ihrem Schwerpunkt (eine Wohnung liegt
 * ganz auf einer Seite der Sprungstelle), Linienpunkte einzeln. Das Blockvolumen wird aus dem Umriss neu gebaut; Flächen-Kennwerte
 * wachsen um d × Breite je Geschoss.
 */
export function applyRelief(
  meshes: MeshData[],
  lines: LineData[],
  c0: V,
  c1: V,
  width: number,
  relief: readonly Relief[],
  rebuildVolume: (outline: V[], z0: number, z1: number) => { positions: number[]; indices: number[] },
  /**
   * Höhe des Erdgeschosses ohne Sprünge (Nutzer 11.12.2026: „die Auskragungen bei Plastizität sollten erst ab dem 1. OG beginnen“, bei
   * Gewerbe im EG); 0 = alle Geschosse mit Sprüngen
   */
  plainGround = 0,
): { meshDatas: MeshData[]; lineDatas: LineData[] } {
  if (!relief.length) return { meshDatas: meshes, lineDatas: lines };
  const f = frameOf(c0, c1);
  const h = width / 2;
  const dArea = relief.reduce((s, r) => s + r.d * (r.u1 - r.u0), 0);
  const outline = reliefOutline(c0, c1, width, relief);
  const plainOutline = reliefOutline(c0, c1, width, []);
  // Oberkante des EG ohne Sprünge (absolut): Unterkante des Blockvolumens + Geschosshöhe
  let zTop = -Infinity;
  if (plainGround > 0) {
    let zb = Infinity;
    for (const m of meshes) if (m.properties.type === 'block-volume') for (let i = 2; i < (m.mesh?.positions.length ?? 0); i += 3) zb = Math.min(zb, m.mesh!.positions[i]!);
    if (Number.isFinite(zb)) zTop = zb + plainGround;
  }
  const maxZ = (pos: readonly number[]) => { let z = -Infinity; for (let i = 2; i < pos.length; i += 3) z = Math.max(z, pos[i]!); return z; };
  const inGround = (pos: readonly number[] | undefined) => !!pos?.length && maxZ(pos) <= zTop + 0.01;
  const meshDatas = meshes.map((m) => {
    const pos = m.mesh?.positions;
    if (!pos?.length) return m;
    const t = m.properties.type;
    if (t === 'block-volume') {
      let z0 = Infinity;
      let z1 = -Infinity;
      for (let i = 2; i < pos.length; i += 3) {
        z0 = Math.min(z0, pos[i]!);
        z1 = Math.max(z1, pos[i]!);
      }
      const floors = Math.max(1, m.properties.numberOfFloors ?? 1);
      const jogs = relief.reduce((s, r) => s + 2 * Math.abs(r.d), 0);
      // EG ohne Sprünge: zwei Prismen, darüber mit Sprüngen
      const split = zTop > z0 + 0.01 && zTop < z1 - 0.01;
      let mesh = rebuildVolume(outline, z0, z1);
      if (split) {
        const lo = rebuildVolume(plainOutline, z0, zTop);
        const hi = rebuildVolume(outline, zTop, z1);
        const k = lo.positions.length / 3;
        mesh = { positions: [...lo.positions, ...hi.positions], indices: [...lo.indices, ...hi.indices.map((i) => i + k)] };
      }
      const fl = split ? floors - 1 : floors;
      return {
        ...m,
        mesh,
        properties: {
          ...m.properties,
          grossFloorArea: (m.properties.grossFloorArea ?? 0) + dArea * fl,
          grossInternalArea: (m.properties.grossInternalArea ?? 0) + dArea * fl,
          footprintArea: (m.properties.footprintArea ?? 0) + dArea,
          facadeArea: (m.properties.facadeArea ?? 0) + jogs * (split ? z1 - zTop : z1 - z0),
        },
      };
    }
    if (t === 'staircase') return m;
    // Räume und Einheiten des EG ohne Sprünge bleiben stehen
    if (inGround(pos)) return m;
    // Schwerpunkt längs der Fassade entscheidet über die Spanne
    let su = 0;
    let k = 0;
    for (let i = 0; i + 2 < pos.length; i += 3) {
      su += local(f, { x: pos[i]!, y: pos[i + 1]! }).u;
      k++;
    }
    const uc = su / Math.max(1, k);
    const next = [...pos];
    let moved = false;
    for (let i = 0; i + 2 < next.length; i += 3) {
      const q = reliefShift(f, h, relief, { x: next[i]!, y: next[i + 1]! }, uc);
      if (q.x !== next[i] || q.y !== next[i + 1]) moved = true;
      next[i] = q.x;
      next[i + 1] = q.y;
    }
    if (!moved) return m;
    // Wohnungs- und Geschossflächen um d × Breite (die Breite der Wohnung an der Fassade = Spanne des Sprungs)
    const r = relief.find((x) => uc > x.u0 && uc < x.u1);
    const dA = r ? r.d * (r.u1 - r.u0) : 0;
    const props = { ...m.properties };
    if (t === 'apartment' || t === 'commercial' || t === 'room') {
      props.netInternalArea = (props.netInternalArea ?? 0) + dA;
      props.grossInternalArea = (props.grossInternalArea ?? 0) + dA;
    }
    return { ...m, mesh: { ...m.mesh!, positions: next }, properties: props };
  });
  // Geschossweise Flächen (GFA/GIA/NIA je Geschoss) liegen über die ganze Länge: um die Summe aller Sprünge
  for (const m of meshDatas) {
    const t = m.properties.type;
    if (inGround(m.mesh?.positions)) continue;
    if (t === 'GFA') m.properties.grossFloorArea = (m.properties.grossFloorArea ?? 0) + dArea;
    if (t === 'GIA') m.properties.grossInternalArea = (m.properties.grossInternalArea ?? 0) + dArea;
    if (t === 'NIA') m.properties.netInternalArea = (m.properties.netInternalArea ?? 0) + dArea;
  }
  const lineDatas = lines.map((l) => {
    const t = l.properties.type;
    if (t === 'block-outline' || t === 'floor-slab') {
      // Umriss und Deckenkanten: aus dem Umriss mit Sprüngen auf der Höhe der jeweiligen Linie
      return {
        ...l,
        polylines: l.polylines.map((pl) => {
          const z = pl.length >= 3 ? pl[2]! : 0;
          const o = z < zTop - 0.01 ? plainOutline : outline;
          const ring = [...o, o[0]!];
          return ring.flatMap((p) => [p.x, p.y, z]);
        }),
      };
    }
    return {
      ...l,
      polylines: l.polylines.map((pl) => {
        const q = [...pl];
        for (let i = 0; i + 2 < q.length; i += 3) {
          if (q[i + 2]! < zTop - 0.01) continue;
          const s = reliefShift(f, h, relief, { x: q[i]!, y: q[i + 1]! });
          q[i] = s.x;
          q[i + 1] = s.y;
        }
        return q;
      }),
    };
  });
  return { meshDatas, lineDatas };
}

/* ---------------- Grundriss vom Server (DTO) an die Sprünge anpassen ---------------- */

type P2 = { x: number; y: number };
const isPt = (o: unknown): o is P2 => !!o && typeof o === 'object' && typeof (o as P2).x === 'number' && typeof (o as P2).y === 'number' && Object.keys(o as object).every((k) => k === 'x' || k === 'y' || k === 'z');
const CLOSED_KEYS = new Set(['polygon', 'outline', 'stair', 'landing', 'lift']);

/**
 * Plan in Gebäudekoordinaten an die Sprünge eines Abschnitts anpassen (Dok. 68 §5.4): Punktfolgen bekommen an jeder Sprungstelle im
 * Fassadenband zwei Punkte (vor und nach der Stufe), Punkte innerhalb der Spanne wandern um d; Wände werden an der Sprungstelle
 * geteilt und bekommen eine Stufenwand; Raum-, Freisitz- und Wohnungsflächen folgen der Polygonfläche. Das Bauteilmodell des Editors
 * (`model`) bleibt unverändert.
 */
export function reliefDTO<T>(dto: T, c0: V, c1: V, width: number, relief: readonly Relief[]): T {
  if (!relief.length) return dto;
  const f = frameOf(c0, c1);
  const h = width / 2;
  // Treppe, Aufzug und Treppensymbol bleiben beim ausgerückten Kern stehen (nur Wand und Fenster wandern)
  const noCore = relief.some((r) => r.kind === 'core') ? walker(f, h, relief.filter((r) => r.kind !== 'core'), null) : null;
  return walker(f, h, relief, noCore, rigidParts(dto, f, h, relief))(dto, '', false) as T;
}

/**
 * Starre Teile der Zeichnung (Nutzer 17.12.2026: „Flächen und Möbel sollten korrekt mitwandern ohne Verzerrung oder Löcher“):
 * - Möbel wandern als Ganzes (mit ihren Stühlen, gleicher Verweis `e`): liegt ein Punkt im Fassadenband einer Sprungseite und die Mitte
 *   der Gruppe in der Spanne, um d nach außen, sonst gar nicht. Punktweise verschoben wurden sie verzerrt (Küchenzeile gestreckt).
 * - Beim ausgerückten Kern bleiben Schächte (und Kästen mit Kreuz: Aufzug) stehen; die Lücke vor ihnen bis zur neuen Innenflucht
 *   füllt Kernwand (`fills` je Zeichnung), die Treppenhausfläche (Flächen `core`) reicht bis an die neue Außenwand.
 */
interface Rigid {
  furniture: Map<object, P2>;
  keep: Set<object>;
  fills: Map<object, Record<string, unknown>[]>;
}
function rigidParts(dto: unknown, f: Frame, h: number, relief: readonly Relief[]): Rigid {
  const out: Rigid = { furniture: new Map(), keep: new Set(), fills: new Map() };
  const inBand = (v: number, side: number) => v * side >= h - RELIEF_FACADE_BAND;
  const visit = (x: unknown): void => {
    if (Array.isArray(x)) {
      if (x.length && x.every((d) => d && typeof d === 'object' && typeof (d as { s?: unknown }).s === 'string' && Array.isArray((d as { p?: unknown }).p))) drawing(x as Draw[]);
      for (const y of x) visit(y);
    } else if (x && typeof x === 'object') for (const [k, y] of Object.entries(x)) if (k !== 'model' && k !== 'frame') visit(y);
  };
  type Draw = { s: string; k?: string; e?: string; p: P2[] };
  const drawing = (ds: Draw[]): void => {
    // Möbel: Gruppen nach Verweis
    const groups = new Map<string | Draw, Draw[]>();
    for (const d of ds) if (d.s === 'furniture' && d.p.every(isPt)) { const k = d.e ?? d; groups.set(k, [...(groups.get(k) ?? []), d]); }
    for (const g of groups.values()) {
      const pts = g.flatMap((d) => d.p.map((p) => local(f, p)));
      const cu = pts.reduce((s, p) => s + p.u, 0) / pts.length;
      let off: P2 = { x: 0, y: 0 };
      for (const r of relief) {
        if (cu <= r.u0 + 1e-3 || cu >= r.u1 - 1e-3 || !pts.some((p) => inBand(p.v, r.side))) continue;
        off = mul(f.n, r.side * r.d);
        break;
      }
      for (const d of g) out.furniture.set(d, off);
    }
    // Kern: Schächte und Kästen mit Kreuz bleiben stehen
    const cores = relief.filter((r) => r.kind === 'core');
    if (!cores.length) return;
    const diag = ds.filter((d) => (d.s === 'core' || d.s === 'shaft') && d.k === 'line' && d.p.length === 2 && Math.abs(d.p[0]!.x - d.p[1]!.x) > 0.1 && Math.abs(d.p[0]!.y - d.p[1]!.y) > 0.1);
    const fills: Record<string, unknown>[] = [];
    for (const d of ds) {
      if (d.k !== 'poly' || (d.s !== 'shaft' && d.s !== 'core')) continue;
      const ls = d.p.map((p) => local(f, p));
      const near = (q: P2) => d.p.some((p) => Math.hypot(p.x - q.x, p.y - q.y) < 0.02);
      const box = d.s === 'shaft' || diag.some((l) => near(l.p[0]!) && near(l.p[1]!));
      if (!box) continue;
      const u0 = Math.min(...ls.map((p) => p.u)), u1 = Math.max(...ls.map((p) => p.u));
      const cu = (u0 + u1) / 2;
      for (const r of cores) {
        if (cu <= r.u0 + 1e-3 || cu >= r.u1 - 1e-3) continue;
        const vo = Math.max(...ls.map((p) => p.v * r.side));
        if (!inBand(vo, r.side)) continue;
        out.keep.add(d);
        for (const l of diag) if (near(l.p[0]!) && near(l.p[1]!)) out.keep.add(l);
        const P = (u: number, v: number): P2 => add(f.c0, add(mul(f.d, u), mul(f.n, r.side * v)));
        if (r.d > 0) fills.push({ s: 'wallCore', k: 'poly', p: [P(u0, vo), P(u1, vo), P(u1, vo + r.d), P(u0, vo + r.d)] });
        break;
      }
    }
    if (fills.length) out.fills.set(ds, fills);
  };
  visit(dto);
  return out;
}

type Walk = (v: unknown, key: string, parentPoly: boolean) => unknown;
function walker(f: Frame, h: number, relief: readonly Relief[], noCore: Walk | null, rigid?: Rigid): Walk {
  const inBand = (v: number, side: number) => v * side >= h - RELIEF_FACADE_BAND;
  const shift = (p: P2): P2 => {
    const q = reliefShift(f, h, relief, p);
    return q === p ? p : { ...p, x: q.x, y: q.y };
  };
  /** Kreuzungen einer Kante p→q mit Sprungstellen im Fassadenband: [t, Punkt vor der Stufe, Punkt nach der Stufe] */
  const crossings = (p: P2, q: P2): { t: number; pts: P2[] }[] => {
    const a = local(f, p);
    const b = local(f, q);
    const out: { t: number; pts: P2[] }[] = [];
    for (const r of relief) {
      if (!inBand(a.v, r.side) || !inBand(b.v, r.side)) continue;
      for (const uc of [r.u0, r.u1]) {
        if ((a.u - uc) * (b.u - uc) >= 0) continue;
        const t = (uc - a.u) / (b.u - a.u);
        const X = { x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t };
        const Xs = { x: X.x + f.n.x * r.side * r.d, y: X.y + f.n.y * r.side * r.d };
        const entering = (uc === r.u0) === (b.u > a.u); // in die Spanne hinein
        out.push({ t, pts: entering ? [X, Xs] : [Xs, X] });
      }
    }
    return out.sort((x, y) => x.t - y.t);
  };
  const path = (pts: P2[], closed: boolean): P2[] => {
    const n = pts.length;
    const out: P2[] = [];
    // Punkte genau auf einer Sprungstelle: es entscheidet der Schwerpunkt der Punktfolge (Wohnung/Raum des vortretenden Teils wandert,
    // der Nachbar bleibt)
    const cu = pts.reduce((sum, p) => sum + local(f, p).u, 0) / n;
    const shiftP = (p: P2): P2 => {
      const l = local(f, p);
      for (const r of relief) {
        if (Math.abs(l.u - r.u0) > 1e-3 && Math.abs(l.u - r.u1) > 1e-3) continue;
        if (cu > r.u0 + 1e-3 && cu < r.u1 - 1e-3 && inBand(l.v, r.side)) return { ...p, x: p.x + f.n.x * r.side * r.d, y: p.y + f.n.y * r.side * r.d };
      }
      return shift(p);
    };
    for (let i = 0; i < n; i++) {
      const p = pts[i]!;
      out.push(shiftP(p));
      if (i === n - 1 && !closed) break;
      const q = pts[(i + 1) % n]!;
      for (const c of crossings(p, q)) out.push(...c.pts);
    }
    return out;
  };
  const area = (pts: P2[]) => Math.abs(pts.reduce((s, p, i) => s + p.x * pts[(i + 1) % pts.length]!.y - pts[(i + 1) % pts.length]!.x * p.y, 0)) / 2;
  const walk = (v: unknown, key: string, parentPoly: boolean): unknown => {
    if (Array.isArray(v)) {
      if (v.length >= 2 && v.every(isPt)) return path(v as P2[], parentPoly || CLOSED_KEYS.has(key));
      const extra = rigid?.fills.get(v);
      if (extra) return [...v.map((x) => walk(x, key, false)), ...extra];
      // Liste von Wänden: an Sprungstellen teilen, Stufenwand ergänzen
      if (key === 'walls' && v.every((w) => w && typeof w === 'object' && isPt((w as { a?: unknown }).a) && isPt((w as { b?: unknown }).b) && typeof (w as { thicknessM?: unknown }).thicknessM === 'number')) {
        const out: unknown[] = [];
        for (const w of v as ({ a: P2; b: P2 } & Record<string, unknown>)[]) {
          const cs = crossings(w.a, w.b);
          if (!cs.length) {
            out.push({ ...w, a: shift(w.a), b: shift(w.b) });
            continue;
          }
          let start = shift(w.a);
          for (const c of cs) {
            out.push({ ...w, a: start, b: c.pts[0] });
            out.push({ ...w, a: c.pts[0], b: c.pts[1] }); // Stufe
            start = c.pts[1]!;
          }
          out.push({ ...w, a: start, b: shift(w.b) });
        }
        return out;
      }
      return v.map((x) => walk(x, key, false));
    }
    if (isPt(v)) return shift(v);
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (rigid?.keep.has(o)) return o;
      const off = rigid?.furniture.get(o);
      if (off) return off.x === 0 && off.y === 0 ? o : { ...o, p: (o.p as P2[]).map((q) => ({ ...q, x: q.x + off.x, y: q.y + off.y })) };
      const out: Record<string, unknown> = {};
      const poly = o.k === 'poly';
      // Flächen des Kerns (Treppenhaus) reichen bis an die neue Außenwand; Lauflinien, Symbole bleiben stehen
      const sub = noCore && o.s === 'core' && !poly ? noCore : walk;
      for (const [k, x] of Object.entries(o)) {
        out[k] = k === 'model' || k === 'frame' ? x : noCore && (k === 'stair' || k === 'lift') ? noCore(x, k, false) : sub(x, k, k === 'p' && poly);
      }
      // Flächen folgen dem Polygon (Räume, Freisitze, Wohnungen)
      if (Array.isArray(o.polygon) && Array.isArray(out.polygon)) {
        const a0 = area(o.polygon as P2[]);
        const a1 = area(out.polygon as P2[]);
        const k = a0 > 0 ? a1 / a0 : 1;
        if (typeof o.areaM2 === 'number') out.areaM2 = Math.round(o.areaM2 * k * 100) / 100;
        if (typeof o.woflvM2 === 'number') out.woflvM2 = Math.round(o.woflvM2 * k * 100) / 100;
      }
      return out;
    }
    return v;
  };
  // an der Sprungstelle selbst (u = u0/u1) bleibt alles stehen; Fenster/Türen als Punktpaare wandern mit ihrer Wohnung
  return walk;
}
