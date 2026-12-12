// Zeichnung des Erdgeschosses in der Darstellung der Obergeschosse (Nutzer 08.12.2026: „die EG entsprechen noch nicht der Darstellung
// der Obergeschosse“). Was aus dem Regelgeschoss herunterkommt, wird aus dessen Bauteilmodell genommen, wie DetailedPlanLayer es im
// OG zeichnet: Treppe, Podest, Aufzug und Schacht (Kernzeichnung), Kern- und Schachtwände in ihrer Lage und Stärke, Fenster der
// Außenwand. Eigene Wände des EG (Trennwände, Außenwandband) laufen in dieselben Wandflächen; Türen mit Blatt und Aufschlag wie oben.
// Alles gebäudelokal (m); das Blatt dreht nur noch.
import polygonClipping, { type MultiPolygon, type Polygon } from 'polygon-clipping';
import type { FpDraw, FpVariant, PtM } from './floorPlanDto';
import { fpModelToBuilding, fpWallPoint, parseFpModel } from './floorPlanDto';
import { drawFromModel, type PmDoor, type PmWindow } from './planModelDraw';
import { pointInRing, type P, type Ring } from './floorPlan';
import { frameOf, sharedSegments } from './groundFloorPlan';
import { outerWallBand } from './outerWall';
import type { GroundFloorPlan, GroundRoom } from './groundFloorPlan';
import { unreliefPoint, type Unrelief } from './groundUnrelief';

type Plans = readonly { blockIndex: number; variant: FpVariant }[];

export interface GroundFloorDrawing {
  /** Kernzeichnung des Regelgeschosses je Abschnitt (Treppe, Aufzug, Schacht, Kerntüren), nur die Formen im Kern des EG */
  core: FpDraw[];
  /** tragende Wände (Außenwand, Kern, Trennwände) als Flächen mit Löchern, Öffnungen ausgespart – Kontur kräftig wie im OG */
  heavy: Ring[][];
  /** leichte Wände (WC/Teeküche) – Kontur fein */
  light: Ring[][];
  doors: PmDoor[];
  windows: PmWindow[];
  /** Kernfläche des EG (Treppe, Podest, Aufzug, Schächte), vereint */
  coreZone: Ring[][];
  /** Kennzahlen für die Prüfung */
  stats: { coreWallsFromModel: number; coreShapes: number; coreShapesOutside: number; windows: number; openCoreSides: number; coreDoors: number };
}

const closed = (r: readonly (readonly number[])[]): [number, number][] => {
  const q = r.map((p) => [p[0]!, p[1]!] as [number, number]);
  const a = q[0]!, b = q[q.length - 1]!;
  return a[0] === b[0] && a[1] === b[1] ? q : [...q, [a[0], a[1]]];
};
const polyOf = (r: readonly (readonly number[])[]): Polygon => [closed(r)];
const toRings = (m: MultiPolygon): Ring[][] => m.map((pg) => pg.map((r) => r.slice(0, -1).map(([x, y]) => [x, y] as P)));
const ptm = (p: PtM): P => [p.x, p.y];
/** polygon-clipping scheitert an fast deckungsgleichen Kanten: dann noch einmal auf mm gerundet (wie floorAudit) */
const snapM = (m: MultiPolygon | Polygon[]): MultiPolygon => m.map((pg) => pg.map((r) => r.map(([x, y]) => [Math.round(x! * 1000) / 1000, Math.round(y! * 1000) / 1000] as [number, number])));
function safe(f: (a: MultiPolygon, b: MultiPolygon) => MultiPolygon, a: MultiPolygon, b: MultiPolygon, fallback: MultiPolygon): MultiPolygon {
  try {
    return f(a, b);
  } catch {
    try {
      return f(snapM(a), snapM(b));
    } catch {
      return fallback;
    }
  }
}
function unionAll(ps: Polygon[]): MultiPolygon {
  if (!ps.length) return [];
  const r = safe((a) => polygonClipping.union(a[0]!, ...a.slice(1)), ps as MultiPolygon, [], stepUnion(ps));
  return r;
}
/**
 * Rückfall, wenn das Vereinen in einem Zug scheitert: Stück für Stück auf mm gerundet (Nutzer 12.12.2026: „Solche unsauberen Anschlüsse
 * müssen vermieden werden“ – vorher blieben die Stücke unvereint, ihre Überdeckungen fielen gerade/ungerade als Kerben aus der Wand)
 */
function stepUnion(ps: Polygon[]): MultiPolygon {
  let acc: MultiPolygon = [];
  for (const p of snapM(ps as MultiPolygon)) {
    try {
      acc = acc.length ? polygonClipping.union(acc, p) : [p];
    } catch {
      try {
        acc = polygonClipping.union(snapM(acc), snapM([p]));
      } catch {
        /* Stück, das sich nicht vereinen lässt, entfällt */
      }
    }
  }
  return acc;
}
const diff = (a: MultiPolygon, b: MultiPolygon): MultiPolygon => (!a.length || !b.length ? a : safe((x, y) => polygonClipping.difference(x, y), a, b, a));
const inter = (a: MultiPolygon, b: MultiPolygon): MultiPolygon => (!a.length || !b.length ? [] : safe((x, y) => polygonClipping.intersection(x, y), a, b, []));
/** Rechteck um die Strecke a–b, quer ±h, längs um e verlängert */
function rect(a: P, b: P, h: number, e = 0): Ring {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l, nx = -uy * h, ny = ux * h;
  return [[a[0] - ux * e + nx, a[1] - uy * e + ny], [b[0] + ux * e + nx, b[1] + uy * e + ny], [b[0] + ux * e - nx, b[1] + uy * e - ny], [a[0] - ux * e - nx, a[1] - uy * e - ny]];
}
function distSeg(p: P, a: P, b: P): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / Math.max(dx * dx + dy * dy, 1e-12)));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}
const inMulti = (p: P, m: Ring[][]) => m.some((pg) => pointInRing(p, pg[0]!) && !pg.slice(1).some((h) => pointInRing(p, h)));
/** Abstand eines Punkts zum Rand einer Fläche */
const distEdge = (p: P, m: Ring[][]) => Math.min(...m.flatMap((pg) => pg.flatMap((r) => r.map((a, i) => distSeg(p, a, r[(i + 1) % r.length]!)))), Infinity);
const areaRing = (r: Ring) => Math.abs(r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]!; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
const areaM = (m: MultiPolygon) => m.reduce((s, pg) => s + pg.reduce((a, r, i) => a + (i ? -1 : 1) * areaRing(r.slice(0, -1) as Ring), 0), 0);

/** Drehtür(en) in der Öffnung a–b, Blatt zur Seite `side` (Normale links von a→b = +1); über 1,10 m zweiflüglig */
export function swingDoors(id: string, a: P, b: P, side: 1 | -1): PmDoor[] {
  const l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  const ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l, nx = -uy * side, ny = ux * side;
  const leaf = (h: P, c: P, w: number, k: string): PmDoor => ({ id: k, kind: 'innen', hinge: { x: h[0], y: h[1] }, leafEnd: { x: h[0] + nx * w, y: h[1] + ny * w }, closedEnd: { x: c[0], y: c[1] }, sliding: null } as PmDoor);
  if (l <= 1.1) return [leaf(a, b, l, id)];
  const m: P = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  return [leaf(a, m, l / 2, `${id}a`), leaf(b, m, l / 2, `${id}b`)];
}

/**
 * Zeichnung des EG. `wallT`: Stärke der Außenwand darüber (outerWallThickness). Ohne Bauteilmodell eines Abschnitts bleiben dessen
 * Kerne ohne Zeichnung (das Blatt zeigt dann die Kernflächen schraffiert wie das OG in diesem Fall).
 */
export function groundFloorDrawing(gp: GroundFloorPlan, plans: Plans, wallT: number): GroundFloorDrawing {
  const outlines = gp.blocks.map((b) => b.outline);
  const houseM = unionAll(outlines.map(polyOf));
  const houseR = toRings(houseM);
  const band = outerWallBand(outlines, wallT, 'union');
  // Fugen zwischen zwei Abschnitten sind keine Außenwand (sonst je Seite 35 cm, zusammen 70 cm; Nutzer 08.12.2026: „Wandstärken
  // … teilweise deutlich zu dick“) – dort steht die Trennwand zwischen den Abschnitten (partitions); an der Fassade bleibt das Band
  const joints: Polygon[] = [];
  for (let i = 0; i < outlines.length; i++)
    for (let j = i + 1; j < outlines.length; j++)
      for (const [a, b] of sharedSegments(outlines[i]!, outlines[j]!, 0.1)) {
        const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (l <= 2 * wallT + 0.05) continue;
        const ux = (b[0] - a[0]) / l, uy = (b[1] - a[1]) / l;
        joints.push(polyOf(rect([a[0] + ux * wallT, a[1] + uy * wallT], [b[0] - ux * wallT, b[1] - uy * wallT], wallT + 0.05)));
      }
  // auf mm gerundet: an der Innenecke einer schiefen Ecke schnitt das Abziehen ungerundet eine Kerbe in die Wand (polygon-clipping)
  const bandM = diff(diff(snapM(unionAll(band.outer.map(polyOf))), snapM(unionAll(band.inner.map(polyOf)))), snapM(unionAll(joints)));
  const occupied = gp.blocks.flatMap((b) => [...b.stairs, ...b.landings, ...b.lifts, ...b.shafts]).filter((r) => r.length >= 3);
  const coreM = unionAll(occupied.map(polyOf));
  const coreR = toRings(coreM);
  const rooms: GroundRoom[] = gp.blocks.flatMap((b) => b.rooms);
  const roomAt = (p: P) => rooms.find((r) => pointInRing(p, r.ring));

  const core: FpDraw[] = [];
  const coreWalls: Polygon[] = [];
  const doors: PmDoor[] = [];
  const windows: (PmWindow & { cut?: PtM[] })[] = [];
  let coreShapesOutside = 0, coreWallsFromModel = 0, coreWallT = 0;
  /** Kernwände des Regelgeschosses 1:1 (Nutzer 12.12.2026: „Kern über alle Geschosse exakt gleich“), Türen darin geschlossen */
  const kitWalls: Polygon[] = [];
  /** Lage der Türen in den Kernwänden darüber: daran liegt das Geschosspodest (Zugang zum Treppenraum) */
  const upperDoorAt: P[] = [];
  const near = (p: P, tol: number) => inMulti(p, coreR) || distEdge(p, coreR) <= tol;
  const exteriorDoors = gp.blocks.flatMap((b) => b.doors.filter((d) => d.kind !== 'inner'));

  // Regelgrundrisse ohne Vorsprünge (groundFloorOf); das Bauteilmodell darin hat sie noch – Fenster daraus rücken zurück
  const srcs: readonly { blockIndex: number; variant: FpVariant; unrelief?: Unrelief }[] = gp.sources ?? plans;
  for (const { variant, blockIndex, unrelief } of srcs.filter((p) => gp.blocks.some((b) => b.blockIndex === p.blockIndex))) {
    const M0 = drawFromModel(variant);
    const M = M0 && unrelief ? { ...M0, windows: M0.windows.map((w) => ({ ...w, ...(w.frame ? { frame: w.frame.map((q) => unreliefPoint(q, unrelief)) } : {}), lines: w.lines.map((l) => l.map((q) => unreliefPoint(q, unrelief)) as typeof l) })) } : M0;
    const parts = parseFpModel(variant);
    if (!M || !parts) continue;
    // Kernzeichnung: Formen, deren Mitte im Kern des EG liegt (der Stichflur des OG ist im EG Foyer bzw. Gewerbe)
    const shaftPolys = M.core.filter((x) => x.k === 'poly' && x.s === 'shaft' && x.p.length >= 3).map((x) => x.p.map(ptm));
    // Schacht im Kern: an einer Kern- oder Schachtwand des Regelgeschosses (Punkt höchstens 0,3 m daneben)
    const kitRings = M0 ? M0.walls.filter((w) => w.kind === 'kern' || w.kind === 'schacht').map((w) => w.ring.map(ptm)) : [];
    const kitNear = (p: P) => kitRings.some((r) => pointInRing(p, r) || r.some((a, i) => distSeg(p, a, r[(i + 1) % r.length]!) < 0.3));
    for (const x of M.core) {
      if (!x.p.length) continue;
      // (auch die Linien im Schacht, z. B. das Kreuz)
      // … außer im Kern: der Schacht im Kern gehört zum Kern und ist in allen Geschossen gleich (Nutzer 12.12.2026)
      // (Schachtfläche, in oder an der das Stück liegt, grenzt an eine Kernwand)
      const kitShaft = shaftPolys.some((r) => r.some((p) => kitNear(p)) && x.p.every((q) => pointInRing(ptm(q), r) || r.some((a, i) => distSeg(ptm(q), a, r[(i + 1) % r.length]!) < 0.02)));
      if (x.k !== 'poly' && x.k !== 'text' && x.p.every((q) => shaftPolys.some((r) => pointInRing(ptm(q), r) || r.some((a, i) => distSeg(ptm(q), a, r[(i + 1) % r.length]!) < 0.02))) && !kitShaft) continue;
      const c: P = [x.p.reduce((s, q) => s + q.x, 0) / x.p.length, x.p.reduce((s, q) => s + q.y, 0) / x.p.length];
      // keine Schächte im EG (Nutzer 08.12.2026: „zeichne keine Schächte“)
      if (x.k === 'poly' && x.s === 'shaft' && !kitShaft) continue;
      // Schacht im Kern 1:1 wie im Regelgeschoss (ohne Zuschnitt auf den Kern des EG)
      if (x.s === 'shaft' && x.k !== 'text' && kitShaft) { core.push(x); continue; }
      if (!near(c, 0.3)) { if (x.k === 'poly') coreShapesOutside++; continue; }
      // Linien ganz im Kern: eine Linie des Stichflurs darüber liefe sonst in den Laden hinein
      if (x.k !== 'poly' && x.k !== 'text' && !x.p.every((q) => near(ptm(q), 0.3))) continue;
      // Flächen (Treppenraum samt Stichflur des OG) nur, soweit sie im Kern des EG liegen – der Flur darüber ist hier Laden bzw. Foyer
      if (x.k === 'poly' && x.p.length >= 3 && x.s !== 'gap') {
        // scheitert die Verschneidung auch auf mm gerundet, bleibt die Form ganz (Mitte liegt im Kern) – sonst fehlte z. B. das Podest
        const own: MultiPolygon = [polyOf(x.p.map(ptm))];
        const clipped = safe((a, b) => polygonClipping.intersection(a, b), own, coreM, own);
        for (const pg of clipped) core.push({ ...x, p: pg[0]!.slice(0, -1).map(([px, py]) => ({ x: px!, y: py! })) });
      } else core.push(x);
    }
    // Restflächen des Kerns ohne Zeichnung darüber (Fugen und Reste zwischen Treppe, Podest und Aufzug, an die kein Raum grenzt) wie
    // den Kern füllen – sonst stünden sie als leerer, schmaler Raum zwischen den Wänden (keine Schächte, Nutzer 08.12.2026)
    const drawn = unionAll(core.filter((x) => x.k === 'poly' && x.p.length >= 3).map((x) => polyOf(x.p.map(ptm))));
    const own = unionAll(gp.blocks.filter((g) => g.blockIndex === blockIndex).flatMap((g) => [...g.stairs, ...g.landings, ...g.lifts, ...g.shafts]).filter((r) => r.length >= 3).map(polyOf));
    // (ohne Räume des EG: der Stichflur darüber ist hier Laden bzw. Foyer)
    for (const pg of diff(diff(own, drawn), unionAll(rooms.map((r) => polyOf(r.ring))))) {
      const r = pg[0]!.slice(0, -1) as Ring;
      if (areaRing(r) >= 0.3 && pg.length === 1) core.push({ k: 'poly', s: 'core', p: r.map(([px, py]) => ({ x: px, y: py })) } as FpDraw);
    }
    // Kernwände des Regelgeschosses wie gezeichnet (Kern- und Schachtwände des Modells, Wandstücke im Kern), ausgerückter Kern bleibt
    if (M0) {
      const un = (q: PtM): PtM => (unrelief ? unreliefPoint(q, unrelief, true) : q);
      for (const w of M0.walls) if ((w.kind === 'kern' || w.kind === 'schacht') && w.ring.length >= 3) kitWalls.push(polyOf(w.ring.map((q) => ptm(un(q)))));
      for (const d of M0.extraWalls) if (d.s === 'wallCore' && d.k === 'poly' && d.p.length >= 3) kitWalls.push(polyOf(d.p.map((q) => ptm(un(q)))));
      for (const part of parts)
        for (const d of part.doors) {
          const w = part.walls.find((x) => x.id === d.wallId);
          if (!w || w.kind !== 'kern') continue;
          const h = w.thickness / 2, t0 = d.t - d.width / 2 - 0.01, t1 = d.t + d.width / 2 + 0.01;
          kitWalls.push(polyOf(([[t0, -h], [t1, -h], [t1, h], [t0, h]] as const).map(([t, o]) => ptm(un(fpModelToBuilding(part.frame, fpWallPoint(w, t, o)))))));
        }
    }
    // Kernwände des Modells: nur Lage der Wohnungstüren darüber (dort liegt das Geschosspodest) und Wandstärke. Gezeichnet wird die
    // Kernwand aus dem Kern des EG (unten): der ist um Fugen und Schachtflächen größer, Wände in der Lage des OG stünden sonst versetzt
    // neben den Trennwänden (Nutzer 08.12.2026: „versetzte Wände, Lücken in den Wänden“)
    for (const part of parts) {
      for (const w of part.walls) {
        if (w.kind !== 'kern') continue;
        const len = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]);
        if (len < 0.05) continue;
        const at = (t: number) => ptm(fpModelToBuilding(part.frame, fpWallPoint(w, t, 0)));
        if (![0.1, 0.5, 0.9].every((k) => near(at(len * k), w.thickness / 2 + 0.12))) continue;
        for (const d of part.doors.filter((x) => x.wallId === w.id)) upperDoorAt.push(at(d.t));
        coreWallT = Math.max(coreWallT, w.thickness);
        coreWallsFromModel++;
      }
    }
    // Fenster der Außenwand wie darüber, außer wo das EG eine Tür hat
    for (const w of M.windows) {
      const pts = [...(w.frame ?? []), ...w.lines.flat()].map(ptm);
      if (!pts.length) continue;
      const hitsDoor = exteriorDoors.some((d) => pts.some((p) => distSeg(p, d.a, d.b) < wallT + 0.15));
      if (hitsDoor) continue;
      // Freisitztür darüber: im EG Fenster – nur die Linien längs der Fassade, kein Türblatt und kein Aufschlag
      const len = (l: [PtM, PtM]) => Math.hypot(l[1].x - l[0].x, l[1].y - l[0].y);
      const main = [...w.lines].sort((a, b) => len(b) - len(a))[0];
      if (!main) continue;
      const ux = (main[1].x - main[0].x) / (len(main) || 1), uy = (main[1].y - main[0].y) / (len(main) || 1);
      const lines = w.lines.filter((l) => len(l) > 0.05 && Math.abs(((l[1].x - l[0].x) * uy - (l[1].y - l[0].y) * ux) / len(l)) < 0.05);
      // Öffnung über die ganze Wanddicke (Nutzer 09.12.2026: „Fenster richtig wie in den Obergeschossen“): im OG enden die Wandstücke
      // an der Laibung; das Außenwandband des EG läuft durch und wird hier ausgespart, sonst liefen die Wandkanten durchs Fenster
      const nx = -uy, ny = ux;
      const offs = lines.map((l) => (l[0].x - main[0].x) * nx + (l[0].y - main[0].y) * ny);
      const lo = Math.min(...offs), hi = Math.max(...offs), c = (lo + hi) / 2;
      const half = Math.max((hi - lo) / 2, wallT / 2) + 0.01;
      const t0 = Math.min(...lines.flatMap((l) => l.map((q) => (q.x - main[0].x) * ux + (q.y - main[0].y) * uy)));
      const t1 = Math.max(...lines.flatMap((l) => l.map((q) => (q.x - main[0].x) * ux + (q.y - main[0].y) * uy)));
      const at = (t: number, o: number): PtM => ({ x: main[0].x + ux * t + nx * o, y: main[0].y + uy * t + ny * o });
      const cut = [at(t0, c - half), at(t1, c - half), at(t1, c + half), at(t0, c + half)];
      windows.push({ ...w, lines, door: false, cut });
    }
  }

  // Kernwand: ein Band in Stärke der Kernwand darüber, mittig auf dem Rand des Kerns im EG (wie im OG mittig auf dem Rand von Treppe
  // und Podest), nicht auf der Außenwand; dazu die Aufzugswände im Kern
  if (kitWalls.length) coreWalls.push(...kitWalls);
  else if (coreWallsFromModel) {
    const ct = coreWallT || 0.25;
    const onOutline = (p: P) => distEdge(p, houseR) < 0.05;
    for (const b of gp.blocks) {
      // im Raster des Abschnitts auf 2 cm gerundet: Treppe, Podest und Reste passen nur auf 1 cm zusammen (sonst Schlitze und Löcher)
      const fr = frameOf(b.outline.map(([x, y]) => ({ x, y })));
      const snap = (r: Ring): Ring => r.map((p) => { const [u, v] = fr.toUV({ x: p[0], y: p[1] }); return fr.toXY(Math.round(u / 0.02) * 0.02, Math.round(v / 0.02) * 0.02); });
      const region = unionAll([...b.stairs, ...b.landings, ...b.lifts].filter((r) => r.length >= 3).map((r) => polyOf(snap(r))));
      const regionR = toRings(region);
      for (const pg of regionR)
        for (const r of pg)
          for (let i = 0; i < r.length; i++) {
            const a = r[i]!, e = r[(i + 1) % r.length]!;
            const L = Math.hypot(e[0] - a[0], e[1] - a[1]);
            if (L < 0.02) continue;
            // nur echte Kanten: auf genau einer Seite Kern (Spalten von 1 cm zwischen Treppe und Podestresten sind keine Kante)
            const n: P = [-(e[1] - a[1]) / L, (e[0] - a[0]) / L];
            const sides = [0.25, 0.5, 0.75].map((k) => { const m: P = [a[0] + (e[0] - a[0]) * k, a[1] + (e[1] - a[1]) * k]; return [1, -1].filter((sg) => inMulti([m[0] + n[0] * sg * 0.15, m[1] + n[1] * sg * 0.15], regionR)).length; });
            if (!sides.some((x) => x === 1)) continue;
            if (onOutline([(a[0] + e[0]) / 2, (a[1] + e[1]) / 2])) continue;
            coreWalls.push(polyOf(rect(a, e, ct / 2, ct / 2)));
          }
      for (const l of b.lifts.filter((r) => r.length >= 3).map(snap))
        for (let i = 0; i < l.length; i++) {
          const a = l[i]!, e = l[(i + 1) % l.length]!;
          const L = Math.hypot(e[0] - a[0], e[1] - a[1]);
          if (L < 0.02) continue;
          const m: P = [(a[0] + e[0]) / 2, (a[1] + e[1]) / 2], nx = -(e[1] - a[1]) / L, ny = (e[0] - a[0]) / L;
          // nur Kanten im Kern (beide Seiten Kern); Kanten auf dem Kernrand zeichnet schon das Band
          if (![1, -1].every((sg) => inMulti([m[0] + nx * sg * 0.2, m[1] + ny * sg * 0.2], regionR))) continue;
          coreWalls.push(polyOf(rect(a, e, ct / 2, ct / 2)));
        }
    }
  }
  // Trennwände des EG: im Umriss; auf dem Kernrand liegen sie deckungsgleich mit der Kernwand
  const coreWallM = unionAll(coreWalls);
  /** Fläche innerhalb der Außenwand (Innenkanten des Bands) */
  const bandInner = toRings(diff(houseM, bandM));
  const openCoreSides = 0;
  const heavyP: Polygon[] = [], lightP: Polygon[] = [];
  for (const b of gp.blocks)
    for (const w of b.partitions) {
      const mid: P = [(w.a[0] + w.b[0]) / 2, (w.a[1] + w.b[1]) / 2];
      // Wandstück mit demselben Raum auf beiden Seiten trennt nichts (frei stehender Stummel im Laden, Nutzer 08.12.2026: „was sollen
      // die merkwürdigen Flächen hier sein?“)
      const wl = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]) || 1, nx = -(w.b[1] - w.a[1]) / wl, ny = (w.b[0] - w.a[0]) / wl, off = w.t / 2 + 0.15;
      const splitsNothing = (p: P) => { const l = roomAt([p[0] + nx * off, p[1] + ny * off]); return !!l && l === roomAt([p[0] - nx * off, p[1] - ny * off]); };
      // Kernwände der DTO-Liste ersetzt das Band; die Wand in der Fuge zwischen zwei Abschnitten (auf beiden Umrissen) bleibt
      if (w.kind === 'core' && coreWalls.length && !gp.blocks.some((o) => o !== b && distEdge(mid, [[o.outline]]) < 0.1)) continue;
      const L = Math.hypot(w.b[0] - w.a[0], w.b[1] - w.a[1]), n = Math.max(1, Math.ceil(L / 0.25));
      // Trennwand ganz in der Außenwand (Raumreste in der Mauerecke einer Innenecke, Nutzer 12.12.2026: „Solche unsauberen Anschlüsse
      // müssen vermieden werden“): nichts zu trennen, ihre Fläche stünde nur als Zacke aus dem Band
      if (bandInner.length && Array.from({ length: n + 1 }, (_, i) => i).every((i) => !inMulti([w.a[0] + ((w.b[0] - w.a[0]) * i) / n, w.a[1] + ((w.b[1] - w.a[1]) * i) / n], bandInner))) continue;
      const at = (t: number): P => [w.a[0] + ((w.b[0] - w.a[0]) * t) / n, w.a[1] + ((w.b[1] - w.a[1]) * t) / n];
      let from = -1;
      for (let i = 0; i <= n; i++) {
        const free = i < n && !splitsNothing(at(i + 0.5));
        if (free && from < 0) from = i;
        if (!free && from >= 0) { (w.t < 0.15 ? lightP : heavyP).push(polyOf(rect(at(from), at(i), w.t / 2, w.t / 2))); from = -1; }
      }
    }

  // EG-Türen mit Blatt und Aufschlag; Öffnung durch die ganze Wand
  const openings: Polygon[] = [];
  let k = 0;
  // an der Fuge zweier Abschnitte setzen beide ihre Tür (Nutzer 11.12.2026: „die Tür zwischen den Gewerbeeinheiten ist doppelt“) –
  // die zweite entfällt
  const placed: { b: number | undefined; m: P }[] = [];
  for (const b of gp.blocks)
    for (const d of b.doors) {
      const dm: P = [(d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2];
      if (placed.some((x) => x.b !== b.blockIndex && Math.hypot(x.m[0] - dm[0], x.m[1] - dm[1]) < 0.8)) continue;
      placed.push({ b: b.blockIndex, m: dm });
      const l = Math.hypot(d.b[0] - d.a[0], d.b[1] - d.a[1]) || 1;
      const nx = -(d.b[1] - d.a[1]) / l, ny = (d.b[0] - d.a[0]) / l;
      const m: P = [(d.a[0] + d.b[0]) / 2, (d.a[1] + d.b[1]) / 2];
      const probe = (s: number): P => [m[0] + nx * s * (d.kind === 'inner' ? 0.4 : wallT + 0.4), m[1] + ny * s * (d.kind === 'inner' ? 0.4 : wallT + 0.4)];
      let side: 1 | -1;
      if (d.kind === 'inner') {
        // in den Nebenraum (bzw. WC) auf, nicht in Foyer oder Laden
        const r = roomAt(probe(1));
        side = r && r.kind !== 'foyer' && r.kind !== 'commercial' ? 1 : -1;
        openings.push(polyOf(rect(d.a, d.b, 0.4)));
      } else {
        side = inMulti(probe(1), houseR) ? 1 : -1;
        const s = side;
        openings.push(polyOf([[d.a[0] - nx * s * 0.05, d.a[1] - ny * s * 0.05], [d.b[0] - nx * s * 0.05, d.b[1] - ny * s * 0.05], [d.b[0] + nx * s * (wallT + 0.05), d.b[1] + ny * s * (wallT + 0.05)], [d.a[0] + nx * s * (wallT + 0.05), d.a[1] + ny * s * (wallT + 0.05)]]));
      }
      // Hauseingang und Ladentür schlagen nach innen; die Tür liegt an der Innenkante der Außenwand
      const shift = d.kind === 'inner' ? 0 : wallT * side;
      const a: P = [d.a[0] + nx * shift, d.a[1] + ny * shift], e: P = [d.b[0] + nx * shift, d.b[1] + ny * shift];
      doors.push(...swingDoors(`eg${k++}`, a, e, side));
    }
  // Zugang zum Treppenraum (Nutzer 08.12.2026: „Türen fehlen … besonders zum Treppenhaus hin“): je Foyer eine Tür in der Wand zum
  // Geschosspodest – dem Podest, an dem darüber die Türen der Kernwände liegen; schlägt in Fluchtrichtung ins Foyer auf
  const coreDoors: { a: P; b: P }[] = [];
  for (const b of gp.blocks)
    for (const f of b.rooms.filter((r) => r.kind === 'foyer')) {
      let best: { a: P; b: P; n: P; d: number; score: number } | null = null;
      // nur an das Geschosspodest (Podest des OG; Fugen und Reste neben der Treppe sind auch „Podest“, führen aber unter den Lauf bzw.
      // das Zwischenpodest, Nutzer 08.12.2026); ohne Podestangabe wie bisher Podest vor Treppe
      const floor = b.floorLandings?.length ? b.floorLandings : null;
      for (const land of floor ?? [...b.landings, ...b.stairs]) {
        const isLanding = !!floor || b.landings.includes(land);
        for (const [e0, e1] of f.ring.map((p, i) => [p, f.ring[(i + 1) % f.ring.length]!] as [P, P])) {
          const L = Math.hypot(e1[0] - e0[0], e1[1] - e0[1]);
          if (L < 1.2) continue;
          const ux = (e1[0] - e0[0]) / L, uy = (e1[1] - e0[1]) / L;
          for (let i = 0; i < land.length; i++) {
            const f0 = land[i]!, f1 = land[(i + 1) % land.length]!;
            const M = Math.hypot(f1[0] - f0[0], f1[1] - f0[1]);
            if (M < 1.2 || Math.abs(ux * (f1[1] - f0[1]) - uy * (f1[0] - f0[0])) / M > 0.02) continue;
            const off = -uy * (f0[0] - e0[0]) + ux * (f0[1] - e0[1]);
            if (Math.abs(off) > 0.6) continue;
            const t0 = (f0[0] - e0[0]) * ux + (f0[1] - e0[1]) * uy, t1 = (f1[0] - e0[0]) * ux + (f1[1] - e0[1]) * uy;
            const lo = Math.max(0, Math.min(t0, t1)), hi = Math.min(L, Math.max(t0, t1));
            if (hi - lo < 1.2) continue;
            const w = Math.min(1.01, hi - lo - 0.2), c = (lo + hi) / 2;
            const a: P = [e0[0] + ux * (c - w / 2), e0[1] + uy * (c - w / 2)], e: P = [e0[0] + ux * (c + w / 2), e0[1] + uy * (c + w / 2)];
            // Normale ins Foyer: weg vom Podest
            const sgn = off > 0.01 ? -1 : off < -0.01 ? 1 : (pointInRing([(a[0] + e[0]) / 2 - uy * 0.3, (a[1] + e[1]) / 2 + ux * 0.3], f.ring) ? 1 : -1);
            const n: P = [-uy * sgn, ux * sgn];
            const mid: P = [(a[0] + e[0]) / 2, (a[1] + e[1]) / 2];
            const toUpper = upperDoorAt.length ? Math.min(...upperDoorAt.map((q) => Math.hypot(q[0] - mid[0], q[1] - mid[1]))) : 0;
            const score = (isLanding ? 0 : 100) + toUpper - (hi - lo) * 0.01;
            if (!best || score < best.score) best = { a, b: e, n, d: Math.abs(off), score };
          }
        }
      }
      if (!best) continue;
      const { a, b: e, n, d } = best;
      // Öffnung durch Trennwand und Kernwand bis ins Podest
      const back = d + 0.2, fwd = 0.2;
      openings.push(polyOf([[a[0] - n[0] * back, a[1] - n[1] * back], [e[0] - n[0] * back, e[1] - n[1] * back], [e[0] + n[0] * fwd, e[1] + n[1] * fwd], [a[0] + n[0] * fwd, a[1] + n[1] * fwd]]));
      // Angel an der Foyerseite der Wand (Wand auf der Kante: halbe Stärke ins Foyer)
      const face = d < 0.05 ? 0.125 : 0;
      const ha: P = [a[0] + n[0] * face, a[1] + n[1] * face], he: P = [e[0] + n[0] * face, e[1] + n[1] * face];
      const l = Math.hypot(e[0] - a[0], e[1] - a[1]) || 1;
      const side: 1 | -1 = -(e[1] - a[1]) / l * n[0] + (e[0] - a[0]) / l * n[1] > 0 ? 1 : -1;
      doors.push(...swingDoors(`core${coreDoors.length}`, ha, he, side));
      coreDoors.push({ a, b: e });
    }
  // Fensterrahmen sparen die Außenwand aus wie die Wandstücke im OG
  for (const w of windows) {
    const r = w.cut ?? w.frame;
    if (r && r.length >= 3) openings.push(polyOf(r.map(ptm)));
  }
  const openM = unionAll(openings);

  // (Umrisse zweier Abschnitte liegen an der Fuge bis 10 cm auseinander: der Spalt gehört zum Haus, sonst schnitte er die Wand dort
  // längs auf – Nutzer 12.12.2026: Doppelwand an der Fuge)
  const houseJ = joints.length ? unionAll([...houseM, ...joints]) : houseM;
  const heavyM = diff(inter(unionAll([...heavyP, ...bandM.map((pg) => pg)]), houseJ), openM);
  const heavyAll = unionAll([...heavyM, ...diff(coreWallM, openM)]);
  const lightM = diff(diff(inter(unionAll(lightP), houseJ), heavyAll), openM);
  return {
    core,
    heavy: toRings(heavyAll),
    light: toRings(lightM),
    doors,
    windows,
    coreZone: coreR,
    stats: { coreWallsFromModel, coreShapes: core.length, coreShapesOutside, windows: windows.length, openCoreSides, coreDoors: coreDoors.length },
  };
}

/** Fläche (m²) der Kernzeichnung des OG, die im EG auf einem Raum statt im Kern liegt (je Paar verschnitten: robust) */
export function coreOverRooms(dr: GroundFloorDrawing, gp: GroundFloorPlan): number {
  const polys = dr.core.filter((x) => x.k === 'poly' && x.s !== 'gap' && x.p.length >= 3).map((x) => polyOf(x.p.map(ptm)));
  const rooms = gp.blocks.flatMap((b) => b.rooms.map((r) => polyOf(r.ring)));
  return polys.reduce((s, c) => s + rooms.reduce((t, r) => t + areaM(inter([c], [r])), 0), 0);
}

/**
 * Anteil von Treppe und Aufzug des EG, den die Kernzeichnung der Obergeschosse deckt (1 = Kern an derselben Stelle). null ohne
 * Bauteilmodell darüber.
 */
export function coreCoverage(gp: GroundFloorPlan, plans: Plans): number | null {
  const og = plans
    .filter((p) => gp.blocks.some((b) => b.blockIndex === p.blockIndex))
    .flatMap((p) => drawFromModel(p.variant)?.core ?? [])
    .filter((x) => x.k === 'poly' && x.s !== 'gap' && x.p.length >= 3)
    .map((x) => polyOf(x.p.map(ptm)));
  if (!og.length) return null;
  const U = unionAll(og);
  let tot = 0, inn = 0;
  for (const r of gp.blocks.flatMap((b) => [...b.stairs, ...b.lifts]).filter((r) => r.length >= 3)) {
    tot += areaRing(r);
    inn += areaM(inter([polyOf(r)], U));
  }
  return tot ? inn / tot : 1;
}
