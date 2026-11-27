// Importierte Zeichnungen (DXF, KML, KMZ) als Szenario-Objekt „cadOverlay“: vereinfachte Linienzüge je Ebene in lokalen
// Metern um die Mitte des Objekts, Umriss (footprint) = Rechteck um die Zeichnung. Verschieben/Drehen wie jedes Objekt,
// Skalieren über die Eckgriffe wie bei hochgeladenen Plänen (gleiche Hilfsfunktionen, Maßstab = Umrissbreite / base).
import type { GenericObject, Point2 } from '../types';
import { lonLatToLocal, pointInPolygon, polygonArea, rotatePoint, rotationToRad } from '../util/geo';
import { uid } from '../util/math';
import type { CadDrawing } from './drawing';
import { utmLike, utmToLonLat, utmZoneOf } from './utm';

/** Ebene im gespeicherten Objekt: Name, Farbe, sichtbar */
export interface CadLayerData {
  n: string;
  c: string;
  v: boolean;
}
/** Linienzug: Ebene, geschlossen, flache Koordinaten in Metern (bei Maßstab 1) */
export interface CadPathData {
  l: number;
  c?: 1;
  p: number[];
}
export interface CadData {
  format: 'dxf' | 'kml' | 'kmz';
  /** Breite des Umrisses bei Maßstab 1 (m) */
  base: number;
  /** Einheit der Datei bekannt ($INSUNITS bzw. KML) */
  unitsKnown: boolean;
  /** Lage aus der Datei: WGS84 (KML) oder UTM (DXF mit großen Ost-/Nordwerten) */
  georef: 'wgs84' | 'utm' | null;
  layers: CadLayerData[];
  paths: CadPathData[];
  /** beim Speichern gekürzt (zu viele Punkte) */
  truncated?: boolean;
}

export type CadOverlayObject = GenericObject & {
  type: 'cadOverlay';
  footprint: { type: 'polygon'; polygon: Point2[] };
  properties: GenericObject['properties'] & { name: string; opacity?: number; cad: CadData };
};

export const isCadOverlay = (o: { type: string }): o is CadOverlayObject => o.type === 'cadOverlay';

/** Obergrenze der gespeicherten Punkte je Zeichnung (Projektgröße, Autosave) */
export const MAX_STORED_POINTS = 60_000;
/** Zeichnungen, die nach der Umrechnung weiter als das vom Projekt entfernt liegen, gelten als nicht verortet */
const MAX_GEO_DISTANCE = 30_000;

const round = (v: number) => Math.round(v * 100) / 100;

/** Douglas-Peucker auf einer flachen Koordinatenliste (Anfang und Ende bleiben) */
export function simplify(p: number[], tol: number): number[] {
  const n = p.length / 2;
  if (n <= 2 || tol <= 0) return p.slice();
  const keep = new Uint8Array(n);
  keep[0] = keep[n - 1] = 1;
  const stack: [number, number][] = [[0, n - 1]];
  const t2 = tol * tol;
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const ax = p[2 * i], ay = p[2 * i + 1];
    const dx = p[2 * j] - ax, dy = p[2 * j + 1] - ay;
    const l2 = dx * dx + dy * dy;
    let best = -1, bd = t2;
    for (let k = i + 1; k < j; k++) {
      const px = p[2 * k] - ax, py = p[2 * k + 1] - ay;
      let d: number;
      if (l2 < 1e-18) d = px * px + py * py;
      else {
        const c = px * dy - py * dx;
        d = (c * c) / l2;
      }
      if (d > bd) {
        bd = d;
        best = k;
      }
    }
    if (best >= 0) {
      keep[best] = 1;
      stack.push([i, best], [best, j]);
    }
  }
  const out: number[] = [];
  for (let k = 0; k < n; k++) if (keep[k]) out.push(p[2 * k], p[2 * k + 1]);
  return out;
}

const pathLength = (p: number[]) => {
  let s = 0;
  for (let k = 2; k < p.length; k += 2) s += Math.hypot(p[k] - p[k - 2], p[k + 1] - p[k - 1]);
  return s;
};

/** Linienzüge auf höchstens `max` Punkte bringen: erst stärker vereinfachen, dann die kürzesten weglassen */
export function reduceForStorage(paths: CadPathData[], max = MAX_STORED_POINTS): { paths: CadPathData[]; truncated: boolean } {
  const count = (ps: CadPathData[]) => ps.reduce((s, q) => s + q.p.length / 2, 0);
  let cur = paths;
  for (const tol of [0.01, 0.05, 0.1, 0.25, 0.5, 1]) {
    cur = paths
      .map((q) => {
        // geschlossene Züge: Anfang als Ende anhängen, damit die Schlusskante mitzählt
        const src = q.c ? [...q.p, q.p[0], q.p[1]] : q.p;
        let s = simplify(src, tol);
        if (q.c) s = s.slice(0, -2);
        return { ...q, p: s.map(round) };
      })
      .filter((q) => q.p.length >= (q.c ? 6 : 4));
    if (count(cur) <= max) return { paths: cur, truncated: false };
  }
  const sorted = [...cur].sort((a, b) => pathLength(b.p) - pathLength(a.p));
  const out: CadPathData[] = [];
  let n = 0;
  for (const q of sorted) {
    if (n + q.p.length / 2 > max) continue;
    out.push(q);
    n += q.p.length / 2;
  }
  return { paths: out, truncated: true };
}

export interface Placement {
  object: CadOverlayObject;
  /** Lage aus der Datei übernommen */
  georef: 'wgs84' | 'utm' | null;
  /** Einheit geraten (DXF ohne $INSUNITS) */
  unitGuessed: boolean;
  /** die Datei war verortet, liegt aber weit weg vom Projekt → in die Bildmitte gelegt */
  farAway: boolean;
}

function bbox(paths: { pts: number[] }[]) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const q of paths)
    for (let k = 0; k < q.pts.length; k += 2) {
      const x = q.pts[k], y = q.pts[k + 1];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  return { minX, minY, maxX, maxY };
}

/**
 * Zeichnung in ein Szenario-Objekt umrechnen. KML: WGS84 → lokale Meter über den Projektbezugspunkt. DXF: Einheit aus
 * $INSUNITS (sonst geraten: sehr große Ausdehnung = mm), große Ost-/Nordwerte = UTM (Zone aus dem Vorsatz oder aus dem
 * Bezugspunkt) → verortet; sonst mittig auf `center` (lokale Meter, z. B. Bildmitte).
 */
export function placeDrawing(d: CadDrawing, ref: [number, number], center: Point2, name: string): Placement {
  if (!d.paths.length) throw new Error('The file contains no supported drawing objects.');
  let georef: Placement['georef'] = null;
  let unitGuessed = false;
  let farAway = false;
  let paths: { layer: number; closed: boolean; pts: number[] }[];
  if (d.crs === 'wgs84') {
    georef = 'wgs84';
    paths = d.paths.map((q) => {
      const pts: number[] = [];
      for (let k = 0; k < q.pts.length; k += 2) {
        const p = lonLatToLocal(q.pts[k], q.pts[k + 1], ref);
        pts.push(p.x, p.y);
      }
      return { ...q, pts };
    });
  } else {
    const raw = bbox(d.paths);
    const cx = (raw.minX + raw.maxX) / 2;
    const cy = (raw.minY + raw.maxY) / 2;
    let f = d.unitToMetre;
    if (f === null) {
      unitGuessed = true;
      // Ohne Einheit: UTM-artige Werte sind Meter; mehr als 3 km Ausdehnung sind bei einem Lageplan eher Millimeter
      f = utmLike(cx, cy) ? 1 : Math.hypot(raw.maxX - raw.minX, raw.maxY - raw.minY) > 3000 ? 0.001 : 1;
    }
    const utm = utmLike(cx * f, cy * f);
    if (utm) {
      const zone = utm.zone ?? utmZoneOf(ref[0]);
      const off = utm.zone ? utm.zone * 1_000_000 : 0;
      const conv = d.paths.map((q) => {
        const pts: number[] = [];
        for (let k = 0; k < q.pts.length; k += 2) {
          const [lon, lat] = utmToLonLat(q.pts[k] * f - off, q.pts[k + 1] * f, zone);
          const p = lonLatToLocal(lon, lat, ref);
          pts.push(p.x, p.y);
        }
        return { ...q, pts };
      });
      const b = bbox(conv);
      if (Math.hypot((b.minX + b.maxX) / 2, (b.minY + b.maxY) / 2) <= MAX_GEO_DISTANCE) {
        georef = 'utm';
        paths = conv;
      } else {
        farAway = true;
        paths = d.paths.map((q) => ({ ...q, pts: q.pts.map((v) => v * f) }));
      }
    } else paths = d.paths.map((q) => ({ ...q, pts: q.pts.map((v) => v * f) }));
  }
  const b = bbox(paths);
  const c = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
  const rel: CadPathData[] = paths.map((q) => {
    const p = new Array<number>(q.pts.length);
    for (let k = 0; k < q.pts.length; k += 2) {
      p[k] = q.pts[k] - c.x;
      p[k + 1] = q.pts[k + 1] - c.y;
    }
    return q.closed ? { l: q.layer, c: 1, p } : { l: q.layer, p };
  });
  const { paths: stored, truncated } = reduceForStorage(rel);
  const hw = Math.max(0.5, (b.maxX - b.minX) / 2);
  const hh = Math.max(0.5, (b.maxY - b.minY) / 2);
  const nw = { x: round(-hw), y: round(hh) };
  const object: CadOverlayObject = {
    id: uid(),
    type: 'cadOverlay',
    footprint: { type: 'polygon', polygon: [nw, { x: round(hw), y: round(hh) }, { x: round(hw), y: round(-hh) }, { x: round(-hw), y: round(-hh) }, { ...nw }] },
    transformation: { position: georef ? { x: round(c.x), y: round(c.y) } : { ...center }, rotation: 0 },
    properties: {
      name,
      isLocked: false,
      isVisible: true,
      opacity: 1,
      cad: {
        format: d.format,
        base: round(hw * 2),
        unitsKnown: d.crs === 'wgs84' || d.unitToMetre !== null,
        georef,
        layers: d.layers.map((l) => ({ n: l.name.slice(0, 120), c: l.color, v: l.visible })),
        paths: stored,
        ...(truncated ? { truncated: true } : {})
      }
    }
  };
  return { object, georef, unitGuessed, farAway };
}

/** aktueller Maßstab (Umrissbreite / Breite beim Import) */
export function cadScale(o: CadOverlayObject): number {
  const [nw, ne] = o.footprint.polygon;
  const w = Math.hypot(ne.x - nw.x, ne.y - nw.y);
  return o.properties.cad.base > 0 ? w / o.properties.cad.base : 1;
}

/** Fangpunkte (Scheitel) als Blattanteile [u, v, …] (u nach rechts, v nach unten) für „Über zwei Strecken einpassen“ */
export function cadSnapUV(o: CadOverlayObject, max = 20_000): number[] {
  const [nw, ne, , sw] = o.footprint.polygon;
  const s = cadScale(o);
  const w = ne.x - nw.x || 1;
  const h = nw.y - sw.y || 1;
  const out: number[] = [];
  for (const q of o.properties.cad.paths) {
    if (o.properties.cad.layers[q.l]?.v === false) continue;
    for (let k = 0; k < q.p.length && out.length < max * 2; k += 2) out.push((q.p[k] * s - nw.x) / w, (nw.y - q.p[k + 1] * s) / h);
  }
  return out;
}

/** Linienzüge im Gelände (lokale Meter: Maßstab, Drehung, Lage), auf Wunsch nur sichtbare Ebenen */
export function cadWorldPaths(o: CadOverlayObject, visibleOnly = true): { layer: number; closed: boolean; pts: Point2[] }[] {
  const s = cadScale(o);
  const rad = rotationToRad(o.transformation.rotation);
  const pos = o.transformation.position;
  const layers = o.properties.cad.layers;
  const out: { layer: number; closed: boolean; pts: Point2[] }[] = [];
  for (const q of o.properties.cad.paths) {
    if (visibleOnly && layers[q.l]?.v === false) continue;
    const pts: Point2[] = [];
    for (let k = 0; k < q.p.length; k += 2) {
      const r = rotatePoint({ x: q.p[k] * s, y: q.p[k + 1] * s }, rad);
      pts.push({ x: r.x + pos.x, y: r.y + pos.y });
    }
    out.push({ layer: q.l, closed: !!q.c, pts });
  }
  return out;
}

/** kleinster geschlossener Linienzug einer sichtbaren Ebene, der den Punkt `p` (lokale Meter) enthält */
export function closedPathAt(o: CadOverlayObject, p: Point2): Point2[] | null {
  let best: Point2[] | null = null;
  let bestArea = Infinity;
  for (const q of cadWorldPaths(o)) {
    if (!q.closed || q.pts.length < 3 || !pointInPolygon(p, q.pts)) continue;
    const a = Math.abs(polygonArea(q.pts));
    if (a > 1 && a < bestArea) {
      bestArea = a;
      best = q.pts;
    }
  }
  return best;
}

/** Linien für das Einpassen am Bestand (unverdreht, im aktuellen Maßstab, um die Objektmitte), höchstens `max` Punkte */
export function cadFitLines(o: CadOverlayObject, s = cadScale(o), max = 20_000): [number, number][][] {
  const layers = o.properties.cad.layers;
  const lines = o.properties.cad.paths
    .filter((q) => layers[q.l]?.v !== false && q.p.length >= 4)
    .map((q) => {
      const l: [number, number][] = [];
      for (let k = 0; k < q.p.length; k += 2) l.push([q.p[k] * s, q.p[k + 1] * s]);
      if (q.c) l.push([l[0][0], l[0][1]]);
      return { l, closed: !!q.c };
    })
    // geschlossene Figuren (Gebäude, Flurstücke) zuerst, dann die punktreichen
    .sort((a, b) => Number(b.closed) - Number(a.closed) || b.l.length - a.l.length);
  const out: [number, number][][] = [];
  let n = 0;
  for (const { l } of lines) {
    if (n + l.length > max) continue;
    out.push(l);
    n += l.length;
  }
  return out;
}

/**
 * Lage nach einer Ähnlichkeitsabbildung (a, b, tx, ty) der Objektkoordinaten ins Gelände; `planScale` = Maßstab, mit dem
 * die Linien an die Suche gingen (cadFitLines)
 */
export function cadFromSim(o: CadOverlayObject, sim: { a: number; b: number; tx: number; ty: number }, planScale = cadScale(o)): Pick<CadOverlayObject, 'footprint' | 'transformation'> {
  const f = (Math.hypot(sim.a, sim.b) * planScale) / (cadScale(o) || 1);
  const rot = (Math.atan2(sim.b, sim.a) * 180) / Math.PI;
  return {
    footprint: { type: 'polygon', polygon: o.footprint.polygon.map((p) => ({ x: p.x * f, y: p.y * f })) },
    transformation: { position: { x: sim.tx, y: sim.ty }, rotation: Math.round(rot * 1000) / 1000 }
  };
}
