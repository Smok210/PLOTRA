/**
 * Außenwand als tragende Schale plus Dämm- und Fassadenebene (Dok. 82, Nutzer 24.11.2026: „Eine tragende Außenwand in gleicher
 * Stärke zu den Treppenhauswänden. Ihre Achsen treffen sich. Und dann hat die Außenwand noch eine Dämm- und Fassadenebene, die
 * mit ihrer einen Außenkante die gesamte Außenwand umrandet.“).
 *
 * Der Generator und das Bauteilmodell rechnen mit der ganzen Außenwand (Umriss → Innenfläche = OUTER_WALL_M, Achse in ihrer
 * Mitte; Umriss und Fassadenzuordnung hängen daran). Beim Ausliefern (host/index.ts withSkin, nach Platzieren und Rückdrehen)
 * wird daraus:
 * - in `walls` die tragende Schale (SHELL_M) auf ihrer Achse SHELL_AXIS_M hinter dem Umriss (`shellWalls`),
 * - Trenn-, Kern- und Laubengangwände, die an der Innenfläche der Außenwand enden, laufen bis auf die Achse der Schale – ihre
 *   Achsen treffen sich dort mit der Achse der Schale in einem Knoten,
 * - die Dämm- und Fassadenebene als Band zwischen Umriss und Außenfläche der Schale (`skinRings`, in Metern im Gebäuderahmen).
 */
import type { Polygon, Vec2 } from '@/model';
import { clipDifference, clipIntersection, clipUnion, offsetPolygon } from '@/geom';
import { OUTER_WALL_M, SHELL_M, SKIN_M } from '@/rules/wallLayers';

type P = { x: number; y: number };
const mmOf = (m: number): number => Math.round(m * 1000);
const r4 = (n: number): number => Math.round(n * 10000) / 10000;
/** Toleranz, mit der ein Wandende auf der Innenfläche der Außenwand liegt (m) */
const ON_FACE_M = 0.012;
/** größter Abstand der Enden zweier Außenwände, die eine Ecke bilden (m) */
const CORNER_GAP_M = 0.6;

function insidePoly(p: Vec2, ring: readonly Vec2[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

function distToRing(p: Vec2, ring: readonly Vec2[]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const ex = b.x - a.x, ey = b.y - a.y, l2 = ex * ex + ey * ey;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / l2)) : 0;
    best = Math.min(best, Math.hypot(p.x - a.x - ex * t, p.y - a.y - ey * t));
  }
  return best;
}

/** Schnittpunkt der Geraden a1–a2 und b1–b2 (null: fast parallel) */
function lineX(a1: P, a2: P, b1: P, b2: P): P | null {
  const d1 = { x: a2.x - a1.x, y: a2.y - a1.y }, d2 = { x: b2.x - b1.x, y: b2.y - b1.y };
  const den = d1.x * d2.y - d1.y * d2.x;
  const l = Math.hypot(d1.x, d1.y) * Math.hypot(d2.x, d2.y);
  if (l === 0 || Math.abs(den) / l < 0.05) return null;
  const t = ((b1.x - a1.x) * d2.y - (b1.y - a1.y) * d2.x) / den;
  return { x: a1.x + d1.x * t, y: a1.y + d1.y * t };
}

type DtoWall = { a: P; b: P; thicknessM: number; kind: string };

/** Normale einer Außenwand ins Gebäudeinnere (null: beide Seiten innen, z. B. Loggiawand, oder beide außen) */
function inwardNormal(w: DtoWall, outline: readonly P[]): P | null {
  const l = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
  if (l < 0.05) return null;
  const n = { x: -(w.b.y - w.a.y) / l, y: (w.b.x - w.a.x) / l };
  const m = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
  const probe = w.thicknessM / 2 + 0.06;
  const plus = insidePoly({ x: m.x + n.x * probe, y: m.y + n.y * probe }, outline);
  const minus = insidePoly({ x: m.x - n.x * probe, y: m.y - n.y * probe }, outline);
  if (plus === minus) return null;
  return plus ? n : { x: -n.x, y: -n.y };
}

/**
 * Wände des ausgelieferten Plans mit der Außenwand als tragende Schale (Dok. 82). Der Generator und das Bauteilmodell rechnen mit
 * der ganzen Außenwand (OUTER_WALL_M, Achse in ihrer Mitte); hier wird jede Außenwand an der Fassade (eine Seite außerhalb des
 * Umrisses) zur Schale SHELL_M auf ihrer Achse SHELL_AXIS_M hinter dem Umriss, und Trenn-, Kern- und Laubengangwände, die an ihrer
 * Innenfläche enden, laufen bis auf diese Achse – ihre Achsen treffen sich dort im Knoten. Die Zeichnung bleibt: das Dämmband
 * (`skin`) liegt über den äußeren SKIN_M der gezeichneten Wand.
 */
export function shellWalls<W extends DtoWall>(walls: readonly W[], outline: readonly P[]): W[] {
  if (outline.length < 3) return [...walls];
  const shift = SKIN_M / 2;
  const reach = OUTER_WALL_M - SKIN_M - SHELL_M / 2; // Innenfläche → Achse der Schale
  const faces: { a: P; b: P; nIn: P; t: number }[] = [];
  const out: W[] = walls.map((w) => {
    if (w.kind !== 'outer' || Math.abs(w.thicknessM - OUTER_WALL_M) > 0.005) return w;
    const nIn = inwardNormal(w, outline);
    if (!nIn) return w;
    faces.push({ a: w.a, b: w.b, nIn, t: w.thicknessM });
    const mv = (p: P): P => ({ x: r4(p.x + nIn.x * shift), y: r4(p.y + nIn.y * shift) });
    return { ...w, a: mv(w.a), b: mv(w.b), thicknessM: SHELL_M };
  });
  if (!faces.length) return out;
  // Ecken der Außenwand: Enden, die vorher in einem Punkt lagen, auf den Schnittpunkt der neuen Achsen setzen (Knoten der Schale)
  const moved = out.map((w, i) => ({ w, i, was: walls[i]! })).filter((x) => x.w !== x.was);
  for (let i = 0; i < moved.length; i++) {
    for (let j = i + 1; j < moved.length; j++) {
      const A = moved[i]!, B = moved[j]!;
      for (const ea of ['a', 'b'] as const) {
        for (const eb of ['a', 'b'] as const) {
          // gemeinsame Ecke – auch wenn das Rückdrehen (Stufe 3) die Enden etwas auseinandergezogen hat
          if (Math.hypot(A.was[ea].x - B.was[eb].x, A.was[ea].y - B.was[eb].y) > CORNER_GAP_M) continue;
          const x = lineX(out[A.i]!.a, out[A.i]!.b, out[B.i]!.a, out[B.i]!.b);
          if (!x || Math.hypot(x.x - A.was[ea].x, x.y - A.was[ea].y) > CORNER_GAP_M || Math.hypot(x.x - B.was[eb].x, x.y - B.was[eb].y) > CORNER_GAP_M) continue;
          // das jeweils andere Ende muss weiter weg liegen (sonst wäre es keine Ecke dieser Enden)
          const oa = ea === 'a' ? 'b' : 'a', ob = eb === 'a' ? 'b' : 'a';
          if (Math.hypot(x.x - A.was[oa].x, x.y - A.was[oa].y) < Math.hypot(x.x - A.was[ea].x, x.y - A.was[ea].y)) continue;
          if (Math.hypot(x.x - B.was[ob].x, x.y - B.was[ob].y) < Math.hypot(x.x - B.was[eb].x, x.y - B.was[eb].y)) continue;
          out[A.i] = { ...out[A.i]!, [ea]: { x: r4(x.x), y: r4(x.y) } };
          out[B.i] = { ...out[B.i]!, [eb]: { x: r4(x.x), y: r4(x.y) } };
        }
      }
    }
  }
  return out.map((w) => {
    if (w.kind !== 'party' && w.kind !== 'core' && w.kind !== 'gallery') return w;
    const l = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
    if (l < 0.05) return w;
    const e = { x: (w.b.x - w.a.x) / l, y: (w.b.y - w.a.y) / l };
    let a = w.a, b = w.b;
    for (const f of faces) {
      // nur annähernd rechtwinklig auf die Außenwand
      if (Math.abs(e.x * f.nIn.x + e.y * f.nIn.y) < 0.9) continue;
      const fl = Math.hypot(f.b.x - f.a.x, f.b.y - f.a.y);
      const fd = { x: (f.b.x - f.a.x) / fl, y: (f.b.y - f.a.y) / fl };
      const face = { x: f.a.x + f.nIn.x * (f.t / 2), y: f.a.y + f.nIn.y * (f.t / 2) };
      for (const end of ['a', 'b'] as const) {
        const p = end === 'a' ? a : b;
        const off = (p.x - face.x) * f.nIn.x + (p.y - face.y) * f.nIn.y;
        if (Math.abs(off) > ON_FACE_M) continue;
        const al = (p.x - f.a.x) * fd.x + (p.y - f.a.y) * fd.y;
        if (al < -f.t || al > fl + f.t) continue;
        // das Ende zeigt nach außen auf die Außenwand zu
        const other = end === 'a' ? b : a;
        if ((p.x - other.x) * -f.nIn.x + (p.y - other.y) * -f.nIn.y <= 0) continue;
        // längs der eigenen Richtung bis auf die Achse der Schale (schräg stehende Wände kippen sonst)
        const along = { x: p.x - other.x, y: p.y - other.y };
        const al2 = Math.hypot(along.x, along.y);
        const ud = { x: along.x / al2, y: along.y / al2 };
        const c = -(ud.x * f.nIn.x + ud.y * f.nIn.y);
        const s = (reach + off) / c;
        const q = { x: r4(p.x + ud.x * s), y: r4(p.y + ud.y * s) };
        if (end === 'a') a = q; else b = q;
      }
    }
    return a === w.a && b === w.b ? w : { ...w, a, b };
  });
}

const toMm = (r: readonly P[]): Polygon => ({ outer: r.map((p) => ({ x: Math.round(p.x * 1000), y: Math.round(p.y * 1000) })) });
const fromMm = (pg: Polygon): P[] => pg.outer.map((q) => ({ x: Math.round(q.x) / 1000, y: Math.round(q.y) / 1000 }));

/**
 * Dämm- und Fassadenebene (m, Gebäuderahmen): Band zwischen Umriss und Umriss − SKIN_M, nur entlang der Außenwände
 * (`kind: 'outer'` – nicht an Laubengang, offenen Kernseiten oder Trennwänden zu Nachbarabschnitten), Fenster und Türen in
 * Außenwänden ausgespart. Für jede Variante nach dem Platzieren und Rückdrehen (auch Knotenmodule), aus dem fertigen DTO.
 */
export function skinRings(
  outline: readonly P[],
  walls: readonly { a: P; b: P; thicknessM: number; kind: string }[],
  openings: readonly { a: P; b: P }[],
): P[][] {
  if (outline.length < 3) return [];
  const ring = clipDifference(toMm(outline), offsetPolygon(toMm(outline), -mmOf(SKIN_M), 'miter')[0] ?? { outer: [] });
  if (!ring.length) return [];
  const outers = walls.filter((w) => w.kind === 'outer');
  // je Außenwand ein Streifen von ihrer Achse nach außen, an den Enden um die Wand- plus Dämmstärke verlängert
  const strips: Polygon[] = [];
  for (const w of outers) {
    const l = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
    if (l < 0.05) continue;
    const e = { x: (w.b.x - w.a.x) / l, y: (w.b.y - w.a.y) / l };
    let n = { x: -e.y, y: e.x };
    const m = { x: (w.a.x + w.b.x) / 2, y: (w.a.y + w.b.y) / 2 };
    // nach außen: der Punkt jenseits der Wand liegt außerhalb des Umrisses
    if (insidePoly({ x: m.x + n.x * (w.thicknessM / 2 + 0.3), y: m.y + n.y * (w.thicknessM / 2 + 0.3) }, outline)) n = { x: -n.x, y: -n.y };
    const ext = w.thicknessM / 2 + SKIN_M + 0.02;
    const a = { x: w.a.x - e.x * ext, y: w.a.y - e.y * ext };
    const b = { x: w.b.x + e.x * ext, y: w.b.y + e.y * ext };
    const far = w.thicknessM / 2 + SKIN_M + 0.3;
    strips.push(toMm([a, b, { x: b.x + n.x * far, y: b.y + n.y * far }, { x: a.x + n.x * far, y: a.y + n.y * far }]));
  }
  if (!strips.length) return [];
  // Öffnungen in Außenwänden (Mitte höchstens eine Außenwandstärke vom Umriss): Rechteck über die ganze Wandtiefe
  const holes: Polygon[] = [];
  for (const o of openings) {
    const l = Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y);
    if (l < 0.05) continue;
    const m = { x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 };
    if (distToRing(m, outline) > OUTER_WALL_M + 0.05) continue;
    const n = { x: -(o.b.y - o.a.y) / l, y: (o.b.x - o.a.x) / l };
    const k = OUTER_WALL_M + 0.1;
    holes.push(toMm([
      { x: o.a.x + n.x * k, y: o.a.y + n.y * k }, { x: o.b.x + n.x * k, y: o.b.y + n.y * k },
      { x: o.b.x - n.x * k, y: o.b.y - n.y * k }, { x: o.a.x - n.x * k, y: o.a.y - n.y * k },
    ]));
  }
  // je Streifen einzeln (ohne Löcher darstellbar); an den Ecken überdecken sich die Stücke
  let band = strips.flatMap((st) => ring.flatMap((rg) => clipIntersection(st, rg)));
  for (const h of holes) band = band.flatMap((pg) => clipDifference(pg, h));
  return band.filter((pg) => !pg.holes?.length).map(fromMm).filter((r) => r.length >= 3);
}

// ── Knoten erzwingen (Nutzer 24.11.2026: „Ja, Knoten erzwingen“) ───────────────────────────────────────────────────────────

type DtoV = {
  walls: DtoWall[];
  drawing?: { s: string; k: string; p: P[] }[];
  units: { rooms: { polygon: P[] }[]; polygon: P[] }[];
  circulation: { polygon: P[] }[];
  cores: { landing: P[]; stair?: P[]; lift?: P[] }[];
  doors: { a: P; b: P }[];
  windows: { a: P; b: P }[];
  model?: SqModel[];
};
type SqModel = { frame: { o: P; ox: P; oy: P }; walls: { id?: string; a: [number, number]; b: [number, number]; kind: string }[]; doors?: { wallId: string; t: number; width: number }[]; rooms?: { at?: [number, number]; areaM2?: number }[]; skew?: { rectified?: boolean } };
/** größter Abstand eines Wandendes vom Knoten, das noch auf ihn gesetzt wird (m) */
const NODE_REACH_M = 0.45;
/** größte Querverschiebung einer Wand auf den Knoten (m): Raster 2,5 cm plus Versatz aus dem Rückdrehen */
const NODE_SHIFT_M = 0.15;
/** größte Querverschiebung einer Treppenhauswand, an der Aufzug oder Treppe stehen: das Kerninnere rückt mit (Nutzer 24.11.2026:
 *  „Wände sollten sich am Knoten treffen. Aufzug und Treppe entsprechend verschieben“) */
const NODE_SHIFT_CORE_M = 0.45;
const TRAGEND_KINDS: ReadonlySet<string> = new Set(['core', 'party', 'gallery', 'shaft']);
const MODEL_KIND: Record<string, string> = { core: 'kern', party: 'trenn', gallery: 'aussen', shaft: 'schacht' };

const sub2 = (a: P, b: P): P => ({ x: a.x - b.x, y: a.y - b.y });
const dot2 = (a: P, b: P): number => a.x * b.x + a.y * b.y;
const add2 = (a: P, b: P): P => ({ x: a.x + b.x, y: a.y + b.y });

/**
 * Knoten der Außenschalen erzwingen: an jeder Ecke zweier Außenschalen (nach `shellWalls`) wird jede tragende Wand, die dort
 * endet (Ende höchstens NODE_REACH_M entfernt), quer zu sich so verschoben, dass ihre Achse durch den Knoten geht, und ihr Ende auf
 * den Knoten gesetzt. Mit ihr gehen ihre Wandflächen, Fenster und Türen, die Raumkanten an ihren Flächen und – liegt das
 * Bauteilmodell im Gebäuderahmen (Stufe 4) – die Wand im Modell. Wandstücke anderer Wände, die in ihr enden, werden längs ihrer
 * eigenen Richtung mitgezogen (Anschlüsse bleiben geschlossen), Wände, die an ihrem anderen Ende anschließen, auf ihre neue Achse
 * verlängert oder gekürzt.
 */
export function forceNodes<V extends DtoV>(v: V): V {
  const outers = v.walls.filter((w) => w.kind === 'outer' && Math.abs(w.thicknessM - SHELL_M) < 0.005);
  const nodes: P[] = [];
  for (let i = 0; i < outers.length; i++) {
    for (let j = i + 1; j < outers.length; j++) {
      const A = outers[i]!, B = outers[j]!;
      for (const p of [A.a, A.b]) for (const q of [B.a, B.b]) {
        if (Math.hypot(p.x - q.x, p.y - q.y) > 0.002) continue;
        const da = sub2(A.b, A.a), db = sub2(B.b, B.a);
        const s = Math.abs(da.x * db.y - da.y * db.x) / (Math.hypot(da.x, da.y) * Math.hypot(db.x, db.y));
        if (s > 0.05 && !nodes.some((n) => Math.hypot(n.x - p.x, n.y - p.y) < 0.01)) nodes.push(p);
      }
    }
  }
  if (!nodes.length) return v;
  let walls = [...v.walls];
  // gezeichnete Podestflächen teilen ihr Polygon mit der Erschließung (gleiches Objekt): die Verknüpfung über die Kopie retten
  const circIx = new Map(v.circulation.map((c, j) => [c.polygon as unknown, j]));
  let drawing = v.drawing ? v.drawing.map((d) => ({ ...d, p: [...d.p], ...(circIx.has(d.p) ? { ci: circIx.get(d.p)! } : {}) })) : undefined;
  const units = v.units.map((u) => ({ ...u, polygon: [...u.polygon], rooms: u.rooms.map((r) => ({ ...r, polygon: [...r.polygon] })) }));
  const circulation = v.circulation.map((c) => ({ ...c, polygon: [...c.polygon] }));
  const cores = v.cores.map((c) => ({ ...c, landing: [...c.landing], ...(c.stair ? { stair: [...c.stair] } : {}), ...(c.lift ? { lift: [...c.lift] } : {}) }));
  const doors = v.doors.map((d) => ({ ...d }));
  const windows = v.windows.map((d) => ({ ...d }));
  const model = v.model?.map((md) => ({ ...md, walls: md.walls.map((w) => ({ ...w })), ...(md.doors ? { doors: md.doors.map((d) => ({ ...d })) } : {}), ...(md.rooms ? { rooms: md.rooms.map((r) => ({ ...r })) } : {}) }));
  /** Flächenänderung je Raum (neue Raumfläche → Modellraum am selben Ort) */
  const roomDeltas: { ring: P[]; da: number }[] = [];
  let changed = false;
  /** alte Seiten-/Hinterwände rechteckig gemachter Kerne: ihre Zeichnungsstücke entfallen am Ende (nach allen Verschiebungen) */
  const cleanups: ((q: P) => boolean)[] = [];
  /** Kerne, deren Wände auf einen Knoten gerückt sind: ihre Zeichnung wird am Ende rechtwinklig aufgeräumt */
  const touched = new Set<number>();
  for (const N of nodes) {
    for (let wi = 0; wi < walls.length; wi++) {
      const X = walls[wi]!;
      if (!TRAGEND_KINDS.has(X.kind)) continue;
      const L = Math.hypot(X.b.x - X.a.x, X.b.y - X.a.y);
      if (L < 0.3) continue;
      const dir = { x: (X.b.x - X.a.x) / L, y: (X.b.y - X.a.y) / L };
      const n = { x: -dir.y, y: dir.x };
      const endA = Math.hypot(X.a.x - N.x, X.a.y - N.y) <= Math.hypot(X.b.x - N.x, X.b.y - N.y);
      const E = endA ? X.a : X.b;
      const F = endA ? X.b : X.a;
      if (Math.hypot(E.x - N.x, E.y - N.y) > NODE_REACH_M) continue;
      const d = dot2(sub2(N, E), n);
      // Treppenhauswand mit Aufzug oder Treppe an ihrer Fläche: das Kerninnere rückt mit, die Wand darf weiter verschoben werden
      const ci = X.kind === 'core' ? cores.findIndex((c) => [c.lift, c.stair].some((r) => r && r.some((q) => {
        const k = Math.abs(dot2(sub2(q, X.a), n)), t = dot2(sub2(q, X.a), dir);
        return k <= X.thicknessM / 2 + 0.25 && t >= -0.3 && t <= L + 0.3;
      }))) : -1;
      if (ci >= 0 && Math.abs(d) <= NODE_SHIFT_CORE_M) touched.add(ci);
      if (ci >= 0 && Math.abs(d) > NODE_SHIFT_M && Math.abs(d) <= NODE_SHIFT_CORE_M) {
        const T0 = { x: n.x * d, y: n.y * d };
        const mv0 = (p: P): P => ({ x: r4(p.x + T0.x), y: r4(p.y + T0.y) });
        const c = cores[ci]!;
        const inner = [c.lift, c.stair].filter((r): r is P[] => !!r && r.length >= 3);
        const inInner = (q: P): boolean => inner.some((r) => insidePoly(q, r) || distToRing(q, r) <= 0.03);
        if (drawing) {
          drawing = drawing.map((it) => {
            const ins = it.p.map(inInner);
            if (!ins.some(Boolean)) return it;
            if (it.s === 'core' && !ins.every(Boolean) && it.k === 'poly') {
              // Podestfläche in der Zeichnung: Ecken an Treppe/Aufzug und auf der Wandachse mitziehen
              // … und Ecken auf einer Wandfläche, an der das Kerninnere entlang rückt (Wand längs der Verschiebung)
              // nur im Bereich, den Aufzug und Treppe quer zur Wand belegen
              const span = inner.flatMap((r) => r.map((q) => dot2(sub2(q, X.a), n)));
              const lo = Math.min(...span) - 0.05, hi = Math.max(...span) + 0.05;
              const inSpan = (q: P): boolean => { const kq = dot2(sub2(q, X.a), n); return kq >= lo && kq <= hi; };
              const slides = (q: P): boolean => inSpan(q) && walls.some((o) => {
                if (o === X || !TRAGEND_KINDS.has(o.kind)) return false;
                const ol = Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y);
                if (ol < 0.3) return false;
                const od = { x: (o.b.x - o.a.x) / ol, y: (o.b.y - o.a.y) / ol };
                if (Math.abs(dot2(od, n)) < 0.95) return false;
                const on = { x: -od.y, y: od.x };
                const k = Math.abs(dot2(sub2(q, o.a), on)), t = dot2(sub2(q, o.a), od);
                return (Math.abs(k - o.thicknessM / 2) <= 0.03 || k <= 0.05) && t >= -0.3 && t <= ol + 0.3;
              });
              return { ...it, p: it.p.map((q) => (inner.some((r) => distToRing(q, r) <= 0.02) || Math.abs(dot2(sub2(q, X.a), n)) <= 0.03 || slides(q) ? mv0(q) : q)) };
            }
            if (it.s === 'core' || (it.s.startsWith('wall') && ins.every(Boolean))) return ins.every(Boolean) ? { ...it, p: it.p.map(mv0) } : it;
            // Wandstücke zwischen Kerninnerem und der verschobenen Wand: ganz mitverschieben
            const inX = it.p.some((q) => Math.abs(dot2(sub2(q, X.a), n)) <= X.thicknessM / 2 + 0.03);
            if (it.s.startsWith('wall') && it.k === 'poly' && inX) return { ...it, p: it.p.map(mv0) };
            // Wandstücke, die am Aufzug beginnen (Aufzugswand bis zur Treppenhauswand): Enden am Kerninneren mitziehen
            if (it.s.startsWith('wall') && it.k === 'poly') return { ...it, p: it.p.map((q, i) => (ins[i] ? mv0(q) : q)) };
            return it;
          });
        }
        // Podest/Stichflur: Ecken an Treppe und Aufzug mitziehen
        const onInner = (q: P): boolean => inner.some((r) => distToRing(q, r) <= 0.02);
        for (const k of circulation) k.polygon = k.polygon.map((q) => (onInner(q) ? mv0(q) : q));
        c.landing = c.landing.map((q) => (onInner(q) ? mv0(q) : q));
        if (c.lift) c.lift = c.lift.map(mv0);
        if (c.stair) c.stair = c.stair.map(mv0);
        // Kern als Rechteck parallel zum Treppenlauf (Nutzer 24.11.2026: „Kern tiefer machen und parallel zum Treppenlauf zeichnen“)
        const sq = squareCore({ walls, units, circulation, cores, drawing, doors, model }, c, X, N, endA ? X.b : X.a, T0);
        walls = sq.walls;
        drawing = sq.drawing;
        if (sq.gone) cleanups.push(sq.gone);
      } else if (Math.abs(d) > NODE_SHIFT_M) {
        // zu weit für den Knoten (Übergangsstufe 3 verschiebt die Schenkel stärker): längs der eigenen Richtung bis auf die Achse der
        // Außenschale, auf die das Ende zeigt – ein T-Stoß, dessen Achsen sich treffen
        const out = endA ? { x: -dir.x, y: -dir.y } : dir;
        let best: { p: P; t: number } | null = null;
        for (const o of outers) {
          const x = lineX(E, add2(E, out), o.a, o.b);
          if (!x) continue;
          const t = dot2(sub2(x, E), out);
          const ol = Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y);
          const s = dot2(sub2(x, o.a), { x: (o.b.x - o.a.x) / ol, y: (o.b.y - o.a.y) / ol });
          if (t < -0.01 || t > SHELL_M + 0.05 || s < -0.05 || s > ol + 0.05) continue;
          if (!best || t < best.t) best = { p: x, t };
        }
        if (best && best.t > 0.005) {
          walls[wi] = endA ? { ...X, a: { x: r4(best.p.x), y: r4(best.p.y) } } : { ...X, b: { x: r4(best.p.x), y: r4(best.p.y) } };
          changed = true;
        }
        continue;
      }
      if (Math.abs(d) < 0.002 && Math.hypot(E.x - N.x, E.y - N.y) < 0.002) continue;
      const T = { x: n.x * d, y: n.y * d };
      const half = X.thicknessM / 2;
      const inBand = (p: P, tol = 0.03): boolean => {
        const k = dot2(sub2(p, X.a), n);
        const t = dot2(sub2(p, X.a), dir);
        return Math.abs(k) <= half + tol && t >= -half - 0.1 && t <= L + half + 0.1;
      };
      const onFace = (p: P): boolean => {
        const k = Math.abs(dot2(sub2(p, X.a), n));
        const t = dot2(sub2(p, X.a), dir);
        return Math.abs(k - half) <= 0.03 && t >= -half - 0.05 && t <= L + half + 0.05;
      };
      const mv = (p: P): P => ({ x: r4(p.x + T.x), y: r4(p.y + T.y) });
      // Wand selbst: verschoben, Ende auf den Knoten
      const nX = { ...X, a: endA ? { x: r4(N.x), y: r4(N.y) } : mv(X.a), b: endA ? mv(X.b) : { x: r4(N.x), y: r4(N.y) } };
      walls[wi] = nX;
      const Fn = mv(F);
      // Wände am anderen Ende: auf die neue Achse verlängern/kürzen
      walls = walls.map((Y, yi) => {
        if (yi === wi || !(TRAGEND_KINDS.has(Y.kind) || Y.kind === 'outer' || Y.kind === 'inner')) return Y;
        for (const e of ['a', 'b'] as const) {
          if (Math.hypot(Y[e].x - F.x, Y[e].y - F.y) > 0.01) continue;
          const x = lineX(Y.a, Y.b, nX.a, nX.b);
          if (x && Math.hypot(x.x - Fn.x, x.y - Fn.y) < NODE_SHIFT_M + 0.01) return { ...Y, [e]: { x: r4(x.x), y: r4(x.y) } };
        }
        return Y;
      });
      // Zeichnung: Stücke der Wand verschieben, Stücke anderer Wände, die in ihr enden, längs ihrer Richtung mitziehen
      let style: string | null = null;
      if (drawing) {
        drawing = drawing.map((it) => {
          if (!it.s.startsWith('wall') && it.s !== 'window' && it.s !== 'door') return it;
          const ins = it.p.map((p) => inBand(p));
          if (ins.every(Boolean)) {
            if (it.k === 'poly' && it.s.startsWith('wall') && !style) style = it.s;
            // Wandfläche so breit wie die Wand: genau mittig auf die neue Achse (die Zeichnung lag nach dem Rückdrehen teils
            // um Zentimeter neben der Achse – am Knoten entstand sonst ein Absatz)
            if (it.k === 'poly' && it.s.startsWith('wall')) {
              const ks = it.p.map((q) => dot2(sub2(q, X.a), n));
              const lo = Math.min(...ks), hi = Math.max(...ks);
              if (Math.abs(hi - lo - X.thicknessM) < 0.03) {
                const sh = d - (lo + hi) / 2;
                return { ...it, p: it.p.map((q) => ({ x: r4(q.x + n.x * sh), y: r4(q.y + n.y * sh) })) };
              }
            }
            return { ...it, p: it.p.map(mv) };
          }
          if (!ins.some(Boolean) || it.k !== 'poly' || !it.s.startsWith('wall')) return it;
          // längste Kante = Richtung des Stücks
          let best = { x: 1, y: 0 }, bl = 0;
          for (let i = 0; i < it.p.length; i++) {
            const e = sub2(it.p[(i + 1) % it.p.length]!, it.p[i]!);
            const l = Math.hypot(e.x, e.y);
            if (l > bl) { bl = l; best = { x: e.x / l, y: e.y / l }; }
          }
          const c = dot2(best, n);
          // parallel zur Wand und teils in ihrem Band (Reststück der Wand): ganz mitverschieben
          if (Math.abs(c) < 0.5) return it.s === 'wallCore' && Math.abs(dot2(best, dir)) > 0.999 ? { ...it, p: it.p.map(mv) } : it;
          const s = d / c;
          return { ...it, p: it.p.map((p, i) => (ins[i] ? { x: r4(p.x + best.x * s), y: r4(p.y + best.y * s) } : p)) };
        });
        // Ende am Knoten: reicht die Wand jetzt weiter, das Stück bis an den Knoten ergänzen
        const tOld = dot2(sub2(mv(E), nX.a), endA ? { x: -dir.x, y: -dir.y } : dir);
        const ext = Math.hypot(E.x + T.x - N.x, E.y + T.y - N.y);
        if (style && ext > 0.005 && tOld < 0) {
          const P0 = mv(E), P1 = { x: N.x, y: N.y };
          drawing.push({ s: style, k: 'poly', p: [
            { x: r4(P0.x + n.x * half), y: r4(P0.y + n.y * half) }, { x: r4(P1.x + n.x * half), y: r4(P1.y + n.y * half) },
            { x: r4(P1.x - n.x * half), y: r4(P1.y - n.y * half) }, { x: r4(P0.x - n.x * half), y: r4(P0.y - n.y * half) },
          ] });
        }
      }
      if (drawing) drawing = moveFurniture(drawing, X, T);
      // Raumkanten an den Flächen der Wand, Podeste/Erschließung, Öffnungen in der Wand
      // Raumkanten genau auf die neue Wandfläche (nicht nur mitverschoben: Zeichnung und Achse lagen teils um Zentimeter auseinander)
      const toFace = (p: P): P => {
        const k = dot2(sub2(p, X.a), n);
        const target = d + Math.sign(k || 1) * half;
        const s = target - k;
        return { x: r4(p.x + n.x * s), y: r4(p.y + n.y * s) };
      };
      // Ecken auf der Achse (Podest/Erschließung reichen bis zur Wandachse) gehen mit der Achse
      const onAxis = (p: P): boolean => {
        const t = dot2(sub2(p, X.a), dir);
        return Math.abs(dot2(sub2(p, X.a), n)) <= 0.03 && t >= -half - 0.05 && t <= L + half + 0.05;
      };
      const shiftRing = (r: P[]) => r.map((p) => (onFace(p) ? toFace(p) : onAxis(p) ? mv(p) : p));
      for (const u of units) {
        const ua = ringArea(u.polygon);
        u.polygon = shiftRing(u.polygon);
        let dW = 0;
        for (const r of u.rooms as { polygon: P[]; areaM2?: number }[]) {
          const a0 = ringArea(r.polygon);
          r.polygon = shiftRing(r.polygon);
          const da = ringArea(r.polygon) - a0;
          if (Math.abs(da) > 1e-4 && typeof r.areaM2 === 'number') { r.areaM2 = Math.round((r.areaM2 + da) * 100) / 100; dW += da; roomDeltas.push({ ring: r.polygon, da }); }
        }
        const uw = u as { woflvM2?: number };
        if (Math.abs(dW) > 1e-4 && typeof uw.woflvM2 === 'number') uw.woflvM2 = Math.round((uw.woflvM2 + dW) * 100) / 100;
        void ua;
      }
      for (const c of circulation) c.polygon = shiftRing(c.polygon);
      for (const c of cores) c.landing = shiftRing(c.landing);
      for (const o of [...doors, ...windows]) if (inBand(o.a, 0.01) && inBand(o.b, 0.01)) { o.a = mv(o.a); o.b = mv(o.b); }
      // Bauteilmodell im Gebäuderahmen (Stufe 4): dieselbe Wand im Modell
      for (const md of model ?? []) {
        if (!isBuildingFrame(md.frame)) continue;
        const toB = (q: [number, number]): P => modelToBuildingPt(md.frame, q);
        const fromB = (p: P): [number, number] => buildingToModelPt(md.frame, p);
        for (const w of md.walls) {
          if (w.kind !== MODEL_KIND[X.kind] && !(X.kind === 'shaft' && w.kind === 'kern')) continue;
          const a = toB(w.a), b = toB(w.b);
          if (!inBand(a, 0.03) || !inBand(b, 0.03)) continue;
          const wd = sub2(b, a);
          if (Math.abs(dot2(wd, n)) > 0.02 * Math.hypot(wd.x, wd.y)) continue;
          const nearA = Math.hypot(a.x - N.x, a.y - N.y) <= Math.hypot(b.x - N.x, b.y - N.y);
          const na = nearA && Math.hypot(a.x - E.x, a.y - E.y) < NODE_REACH_M ? N : mv(a);
          const nb = !nearA && Math.hypot(b.x - E.x, b.y - E.y) < NODE_REACH_M ? N : mv(b);
          w.a = fromB(na);
          w.b = fromB(nb);
        }
        // anschließende Modellwände am anderen Ende
        for (const w of md.walls) {
          for (const e of ['a', 'b'] as const) {
            const p = toB(w[e]);
            if (Math.hypot(p.x - F.x, p.y - F.y) > 0.03) continue;
            const o = toB(e === 'a' ? w.b : w.a);
            const x = lineX(p, o, nX.a, nX.b);
            if (x && Math.hypot(x.x - Fn.x, x.y - Fn.y) < NODE_SHIFT_M + 0.03) w[e] = fromB(x);
          }
        }
      }
      changed = true;
    }
  }
  if (drawing && cleanups.length) drawing = drawing.filter((it) => !(it.s.startsWith('wall') && it.s !== 'wallInner' && cleanups.some((g) => it.p.every(g))));
  if (drawing) for (const ci of touched) drawing = tidyCore(drawing, cores[ci]!, walls);
  if (!changed) return v;
  // Modellräume (Stufe 1/2/4 im Gebäuderahmen): Fläche wie die Räume des Plans nachführen
  for (const md of model ?? []) {
    if (!isBuildingFrame(md.frame) || !md.rooms) continue;
    for (const r of md.rooms) {
      if (!r.at || typeof r.areaM2 !== 'number') continue;
      const at = modelToBuildingPt(md.frame, r.at);
      const hit = roomDeltas.find((x) => insidePoly(at, x.ring));
      if (hit) r.areaM2 = Math.round((r.areaM2 + hit.da) * 100) / 100;
    }
  }
  if (drawing) drawing = drawing.map((it) => {
    const { ci, ...rest } = it as typeof it & { ci?: number };
    return ci !== undefined && circulation[ci] ? { ...rest, p: circulation[ci]!.polygon } : rest;
  });
  return { ...v, walls, ...(drawing ? { drawing } : {}), units, circulation, cores, doors, windows, ...(model ? { model } : {}) } as V;
}

/**
 * Zeichnung im Kern nach dem Rücken auf den Knoten (24.11.2026, „Wände sehen schief aus“): die Verzerrung (Stufe 4) hinterlässt im
 * Treppenhaus Kernwandstücke, die nicht mehr rechtwinklig zum Treppenlauf stehen – Reste der alten Lage einer verschobenen Kernwand
 * (parallel zu ihr, im Band neben ihr) entfallen, andere schräge Stücke (Wand zwischen Aufzugstreifen und Treppe) werden ein Rechteck
 * an ihrer geraden Kante, so dick wie an ihrer dünnsten Stelle.
 */
function tidyCore(drawing: { s: string; k: string; p: P[] }[], c: { landing: P[]; stair?: P[]; lift?: P[] }, walls: readonly DtoWall[]): { s: string; k: string; p: P[] }[] {
  const st = c.stair;
  if (!st || st.length < 4) return drawing;
  let e1 = { x: 1, y: 0 }, bl = 0;
  for (let i = 0; i < st.length; i++) {
    const e = sub2(st[(i + 1) % st.length]!, st[i]!);
    const l = Math.hypot(e.x, e.y);
    if (l > bl) { bl = l; e1 = { x: e.x / l, y: e.y / l }; }
  }
  const e2 = { x: -e1.y, y: e1.x };
  const o = st[0]!;
  const u = (q: P) => dot2(sub2(q, o), e1), w = (q: P) => dot2(sub2(q, o), e2);
  const at = (a: number, b: number): P => ({ x: r4(o.x + e1.x * a + e2.x * b), y: r4(o.y + e1.y * a + e2.y * b) });
  const pts = [st, c.lift ?? [], c.landing].flat();
  const U0 = Math.min(...pts.map(u)) - 0.3, U1 = Math.max(...pts.map(u)) + 0.3;
  const W0 = Math.min(...pts.map(w)) - 0.3, W1 = Math.max(...pts.map(w)) + 0.3;
  const inCore = (q: P) => u(q) >= U0 && u(q) <= U1 && w(q) >= W0 && w(q) <= W1;
  const COS = Math.cos((1 * Math.PI) / 180);
  const aligned = (e: P) => { const l = Math.hypot(e.x, e.y); return l < 0.02 || Math.abs(dot2(e, e1)) / l > COS || Math.abs(dot2(e, e2)) / l > COS; };
  const edges = (r: P[], closed: boolean) => r.slice(0, closed ? r.length : r.length - 1).map((q, i) => [q, r[(i + 1) % r.length]!] as const);
  const coreWalls = walls.filter((x) => x.kind === 'core');
  const out: { s: string; k: string; p: P[] }[] = [];
  for (const it of drawing) {
    if (it.s !== 'wallCore' || !it.p.every(inCore) || edges(it.p, it.k === 'poly').every(([a, b]) => aligned(sub2(b, a)))) { out.push(it); continue; }
    if (it.k !== 'poly') continue; // schräge Umrisslinie im Kern: entfällt mit ihrem Stück
    // längste Kante
    let lg = edges(it.p, true)[0]!, ll = 0;
    for (const ed of edges(it.p, true)) { const l = Math.hypot(ed[1].x - ed[0].x, ed[1].y - ed[0].y); if (l > ll) { ll = l; lg = ed; } }
    const ld = sub2(lg[1], lg[0]);
    const m = it.p.reduce((s, q) => ({ x: s.x + q.x / it.p.length, y: s.y + q.y / it.p.length }), { x: 0, y: 0 });
    const rest = coreWalls.some((x) => {
      const xl = Math.hypot(x.b.x - x.a.x, x.b.y - x.a.y);
      if (xl < 0.3) return false;
      const xd = { x: (x.b.x - x.a.x) / xl, y: (x.b.y - x.a.y) / xl };
      if (Math.abs(dot2(ld, xd)) / ll < COS) return false;
      const xn = { x: -xd.y, y: xd.x };
      const k = Math.abs(dot2(sub2(m, x.a), xn)), t = dot2(sub2(m, x.a), xd);
      const th = Math.max(...it.p.map((q) => dot2(sub2(q, x.a), xn))) - Math.min(...it.p.map((q) => dot2(sub2(q, x.a), xn)));
      return k > 0.03 && k < x.thicknessM / 2 + th / 2 && t >= -0.3 && t <= xl + 0.3;
    });
    if (rest) continue;
    // gerade Kante (längste achsparallele) als Anker, Dicke = kleinster Abstand der übrigen Ecken
    const al = edges(it.p, true).filter(([a, b]) => aligned(sub2(b, a)) && Math.hypot(b.x - a.x, b.y - a.y) > 0.1);
    if (!al.length) { out.push(it); continue; }
    const [a, b] = al.reduce((x, y) => (Math.hypot(y[1].x - y[0].x, y[1].y - y[0].y) > Math.hypot(x[1].x - x[0].x, x[1].y - x[0].y) ? y : x));
    const alongU = Math.abs(dot2(sub2(b, a), e1)) > Math.abs(dot2(sub2(b, a), e2));
    const along = (q: P) => (alongU ? u(q) : w(q)), across = (q: P) => (alongU ? w(q) : u(q));
    const k0 = (across(a) + across(b)) / 2;
    const offs = it.p.map((q) => across(q) - k0).filter((x) => Math.abs(x) > 0.02);
    if (!offs.length) { out.push(it); continue; }
    const sg = Math.sign(offs[0]!);
    const th = Math.min(...offs.map((x) => Math.abs(x)));
    const s0 = Math.min(along(a), along(b)), s1 = Math.max(along(a), along(b));
    const k1 = k0 + sg * th;
    const P2 = (sv: number, kv: number) => (alongU ? at(sv, kv) : at(kv, sv));
    out.push({ ...it, p: [P2(s0, k0), P2(s1, k0), P2(s1, k1), P2(s0, k1)] });
  }
  return out;
}

/**
 * Lücken zwischen Kern und anliegenden Räumen schließen (24.11.2026, Nutzer: „Das scheint ein Loch im Grundriss zu sein“): im
 * Bauteilmodell-Pfad (Stufe 4) bleibt der Kern ein Rechteck, die Räume daneben folgen der Schrägung des Flügels – zwischen
 * Kernwand und Raumkante blieb ein Keil frei, und die Raumkante lief teils in die Kernwand. Freie Flächen am Kern gehen an den
 * Raum, an dem sie liegen (Fläche nachgeführt); Raumteile in Kern und Kernwand entfallen.
 */
const RIGID_ROOMS: ReadonlySet<string> = new Set(['BAD', 'WC', 'ABSTELL', 'HWR', 'SCHACHT']);
export function fillCoreGaps<V extends DtoV>(v: V): V {
  const GAP_ZONE_MM = 600, TOUCH_MM = 30, MIN_AREA_M2 = 0.005;
  const outline = (v as { outline?: P[] }).outline;
  const band = (w: DtoWall): Polygon => {
    const l = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1;
    const e = { x: (w.b.x - w.a.x) / l, y: (w.b.y - w.a.y) / l }, n = { x: -e.y * w.thicknessM / 2, y: e.x * w.thicknessM / 2 };
    const a = { x: w.a.x - e.x * w.thicknessM / 2, y: w.a.y - e.y * w.thicknessM / 2 }, b = { x: w.b.x + e.x * w.thicknessM / 2, y: w.b.y + e.y * w.thicknessM / 2 };
    return toMm([add2(a, n), add2(b, n), sub2(b, n), sub2(a, n)]);
  };
  const areaOf = (pg: Polygon) => Math.abs(ringArea(fromMm(pg))) - (pg.holes ?? []).reduce((s2, h) => s2 + Math.abs(ringArea(fromMm({ outer: h }))), 0);
  const diffAll = (ps: Polygon[], bs: readonly Polygon[]) => bs.reduce((acc, b) => acc.flatMap((x) => clipDifference(x, b)), ps);
  const touches = (a: Polygon, b: Polygon) => clipIntersection(offsetPolygon(a, TOUCH_MM)[0] ?? a, b).length > 0;
  const units = v.units.map((u) => ({ ...u, polygon: [...u.polygon], rooms: u.rooms.map((r) => ({ ...r, polygon: [...r.polygon] })) }));
  const model = v.model?.map((md) => (md.rooms ? { ...md, rooms: md.rooms.map((r) => ({ ...r })) } : md));
  let changed = false;
  try {
    const wallBands = v.walls.map(band);
    for (const c of v.cores) {
      if (!c.stair && !c.lift) continue;
      const parts = [c.landing, c.stair, c.lift].filter((r): r is P[] => !!r && r.length >= 3).map(toMm);
      const cw = v.walls.filter((w) => w.kind === 'core');
      const K = clipUnion([...parts, ...cw.map(band)]);
      if (!K.length) continue;
      const Kc = K.reduce((m, x) => (areaOf(x) > areaOf(m) ? x : m));
      const rooms = units.flatMap((u) => u.rooms.map((r) => ({ u, r })));
      // nur Dielen, Flure und Aufenthaltsräume; Bad, WC, Abstellraum, Schacht bleiben starr (wie beim Verzerren, Dok. 53 E3)
      const near = rooms.filter(({ r }) => r.polygon.length >= 3 && !RIGID_ROOMS.has((r as { type?: string }).type ?? '') && clipIntersection(offsetPolygon(Kc, GAP_ZONE_MM)[0] ?? Kc, toMm(r.polygon)).length > 0);
      if (!near.length) continue;
      // Raumteile im Kern abschneiden
      for (const x of near) {
        const pieces = diffAll([toMm(x.r.polygon)], [Kc]).filter((q) => !q.holes?.length);
        if (!pieces.length) continue;
        const best = pieces.reduce((m, q) => (areaOf(q) > areaOf(m) ? q : m));
        const a0 = Math.abs(ringArea(x.r.polygon)), a1 = areaOf(best);
        if (a0 - a1 > MIN_AREA_M2) { x.r.polygon = sameTurn(simplifyRing(fromMm(best)), x.r.polygon); bump(x, Math.abs(ringArea(x.r.polygon)) - a0); }
      }
      // freie Flächen um den Kern
      // nur innerhalb der Innenfläche der Außenwand (die Schalen in `walls` decken die Dämmebene nicht ab)
      const inside = outline ? offsetPolygon(toMm(outline), -Math.round(OUTER_WALL_M * 1000))[0] : undefined;
      const zone0 = diffAll(offsetPolygon(Kc, GAP_ZONE_MM), [Kc]);
      const zone = inside ? zone0.flatMap((z) => clipIntersection(z, inside)) : zone0;
      const occ = clipUnion([...wallBands, ...rooms.map(({ r }) => toMm(r.polygon)), ...v.circulation.map((k) => toMm(k.polygon)), ...parts]);
      // nur echte Lücken: irgendwo mindestens 3 cm breit (Splitter aus Rundung an Raumkanten bleiben, wie sie sind)
      const gaps = diffAll(zone, occ).filter((g) => areaOf(g) > MIN_AREA_M2 && touches(g, Kc))
        .flatMap((g) => offsetPolygon(g, -15).flatMap((q) => offsetPolygon(q, 15)).flatMap((q) => clipIntersection(q, g)))
        .filter((g) => areaOf(g) > MIN_AREA_M2 && !g.holes?.length);
      for (const g of gaps) {
        let best: { x: (typeof near)[number]; a: number } | null = null;
        for (const x of near) {
          const ov = clipIntersection(offsetPolygon(toMm(x.r.polygon), TOUCH_MM)[0] ?? toMm(x.r.polygon), g).reduce((s2, q) => s2 + areaOf(q), 0);
          if (ov > 1e-4 && (!best || ov > best.a)) best = { x, a: ov };
        }
        if (!best) continue;
        const un = diffAll(clipUnion([toMm(best.x.r.polygon), offsetPolygon(g, 1)[0] ?? g]), [Kc]).filter((q) => !q.holes?.length);
        if (un.length !== 1) continue;
        const a0 = Math.abs(ringArea(best.x.r.polygon));
        best.x.r.polygon = sameTurn(simplifyRing(fromMm(un[0]!)), best.x.r.polygon);
        bump(best.x, Math.abs(ringArea(best.x.r.polygon)) - a0);
      }
    }
  } catch {
    return v;
  }
  function bump(x: { u: (typeof units)[number]; r: (typeof units)[number]['rooms'][number] }, da: number): void {
    changed = true;
    const r = x.r as { areaM2?: number; polygon: P[] };
    if (typeof r.areaM2 === 'number') r.areaM2 = Math.round((r.areaM2 + da) * 100) / 100;
    const uw = x.u as { woflvM2?: number };
    if (typeof uw.woflvM2 === 'number') uw.woflvM2 = Math.round((uw.woflvM2 + da) * 100) / 100;
    for (const md of model ?? []) {
      if (!isBuildingFrame(md.frame) || !md.rooms) continue;
      const hit = md.rooms.find((mr) => mr.at && typeof mr.areaM2 === 'number' && insidePoly(modelToBuildingPt(md.frame, mr.at), r.polygon));
      if (hit) hit.areaM2 = Math.round((hit.areaM2! + da) * 100) / 100;
    }
  }
  return changed ? ({ ...v, units, ...(model ? { model } : {}) } as V) : v;
}

/**
 * Diele/Flur am Kern zu eng (24.11.2026, Nutzer: „Flur zu eng“): liegt ein Dielenstreifen zwischen der Außenfläche einer Kernwand
 * und einer parallelen Innenwand und ist er schmaler als `CORRIDOR_MIN_M`, rückt die Innenwand vom Kern weg, bis er die Breite hat.
 * Mit ihr gehen Türen, anschließende Wände (längs ihrer Richtung), Raumkanten, Möbel an ihr und das Bauteilmodell; der Raum dahinter
 * wird entsprechend kleiner.
 */
export function widenCoreCorridors<V extends DtoV>(v: V): V {
  const CORRIDOR_MIN_M = 1.275; // 1,25 plus ein Rasterschritt 2,5 cm Reserve (Ecken der schiefen Lage sind nicht ganz rechtwinklig)
  const MAX_SHIFT_M = 0.5;
  let walls = [...v.walls];
  let drawing = v.drawing ? v.drawing.map((d) => ({ ...d, p: [...d.p] })) : undefined;
  const units = v.units.map((u) => ({ ...u, polygon: [...u.polygon], rooms: u.rooms.map((r) => ({ ...r, polygon: [...r.polygon] })) }));
  const doors = v.doors.map((d) => ({ ...d }));
  const model = v.model?.map((md) => ({ ...md, walls: md.walls.map((w) => ({ ...w })), ...(md.rooms ? { rooms: md.rooms.map((r) => ({ ...r })) } : {}) }));
  let changed = false;
  const unit = (w: DtoWall) => { const l = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1; return { l, d: { x: (w.b.x - w.a.x) / l, y: (w.b.y - w.a.y) / l } }; };
  for (const u of units) for (const r of u.rooms as { type?: string; polygon: P[]; areaM2?: number }[]) {
    if (r.type !== 'DIELE' && r.type !== 'FLUR') continue;
    for (const C of walls.filter((w) => w.kind === 'core')) {
      const { l: cl, d: cd } = unit(C);
      if (cl < 0.5) continue;
      const cn = { x: -cd.y, y: cd.x };
      const kc = (q: P) => dot2(sub2(q, C.a), cn), tc = (q: P) => dot2(sub2(q, C.a), cd);
      // Raumkante auf einer Fläche der Kernwand
      const ring = r.polygon;
      let side = 0;
      for (let i = 0; i < ring.length; i++) {
        const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
        if (Math.hypot(b.x - a.x, b.y - a.y) < 0.3) continue;
        if (Math.abs(Math.abs(kc(a)) - C.thicknessM / 2) < 0.03 && Math.abs(Math.abs(kc(b)) - C.thicknessM / 2) < 0.03 && Math.sign(kc(a)) === Math.sign(kc(b))
          && Math.min(tc(a), tc(b)) > -0.3 && Math.max(tc(a), tc(b)) < cl + 0.3) { side = Math.sign(kc(a)); break; }
      }
      if (!side) continue;
      const face = (side * C.thicknessM) / 2;
      // gegenüberliegende Innenwand, parallel, im Raum anliegend
      for (let wi = 0; wi < walls.length; wi++) {
        const W = walls[wi]!;
        if (W.kind !== 'inner') continue;
        const { l: wl, d: wd } = unit(W);
        if (wl < 0.3 || Math.abs(wd.x * cd.y - wd.y * cd.x) > 0.02) continue;
        const kw = kc(W.a);
        const clear = side * (kw - face) - W.thicknessM / 2;
        if (side * (kw - face) <= 0 || clear < 0.5 || clear >= CORRIDOR_MIN_M - 0.005 || CORRIDOR_MIN_M - clear > MAX_SHIFT_M) continue;
        if (Math.max(tc(W.a), tc(W.b)) < -0.1 || Math.min(tc(W.a), tc(W.b)) > cl + 0.1) continue;
        const nearFace = kw - (side * W.thicknessM) / 2;
        if (!ring.some((q) => Math.abs(kc(q) - nearFace) < 0.03 && tc(q) >= Math.min(tc(W.a), tc(W.b)) - 0.05 && tc(q) <= Math.max(tc(W.a), tc(W.b)) + 0.05)) continue;
        const delta = CORRIDOR_MIN_M - clear;
        // nichts Tragendes oder Paralleles im Weg
        const lo = Math.min(tc(W.a), tc(W.b)), hi = Math.max(tc(W.a), tc(W.b));
        const blocked = walls.some((o) => {
          if (o === W) return false;
          const { l: ol, d: od } = unit(o);
          if (ol < 0.2 || Math.abs(od.x * cd.y - od.y * cd.x) > 0.02) return false;
          const ko = side * (kc(o.a) - kw);
          return ko > 0.01 && ko < delta + 0.6 && Math.max(tc(o.a), tc(o.b)) > lo + 0.05 && Math.min(tc(o.a), tc(o.b)) < hi - 0.05;
        });
        if (blocked) continue;
        const T = { x: cn.x * side * delta, y: cn.y * side * delta };
        const res = translateWall({ walls, drawing, units, doors, model }, wi, T);
        walls = res.walls;
        drawing = res.drawing;
        changed = true;
      }
    }
  }
  return changed ? ({ ...v, walls, ...(drawing ? { drawing } : {}), units, doors, ...(model ? { model } : {}) } as V) : v;
}

/** Wand `wi` um `T` (quer zu ihr) verschieben; anschließende Wände, Raumkanten, Türen, Zeichnung, Möbel und Modell gehen mit */
function translateWall(
  st: { walls: DtoWall[]; drawing: { s: string; k: string; p: P[] }[] | undefined; units: { polygon: P[]; rooms: { polygon: P[]; areaM2?: number }[]; woflvM2?: number }[]; doors: { a: P; b: P }[]; model: SqModel[] | undefined },
  wi: number,
  T: P,
): { walls: DtoWall[]; drawing: { s: string; k: string; p: P[] }[] | undefined } {
  const X = st.walls[wi]!;
  const L = Math.hypot(X.b.x - X.a.x, X.b.y - X.a.y);
  const dir = { x: (X.b.x - X.a.x) / L, y: (X.b.y - X.a.y) / L };
  const n = { x: -dir.y, y: dir.x };
  const half = X.thicknessM / 2;
  const d = dot2(T, n);
  const kq = (q: P) => dot2(sub2(q, X.a), n), tq = (q: P) => dot2(sub2(q, X.a), dir);
  const inBand = (q: P, tol = 0.03) => Math.abs(kq(q)) <= half + tol && tq(q) >= -half - 0.1 && tq(q) <= L + half + 0.1;
  const mv = (q: P): P => ({ x: r4(q.x + T.x), y: r4(q.y + T.y) });
  const nX = { ...X, a: mv(X.a), b: mv(X.b) };
  // anschließende Wände: Ende auf der alten Achse (Stoß) längs der eigenen Richtung auf die neue
  const walls = st.walls.map((Y, yi) => {
    if (yi === wi) return nX;
    const yl = Math.hypot(Y.b.x - Y.a.x, Y.b.y - Y.a.y);
    if (yl < 0.05) return Y;
    const yd = { x: (Y.b.x - Y.a.x) / yl, y: (Y.b.y - Y.a.y) / yl };
    const c = dot2(yd, n);
    if (Math.abs(c) < 0.5) return Y;
    let a = Y.a, b = Y.b;
    for (const e of ['a', 'b'] as const) {
      const p = e === 'a' ? a : b;
      if (Math.abs(kq(p)) > half + 0.03 || tq(p) < -half - 0.05 || tq(p) > L + half + 0.05) continue;
      const q = { x: r4(p.x + yd.x * (d / c)), y: r4(p.y + yd.y * (d / c)) };
      if (e === 'a') a = q; else b = q;
    }
    return a === Y.a && b === Y.b ? Y : { ...Y, a, b };
  });
  // Raumkanten: der Raum, von dem die Wand wegrückt, bekommt die frei werdende Fläche (bis über die Wandenden, ohne Nachbarräume und
  // Wände); der Raum, in den sie rückt, verliert sie (Ecken auf seiner Fläche gehen mit)
  const sg = Math.sign(d) || 1;
  const onFar = (q: P) => Math.abs(kq(q) - sg * half) <= 0.03 && tq(q) >= -half - 0.05 && tq(q) <= L + half + 0.05;
  const onNear = (q: P) => Math.abs(kq(q) + sg * half) <= 0.03 && tq(q) >= -half - 0.05 && tq(q) <= L + half + 0.05;
  const at = (t: number, k: number): P => ({ x: X.a.x + dir.x * t + n.x * k, y: X.a.y + dir.y * t + n.y * k });
  const bandOf = (w: DtoWall): Polygon => {
    const l = Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) || 1;
    const e = { x: (w.b.x - w.a.x) / l, y: (w.b.y - w.a.y) / l }, m = { x: -e.y * w.thicknessM / 2, y: e.x * w.thicknessM / 2 };
    const a = { x: w.a.x - e.x * w.thicknessM / 2, y: w.a.y - e.y * w.thicknessM / 2 }, b = { x: w.b.x + e.x * w.thicknessM / 2, y: w.b.y + e.y * w.thicknessM / 2 };
    return toMm([add2(a, m), add2(b, m), sub2(b, m), sub2(a, m)]);
  };
  const allRooms = st.units.flatMap((u) => u.rooms);
  for (const u of st.units) u.polygon = u.polygon.map((q) => (onFar(q) ? mv(q) : q));
  // erst die Räume hinter der Wand verkleinern, dann den Raum davor wachsen lassen (er darf nur die frei gewordene Fläche nehmen)
  for (const phase of ['far', 'near'] as const) for (const u of st.units) {
    let dW = 0;
    for (const r of u.rooms) {
      const a0 = Math.abs(ringArea(r.polygon));
      if (phase === 'far' && r.polygon.some(onFar)) r.polygon = r.polygon.map((q) => (onFar(q) ? mv(q) : q));
      else if (phase === 'near' && !r.polygon.some(onFar) && r.polygon.some(onNear)) {
        try {
          const swept = toMm([at(-half - 0.15, -sg * half), at(L + half + 0.15, -sg * half), at(L + half + 0.15, -sg * half + d), at(-half - 0.15, -sg * half + d)]);
          const others = [...allRooms.filter((o) => o !== r).map((o) => toMm(o.polygon)), ...walls.map(bandOf)];
          let add = [swept];
          for (const o of others) add = add.flatMap((x) => clipDifference(x, o));
          const un = clipUnion([toMm(r.polygon), ...add.map((x) => offsetPolygon(x, 1)[0] ?? x)]).filter((x) => !x.holes?.length);
          if (un.length) {
            const best = un.reduce((m2, x) => (Math.abs(ringArea(fromMm(x))) > Math.abs(ringArea(fromMm(m2))) ? x : m2));
            let rest = [best];
            for (const o of others) rest = rest.flatMap((x) => clipDifference(x, o));
            const b2 = rest.filter((x) => !x.holes?.length).sort((x, y) => Math.abs(ringArea(fromMm(y))) - Math.abs(ringArea(fromMm(x))))[0];
            if (b2) r.polygon = sameTurn(simplifyRing(fromMm(b2)), r.polygon);
          }
        } catch { /* Raum bleibt */ }
      }
      const da = Math.abs(ringArea(r.polygon)) - a0;
      if (Math.abs(da) > 1e-4 && typeof r.areaM2 === 'number') {
        r.areaM2 = Math.round((r.areaM2 + da) * 100) / 100;
        dW += da;
        for (const md of st.model ?? []) {
          if (!isBuildingFrame(md.frame) || !md.rooms) continue;
          const hit = md.rooms.find((mr) => mr.at && typeof mr.areaM2 === 'number' && insidePoly(modelToBuildingPt(md.frame, mr.at), r.polygon));
          if (hit) hit.areaM2 = Math.round((hit.areaM2! + da) * 100) / 100;
        }
      }
    }
    if (Math.abs(dW) > 1e-4 && typeof u.woflvM2 === 'number') u.woflvM2 = Math.round((u.woflvM2 + dW) * 100) / 100;
  }
  // Türen in der Wand mit Blatt und Schwenk
  let drawing = st.drawing;
  for (const o of st.doors) {
    if (!inBand(o.a, 0.01) || !inBand(o.b, 0.01)) continue;
    const m = { x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 }, wd = Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y);
    if (drawing) drawing = drawing.map((it) => ((it.s === 'door' || it.s === 'doorSwing') && it.p.every((q) => Math.hypot(q.x - m.x, q.y - m.y) <= wd + 0.15)
      && it.p.some((q) => Math.min(Math.hypot(q.x - o.a.x, q.y - o.a.y), Math.hypot(q.x - o.b.x, q.y - o.b.y)) <= 0.2) ? { ...it, p: it.p.map(mv) } : it));
    o.a = mv(o.a); o.b = mv(o.b);
  }
  if (drawing) {
    drawing = moveFurniture(drawing, X, T);
    drawing = drawing.map((it) => {
      if (!it.s.startsWith('wall')) return it;
      const ins = it.p.map((q) => inBand(q));
      if (ins.every(Boolean)) return { ...it, p: it.p.map(mv) };
      if (!ins.some(Boolean) || it.k !== 'poly') return it;
      let best = { x: 1, y: 0 }, bl = 0;
      for (let i = 0; i < it.p.length; i++) {
        const e = sub2(it.p[(i + 1) % it.p.length]!, it.p[i]!);
        const l = Math.hypot(e.x, e.y);
        if (l > bl) { bl = l; best = { x: e.x / l, y: e.y / l }; }
      }
      const c = dot2(best, n);
      if (Math.abs(c) < 0.5) return it;
      return { ...it, p: it.p.map((q, i) => (ins[i] ? { x: r4(q.x + best.x * (d / c)), y: r4(q.y + best.y * (d / c)) } : q)) };
    });
  }
  // Bauteilmodell im Gebäuderahmen
  for (const md of st.model ?? []) {
    if (!isBuildingFrame(md.frame)) continue;
    const toB = (q: [number, number]): P => modelToBuildingPt(md.frame, q);
    const fromB = (p: P): [number, number] => buildingToModelPt(md.frame, p);
    for (const w of md.walls) {
      const a = toB(w.a), b = toB(w.b);
      if (inBand(a, 0.03) && inBand(b, 0.03) && Math.abs(dot2(sub2(b, a), n)) < 0.02 * Math.hypot(b.x - a.x, b.y - a.y)) { w.a = fromB(mv(a)); w.b = fromB(mv(b)); continue; }
      const wl = Math.hypot(b.x - a.x, b.y - a.y);
      if (wl < 0.05) continue;
      const wd = { x: (b.x - a.x) / wl, y: (b.y - a.y) / wl };
      const c = dot2(wd, n);
      if (Math.abs(c) < 0.5) continue;
      for (const e of ['a', 'b'] as const) {
        const p = e === 'a' ? a : b;
        if (Math.abs(kq(p)) > half + 0.03 || tq(p) < -half - 0.05 || tq(p) > L + half + 0.05) continue;
        w[e] = fromB({ x: p.x + wd.x * (d / c), y: p.y + wd.y * (d / c) });
      }
    }
  }
  return { walls, drawing };
}

/** Umlaufsinn wie `ref` (die Verschneidung liefert ihn beliebig; Prüfungen und Zeichnung erwarten den des Generators) */
function sameTurn(r: P[], ref: readonly P[]): P[] {
  const sa = (q: readonly P[]) => q.reduce((s2, p, i) => s2 + p.x * q[(i + 1) % q.length]!.y - q[(i + 1) % q.length]!.x * p.y, 0);
  return sa(r) * sa(ref) < 0 ? [...r].reverse() : r;
}

/** Ecken entfernen, die höchstens 5 mm neben der Linie ihrer Nachbarn liegen (Rundungsreste aus dem Verschneiden) */
function simplifyRing(r: P[]): P[] {
  let ring = r;
  for (let changed = true; changed && ring.length > 3;) {
    changed = false;
    for (let i = 0; i < ring.length && ring.length > 3; i++) {
      const a = ring[(i + ring.length - 1) % ring.length]!, p = ring[i]!, b = ring[(i + 1) % ring.length]!;
      const l = Math.hypot(b.x - a.x, b.y - a.y);
      const d = l < 1e-6 ? Math.hypot(p.x - a.x, p.y - a.y) : Math.abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) / l;
      if (d <= 0.005) { ring = ring.filter((_, j) => j !== i); changed = true; break; }
    }
  }
  return ring;
}

/** Modellpunkt → Gebäuderahmen (wie host/model.ts modelToBuilding, FRAME_BASE 100 000 mm) */
function modelToBuildingPt(frame: { o: P; ox: P; oy: P }, q: [number, number]): P {
  const s = 1000 / 100_000;
  const ux = (frame.ox.x - frame.o.x) * s, uy = (frame.ox.y - frame.o.y) * s;
  const vx = (frame.oy.x - frame.o.x) * s, vy = (frame.oy.y - frame.o.y) * s;
  return { x: frame.o.x + ux * q[0] + vx * q[1], y: frame.o.y + uy * q[0] + vy * q[1] };
}
function buildingToModelPt(frame: { o: P; ox: P; oy: P }, p: P): [number, number] {
  const s = 1000 / 100_000;
  const ux = (frame.ox.x - frame.o.x) * s, uy = (frame.ox.y - frame.o.y) * s;
  const vx = (frame.oy.x - frame.o.x) * s, vy = (frame.oy.y - frame.o.y) * s;
  const det = ux * vy - uy * vx;
  const dx = p.x - frame.o.x, dy = p.y - frame.o.y;
  return [Math.round(((dx * vy - dy * vx) / det) * 1000) / 1000, Math.round(((ux * dy - uy * dx) / det) * 1000) / 1000];
}

/** liegt das Bauteilmodell im Gebäuderahmen (Stufe 1/2 nach rectifyModel, Stufe 4)? */
function isBuildingFrame(f: { o: P; ox: P; oy: P }): boolean {
  return Math.abs(f.o.x) < 1e-6 && Math.abs(f.o.y) < 1e-6 && Math.abs(f.ox.x - 100) < 1e-6 && Math.abs(f.ox.y) < 1e-6 && Math.abs(f.oy.x) < 1e-6 && Math.abs(f.oy.y - 100) < 1e-6;
}

function ringArea(r: readonly P[]): number {
  return Math.abs(r.reduce((s, p, i) => s + p.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * p.y, 0)) / 2;
}

type SqState = {
  walls: DtoWall[];
  units: { polygon: P[]; rooms: { polygon: P[]; areaM2?: number; type?: string }[]; woflvM2?: number }[];
  circulation: { polygon: P[] }[];
  cores: { landing: P[]; stair?: P[]; lift?: P[] }[];
  drawing: { s: string; k: string; p: P[] }[] | undefined;
  doors: { a: P; b: P }[];
  model: SqModel[] | undefined;
};

/**
 * Möbel an einer verschobenen Wand gehen mit (24.11.2026, Nutzer: „Küche schwebt im Raum“): Möbelflächen, die an einer Fläche der
 * alten Wand stehen, und alles, was in ihnen liegt (Kochfeld, Spüle), um `T` verschieben.
 */
function moveFurniture<D extends { s: string; k: string; p: P[] }>(drawing: D[], X: DtoWall, T: P): D[] {
  const L = Math.hypot(X.b.x - X.a.x, X.b.y - X.a.y);
  if (L < 0.05 || Math.hypot(T.x, T.y) < 0.002) return drawing;
  const dir = { x: (X.b.x - X.a.x) / L, y: (X.b.y - X.a.y) / L };
  const n = { x: -dir.y, y: dir.x };
  const half = X.thicknessM / 2;
  const kt = (q: P) => [dot2(sub2(q, X.a), dir), dot2(sub2(q, X.a), n)] as const;
  const boxes: [number, number, number, number][] = [];
  for (const it of drawing) {
    if (it.s !== 'furniture' || it.k !== 'poly') continue;
    const ps = it.p.map(kt);
    if (!ps.some(([t, k]) => Math.abs(Math.abs(k) - half) <= 0.03 && t >= -0.1 && t <= L + 0.1)) continue;
    boxes.push([Math.min(...ps.map((x) => x[0])) - 0.01, Math.max(...ps.map((x) => x[0])) + 0.01, Math.min(...ps.map((x) => x[1])) - 0.01, Math.max(...ps.map((x) => x[1])) + 0.01]);
  }
  if (!boxes.length) return drawing;
  const inBox = (q: P) => { const [t, k] = kt(q); return boxes.some(([t0, t1, k0, k1]) => t >= t0 && t <= t1 && k >= k0 && k <= k1); };
  return drawing.map((it) => (it.s === 'furniture' && it.p.every(inBox) ? { ...it, p: it.p.map((q) => ({ x: r4(q.x + T.x), y: r4(q.y + T.y) })) } : it));
}

/**
 * Treppenhaus als Rechteck parallel zum Treppenlauf, nachdem das Kerninnere auf den Knoten gerückt ist: die Seitenwand am Knoten
 * läuft gerade vom Knoten quer zur oberen Wand, die Wand hinter dem Lauf (bisher teils geknickt und schräg) wird eine gerade Wand
 * parallel zur oberen – so weit vom Lauf entfernt wie bisher an der engsten Stelle (der Stichflur behält seine Breite, der Kern wird
 * tiefer). Wände, die an der alten hinteren Wand anschlossen, Raumkanten, Podest und Zeichnung gehen mit.
 * `N` Knoten, `F` anderes Ende der oberen Wand `X` (vor ihrer Verschiebung), Kerninneres schon um `T0` verschoben.
 */
function squareCore(st: SqState, c: SqState['cores'][number], X: DtoWall, N: P, F: P, T0: P): { walls: DtoWall[]; drawing: SqState['drawing']; gone?: (q: P) => boolean } {
  const L = Math.hypot(X.b.x - X.a.x, X.b.y - X.a.y);
  const e1 = { x: (X.b.x - X.a.x) / L, y: (X.b.y - X.a.y) / L };
  let e2 = { x: -e1.y, y: e1.x };
  const inner = [c.stair, c.lift].filter((r): r is P[] => !!r && r.length >= 3);
  if (!inner.length) return { walls: st.walls, drawing: st.drawing };
  // nur, wenn die obere Wand parallel zum Treppenlauf liegt (Richtung aus der längsten Kante der Treppe): sonst kippte die Seitenwand
  const stairRing = inner[0]!;
  let se = { x: 1, y: 0 }, sl = 0;
  for (let i = 0; i < stairRing.length; i++) {
    const e = sub2(stairRing[(i + 1) % stairRing.length]!, stairRing[i]!);
    const l = Math.hypot(e.x, e.y);
    if (l > sl) { sl = l; se = { x: e.x / l, y: e.y / l }; }
  }
  const cross = Math.abs(se.x * e1.y - se.y * e1.x), par = Math.abs(dot2(se, e1));
  if (Math.min(cross, par) > Math.sin((0.5 * Math.PI) / 180)) return { walls: st.walls, drawing: st.drawing };
  const cen = inner[0]!.reduce((a, q) => ({ x: a.x + q.x / inner[0]!.length, y: a.y + q.y / inner[0]!.length }), { x: 0, y: 0 });
  if (dot2(sub2(cen, N), e2) < 0) e2 = { x: -e2.x, y: -e2.y };
  const half = X.thicknessM / 2;
  const u1 = (p: P) => dot2(sub2(p, N), e1), u2 = (p: P) => dot2(sub2(p, N), e2);
  const sFar = Math.max(...inner.flatMap((r) => r.map(u2)));
  const uMin = Math.min(u1(F), 0), uMax = Math.max(u1(F), 0);
  const sideN = u1(F) < 0 ? 1 : -1; // Lage des Knotens N gegenüber F längs e1 (N bei 0)
  void sideN;
  const at = (a: number, b: number): P => ({ x: r4(N.x + e1.x * a + e2.x * b), y: r4(N.y + e1.y * a + e2.y * b) });
  const isCore = (w: DtoWall) => w.kind === 'core' || w.kind === 'shaft';
  const len = (w: DtoWall) => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);
  // hintere Wände: Kernwände ganz jenseits des Laufs, annähernd parallel zur oberen Wand, im Bereich des Kerns
  const back = st.walls.filter((w) => isCore(w) && len(w) > 0.3 && Math.abs(dot2({ x: (w.b.x - w.a.x) / len(w), y: (w.b.y - w.a.y) / len(w) }, e1)) > 0.9
    && Math.min(u2(w.a), u2(w.b)) > sFar - 0.05 && Math.max(u2(w.a), u2(w.b)) < sFar + 3 && Math.max(u1(w.a), u1(w.b)) > uMin - 0.3 && Math.min(u1(w.a), u1(w.b)) < uMax + 0.3);
  // Seitenwand am Knoten: Kernwand mit einem Ende auf N, quer zur oberen Wand
  const side = st.walls.filter((w) => isCore(w) && w !== X && len(w) > 0.3 && (Math.hypot(w.a.x - N.x, w.a.y - N.y) < 0.02 || Math.hypot(w.b.x - N.x, w.b.y - N.y) < 0.02)
    && Math.abs(dot2({ x: (w.b.x - w.a.x) / len(w), y: (w.b.y - w.a.y) / len(w) }, e2)) > 0.9);
  if (!back.length || side.length !== 1) return { walls: st.walls, drawing: st.drawing };
  // bisherige engste lichte Weite hinter dem Lauf (vor dem Verschieben des Laufs um d)
  // Verschiebung des Laufs quer zur oberen Wand (in Richtung Kern positiv)
  const dE2 = dot2(T0, e2);
  const clearOld = Math.min(...back.map((w) => Math.min(u2(w.a), u2(w.b)) - w.thicknessM / 2)) - (sFar - dE2);
  if (!(clearOld > 0.5)) return { walls: st.walls, drawing: st.drawing };
  // Achse der neuen hinteren Wand: so tief wie bisher hinter dem Lauf, aber Dielen/Flure hinter dem Kern behalten mindestens
  // FLUR_MIN_M lichte Breite (24.11.2026, Nutzer: „Flur zu eng“ – der tiefere Kern drückte den Dielenstreifen auf 0,87 m); der
  // Stichflur hinter dem Lauf behält ebenfalls mindestens FLUR_MIN_M
  const FLUR_MIN_M = 1.25;
  let wb = sFar + clearOld + half;
  const backFace = Math.min(...back.map((w) => Math.min(u2(w.a), u2(w.b)) + w.thicknessM / 2));
  for (const u of st.units) for (const r of u.rooms) {
    if (r.type !== 'DIELE' && r.type !== 'FLUR') continue;
    const ring = r.polygon;
    if (!ring.some((q) => Math.abs(u2(q) - backFace) < 0.05 && u1(q) >= uMin - 0.3 && u1(q) <= uMax + 0.3)) continue;
    // gegenüberliegende Kanten parallel zur Hinterwand, im Bereich des Kerns, jenseits der Wand
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
      if (Math.abs(u2(a) - u2(b)) > 0.03 || Math.hypot(b.x - a.x, b.y - a.y) < 0.3) continue;
      const k = (u2(a) + u2(b)) / 2;
      if (k < backFace + 0.3 || Math.max(u1(a), u1(b)) < uMin || Math.min(u1(a), u1(b)) > uMax) continue;
      wb = Math.min(wb, k - FLUR_MIN_M - half);
    }
  }
  // Türen in den Seitenwänden des Kerns (Wohnungstür vom Podest): die Hinterwand bleibt jenseits ihres Endes
  const sideDoorEnd = Math.max(-Infinity, ...st.doors.filter((o) => Math.abs(u1(o.a) - u1(o.b)) < 0.05 && u2(o.a) > -0.05 && u2(o.b) > -0.05
    && st.walls.some((w) => isCore(w) && len(w) > 0.3 && Math.abs(dot2({ x: (w.b.x - w.a.x) / len(w), y: (w.b.y - w.a.y) / len(w) }, e2)) > 0.99 && Math.abs(u1(w.a) - u1(o.a)) < w.thicknessM / 2 + 0.03))
    .map((o) => Math.max(u2(o.a), u2(o.b))));
  wb = Math.max(wb, sFar + FLUR_MIN_M + half, sideDoorEnd + half);
  const R = side[0]!;
  const oldSegs = [R, ...back];
  const nearOld = (p: P, tol: number) => oldSegs.some((w) => {
    const l = len(w); const e = { x: (w.b.x - w.a.x) / l, y: (w.b.y - w.a.y) / l }; const n = { x: -e.y, y: e.x };
    const t = dot2(sub2(p, w.a), e);
    return Math.abs(dot2(sub2(p, w.a), n)) <= tol && t >= -tol && t <= l + tol;
  });
  const Fb = at(u1(F), wb), Nb = at(0, wb);
  const oldBackNodes = back.flatMap((w) => [w.a, w.b]);
  const atOldBackNode = (p: P) => oldBackNodes.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 0.02);
  /** Lage einer Ecke zu einer alten Wand: −1 Innenfläche (Kernseite), 0 Achse, +1 Außenfläche; null, wenn nicht an ihr */
  const relTo = (p: P, w: DtoWall, towardCore: P): number | null => {
    const l = len(w); const e = { x: (w.b.x - w.a.x) / l, y: (w.b.y - w.a.y) / l }; let n = { x: -e.y, y: e.x };
    if (dot2(sub2(towardCore, w.a), n) > 0) n = { x: -n.x, y: -n.y }; // n zeigt vom Kern weg
    const k = dot2(sub2(p, w.a), n), t = dot2(sub2(p, w.a), e);
    if (t < -half - 0.08 || t > l + half + 0.08 || Math.abs(k) > w.thicknessM / 2 + 0.08) return null;
    return Math.abs(k) < 0.03 ? 0 : k > 0 ? 1 : -1;
  };
  const coreMid = at(u1(F) / 2, sFar / 2);
  let walls = st.walls.filter((w) => !back.includes(w)).map((w) => {
    if (w === R) return { ...w, a: { x: r4(N.x), y: r4(N.y) }, b: Nb };
    // Seitenwand an F (gegenüber): Ende an der alten hinteren Wand auf die neue
    const l = len(w);
    if (l < 0.05) return w;
    const e = { x: (w.b.x - w.a.x) / l, y: (w.b.y - w.a.y) / l };
    let a = w.a, b = w.b;
    for (const end of ['a', 'b'] as const) {
      const p = end === 'a' ? a : b;
      if (!atOldBackNode(p) && !(TRAGEND_KINDS.has(w.kind) && nearOld(p, half + 0.02)) && !(w.kind === 'inner' && nearOld(p, half + 0.1))) continue;
      if (Math.abs(dot2(e, e2)) < 0.5) continue;
      // längs der eigenen Richtung auf die neue Achse (tragend) bzw. die nächste Fläche (Innenwand)
      // Innenwand: an die Fläche auf ihrer Seite (ihr anderes Ende liegt außerhalb bzw. innerhalb des Kerns)
      const other = end === 'a' ? b : a;
      const outside = u2(other) > u2(p);
      const target = TRAGEND_KINDS.has(w.kind) ? wb : wb + (outside ? 1 : -1) * half;
      const s = (target - u2(p)) / dot2(e, e2);
      const q = { x: r4(p.x + e.x * s), y: r4(p.y + e.y * s) };
      if (end === 'a') a = q; else b = q;
    }
    return a === w.a && b === w.b ? w : { ...w, a, b };
  });
  walls = [...walls, { ...back[0]!, a: Fb, b: Nb }];
  // Raumkanten, Podest: Ecken an der alten Seiten-/Hinterwand auf die neuen Flächen bzw. Achsen
  const snap = (p: P): P => {
    const rR = relTo(p, R, coreMid);
    // neue Seitenwand: Achse bei e1 = 0, vom Kern weg ist die Richtung von F weg
    const nearBack = back.some((w) => relTo(p, w, coreMid) !== null);
    if (rR !== null && !(nearBack && u2(p) > sFar)) return at(rR * half * -Math.sign(u1(F) || 1), u2(p));
    for (const w of back) {
      const r = relTo(p, w, coreMid);
      if (r !== null) return at(u1(p), wb + r * half);
    }
    return p;
  };
  const area = (r: readonly P[]) => Math.abs(r.reduce((s, p, i) => s + p.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * p.y, 0)) / 2;
  for (const u of st.units) {
    u.polygon = u.polygon.map(snap);
    let dW = 0;
    for (const r of u.rooms) {
      const a0 = area(r.polygon);
      r.polygon = r.polygon.map(snap);
      const da = area(r.polygon) - a0;
      if (Math.abs(da) > 1e-4 && typeof r.areaM2 === 'number') { r.areaM2 = Math.round((r.areaM2 + da) * 100) / 100; dW += da; }
    }
    if (Math.abs(dW) > 1e-4 && typeof u.woflvM2 === 'number') u.woflvM2 = Math.round((u.woflvM2 + dW) * 100) / 100;
  }
  // Podest/Erschließung reichen bis zu den Wandachsen: Ecken an der alten Seiten-/Hinterwand auf die neuen Achsen
  const snapAxis = (p: P): P => {
    const nR = relTo(p, R, coreMid) !== null && u2(p) <= wb + half;
    const nB = back.some((w) => relTo(p, w, coreMid) !== null);
    if (!nR && !nB) return p;
    return at(nR ? 0 : u1(p), nB ? wb : u2(p));
  };
  // Podestfläche neu: Kernrechteck auf den Achsen ohne Treppe und Aufzug (die alte Fläche folgte der schiefen Übergangsform)
  const rect = [at(u1(F), 0), at(0, 0), at(0, wb), at(u1(F), wb)];
  let landingPoly: P[] | null = null;
  try {
    let pieces = [toMm(rect)];
    for (const r of inner) pieces = pieces.flatMap((pg) => clipDifference(pg, toMm(r)));
    const best = pieces.filter((pg) => !pg.holes?.length).sort((a, b) => Math.abs(ringArea(fromMm(b))) - Math.abs(ringArea(fromMm(a))))[0];
    if (best) landingPoly = fromMm(best);
  } catch {
    landingPoly = null;
  }
  const inRect = (r: readonly P[]) => { const m = r.reduce((a, q) => ({ x: a.x + q.x / r.length, y: a.y + q.y / r.length }), { x: 0, y: 0 }); return u1(m) * Math.sign(u1(F) || 1) >= -0.01 && Math.abs(u1(m)) <= Math.abs(u1(F)) + 0.01 && u2(m) >= -0.01 && u2(m) <= wb + 0.01; };
  for (const k of st.circulation) k.polygon = landingPoly && inRect(k.polygon) ? landingPoly : k.polygon.map(snapAxis);
  c.landing = landingPoly ?? c.landing.map(snapAxis);
  // Zeichnung: Stücke der alten Seiten-/Hinterwand entfallen (tragende Wände zeichnet die Ansicht aus den Achsen), Flächen der
  // Erschließung/Treppe folgen den neuen Kanten
  const drawing = st.drawing?.flatMap((it) => {
    if (it.s.startsWith('wall') && it.s !== 'wallInner' && it.p.every((q) => nearOld(q, half + 0.12))) return [];
    if (it.s === 'wallInner' && it.k === 'poly') {
      // Innenwandstück, das an der alten Hinterwand endete: Enden längs seiner Richtung an die neue Fläche auf seiner Seite
      const near = it.p.map((q) => back.some((w) => relTo(q, w, coreMid) !== null) || nearOld(q, half + 0.15));
      if (!near.some(Boolean) || near.every(Boolean)) return [it];
      let dirI = { x: 1, y: 0 }, bl = 0;
      for (let i = 0; i < it.p.length; i++) {
        const e = sub2(it.p[(i + 1) % it.p.length]!, it.p[i]!);
        const l = Math.hypot(e.x, e.y);
        if (l > bl) { bl = l; dirI = { x: e.x / l, y: e.y / l }; }
      }
      const cI = dot2(dirI, e2);
      if (Math.abs(cI) < 0.5) return [it];
      const far = it.p.filter((_, i) => !near[i]);
      const outside = far.reduce((sum, q) => sum + u2(q), 0) / far.length > wb;
      const target = wb + (outside ? 1 : -1) * half;
      return [{ ...it, p: it.p.map((q, i) => (near[i] ? { x: r4(q.x + dirI.x * ((target - u2(q)) / cI)), y: r4(q.y + dirI.y * ((target - u2(q)) / cI)) } : q)) }];
    }
    if (it.s === 'core') {
      // Podestfläche der Zeichnung (nicht Treppe/Aufzug): durch die neue ersetzen
      const isInner = inner.some((r) => r.length === it.p.length && it.p.every((q) => r.some((x) => Math.hypot(x.x - q.x, x.y - q.y) < 0.03)));
      if (it.k === 'poly' && !isInner && landingPoly && inRect(it.p) && it.p.length > 4) return [{ ...it, p: landingPoly }];
      return [{ ...it, p: it.p.map(snapAxis) }];
    }
    return [it];
  });
  // Bauteilmodell im Gebäuderahmen (Stufe 4): dieselben Wände und die Türen darin (die Web-Ansicht zeichnet daraus)
  const cl0m = Math.min(0, u1(F)) + half, cl1m = Math.max(0, u1(F)) - half;
  const onBack = (p: P) => back.some((w) => relTo(p, w, coreMid) !== null);
  for (const md of st.model ?? []) {
    if (!isBuildingFrame(md.frame)) continue;
    const toB = (q: [number, number]): P => modelToBuildingPt(md.frame, q);
    const fromB = (p: P): [number, number] => buildingToModelPt(md.frame, p);
    const old = new Map(md.walls.map((w) => [w, { a: toB(w.a), b: toB(w.b) }] as const));
    const moved = new Map<string, { a: P; b: P }>();
    const oldBack = md.walls.filter((w) => (w.kind === 'kern' || w.kind === 'schacht') && onBack(old.get(w)!.a) && onBack(old.get(w)!.b)
      && Math.abs(u2(old.get(w)!.a) - u2(old.get(w)!.b)) < 0.05);
    const oldBackPts = oldBack.flatMap((w) => [old.get(w)!.a, old.get(w)!.b]);
    for (const w of md.walls) {
      const o0 = old.get(w)!;
      let a = o0.a, b = o0.b;
      if (oldBack.includes(w)) {
        const tgt = (p: P) => at(relTo(p, R, coreMid) !== null ? 0 : u1(p), wb);
        a = tgt(a); b = tgt(b);
      } else if ((w.kind === 'kern' || w.kind === 'schacht') && relTo(a, R, coreMid) !== null && relTo(b, R, coreMid) !== null && Math.abs(u1(a) - u1(b)) < 0.05) {
        const aN = Math.abs(u2(a)) < Math.abs(u2(b));
        a = aN ? { x: N.x, y: N.y } : Nb; b = aN ? Nb : { x: N.x, y: N.y };
      } else {
        for (const e of ['a', 'b'] as const) {
          const p = e === 'a' ? a : b, q = e === 'a' ? b : a;
          if (!oldBackPts.some((x) => Math.hypot(x.x - p.x, x.y - p.y) < 0.03)) continue;
          const x = lineX(p, q, at(0, wb), at(1, wb));
          if (x) { if (e === 'a') a = x; else b = x; }
        }
      }
      if (a === o0.a && b === o0.b) continue;
      w.a = fromB(a); w.b = fromB(b);
      if (w.id) moved.set(w.id, { a, b });
    }
    for (const d of md.doors ?? []) {
      const w = md.walls.find((x) => x.id === d.wallId);
      if (!w || !oldBack.includes(w)) continue;
      const o0 = old.get(w)!, nw = moved.get(d.wallId);
      if (!nw) continue;
      const ol = Math.hypot(o0.b.x - o0.a.x, o0.b.y - o0.a.y);
      const c0 = add2(o0.a, { x: ((o0.b.x - o0.a.x) / ol) * d.t, y: ((o0.b.y - o0.a.y) / ol) * d.t });
      const sc = Math.min(Math.max(u1(c0), cl0m + d.width / 2), cl1m - d.width / 2);
      const nl = Math.hypot(nw.b.x - nw.a.x, nw.b.y - nw.a.y);
      d.t = Math.round(dot2(sub2(at(sc, wb), nw.a), { x: (nw.b.x - nw.a.x) / nl, y: (nw.b.y - nw.a.y) / nl }) * 1000) / 1000;
    }
  }
  // Türen in der alten hinteren Wand (Wohnungstür am Stichflur): auf die neue Achse, längs innerhalb der lichten Weite des Kerns
  // (24.11.2026, Nutzer: „Wohnungstür sitzt nicht richtig in der Wand“); ihre Zeichnung (Blatt, Schwenk) geht mit
  let out = drawing;
  const cl0 = Math.min(0, u1(F)) + half, cl1 = Math.max(0, u1(F)) - half;
  for (const o of st.doors) {
    const om = { x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 };
    if (Math.abs(u2(o.a) - u2(o.b)) > 0.05 || !back.some((w) => relTo(om, w, coreMid) !== null)) continue;
    let s0 = u1(o.a), s1 = u1(o.b);
    const lo = Math.min(s0, s1), hi = Math.max(s0, s1);
    const sh = hi > cl1 ? cl1 - hi : lo < cl0 ? cl0 - lo : 0;
    s0 += sh; s1 += sh;
    const na = at(s0, wb), nb = at(s1, wb);
    const D = sub2(na, o.a);
    const m = { x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 }, wd = Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y);
    if (out) out = out.map((it) => ((it.s === 'door' || it.s === 'doorSwing') && it.p.every((q) => Math.hypot(q.x - m.x, q.y - m.y) <= wd + 0.15)
      && it.p.some((q) => Math.min(Math.hypot(q.x - o.a.x, q.y - o.a.y), Math.hypot(q.x - o.b.x, q.y - o.b.y)) <= 0.2)
      ? { ...it, p: it.p.map((q) => ({ x: r4(q.x + D.x), y: r4(q.y + D.y) })) } : it));
    o.a = na; o.b = nb;
  }
  return { walls, drawing: out, gone: (q: P) => nearOld(q, half + 0.12) };
}
