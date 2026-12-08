/**
 * Podest und Stichflur eines Treppenhauses als eine Fläche (Nutzer 17.11.2026: „Der Stichflur im Treppenhaus sollte die gleiche
 * Farbe wie das Podest haben und damit verbunden sein“).
 *
 * Der Generator führt den Stichflur des Eckkerns (landingExt) und verlängerte Podeste als eigene Erschließungsrechtecke neben dem
 * Podest. Im ausgelieferten Plan standen sie deshalb als getrennte Flächen mit einer Linie dazwischen, und `cores[].landing` nannte
 * nur das Podest – Darstellungen färbten den Stichflur nicht mit. Hier werden aneinanderstoßende Podestflächen im fertigen DTO zu
 * einem Polygon vereinigt: in `circulation` und in der Zeichnung (eine Fläche statt mehrerer). Das Bauteilmodell
 * und die Generierung bleiben unberührt; der Schritt läuft nach dem Platzieren und Rückdrehen.
 */
import type { Polygon } from '@/model';
import { clipUnion, offsetPolygon } from '@/geom';
import type { FloorPlanDrawDTO, FloorPlanVariantDTO } from './dto';

type P = { x: number; y: number };
/** Fuge, über die zwei Podestflächen noch als verbunden gelten (mm; nach dem Rückdrehen liegen Kanten nicht exakt aufeinander) */
const JOIN_MM = 15;
/** Abweichung, bis zu der eine gezeichnete Fläche als dieselbe Podestfläche gilt (m) */
const SAME_M = 0.03;

const toMm = (r: readonly P[]): Polygon => ({ outer: r.map((p) => ({ x: Math.round(p.x * 1000), y: Math.round(p.y * 1000) })) });
const r3 = (n: number): number => Math.round(n * 1000) / 1000;
const centroid = (r: readonly P[]): P => r.reduce((s, p) => ({ x: s.x + p.x / r.length, y: s.y + p.y / r.length }), { x: 0, y: 0 });
const dist = (a: P, b: P): number => Math.hypot(a.x - b.x, a.y - b.y);
const sameRing = (a: readonly P[], b: readonly P[]): boolean =>
  a.length === b.length && a.every((p) => b.some((q) => dist(p, q) <= SAME_M)) && b.every((q) => a.some((p) => dist(p, q) <= SAME_M));
function inside(p: P, ring: readonly P[]): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}
/** Ecken auf einer Geraden entfernen (Reste des Schließens der Fuge) */
function cleanRing(r: readonly P[]): P[] {
  const out: P[] = [];
  for (let i = 0; i < r.length; i++) {
    const a = r[(i + r.length - 1) % r.length]!, b = r[i]!, c = r[(i + 1) % r.length]!;
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (dist(a, b) < 0.002 || Math.abs(cross) < 1e-4 * Math.max(1, dist(a, b) * dist(b, c))) continue;
    out.push(b);
  }
  return out.length >= 3 ? out : [...r];
}

/**
 * Aneinanderstoßende Podestflächen (Podest, Stichflur, verlängertes Podest) einer Variante zu je einem Polygon vereinigen.
 * Vereinigt werden nur Flächen, die auch gezeichnet sind: an schiefen Ecken (Stufen 1–3) steht in `circulation` zusätzlich eine
 * grobe Hülle über den ganzen Kern, die in Nachbarräume ragen kann – sie bleibt, wie sie ist. `cores[].landing` bleibt das Podest
 * allein (die Regelprüfung misst daran die Überlappung von Räumen mit dem Kern).
 */
export function mergeLandings<V extends FloorPlanVariantDTO>(v: V): V {
  const drawing = v.drawing;
  if (!drawing?.length) return v;
  const drawn = drawing.filter((d) => d.s === 'core' && d.k === 'poly' && d.p.length >= 3);
  const isDrawn = (ring: readonly P[]): boolean => drawn.some((d) => sameRing(d.p, ring));
  // Teilflächen: Podestflächen der Erschließung und das Podest je Kern, jeweils nur einmal
  const pieces: P[][] = [];
  for (const ring of [...v.circulation.filter((c) => c.kind === 'LANDING').map((c) => c.polygon), ...v.cores.map((c) => c.landing)]) {
    if (ring.length >= 3 && isDrawn(ring) && !pieces.some((x) => sameRing(x, ring))) pieces.push(ring);
  }
  if (pieces.length < 2) return v;
  // Fuge schließen: aufweiten, vereinigen, zurücknehmen
  const grown = pieces.flatMap((r) => offsetPolygon(toMm(r), JOIN_MM, 'miter'));
  const merged = clipUnion(grown).flatMap((u) => offsetPolygon(u, -JOIN_MM, 'miter'));
  const groups = merged
    .map((u) => {
      const ring = cleanRing(u.outer.map((q) => ({ x: r3(q.x / 1000), y: r3(q.y / 1000) })));
      return { ring, members: pieces.filter((r) => inside(centroid(r), ring)) };
    })
    .filter((gr) => gr.members.length > 1);
  if (!groups.length) return v;
  const groupOf = (ring: readonly P[]) => groups.find((gr) => gr.members.some((m) => sameRing(m, ring)));

  // Erschließung: je Gruppe eine Fläche an der Stelle des ersten Mitglieds; ohne Mitglied in der Erschließung kommt sie dazu
  const done = new Set<(typeof groups)[number]>();
  const circulation: FloorPlanVariantDTO['circulation'] = [];
  for (const c of v.circulation) {
    const gr = c.kind === 'LANDING' ? groupOf(c.polygon) : undefined;
    if (!gr) { circulation.push(c); continue; }
    if (done.has(gr)) continue;
    done.add(gr);
    circulation.push({ kind: 'LANDING', polygon: gr.ring });
  }
  for (const gr of groups) if (!done.has(gr)) circulation.push({ kind: 'LANDING', polygon: gr.ring });
  // Zeichnung: die Teilflächen (auch das doppelt gezeichnete Podest des Kerns) durch die ganze Fläche ersetzen
  const drawnOnce = new Set<(typeof groups)[number]>();
  const out: FloorPlanDrawDTO[] = [];
  for (const d of drawing) {
    const gr = d.s === 'core' && d.k === 'poly' ? groupOf(d.p) : undefined;
    if (!gr) { out.push(d); continue; }
    if (drawnOnce.has(gr)) continue;
    drawnOnce.add(gr);
    out.push({ ...d, p: gr.ring });
  }
  return { ...v, circulation, drawing: out };
}

// ---------------------------------------------------------------------------------------------------------------------
// Aufzugswand zur Treppe bis an die Treppenhauswand (Nutzer 17.11.2026: „Die Aufzugswand zur Treppe hin sollte immer bis an die
// Treppenhauswand verlängert werden, damit sich der Schacht hinter dem Aufzug korrekt darstellt“)
// ---------------------------------------------------------------------------------------------------------------------

/** Stärke der Aufzugswand (wie die gezeichneten Schachtwände in dto.ts) */
const LIFT_WALL_M = 0.2;
/** größte Verlängerung (m) – weiter entfernt liegt keine Wand des eigenen Treppenhauses */
const LIFT_EXT_MAX_M = 4;
const HEAVY: ReadonlySet<string> = new Set(['core', 'party', 'outer', 'gallery']);
/** Wände, an die angeschlossen wird: tragende Wände und die Schachtwand des Kerns (begrenzt den Schacht neben dem Aufzug) */
const JOIN_KINDS: ReadonlySet<string> = new Set([...HEAVY, 'shaft']);

/** Abstand längs des Strahls o + t·d bis zur Strecke a–b (null: kein Treffer oder fast parallel) */
function rayHit(o: P, d: P, a: P, b: P): number | null {
  const ex = b.x - a.x, ey = b.y - a.y;
  const den = d.x * ey - d.y * ex;
  if (Math.abs(den) < 0.2 * Math.hypot(ex, ey)) return null;
  const t = ((a.x - o.x) * ey - (a.y - o.y) * ex) / den;
  const u = ((a.x - o.x) * d.y - (a.y - o.y) * d.x) / den;
  return t > 0 && u >= -0.02 && u <= 1.02 ? t : null;
}
function distToSeg(p: P, a: P, b: P): number {
  const ex = b.x - a.x, ey = b.y - a.y;
  const l2 = ex * ex + ey * ey;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / l2)) : 0;
  return Math.hypot(p.x - a.x - ex * t, p.y - a.y - ey * t);
}

/**
 * Je Kern mit Aufzug: die Schachtwand an der Treppenseite läuft über den Aufzug hinaus bis an die nächste tragende Wand
 * (Kern-, Trenn-, Außenwand). Am Podest endet sie – dort ist der Zugang. Ergänzt wird eine Wandfläche in der Zeichnung.
 */
export function extendLiftWalls<V extends FloorPlanVariantDTO>(v: V): V {
  if (!v.drawing?.length) return v;
  const added: FloorPlanDrawDTO[] = [];
  for (const core of v.cores) {
    const lift = core.lift;
    if (!lift || lift.length !== 4 || core.stair.length < 3) continue;
    const c = centroid(lift);
    // Kante des Aufzugs an der Treppe: ihre Mitte liegt am Treppenlauf
    let best: { i: number; gap: number } | null = null;
    for (let i = 0; i < 4; i++) {
      const m = { x: (lift[i]!.x + lift[(i + 1) % 4]!.x) / 2, y: (lift[i]!.y + lift[(i + 1) % 4]!.y) / 2 };
      const gap = Math.min(...core.stair.map((a, k) => distToSeg(m, a, core.stair[(k + 1) % core.stair.length]!)));
      if (!best || gap < best.gap) best = { i, gap };
    }
    if (!best || best.gap > 0.3) continue;
    const p0 = lift[best.i]!, p1 = lift[(best.i + 1) % 4]!;
    const L = dist(p0, p1);
    if (L < 0.5) continue;
    const d = { x: (p1.x - p0.x) / L, y: (p1.y - p0.y) / L };
    // Normale in den Aufzug hinein
    let n = { x: -d.y, y: d.x };
    if ((c.x - p0.x) * n.x + (c.y - p0.y) * n.y < 0) n = { x: -n.x, y: -n.y };
    const landings = v.circulation.filter((x) => x.kind === 'LANDING').map((x) => x.polygon);
    if (core.landing.length >= 3) landings.push(core.landing);
    for (const [start, dir] of [[p0, { x: -d.x, y: -d.y }], [p1, d]] as const) {
      // Strahl in der Wandmitte, vom Aufzug weg
      const o = { x: start.x + n.x * (LIFT_WALL_M / 2), y: start.y + n.y * (LIFT_WALL_M / 2) };
      let wallAt = Infinity;
      for (const w of v.walls) {
        if (!JOIN_KINDS.has(w.kind)) continue;
        const t = rayHit(o, dir, w.a, w.b);
        if (t !== null) wallAt = Math.min(wallAt, t - w.thicknessM / 2);
      }
      let landingAt = Infinity;
      for (const ring of landings) {
        // beginnt der Strahl im oder am Podest, ist hier der Zugang
        if (inside({ x: o.x + dir.x * 0.1, y: o.y + dir.y * 0.1 }, ring)) landingAt = 0;
        for (let k = 0; k < ring.length; k++) {
          const t = rayHit(o, dir, ring[k]!, ring[(k + 1) % ring.length]!);
          if (t !== null) landingAt = Math.min(landingAt, t);
        }
      }
      if (!(wallAt > 0.05) || wallAt > LIFT_EXT_MAX_M || landingAt <= wallAt) continue;
      const far = { x: start.x + dir.x * wallAt, y: start.y + dir.y * wallAt };
      const q = (a: P, k: number): P => ({ x: r3(a.x + n.x * k), y: r3(a.y + n.y * k) });
      added.push({ s: 'wallCore', k: 'poly', p: [q(start, 0), q(far, 0), q(far, LIFT_WALL_M), q(start, LIFT_WALL_M)] });
    }
  }
  return added.length ? { ...v, drawing: [...v.drawing, ...added] } : v;
}

/** Kernwand schräg zum Schacht: Winkel ab dem (darunter parallel) und bis zu dem (darüber keine Kontaktwand) angepasst wird, rad */
const WEDGE_MIN_RAD = 0.004;
const WEDGE_MAX_RAD = 0.2;
/** größte Öffnung zwischen Schacht und Wand (Δ ≈ 6° über einen 3-m-Schacht ≈ 0,3 m, mit Reserve) */
const WEDGE_MAX_M = 0.6;

type Slant = { wn: P; e: P; c: P; w: FloorPlanVariantDTO['walls'][number] };

/** Abstand längs n vom Punkt p bis zur Fläche (fa, wn) der Wand; negativ: p liegt schon in der Wand */
function gapTo(p: P, n: P, wn: P, fa: P): number | null {
  const den = n.x * wn.x + n.y * wn.y;
  if (Math.abs(den) < 0.5) return null;
  return ((fa.x - p.x) * wn.x + (fa.y - p.y) * wn.y) / den;
}

/**
 * Aufzug unter einer schräg laufenden Kernwand (Nutzer 24.11.2026, Eckkern im Gelenk einer schiefen Ecke: „Kern sieht verschoben aus
 * und die Treppenhauswände überlagern sich“, mit eingezeichnetem Soll-Wandverlauf: eine schräge Kernwand von Ecke zu Ecke, die
 * Seitenwände des Kerns bis an diese Wand).
 *
 * Dreht das Kerninnere (Lauf, Aufzug) mit der anderen Lage als die Kernwand, an der der Schacht steht (Trapezkern, Bauteilmodell),
 * stehen Schacht und Wand um Δ verkantet aufeinander. Die gezeichnete Schachtwand an dieser Kante lag dann zusätzlich unter der
 * Kernwand – eine Doppelwand, an einem Ende überdeckt, am anderen mit Spalt. Hier wird die Kernwand selbst zur Schachtwand:
 * - die eigene Schachtwand an dieser Kante entfällt (der lichte Schacht bleibt mindestens so groß wie vorher),
 * - die Seitenwände des Schachts laufen bis an die Kernwand,
 * - die Seitenwand des Treppenhauses, die kurz vor der schrägen Wand endet, und die schräge Wand treffen sich mit ihren Enden im
 *   Eckpunkt des Treppenhauses (Nutzer 24.11.2026: „beide Treppenhauswände sollten mit ihrem Endpunkt den Eckpunkt des
 *   Treppenhauses treffen“): die Seitenwand läuft bis an die Außenfläche der schrägen Wand, die schräge Wand endet an der
 *   Außenfläche der Seitenwand.
 * Schneidet die Wand in den lichten Schacht, bleibt alles unverändert.
 */
export function fitLiftsToSlantedWalls<V extends FloorPlanVariantDTO>(v: V): V {
  if (!v.drawing?.length) return v;
  let drawing = v.drawing;
  const added: FloorPlanDrawDTO[] = [];
  const slants: Slant[] = [];
  for (const core of v.cores) {
    const lift = core.lift;
    if (!lift || lift.length !== 4) continue;
    const c = centroid(lift);
    for (let i = 0; i < 4; i++) {
      const p0 = lift[i]!, p1 = lift[(i + 1) % 4]!;
      const L = dist(p0, p1);
      if (L < 0.5) continue;
      const d = { x: (p1.x - p0.x) / L, y: (p1.y - p0.y) / L };
      // Normale aus dem Aufzug heraus
      let n = { x: -d.y, y: d.x };
      if ((c.x - p0.x) * n.x + (c.y - p0.y) * n.y > 0) n = { x: -n.x, y: -n.y };
      for (const w of v.walls) {
        if (!HEAVY.has(w.kind)) continue;
        const wl = dist(w.a, w.b);
        if (wl < 0.5) continue;
        const e = { x: (w.b.x - w.a.x) / wl, y: (w.b.y - w.a.y) / wl };
        const ang = Math.abs(Math.asin(Math.max(-1, Math.min(1, d.x * e.y - d.y * e.x))));
        if (ang < WEDGE_MIN_RAD || ang > WEDGE_MAX_RAD || Math.abs(d.x * e.x + d.y * e.y) < 0.5) continue;
        // Fläche der Wand zum Aufzug: Achse um die halbe Stärke zum Aufzug hin
        let wn = { x: -e.y, y: e.x };
        if ((c.x - w.a.x) * wn.x + (c.y - w.a.y) * wn.y < 0) wn = { x: -wn.x, y: -wn.y };
        const fa = { x: w.a.x + wn.x * (w.thicknessM / 2), y: w.a.y + wn.y * (w.thicknessM / 2) };
        const g0 = gapTo(p0, n, wn, fa);
        const g1 = gapTo(p1, n, wn, fa);
        if (g0 === null || g1 === null) continue;
        // Kontakt: an einem Ende berührt oder überdeckt die Wand die Schachtkante, ohne in den lichten Schacht zu schneiden
        if (Math.min(g0, g1) > 0.05 || Math.max(g0, g1) > WEDGE_MAX_M || Math.min(g0, g1) < -LIFT_WALL_M + 0.02) continue;
        // die Wand reicht längs der ganzen Kante
        const along = (p: P) => (p.x - w.a.x) * e.x + (p.y - w.a.y) * e.y;
        if (Math.min(along(p0), along(p1)) < -w.thicknessM / 2 - 0.05 || Math.max(along(p0), along(p1)) > wl + w.thicknessM / 2 + 0.05) continue;
        // 1) die eigene Schachtwand an dieser Kante entfällt
        const inBand = (q: P): boolean => {
          const t = (q.x - p0.x) * d.x + (q.y - p0.y) * d.y;
          const k = -((q.x - p0.x) * n.x + (q.y - p0.y) * n.y);
          return t > -0.01 && t < L + 0.01 && k > -0.01 && k < LIFT_WALL_M + 0.01;
        };
        drawing = drawing.filter((x) => !(x.s === 'wallCore' && x.k === 'poly' && x.p.length >= 3 && x.p.every(inBand)));
        // 2) Seitenwände des Schachts bis an die Kernwand
        for (const [q, g, inw] of [[p0, g0, d], [p1, g1, { x: -d.x, y: -d.y }]] as const) {
          if (g <= 0.01) continue;
          const q2 = { x: q.x + inw.x * LIFT_WALL_M, y: q.y + inw.y * LIFT_WALL_M };
          const g2 = gapTo(q2, n, wn, fa) ?? g;
          const at = (p: P, h: number): P => ({ x: r3(p.x + n.x * h), y: r3(p.y + n.y * h) });
          added.push({ s: 'wallCore', k: 'poly', p: [at(q, 0), at(q, g + 0.01), at(q2, g2 + 0.01), at(q2, 0)] });
        }
        slants.push({ wn, e, c, w });
      }
    }
  }
  if (!slants.length) return v;
  // 3) Seitenwände des Treppenhauses und schräge Wand treffen sich im Eckpunkt
  const removed: { ring: P[]; from: FloorPlanDrawDTO; wn: P }[] = [];
  for (const sl of slants) {
    const { wn, e, c, w } = sl;
    const wl = dist(w.a, w.b);
    for (const x of v.walls) {
      if (!JOIN_KINDS.has(x.kind) || x === w) continue;
      const xl = dist(x.a, x.b);
      if (xl < 0.3) continue;
      const xd = { x: (x.b.x - x.a.x) / xl, y: (x.b.y - x.a.y) / xl };
      if (Math.abs(xd.x * e.x + xd.y * e.y) > 0.5) continue;
      for (const [end, dir] of [[x.a, { x: -xd.x, y: -xd.y }], [x.b, xd]] as const) {
        // Abstand des Wandendes von der Achse der schrägen Wand, auf der Seite des Aufzugs
        const off = (end.x - w.a.x) * wn.x + (end.y - w.a.y) * wn.y;
        const al = (end.x - w.a.x) * e.x + (end.y - w.a.y) * e.y;
        if (al < -0.3 || al > wl + 0.3) continue;
        // die Wand zeigt mit diesem Ende auf die schräge Wand zu
        const toward = -(dir.x * wn.x + dir.y * wn.y);
        if (toward < 0.5) continue;
        // Ende kurz vor der schrägen Wand oder schon in ihr (Ecke des Treppenhauses)
        if (off < -0.05 || off > w.thicknessM / 2 + 0.6) continue;
        // gezeichnete Breite des Wandendes aus der Zeichnung (die Schachtwand ist breiter gezeichnet als ihre Nennstärke)
        const half = drawnHalfWidth(drawing, end, dir) ?? x.thicknessM / 2;
        const side = { x: -dir.y, y: dir.x };
        if (off > w.thicknessM / 2 + 0.03) {
          const corners = [-half, half].map((k) => ({ x: end.x + side.x * k, y: end.y + side.y * k }));
          // bis an die Außenfläche der schrägen Wand (Seite vom Aufzug weg)
          const reach = (p: P): number => ((p.x - w.a.x) * wn.x + (p.y - w.a.y) * wn.y + w.thicknessM / 2) / toward;
          const ring = [
            corners[0]!,
            corners[1]!,
            { x: corners[1]!.x + dir.x * reach(corners[1]!), y: corners[1]!.y + dir.y * reach(corners[1]!) },
            { x: corners[0]!.x + dir.x * reach(corners[0]!), y: corners[0]!.y + dir.y * reach(corners[0]!) },
          ].map((p) => ({ x: r3(p.x), y: r3(p.y) }));
          added.push({ s: 'wallCore', k: 'poly', p: ring });
        }
        // die schräge Wand endet an der Außenfläche der Seitenwand (Seite vom Aufzug weg) statt darüber hinaus
        let out = side;
        if ((c.x - end.x) * out.x + (c.y - end.y) * out.y > 0) out = { x: -out.x, y: -out.y };
        const pO = { x: end.x + out.x * half, y: end.y + out.y * half };
        const beyond = (q: P): number => (q.x - pO.x) * out.x + (q.y - pO.y) * out.y;
        const onSlant = (q: P): boolean => Math.abs((q.x - w.a.x) * wn.x + (q.y - w.a.y) * wn.y) <= w.thicknessM / 2 + 0.02;
        const back = { x: -out.x, y: -out.y };
        drawing = drawing.flatMap((d) => {
          if (!d.s.startsWith('wall') || d.p.length < 2 || !d.p.every(onSlant)) return [d];
          const b = d.p.map(beyond);
          if (Math.max(...b) <= 0.005 || Math.max(...b) > 1.0) return [d];
          if (d.k !== 'poly') {
            // Umrisslinie: der Teil jenseits der Seitenwand entfällt
            const kept = clipLine(d.p, pO, out);
            return kept.length >= 2 ? [{ ...d, p: kept.map((q) => ({ x: r3(q.x), y: r3(q.y) })) }] : [];
          }
          if (d.p.length < 3) return [d];
          const cut = clipHalf(d.p, pO, back);
          if (area2(cut) > 0.01) removed.push({ ring: cut, from: d, wn });
          if (Math.min(...b) >= 0) return [];
          return [{ ...d, p: clipHalf(d.p, pO, out).map((q) => ({ x: r3(q.x), y: r3(q.y) })) }];
        });
      }
    }
  }
  // 4) die Fläche des abgeschnittenen Wandstücks geht an den Raum dahinter (sonst bliebe ein weißer Keil), wenn dort keine
  //    andere Wand liegt (an der Außenwandecke überdeckt das Wandstück nur die Außenwand)
  let units = v.units;
  for (const r of removed) {
    const cen = centroid(r.ring);
    const others = [...drawing, ...added].filter((d) => d.k === 'poly' && d.s.startsWith('wall') && d.p.length >= 3);
    if (others.some((d) => inside(cen, d.p))) continue;
    // Raum auf der Seite vom Aufzug weg
    const probe = { x: cen.x - r.wn.x * 0.3, y: cen.y - r.wn.y * 0.3 };
    const a = area2(r.ring);
    units = units.map((u) => {
      const k = u.rooms.findIndex((rm) => inside(probe, rm.polygon));
      if (k < 0) return u;
      const rooms = u.rooms.map((rm, i) => (i === k ? { ...rm, polygon: unionRing(rm.polygon, r.ring), areaM2: Math.round((rm.areaM2 + a) * 100) / 100 } : rm));
      return { ...u, rooms, polygon: unionRing(u.polygon, r.ring), woflvM2: Math.round((u.woflvM2 + a) * 100) / 100 };
    });
  }
  return { ...v, units, drawing: [...drawing, ...added] };
}

/** Fläche eines Rings, m² */
function area2(r: readonly P[]): number {
  return Math.abs(r.reduce((s, p, i) => s + p.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * p.y, 0)) / 2;
}

/** Vereinigung zweier aneinanderstoßender Ringe (Fuge wie bei den Podesten geschlossen); ohne Zusammenhang bleibt a */
function unionRing(a: readonly P[], b: readonly P[]): P[] {
  const grown = [a, b].flatMap((r) => offsetPolygon(toMm(r), JOIN_MM, 'miter'));
  const u = clipUnion(grown).flatMap((x) => offsetPolygon(x, -JOIN_MM, 'miter'));
  if (u.length !== 1) return [...a];
  return cleanRing(u[0]!.outer.map((q) => ({ x: r3(q.x / 1000), y: r3(q.y / 1000) })));
}

/** offener Linienzug auf der Seite (q − p)·n ≤ 0 (erster zusammenhängender Teil) */
function clipLine(line: readonly P[], p: P, n: P): P[] {
  const f = (q: P): number => (q.x - p.x) * n.x + (q.y - p.y) * n.y;
  const out: P[] = [];
  for (let i = 0; i < line.length; i++) {
    const a = line[i]!;
    if (f(a) <= 0) out.push(a);
    const b = line[i + 1];
    if (!b) break;
    const fa = f(a), fb = f(b);
    if ((fa < 0 && fb > 0) || (fa > 0 && fb < 0)) {
      const t = fa / (fa - fb);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
      if (fa < 0) break;
    }
  }
  return out;
}

/** halbe gezeichnete Breite einer Wand an ihrem Ende: breiteste Wandfläche der Zeichnung, die das Ende enthält */
function drawnHalfWidth(drawing: readonly FloorPlanDrawDTO[], end: P, dir: P): number | null {
  let best: number | null = null;
  const side = { x: -dir.y, y: dir.x };
  for (const x of drawing) {
    if (x.k !== 'poly' || !x.s.startsWith('wall') || x.p.length !== 4) continue;
    // Punkt knapp innerhalb des Wandendes
    const probe = { x: end.x - dir.x * 0.3, y: end.y - dir.y * 0.3 };
    if (!inside(probe, x.p)) continue;
    const ks = x.p.map((p) => (p.x - probe.x) * side.x + (p.y - probe.y) * side.y);
    const h = (Math.max(...ks) - Math.min(...ks)) / 2;
    if (h > 0.03 && h < 0.3 && (best === null || h > best)) best = h;
  }
  return best;
}

/** Ring auf der Seite (q − p)·n ≤ 0 der Geraden durch p (Sutherland–Hodgman, eine Kante) */
function clipHalf(ring: readonly P[], p: P, n: P): P[] {
  const f = (q: P): number => (q.x - p.x) * n.x + (q.y - p.y) * n.y;
  const out: P[] = [];
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
    const fa = f(a), fb = f(b);
    if (fa <= 0) out.push(a);
    if ((fa < 0 && fb > 0) || (fa > 0 && fb < 0)) {
      const t = fa / (fa - fb);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  return out;
}
