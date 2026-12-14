/**
 * Gebäude aus dem Chat (Dok. 68 §5.6, Stufe 2): aus einer geprüften Beschreibung – Grundform, Lage, Geschosse,
 * Geschossstapel – entsteht ein Gebäude der App. Kein Code vom Modell, nur diese Beschreibung; der Server prüft Lage in
 * der Zone, Mindestmaße, Höhe und Überschneidungen und meldet Fehler so, dass das Modell nachbessern kann.
 *
 * Linienformen (Rechteck, L, U, Ring) werden Liniengebäude (Mittellinie + Tiefe) und lassen sich später wie gezeichnete
 * Gebäude mit Typengrundrissen planen; Vielecke, Kreise und freie Umrisse bleiben Baukörper (Polygon).
 */
import { z } from 'zod';

type P = { x: number; y: number };
type Obj = Record<string, any>;

export class CustomBuildingError extends Error {}

const COMPASS8 = ['E', 'NE', 'N', 'NW', 'W', 'SW', 'S', 'SE'] as const;
const SIDES = ['N', 'E', 'S', 'W'] as const;
const pt = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();

export const stackOpSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('staffel'), floors: z.number().int().min(1).max(10), depth: z.number().min(0.3).max(20), sides: z.array(z.enum(SIDES)).max(4).optional(), keepCoreSide: z.boolean().optional() }).strict(),
  z.object({ type: z.literal('ruecksprung'), fromFloor: z.number().int().min(1).max(100), depth: z.number().min(0.3).max(20), sides: z.array(z.enum(SIDES)).max(4).optional() }).strict(),
  z.object({ type: z.literal('auskragung'), fromFloor: z.number().int().min(1).max(100), depth: z.number().min(0.3).max(10), sides: z.array(z.enum(SIDES)).max(4).optional() }).strict(),
  z.object({ type: z.literal('drehung'), degPerFloor: z.number().min(-45).max(45), fromFloor: z.number().int().min(0).max(100).optional() }).strict(),
  z.object({ type: z.literal('polygon'), fromFloor: z.number().int().min(0).max(100), toFloor: z.number().int().min(0).max(100).optional(), polygon: z.array(pt).min(3).max(200), block: z.number().int().min(0).max(500).optional() }).strict(),
]);
export const stackSchema = z.array(stackOpSchema).max(12);

export const shapeSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('rectangle'), length: z.number().min(4).max(300), depth: z.number().min(4).max(60) }).strict(),
  z.object({ type: z.literal('lShape'), length: z.number().min(8).max(300), width: z.number().min(8).max(300), depth: z.number().min(4).max(30) }).strict(),
  z.object({ type: z.literal('uShape'), length: z.number().min(12).max(300), width: z.number().min(8).max(300), depth: z.number().min(4).max(30) }).strict(),
  z.object({ type: z.literal('ring'), length: z.number().min(16).max(300), width: z.number().min(16).max(300), depth: z.number().min(4).max(30) }).strict(),
  z.object({ type: z.literal('regularPolygon'), sides: z.number().int().min(3).max(24), diameter: z.number().min(6).max(150) }).strict(),
  z.object({ type: z.literal('circle'), diameter: z.number().min(6).max(150) }).strict(),
  z.object({ type: z.literal('polygon'), points: z.array(pt).min(3).max(200) }).strict(),
]);

export const customBuildingInput = z
  .object({
    zoneId: z.string().min(1).optional(),
    shape: shapeSchema,
    floors: z.number().int().min(1).max(60),
    floorHeight: z.number().min(2.5).max(6).optional(),
    groundFloorHeight: z.number().min(2.5).max(8).optional(),
    groundFloorUse: z.enum(['commercial', 'apartments']).optional(),
    position: z.object({ east: z.number().min(-1000).max(1000), north: z.number().min(-1000).max(1000) }).strict().optional(),
    towards: z.enum(COMPASS8).optional(),
    margin: z.number().min(0).max(30).optional(),
    rotation: z.number().min(-360).max(360).optional(),
    stack: stackSchema.optional(),
    plasticity: z.enum(['off', 'light', 'strong']).optional(),
    replaceExisting: z.boolean().optional(),
  })
  .strict();
export type CustomBuildingInput = z.infer<typeof customBuildingInput>;

const sideJson = { type: 'array', items: { type: 'string', enum: [...SIDES] }, description: 'Facades by compass direction of their outward normal (N/E/S/W); omit = all around.' } as const;
const ptJson = { type: 'object', properties: { x: { type: 'number' }, y: { type: 'number' } }, required: ['x', 'y'], additionalProperties: false } as const;

/** JSON-Schema der Stapel-Operationen (auch für update_building) */
export const stackJson = {
  type: 'array',
  description:
    'Floor stacking: floors with their own outline (applied in order). Floors count from 0 = ground floor. staffel = the top `floors` floors set back by `depth` (Staffelgeschoss); ruecksprung = from `fromFloor` up set back by `depth`; auskragung = from `fromFloor` up cantilevered by `depth`; drehung = from `fromFloor` (default 1) every floor turns `degPerFloor` further (twisted tower); polygon = floors fromFloor…toFloor get an own outline (metres, building coordinates, centre = 0,0, before the building rotation).',
  items: {
    type: 'object',
    properties: {
      type: { type: 'string', enum: ['staffel', 'ruecksprung', 'auskragung', 'drehung', 'polygon'] },
      floors: { type: 'integer', description: 'staffel: number of top floors, 1–10.' },
      fromFloor: { type: 'integer', description: 'ruecksprung/auskragung/drehung/polygon: first floor (0 = ground floor).' },
      toFloor: { type: 'integer', description: 'polygon: last floor (default: top).' },
      depth: { type: 'number', description: 'staffel/ruecksprung/auskragung: metres.' },
      sides: sideJson,
      keepCoreSide: { type: 'boolean', description: 'staffel: the facade with the stair core stays flush (no set-back there), so the set-back floor gets floor plans. Stair cores at the facade always stay flush anyway; the flag also keeps free-standing cores (point houses) flush. Set true unless the user explicitly wants the set-back on every side.' },
      degPerFloor: { type: 'number', description: 'drehung: degrees per floor, −45…45 (2–6 is a typical twist).' },
      polygon: { type: 'array', items: ptJson, description: 'polygon: outline points in metres.' },
    },
    required: ['type'],
    additionalProperties: false,
  },
} as const;

export const customBuildingJson = {
  type: 'object',
  properties: {
    zoneId: { type: 'string', description: 'Zone (generative zone or site boundary) from get_scenario. Default: the only generative zone, else the site boundary.' },
    shape: {
      type: 'object',
      description:
        'Footprint. rectangle {length, depth}; lShape {length, width, depth} (wings along the south and west side of the bounding box); uShape {length, width, depth} (open to the north); ring {length, width, depth} (closed courtyard block); regularPolygon {sides, diameter}; circle {diameter} (24-gon); polygon {points} (metres, centre = 0,0). Orientation before rotation: length runs east–west, north = up. rectangle/lShape/uShape/ring are line buildings that can get unit plans later; a bar-like free polygon can too, regularPolygon/circle stay massing.',
      properties: {
        type: { type: 'string', enum: ['rectangle', 'lShape', 'uShape', 'ring', 'regularPolygon', 'circle', 'polygon'] },
        length: { type: 'number', description: 'Outer length east–west in m.' },
        width: { type: 'number', description: 'Outer width north–south in m (lShape/uShape/ring).' },
        depth: { type: 'number', description: 'Building depth in m (rectangle: north–south; wings: their depth).' },
        sides: { type: 'integer', description: 'regularPolygon: 3–24.' },
        diameter: { type: 'number', description: 'regularPolygon/circle: outer diameter in m.' },
        points: { type: 'array', items: ptJson, description: 'polygon: outline in m around 0,0.' },
      },
      required: ['type'],
      additionalProperties: false,
    },
    floors: { type: 'integer', description: 'Number of floors above ground, 1–60.' },
    floorHeight: { type: 'number', description: 'Typical floor height in m (default 3).' },
    groundFloorHeight: { type: 'number', description: 'Ground floor height in m (default 4 with commercial use, else the floor height).' },
    groundFloorUse: { type: 'string', enum: ['commercial', 'apartments'], description: 'Ground floor use (default commercial, as in the app).' },
    position: { type: 'object', properties: { east: { type: 'number' }, north: { type: 'number' } }, required: ['east', 'north'], additionalProperties: false, description: 'Centre in metres east/north of the zone centre (default: zone centre). If the building does not fit there, it is shifted by up to 6 m.' },
    towards: { type: 'string', enum: [...COMPASS8], description: 'Move the building from the zone centre (or `position`) towards this compass direction as far as it stays inside the zone with `margin`.' },
    margin: { type: 'number', description: 'Minimum distance to the zone edge in m when moving `towards` (default 3).' },
    rotation: { type: 'number', description: 'Rotation in degrees counter-clockwise. Default: aligned with the zone (its longest edge, the turn closest to north-up). Leave out position and rotation and the tool finds a placement inside the zone itself (it tries the directions of the zone edges and positions across the zone, nearest to the centre first).' },
    stack: stackJson,
    plasticity: { type: 'string', enum: ['off', 'light', 'strong'], description: 'Plastic facade for line shapes, applied when the building gets unit plans (light / strong, default off).' },
    replaceExisting: { type: 'boolean', description: 'Remove unlocked buildings on the zone that the new building would overlap (default false: overlaps are an error).' },
  },
  required: ['shape', 'floors'],
  additionalProperties: false,
} as const;

/* ---------------- geometry ---------------- */

const rot = (p: P, deg: number): P => {
  const a = (deg * Math.PI) / 180;
  return { x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) };
};
const area = (poly: P[]) => Math.abs(poly.reduce((s, p, i) => s + p.x * poly[(i + 1) % poly.length].y - poly[(i + 1) % poly.length].x * p.y, 0)) / 2;
const centroidOf = (poly: P[]): P => poly.reduce((a, p) => ({ x: a.x + p.x / poly.length, y: a.y + p.y / poly.length }), { x: 0, y: 0 });

function pointIn(p: P, poly: P[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i];
    const b = poly[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
function distToEdges(p: P, poly: P[]) {
  let d = Infinity;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    d = Math.min(d, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
  }
  return d;
}
function segX(a: P, b: P, c: P, d: P) {
  const o = (p: P, q: P, r: P) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
}
/** Polygon `inner` liegt ganz in `outer` mit Abstand ≥ margin zu dessen Rand */
export function insideWithMargin(inner: P[], outer: P[], margin: number): boolean {
  if (!inner.every((p) => pointIn(p, outer) && distToEdges(p, outer) >= margin - 1e-6)) return false;
  for (let i = 0; i < inner.length; i++)
    for (let j = 0; j < outer.length; j++) if (segX(inner[i], inner[(i + 1) % inner.length], outer[j], outer[(j + 1) % outer.length])) return false;
  if (outer.some((q) => pointIn(q, inner))) return false;
  // nach innen springende Zonenecken (konkave Zone) können einer Gebäudekante näher kommen als ihre Kanten
  return outer.every((q) => !isReflex(outer, q) || distToEdges(q, inner) >= margin - 1e-6);
}
function isReflex(poly: P[], q: P) {
  const i = poly.indexOf(q);
  const a = poly[(i - 1 + poly.length) % poly.length];
  const c = poly[(i + 1) % poly.length];
  const ccw = poly.reduce((acc, p, k) => acc + p.x * poly[(k + 1) % poly.length].y - poly[(k + 1) % poly.length].x * p.y, 0) > 0 ? 1 : -1;
  return ccw * ((q.x - a.x) * (c.y - q.y) - (q.y - a.y) * (c.x - q.x)) < 0;
}
function polysOverlap(a: P[], b: P[]) {
  if (a.some((p) => pointIn(p, b)) || b.some((p) => pointIn(p, a))) return true;
  for (let i = 0; i < a.length; i++) for (let j = 0; j < b.length; j++) if (segX(a[i], a[(i + 1) % a.length], b[j], b[(j + 1) % b.length])) return true;
  return false;
}

/** Footprint in lokalen Koordinaten (Mitte 0,0, vor der Drehung) */
export function shapeFootprint(s: z.infer<typeof shapeSchema>): Obj {
  const line = (points: P[], width: number) => ({ type: 'polyline', points, width, alignment: 'center' });
  switch (s.type) {
    case 'rectangle':
      return line([{ x: -s.length / 2, y: 0 }, { x: s.length / 2, y: 0 }], s.depth);
    case 'lShape': {
      const A = s.length / 2;
      const B = s.width / 2;
      const h = s.depth / 2;
      if (s.depth * 1.5 > Math.min(s.length, s.width)) throw new CustomBuildingError('lShape: depth must be well below length and width (wings need room).');
      return line([{ x: A, y: -B + h }, { x: -A + h, y: -B + h }, { x: -A + h, y: B }], s.depth);
    }
    case 'uShape': {
      const A = s.length / 2;
      const B = s.width / 2;
      const h = s.depth / 2;
      if (s.depth * 2.5 > s.length || s.depth * 1.5 > s.width) throw new CustomBuildingError('uShape: the courtyard needs room – length > 2.5 × depth, width > 1.5 × depth.');
      return line([{ x: A - h, y: B }, { x: A - h, y: -B + h }, { x: -A + h, y: -B + h }, { x: -A + h, y: B }], s.depth);
    }
    case 'ring': {
      const A = s.length / 2 - s.depth / 2;
      const B = s.width / 2 - s.depth / 2;
      if (s.depth * 2.5 > Math.min(s.length, s.width)) throw new CustomBuildingError('ring: the courtyard needs room – length and width > 2.5 × depth.');
      return line([{ x: -A, y: -B }, { x: A, y: -B }, { x: A, y: B }, { x: -A, y: B }, { x: -A, y: -B }], s.depth);
    }
    case 'regularPolygon':
    case 'circle': {
      const n = s.type === 'circle' ? 24 : s.sides;
      const r = s.diameter / 2;
      // eine Kante unten waagerecht (Südfassade gerade)
      const off = -Math.PI / 2 - Math.PI / n;
      return { type: 'polygon', polygon: Array.from({ length: n }, (_, k) => ({ x: r * Math.cos(off + (2 * Math.PI * k) / n), y: r * Math.sin(off + (2 * Math.PI * k) / n) })) };
    }
    case 'polygon': {
      const c = centroidOf(s.points);
      const poly = s.points.map((p) => ({ x: p.x - c.x, y: p.y - c.y }));
      if (area(poly) < 20) throw new CustomBuildingError('polygon: the outline encloses less than 20 m².');
      for (let i = 0; i < poly.length; i++)
        for (let j = i + 2; j < poly.length; j++) {
          if (i === 0 && j === poly.length - 1) continue;
          if (segX(poly[i], poly[(i + 1) % poly.length], poly[j], poly[(j + 1) % poly.length])) throw new CustomBuildingError('polygon: the outline crosses itself.');
        }
      return { type: 'polygon', polygon: poly };
    }
  }
}

/** Ausrichtung der Zone: Richtung ihrer längsten Kante, auf die Vierteldrehung gebracht, die Norden am nächsten ist (−45…45°) */
export function zoneAlignment(zonePoly: P[]): number {
  let best = 0;
  let ang = 0;
  for (let i = 0; i < zonePoly.length; i++) {
    const a = zonePoly[i];
    const b = zonePoly[(i + 1) % zonePoly.length];
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    if (L > best) {
      best = L;
      ang = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
    }
  }
  return ((((ang + 45) % 90) + 90) % 90) - 45;
}

/** Drehungen zum Ausprobieren: zuerst die gewünschte, dann die Richtungen der langen Zonenkanten (je 4 Lagen) */
export function candidateRotations(zonePoly: P[], first: number): number[] {
  const norm = (a: number) => ((((a + 180) % 360) + 360) % 360) - 180;
  const edges = zonePoly
    .map((a, k) => {
      const b = zonePoly[(k + 1) % zonePoly.length];
      return { len: Math.hypot(b.x - a.x, b.y - a.y), ang: (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI };
    })
    .filter((e) => e.len >= 8)
    .sort((a, b) => b.len - a.len);
  const out: number[] = [];
  for (const base of [first, ...edges.map((e) => e.ang)])
    for (const k of [0, 90, 180, 270]) {
      const r = norm(base + k);
      if (!out.some((o) => Math.abs(norm(o - r)) < 2)) out.push(Math.round(r * 10) / 10);
    }
  return out.slice(0, 16);
}

/**
 * Lage suchen, an der alle Geschossumrisse ganz in der Zone liegen (Live-Test 28.11.2026: auf schrägen Grundstücken scheiterten
 * Gebäude an „verlässt die Zone“, der Assistent probierte dann Drehungen per Skript). `base` = Umrisse bei Lage 0/0, Drehung 0.
 * Bevorzugt die Lage nahe `start` und die erste Drehung; `maxShift` begrenzt die Verschiebung (null = ganze Zone).
 */
export function searchPlacement(base: P[][], zp: P[], start: P, rots: number[], margin: number, maxShift: number | null): { pos: P; rotation: number } | null {
  const place = (pos: P, r: number) => base.map((poly) => poly.map((p) => {
    const q = rot(p, r);
    return { x: q.x + pos.x, y: q.y + pos.y };
  }));
  const xs = zp.map((p) => p.x);
  const ys = zp.map((p) => p.y);
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const step = Math.max(0.75, Math.max(maxX - minX, maxY - minY) / 48);
  const pts: { p: P; d: number }[] = [{ p: start, d: 0 }];
  for (let x = minX + step / 2; x < maxX; x += step)
    for (let y = minY + step / 2; y < maxY; y += step) {
      const d = Math.hypot(x - start.x, y - start.y);
      if (maxShift !== null && d > maxShift) continue;
      if (pointIn({ x, y }, zp)) pts.push({ p: { x, y }, d });
    }
  pts.sort((a, b) => a.d - b.d);
  let best: { pos: P; rotation: number } | null = null;
  let bestScore = Infinity;
  for (const { p, d } of pts) {
    if (d >= bestScore) break;
    rots.forEach((r, k) => {
      const score = d + (k === 0 ? 0 : 3);
      if (score >= bestScore) return;
      if (place(p, r).every((poly) => insideWithMargin(poly, zp, margin))) {
        best = { pos: p, rotation: r };
        bestScore = score;
      }
    });
  }
  return best;
}

const DIR_VEC: Record<(typeof COMPASS8)[number], P> = {
  E: { x: 1, y: 0 },
  NE: { x: Math.SQRT1_2, y: Math.SQRT1_2 },
  N: { x: 0, y: 1 },
  NW: { x: -Math.SQRT1_2, y: Math.SQRT1_2 },
  W: { x: -1, y: 0 },
  SW: { x: -Math.SQRT1_2, y: -Math.SQRT1_2 },
  S: { x: 0, y: -1 },
  SE: { x: Math.SQRT1_2, y: -Math.SQRT1_2 },
};

export interface EngineFns {
  stackParts: (b: Obj) => { parts: { polygon: P[]; floorFrom: number; floorTo: number; z1: number }[]; warnings: string[] } | null;
  footprintOutline: (fp: Obj) => P[];
}

/** Bodenumrisse aller Geschosse in Weltkoordinaten (Lage in der Zone, Überschneidungen) */
function worldOutlines(b: Obj, e: EngineFns): P[][] {
  const tr = b.transformation;
  const w = (p: P) => {
    const q = rot(p, tr.rotation ?? 0);
    return { x: q.x + tr.position.x, y: q.y + tr.position.y };
  };
  const st = e.stackParts(b);
  if (st) return st.parts.map((p) => p.polygon.map(w));
  return [e.footprintOutline(b.footprint).map(w)];
}

const worldPoly = (o: Obj): P[] =>
  ((o.footprint?.polygon ?? []) as P[]).map((p) => {
    const q = rot(p, o.transformation?.rotation ?? 0);
    return { x: q.x + (o.transformation?.position?.x ?? 0), y: q.y + (o.transformation?.position?.y ?? 0) };
  });

/**
 * Neues Gebäude aus der Beschreibung. Wirft CustomBuildingError mit einer Meldung für das Modell (was zu ändern ist).
 * `objects` = Szenario; Ergebnis: Gebäude, zu entfernende Gebäude (replaceExisting) und Hinweise.
 */
/** Hochhausgrenze: Fußboden eines Geschosses mit Aufenthaltsräumen über 22 m (§ 2 Abs. 4 Nr. 1 MBO, Engine HOCHHAUS_ABOVE_M) */
const HIGH_RISE_ABOVE_M = 22;
/** kleinstes Punkthaus mit Hochhauskern (Sicherheitstreppenraum, Vorraum, zwei Aufzüge, Flurring): 24 × 24 m (Engine pointHouse24m) */
const HIGH_RISE_POINT_MIN_M = 24;

/**
 * Nutzer 29.11.2026 („Warum wird ein 18 × 18 m Hochhaus geplant, wenn das Haus gar keinen Hochhauskern trägt?“): ein Turm in Punkthausform,
 * dessen oberster Fußboden über 22 m liegt, braucht mindestens 24 × 24 m – sonst plant die Engine einen gewöhnlichen Treppenkern und der
 * Grundrissgenerator lehnt das Hochhaus ab. Gibt die Fehlermeldung für den Assistenten zurück, sonst null.
 */
export function highRisePointTooSmall(length: number, depth: number, floors: number, groundHeight: number, floorHeight: number): string | null {
  if (floors < 2) return null;
  const top = groundHeight + (floors - 2) * floorHeight;
  const a = Math.min(length, depth);
  const b = Math.max(length, depth);
  if (top <= HIGH_RISE_ABOVE_M + 1e-9 || a >= HIGH_RISE_POINT_MIN_M - 1e-6 || b > 1.8 * a) return null;
  const maxFloors = Math.floor((HIGH_RISE_ABOVE_M - groundHeight) / floorHeight + 1e-9) + 2;
  return `A tower of ${+length.toFixed(1)} × ${+depth.toFixed(1)} m with ${floors} floors is a high-rise (top floor at ${+top.toFixed(1)} m, above 22 m), but a point house carries the high-rise core (safety stair with lobby, two lifts, corridor ring) only from ${HIGH_RISE_POINT_MIN_M} × ${HIGH_RISE_POINT_MIN_M} m – this footprint would get no floor plans. Use at least ${HIGH_RISE_POINT_MIN_M} × ${HIGH_RISE_POINT_MIN_M} m, at most ${maxFloors} floors at this size, or a slab (Laubengang 9.5–12 m or Mittelgang 15–18.5 m deep). If ${HIGH_RISE_POINT_MIN_M} × ${HIGH_RISE_POINT_MIN_M} m does not fit (setbacks, zone), tell the user that instead of shrinking the tower.`;
}

export function buildCustomBuilding(i: CustomBuildingInput, objects: Obj[], e: EngineFns, newId: () => string): { building: Obj; removed: Obj[]; notes: string[]; zone: Obj } {
  const zones = objects.filter((o) => o.type === 'zone' && o.footprint?.polygon?.length >= 3 && o.properties?.isVisible !== false);
  const zone = i.zoneId
    ? zones.find((z) => z.id === i.zoneId)
    : (() => {
        const gen = zones.filter((z) => z.properties?.type === 'generative-zone');
        if (gen.length === 1) return gen[0];
        const site = zones.filter((z) => z.properties?.type === 'site-boundary');
        if (!gen.length && site.length === 1) return site[0];
        return undefined;
      })();
  if (!zone) throw new CustomBuildingError(i.zoneId ? `Zone ${i.zoneId} not found.` : 'Several (or no) zones: give zoneId from get_scenario.');
  const zp = worldPoly(zone);
  const centre = centroidOf(zp);
  const notes: string[] = [];

  const fp = shapeFootprint(i.shape);
  const floorHeight = i.floorHeight ?? 3;
  const groundUse = i.groundFloorUse ?? 'commercial';
  const groundHeight = i.groundFloorHeight ?? (groundUse === 'commercial' ? 4 : floorHeight);
  const floors = Array.from({ length: i.floors }, (_, k) => (k === 0 ? { height: groundHeight, functionId: groundUse } : { height: floorHeight, functionId: 'apartments' }));
  if (i.shape.type === 'rectangle') {
    const tooSmall = highRisePointTooSmall(i.shape.length, i.shape.depth, i.floors, groundHeight, floorHeight);
    if (tooSmall) throw new CustomBuildingError(tooSmall);
  }
  const rotation = i.rotation ?? zoneAlignment(zp);
  const start = i.position ? { x: centre.x + i.position.east, y: centre.y + i.position.north } : centre;
  const building: Obj = {
    id: newId(),
    type: 'building',
    footprint: fp,
    detailing: { type: 'basic', floors, niaToGfaRatio: 0.8 },
    transformation: { position: { ...start }, rotation },
    properties: { isLocked: false, isVisible: true, ...(i.stack?.length ? { stack: i.stack } : {}), ...(i.plasticity && i.plasticity !== 'off' ? { plasticity: i.plasticity } : {}) },
  };

  // Stapel prüfen: Warnungen der Engine, Mindestfläche je Geschoss
  const st = i.stack?.length ? e.stackParts(building) : null;
  if (st) {
    if (st.warnings.length) notes.push(...st.warnings.map((w) => `stack: ${w} (that floor keeps the outline below)`));
    const tiny = st.parts.filter((p) => area(p.polygon) < 20);
    if (tiny.length) throw new CustomBuildingError(`stack: floor ${tiny[0].floorFrom} would have less than 20 m² – reduce the set-back depth.`);
  }

  const margin = i.margin ?? 3;
  const fits = (pos: P) => {
    building.transformation.position = pos;
    return worldOutlines(building, e).every((poly) => insideWithMargin(poly, zp, i.towards ? margin : 0));
  };
  if (i.towards) {
    const v = DIR_VEC[i.towards];
    const reach = Math.max(...zp.map((p) => Math.hypot(p.x - start.x, p.y - start.y)));
    if (!fits(start)) throw new CustomBuildingError(`The building does not fit at the start point with a margin of ${margin} m – make it smaller, reduce the margin or give another position.`);
    let lo = 0;
    let hi = reach;
    for (let k = 0; k < 30; k++) {
      const mid = (lo + hi) / 2;
      if (fits({ x: start.x + v.x * mid, y: start.y + v.y * mid })) lo = mid;
      else hi = mid;
    }
    building.transformation.position = { x: start.x + v.x * lo, y: start.y + v.y * lo };
  } else if (!fits(start)) {
    // selbst eine Lage suchen: gegebene Drehung bleibt, gegebene Lage wird höchstens 6 m verschoben
    building.transformation = { position: { x: 0, y: 0 }, rotation: 0 };
    const base = worldOutlines(building, e);
    const rots = i.rotation !== undefined ? [i.rotation] : candidateRotations(zp, rotation);
    const found = searchPlacement(base, zp, start, rots, 0, i.position ? 6 : null);
    if (found) {
      building.transformation = { position: found.pos, rotation: found.rotation };
      const moved = Math.hypot(found.pos.x - start.x, found.pos.y - start.y);
      const turned = Math.abs(((((found.rotation - rotation) % 360) + 540) % 360) - 180);
      notes.push(
        `Did not fit at the ${i.position ? 'given position' : 'zone centre'}${i.rotation === undefined ? ` with rotation ${Math.round(rotation)}°` : ''}; placed it automatically${turned > 1 ? `, rotated to ${Math.round(found.rotation)}°` : ''}${moved > 0.5 ? `, shifted ${Math.round(moved)} m (now east ${Math.round(found.pos.x - centre.x)} m, north ${Math.round(found.pos.y - centre.y)} m of the site centre)` : ''}. Mention it only if the user asked for an exact position or orientation.`,
      );
    }
  }
  if (!i.towards && !worldOutlines(building, e).every((poly) => insideWithMargin(poly, zp, 0))) {
    building.transformation = { position: { x: 0, y: 0 }, rotation: 0 };
    const base = worldOutlines(building, e);
    // größte Größe, die irgendwo passt (für die Meldung): Umriss schrittweise verkleinern
    let fitScale = 0;
    const rotsAll = candidateRotations(zp, rotation);
    for (const sc of [1, 0.9, 0.8, 0.7, 0.6, 0.5]) {
      if (searchPlacement(base.map((poly) => poly.map((p) => ({ x: p.x * sc, y: p.y * sc }))), zp, centre, rotsAll, 0, null)) {
        fitScale = sc;
        break;
      }
    }
    building.transformation = { position: start, rotation };
    const outs = worldOutlines(building, e).flat();
    const xs = zp.map((p) => p.x - centre.x);
    const ys = zp.map((p) => p.y - centre.y);
    const ext = `zone extent around its centre: east ${Math.round(Math.min(...xs))}…${Math.round(Math.max(...xs))} m, north ${Math.round(Math.min(...ys))}…${Math.round(Math.max(...ys))} m (area ${Math.round(area(zp))} m²)`;
    const bx = outs.map((p) => p.x - centre.x);
    const by = outs.map((p) => p.y - centre.y);
    throw new CustomBuildingError(
      `The building does not fit into the zone at any position or rotation that was tried (building extent at the requested place: east ${Math.round(Math.min(...bx))}…${Math.round(Math.max(...bx))} m, north ${Math.round(Math.min(...by))}…${Math.round(Math.max(...by))} m; ${ext}). ${fitScale === 1 ? 'It fits at full size elsewhere in the zone: leave out position/rotation so the tool places it, or give another position.' : `${fitScale ? `At about ${Math.round(fitScale * 100)} % of the size (each dimension) it fits.` : 'Even at half the size it does not fit – choose another shape.'} Make it smaller${i.position || i.rotation !== undefined ? ', or leave out position/rotation so the tool places it' : ''}.`}`,
    );
  }
  building.transformation.position = { x: Math.round(building.transformation.position.x * 100) / 100, y: Math.round(building.transformation.position.y * 100) / 100 };

  // Überschneidungen mit bestehenden Gebäuden
  const mine = worldOutlines(building, e);
  const removed: Obj[] = [];
  for (const o of objects) {
    if (o.type !== 'building' || o.properties?.isVisible === false) continue;
    const tr = o.transformation ?? { position: { x: 0, y: 0 }, rotation: 0 };
    const theirs = [e.footprintOutline(o.footprint).map((p) => {
      const q = rot(p, tr.rotation ?? 0);
      return { x: q.x + tr.position.x, y: q.y + tr.position.y };
    })];
    if (!mine.some((m) => theirs.some((t) => polysOverlap(m, t)))) continue;
    if (!i.replaceExisting) throw new CustomBuildingError(`The building overlaps the existing building ${o.id}${o.properties?.isLocked ? ' (locked)' : ''}. Move it, or set replaceExisting to remove unlocked buildings in the way.`);
    if (o.properties?.isLocked) throw new CustomBuildingError(`The building overlaps the locked building ${o.id}; locked buildings stay. Move the new building.`);
    removed.push(o);
  }
  if (fp.type === 'polygon')
    notes.push(i.shape.type === 'polygon'
      ? 'Free outline: "generate type floor plans" in the building panel makes it plannable – bar-like outlines (L, U, bent, trapezoid) become a line building, compact ones a point house, branching ones (T, X, Y, bar with head building) are divided into parts of one building complex; jogs up to 3 m are smoothed. Other outlines stay massing.'
      : 'Polygonal or round point building: "generate type floor plans" in the building panel gives it a fan division (3–6 units per floor around a central core, units and living area counted); floor plans for fan divisions are not available yet.');
  else notes.push('Line building: unit plans can be generated later in the building panel ("generate type floor plans"); changed floors of a stack stay massing.');
  return { building, removed, notes, zone };
}
