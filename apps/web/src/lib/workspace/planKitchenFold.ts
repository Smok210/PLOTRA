// Küchenzeile knickt in der Ecke ab (Nutzer 11.12.2026: „Ziehe ich eine Küchenzeile, die 3,2 m lang ist, in eine Ecke, die nur 1,8 m
// breit ist, sollte sie sich als L-Küche angepasst in die Ecke einfügen, um nicht überzustehen“). Reicht die freie Strecke an der Wand
// (zwischen Querwänden, Türen samt Leibung, niedrigen Fenstern, anderen Möbeln – dieselben Grenzen wie beim Ziehen der Länge,
// planFurnitureResize.ts) nicht für die ganze Zeile, füllt die Zeile diese Strecke, und der Rest steht als zweite Zeile an der Querwand
// (L-Küche); reicht auch die nicht, kommt eine dritte an die gegenüberliegende Querwand (U-Küche). Die Zeilen stoßen in der Ecke
// aneinander und gelten in der Abstandsprüfung als eine Einrichtung (clearances.ts „Übereck-Küche“), jede mit ihrer Bewegungsfläche.
// Ergebnis: furniture.swap der Zeile (gleiche Art, neue Länge und Lage) plus furniture.add je Schenkel – dieselben Operationen wie
// Katalog und Längenziehen, der Server rechnet sie ohne Änderung nach.

import type { FpModel, FpModelFurniture, FpModelPt, PtM } from './floorPlanDto';
import { furnitureBack, furnitureRect, insideRoom, placeFurniture, rectsOverlap, type PlanOp } from './planEdit';
import { RESIZABLE, obstacles, resizeTo, withLength } from './planFurnitureResize';

/** kürzester Schenkel (m): ein Unterschrank */
export const KITCHEN_LEG_MIN_M = 0.6;
/** Länge des Startstücks, mit dem die freie Strecke an der Zeigerlage gesucht wird */
const SEED_M = 0.6;

export interface KitchenFold {
  /** Zeile mit neuer Länge und Lage, Schenkel (neu) */
  main: FpModelFurniture;
  legs: FpModelFurniture[];
  /** Operationen: Tausch der Zeile, dann je Schenkel ein Hinzufügen */
  ops: PlanOp[];
  /** Länge, die in keiner Ecke mehr Platz fand (m) */
  lost: number;
}

const unit = (deg: number): FpModelPt => { const r = (deg * Math.PI) / 180; return [Math.cos(r), Math.sin(r)]; };
const r4 = (x: number): number => Math.round(x * 10000) / 10000;

/**
 * L- bzw. U-Küche für die Zeile `f` mit der Rückseitenmitte `back` (gewünschte Lage, Modellrahmen) und der Drehung `rotation`, zu der
 * `back` gehört; passt in keiner Ecke ein Schenkel, die auf die freie Strecke gekürzte Zeile (`legs` leer, `lost` > 0); null, wenn die
 * Zeile dort ganz Platz hat, keine Wand dahinter steht oder die freie Strecke kürzer als die kürzeste Zeile ist.
 */
export function foldKitchen(part: FpModel, f: FpModelFurniture, back: FpModelPt, rotation: number, opts: { rooms?: readonly (readonly PtM[])[]; newId: (k: number) => string; /** Ende gezogen: die Zeile `main` (bis zum Hindernis verlängert) bleibt, der Rest knickt nur an diesem Ende ab */ grow?: { main: FpModelFurniture; end: 0 | 1 } }): KitchenFold | null {
  if (f.type !== 'kuechenzeile' || f.group !== undefined && f.group !== f.id) return null;
  const total = f.w;
  // ohne die Zeile selbst (sie liegt noch an der alten Stelle) und ohne ihre Gruppe
  const rest: FpModel = { ...part, furniture: part.furniture.filter((o) => o.id !== f.id && o.group !== f.id) };
  const ro = { rooms: opts.rooms };
  const fixed = opts.grow ? growMain(rest, opts.grow.main) : null;
  if (opts.grow && !fixed) return null;
  const free = fixed ?? freeStretch(rest, f, back, rotation, ro);
  if (!free || free.w >= total - 0.005) return null;
  return foldAt(rest, f, free, total, back, opts.grow ? [opts.grow.end] : null, ro, opts.newId);
}

// ---- Schränke an zu kurzer Wand (Nutzer 19.12.2026: „Ja, Schränke kürzen“) ----

/** Schränke, die beim Ziehen an eine zu kurze Wand bzw. Wandstrecke auf die freie Länge gekürzt werden */
export const SHORTEN_TO_WALL: ReadonlySet<string> = new Set(['kleiderschrank', 'einbauschrank']);

/**
 * Schrank `f` an der Wand an der Zeigerlage `back` (Rückseitenmitte zur Drehung `rotation`): reicht die freie Strecke dort (zwischen
 * Querwänden, Türen samt Schwenkbereich, niedrigen Fenstern, anderen Möbeln) nicht für die ganze Länge, die gekürzte Fassung als
 * furniture.swap – Kleiderschrank auf ganze Türen (Modulmaß 0,50 m), Einbauschrank füllt die Nische (1 cm) – so nah am Zeiger, wie die
 * Strecke zulässt. Passt er ganz, liegt der Zeiger aber vor einem Hindernis (Fenster, Tür), rückt er daneben (furniture.move). null,
 * wenn er an der Zeigerlage frei steht, keine Wand dahinter steht oder nicht einmal die Mindestlänge passt.
 */
export function shortenToWall(part: FpModel, f: FpModelFurniture, back: FpModelPt, rotation: number, opts: { rooms?: readonly (readonly PtM[])[] } = {}): { f: FpModelFurniture; op: PlanOp } | null {
  if (!SHORTEN_TO_WALL.has(f.type) || (f.group !== undefined && f.group !== f.id)) return null;
  const spec = RESIZABLE[f.type];
  if (!spec) return null;
  const rest: FpModel = { ...part, furniture: part.furniture.filter((o) => o.id !== f.id && o.group !== f.id) };
  const free = freeStretch(rest, f, back, rotation, { rooms: opts.rooms });
  if (!free) return null;
  const whole = free.w >= f.w - 0.005;
  const w = whole ? f.w : r4(f.type === 'kleiderschrank' ? Math.floor((free.w + 1e-6) / spec.step) * spec.step : Math.floor(free.w * 100 + 1e-6) / 100);
  if (w < spec.min - 1e-6) return null;
  const fb = furnitureBack(rest, free);
  if (!fb) return null;
  // Mitte des Schranks an der Zeigerlage (mit der Drehung beim Greifen) längs der Strecke, so weit die Strecke reicht
  const r0 = (rotation * Math.PI) / 180;
  const c: FpModelPt = [back[0] - Math.sin(r0) * (f.d / 2), back[1] + Math.cos(r0) * (f.d / 2)];
  const u = unit(free.rotation);
  const a = (c[0] - fb[0]) * u[0] + (c[1] - fb[1]) * u[1];
  const room = Math.max(0, (free.w - w) / 2);
  const m = Math.max(-room, Math.min(room, a));
  // passt er ganz und liegt der Zeiger schon in der Strecke, gilt die Lage beim Ziehen (kein Eingriff)
  if (whole && Math.abs(m - a) < 0.01) return null;
  // Strecke [−free.w/2, free.w/2] um fb: Ende 1 auf m + w/2, dann Länge w mit festem Ende 1
  const g1 = withLength(rest, free, 1, free.w / 2 + m + w / 2);
  const g = g1 ? withLength(rest, g1, 0, w) : null;
  if (!g) return null;
  const out: FpModelFurniture = { ...g, id: f.id, type: f.type, w, d: f.d, roomId: f.roomId };
  // ganz im Raum (die freie Strecke kann über eine Raumgrenze ohne Wand reichen)
  if (opts.rooms?.length && !insideRoom({ ...rest, furniture: [...rest.furniture, out] }, out, opts.rooms)) return null;
  const op: PlanOp = whole
    ? { op: 'furniture.move', id: f.id, t: g.t, offset: g.offset, rotation: g.rotation, refWallId: g.refWallId }
    : { op: 'furniture.swap', id: f.id, type: f.type, w, d: f.d, t: g.t, offset: g.offset, rotation: g.rotation, refWallId: g.refWallId };
  return { f: out, op };
}

/** die verlängerte Zeile steht an der Wandfläche (sonst gibt es keine Ecke) */
function growMain(rest: FpModel, main: FpModelFurniture): FpModelFurniture | null {
  const wall = rest.walls.find((w) => w.id === main.refWallId);
  return wall && Math.abs(Math.abs(main.offset) - wall.thickness / 2) <= 0.02 ? main : null;
}

/** freie Strecke an der Wand um die Zeigerlage (Startstück, nach beiden Seiten bis zum ersten Hindernis) */
function freeStretch(rest: FpModel, f: FpModelFurniture, back: FpModelPt, rotation: number, ro: { rooms?: readonly (readonly PtM[])[] }): FpModelFurniture | null {
  // Startstück an der Zeigerlage, an die Wandfläche gefangen
  const probe: FpModelFurniture = { ...f, w: SEED_M };
  // auch an einer Wand mit anderer Richtung (quer, gegenüber): `back` gehört zu `rotation`, das Startstück dreht sich an die Wand, an
  // die seine Mitte kommt (Nutzer 19.12.2026: „Automatische Ausrichtung, Drehung und Anpassung der Länge … prüfen“ – an einer
  // Querwand knickte die Zeile vorher nicht ab, weil die Rückseite mit der gedrehten Lage gerechnet ein Stück vor der Wand lag)
  const pl = placeFurniture(rest, probe, back, rotation, { faceSnap: true, turn: true });
  if (!pl.refWallId) return null;
  let seed: FpModelFurniture = { ...probe, t: pl.t, offset: pl.offset, rotation: pl.rotation, refWallId: pl.refWallId };
  // nur an der Wand (frei im Raum gibt es keine Ecke): Rückseite an der Wandfläche
  const wall = rest.walls.find((w) => w.id === pl.refWallId);
  if (!wall || Math.abs(Math.abs(pl.offset) - wall.thickness / 2) > 0.02) return null;
  // steht das Startstück in einem Hindernis (Schwenkbereich einer Tür, anderes Möbel), rückt es längs der Wand zum nächsten freien Platz –
  // sonst zählte das Hindernis beim Strecken nicht (es berührt die Zeile schon) und Zeile bzw. Schrank stünden in der Tür
  const obs = obstacles({ ...rest, furniture: [...rest.furniture, seed] }, seed);
  const clear = (g: FpModelFurniture): boolean => { const r = furnitureRect({ ...rest, furniture: [...rest.furniture, g] }, g); return !!r && !obs.some((o) => rectsOverlap(r, o, 0.005)); };
  if (!clear(seed)) {
    const len = Math.hypot(wall.b[0] - wall.a[0], wall.b[1] - wall.a[1]);
    let found: FpModelFurniture | null = null;
    // höchstens die halbe Länge plus ein Startstück: das Möbel reicht dann noch bis an die Zeigerlage
    for (let k = 1; k * 0.05 <= f.w / 2 + SEED_M + 1e-9 && !found; k++) for (const sg of [1, -1]) { const t = seed.t + sg * k * 0.05; if (t < 0 || t > len) continue; const g = { ...seed, t }; if (clear(g)) { found = g; break; } }
    if (!found) return null;
    seed = found;
  }
  const withSeed: FpModel = { ...rest, furniture: [...rest.furniture, seed] };
  const seedRect = furnitureRect(withSeed, seed);
  if (!seedRect) return null;
  // schon das Startstück steht in einem Hindernis (Tür, anderes Möbel): hier nicht
  const a = resizeTo(withSeed, seed, 1, 12, ro);
  if (!a) return null;
  const withA: FpModel = { ...rest, furniture: [...rest.furniture, a.f] };
  const b = resizeTo(withA, a.f, 0, 12, ro);
  if (!b) return null;
  return b.f;
}

/** Zeile `free` an der Wand, der Rest bis `total` in die Ecken (`only`: nur diese Enden) */
function foldAt(rest: FpModel, f: FpModelFurniture, free: FpModelFurniture, total: number, back: FpModelPt, only: (0 | 1)[] | null, ro: { rooms?: readonly (readonly PtM[])[] }, newId: (k: number) => string): KitchenFold | null {
  // Zeile füllt die freie Strecke; der Rest geht in die Ecken – zuerst die, zu der der Zeiger näher liegt
  const main: FpModelFurniture = { ...free, id: f.id, w: free.w };
  const mBack = furnitureBack(rest, main);
  if (!mBack) return null;
  const u = unit(main.rotation);
  const along = (p: FpModelPt): number => (p[0] - mBack[0]) * u[0] + (p[1] - mBack[1]) * u[1];
  const ends: (0 | 1)[] = only ?? (along(back) >= 0 ? [1, 0] : [0, 1]);
  let left = total - main.w;
  const legs: FpModelFurniture[] = [];
  let cur: FpModel = { ...rest, furniture: [...rest.furniture, main] };
  for (const E of ends) {
    if (left < KITCHEN_LEG_MIN_M - 1e-6) break;
    const leg = placeLeg(cur, main, E, left, ro, newId(legs.length));
    if (!leg) continue;
    legs.push(leg);
    left = r4(left - leg.w);
    cur = { ...cur, furniture: [...cur.furniture, leg] };
  }
  // in keiner Ecke Platz (Rest kürzer als ein Unterschrank, Querwand fehlt bzw. zugestellt): die Zeile füllt die freie Strecke, statt in
  // Tür oder Möbel daneben überzustehen (Länge passt sich der Lage an); beim Ziehen am Ende bleibt die verlängerte Zeile, wie sie ist
  if (!legs.length && (only || main.w < RESIZABLE.kuechenzeile!.min - 1e-6)) return null;
  // Schenkel an die Ecke: die Zeile behält die Bezugswand, ihre Lage kommt aus der freien Strecke
  const g0 = withLength(rest, main, 1, main.w) ?? main;
  const ops: PlanOp[] = [
    { op: 'furniture.swap', id: f.id, type: f.type, w: r4(main.w), d: main.d, t: g0.t, offset: g0.offset, rotation: main.rotation, refWallId: main.refWallId },
    ...legs.map((l): PlanOp => ({ op: 'furniture.add', id: l.id, type: l.type, w: r4(l.w), d: l.d, t: l.t, offset: l.offset, rotation: l.rotation, refWallId: l.refWallId }))
  ];
  return { main, legs, ops, lost: Math.max(0, left) };
}

/**
 * Schenkel an der Stirnseite `E` der Zeile `main` (in `cur` enthalten): Rückseite an der Querwand in der Ecke, beginnt vor der Front der
 * Zeile, wächst vom Eck weg bis `want` bzw. zum ersten Hindernis; null, wenn dort keine Querwand steht oder kein Unterschrank Platz hat.
 */
function placeLeg(cur: FpModel, main: FpModelFurniture, E: 0 | 1, want: number, ro: { rooms?: readonly (readonly PtM[])[] }, id: string): FpModelFurniture | null {
  const mBack = furnitureBack(cur, main);
  if (!mBack) return null;
  const u = unit(main.rotation), n: FpModelPt = [-u[1], u[0]];
  const along = (p: FpModelPt): number => (p[0] - mBack[0]) * u[0] + (p[1] - mBack[1]) * u[1];
  const s = E === 1 ? 1 : -1;
  // Ecke an der Stirnseite E: Rückseite des Schenkels an der Querwand, er beginnt vor der Front der Zeile
  const corner: FpModelPt = [mBack[0] + u[0] * s * (main.w / 2), mBack[1] + u[1] * s * (main.w / 2)];
  const dirL: FpModelPt = E === 1 ? n : [-n[0], -n[1]];
  const deg = (Math.atan2(dirL[1], dirL[0]) * 180) / Math.PI;
  const gap = main.d + 0.002;
  const foot: FpModelPt = [corner[0] + n[0] * (gap + SEED_M / 2), corner[1] + n[1] * (gap + SEED_M / 2)];
  const legProbe: FpModelFurniture = { id, type: 'kuechenzeile', roomId: main.roomId, refWallId: null, t: 0, offset: 0, rotation: deg, w: SEED_M, d: main.d };
  const lp = placeFurniture(cur, legProbe, foot, deg, { faceSnap: true });
  if (!lp.refWallId) return null;
  const leg: FpModelFurniture = { ...legProbe, t: lp.t, offset: lp.offset, rotation: lp.rotation, refWallId: lp.refWallId };
  // der Schenkel steht wirklich an der Querwand in der Ecke (Rückseite in der Flucht der Stirnseite, gleiche Ausrichtung)
  const lb = furnitureBack(cur, leg);
  if (!lb || Math.abs(along(lb) - s * (main.w / 2)) > 0.03 || Math.abs(((lp.rotation - deg + 540) % 360) - 180) > 1) return null;
  const lr = furnitureRect(cur, leg);
  if (!lr || cur.furniture.some((o) => { const r = furnitureRect(cur, o); return !!r && rectsOverlap(lr, r, 0.005); })) return null;
  // Länge: das Ende an der Zeile bleibt, das ferne wächst bis `want` bzw. zum ersten Hindernis
  const nearEnd: 0 | 1 = E === 1 ? 0 : 1;
  const withLeg: FpModel = { ...cur, furniture: [...cur.furniture, leg] };
  const g = resizeTo(withLeg, leg, nearEnd === 0 ? 1 : 0, want, ro);
  if (!g || g.w < KITCHEN_LEG_MIN_M - 1e-6) return null;
  return g.f;
}

// ---- Küchenform wählen (Nutzer 13.12.2026: „Küchen sollten in der Vorauswahl … in der Form (L, U etc) geändert werden können“) ----

export type KitchenShape = 'I' | 'L' | 'U';
/** Länge eines neuen Schenkels (m), höchstens bis zum ersten Hindernis */
export const KITCHEN_LEG_M = 1.8;
const JOIN_TOL_M = 0.02;

/** Zeile und ihre Schenkel (Küchenzeilen bündig vor der Front an einem Ende); ist `f` selbst ein Schenkel, die Zeile dazu */
export function kitchenAssembly(part: FpModel, f: FpModelFurniture): { main: FpModelFurniture; legs: { leg: FpModelFurniture; end: 0 | 1 }[] } | null {
  if (f.type !== 'kuechenzeile') return null;
  const legsOf = (m: FpModelFurniture): { leg: FpModelFurniture; end: 0 | 1 }[] => {
    const back = furnitureBack(part, m);
    if (!back) return [];
    const u = unit(m.rotation), h = m.w / 2, tol = JOIN_TOL_M;
    const out: { leg: FpModelFurniture; end: 0 | 1 }[] = [];
    for (const o of part.furniture) {
      if (o.id === m.id || o.type !== 'kuechenzeile') continue;
      const r = furnitureRect(part, o);
      if (!r) continue;
      const loc = r.map((p) => { const dx = p[0] - back[0], dy = p[1] - back[1]; return [dx * u[0] + dy * u[1], -dx * u[1] + dy * u[0]] as const; });
      const u0 = Math.min(...loc.map((p) => p[0])), u1 = Math.max(...loc.map((p) => p[0])), v0 = Math.min(...loc.map((p) => p[1]));
      if (Math.abs(v0 - m.d) > tol || u0 < -h - tol || u1 > h + tol) continue;
      if (Math.abs(u1 - h) <= tol) out.push({ leg: o, end: 1 });
      else if (Math.abs(u0 + h) <= tol) out.push({ leg: o, end: 0 });
    }
    return out;
  };
  const own = legsOf(f);
  if (own.length) return { main: f, legs: own };
  for (const o of part.furniture) {
    if (o.id === f.id || o.type !== 'kuechenzeile') continue;
    const l = legsOf(o);
    if (l.some((x) => x.leg.id === f.id)) return { main: o, legs: l };
  }
  return { main: f, legs: [] };
}

export const kitchenShapeOf = (part: FpModel, f: FpModelFurniture): KitchenShape | null => {
  const a = kitchenAssembly(part, f);
  return !a ? null : a.legs.length >= 2 ? 'U' : a.legs.length === 1 ? 'L' : 'I';
};

/**
 * Operationen, die die Küche von `f` in die Form `shape` bringen: Zeile = Schenkel entfernen; L/U = fehlende Schenkel an den Enden
 * (die Zeile rückt dazu bis an die nächste Querwand, ihre Länge bleibt). null, wenn die Form schon besteht oder kein Eck erreichbar ist.
 */
export function kitchenShapeOps(part: FpModel, f: FpModelFurniture, shape: KitchenShape, opts: { rooms?: readonly (readonly PtM[])[]; newId: (k: number) => string }): PlanOp[] | null {
  const a = kitchenAssembly(part, f);
  if (!a) return null;
  const want = shape === 'U' ? 2 : shape === 'L' ? 1 : 0;
  const have = a.legs.length;
  if (want === have) return null;
  const ro = { rooms: opts.rooms };
  if (want < have) {
    // kürzere Schenkel zuerst weg
    const drop = [...a.legs].sort((x, y) => x.leg.w - y.leg.w).slice(0, have - want);
    return drop.map((x): PlanOp => ({ op: 'furniture.remove', id: x.leg.id }));
  }
  const taken = new Set(a.legs.map((x) => x.end));
  const free: (0 | 1)[] = ([1, 0] as const).filter((e) => !taken.has(e));
  // Reihenfolge der Enden: je Kombination versuchen, die erste, die die gewünschte Zahl Schenkel ergibt
  const orders: (0 | 1)[][] = want - have === 2 ? [[1, 0]] : free.map((e) => [e]);
  const rest: FpModel = { ...part, furniture: part.furniture.filter((o) => o.id !== a.main.id) };
  for (const ends of orders) {
    let main = a.main;
    let cur: FpModel = { ...rest, furniture: [...rest.furniture, main] };
    const legs: FpModelFurniture[] = [];
    for (const E of ends) {
      // ohne Schenkel am anderen Ende rückt die Zeile bis an die Querwand bzw. das nächste Hindernis am Ende E
      const fixedOther = have > 0 || legs.length > 0;
      let moved = main;
      if (!fixedOther) {
        const g = resizeTo(cur, main, E, 12, ro);
        if (g) moved = withLength({ ...cur, furniture: cur.furniture.map((o) => (o.id === main.id ? g.f : o)) }, g.f, E === 1 ? 0 : 1, main.w) ?? main;
      }
      const tryCur: FpModel = { ...cur, furniture: cur.furniture.map((o) => (o.id === main.id ? moved : o)) };
      const leg = placeLeg(tryCur, moved, E, KITCHEN_LEG_M, ro, opts.newId(legs.length));
      if (!leg) continue;
      main = moved;
      legs.push(leg);
      cur = { ...tryCur, furniture: [...tryCur.furniture, leg] };
    }
    if (legs.length !== want - have) continue;
    const ops: PlanOp[] = [];
    if (main !== a.main) ops.push({ op: 'furniture.swap', id: main.id, type: main.type, w: main.w, d: main.d, t: main.t, offset: main.offset, rotation: main.rotation, refWallId: main.refWallId });
    for (const l of legs) ops.push({ op: 'furniture.add', id: l.id, type: l.type, w: r4(l.w), d: l.d, t: l.t, offset: l.offset, rotation: l.rotation, refWallId: l.refWallId });
    return ops;
  }
  return null;
}
