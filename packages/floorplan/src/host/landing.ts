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
        if (!HEAVY.has(w.kind)) continue;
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

/** Keil zwischen Aufzug und Kernwand: Winkel ab dem (darunter parallel) und bis zu dem (darüber keine Kontaktwand) gefüllt wird, rad */
const WEDGE_MIN_RAD = 0.004;
const WEDGE_MAX_RAD = 0.2;
/** größte Öffnung des Keils (Δ ≈ 6° über einen 3-m-Schacht ≈ 0,3 m, mit Reserve) */
const WEDGE_MAX_M = 0.6;

/**
 * Keil zwischen Aufzugsschacht und Kernwand als Wandfläche (Nutzer 24.11.2026, Eckkern im Gelenk einer schiefen Ecke: „Kern sieht
 * verschoben aus und die Treppenhauswände überlagern sich“). Dreht das Kerninnere (Lauf, Aufzug) mit der anderen Lage als eine
 * Kernwand, an der der Schacht steht (Trapezkern, Bauteilmodell), stünden Schachtwand und Kernwand um Δ verkantet aufeinander – an
 * einem Ende überdeckt, am anderen ein weißer Spalt. Wie beim Trapezkern im Rückdrehen wird der Keil Kernwand: die Fläche zwischen
 * Schachtkante und Wandfläche wird als `wallCore` gefüllt, Schacht und Wand bilden eine durchgehende, leicht keilförmige Wand.
 */
export function fillLiftWedges<V extends FloorPlanVariantDTO>(v: V): V {
  if (!v.drawing?.length) return v;
  const added: FloorPlanDrawDTO[] = [];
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
        // Abstand längs n von der Schachtkante bis zur Wandfläche (negativ: die Kante liegt schon in der Wand)
        const gapAt = (p: P): number | null => {
          const den = n.x * wn.x + n.y * wn.y;
          if (den > -0.5) return null;
          return ((fa.x - p.x) * wn.x + (fa.y - p.y) * wn.y) / den;
        };
        const g0 = gapAt(p0);
        const g1 = gapAt(p1);
        if (g0 === null || g1 === null) continue;
        // Kontakt: an einem Ende berührt (oder überdeckt) der Schacht die Wand, am anderen öffnet sich der Keil
        if (Math.min(g0, g1) > 0.05 || Math.max(g0, g1) > WEDGE_MAX_M || Math.max(g0, g1) < 0.02) continue;
        // die Wand reicht längs der ganzen Kante (Fußpunkte beider Enden auf dem Wandstück)
        const along = (p: P) => (p.x - w.a.x) * e.x + (p.y - w.a.y) * e.y;
        if (Math.min(along(p0), along(p1)) < -w.thicknessM / 2 - 0.05 || Math.max(along(p0), along(p1)) > wl + w.thicknessM / 2 + 0.05) continue;
        const at = (p: P, g: number): P => ({ x: r3(p.x + n.x * g), y: r3(p.y + n.y * g) });
        // nur der offene Teil (g > 0); überdeckt ein Ende die Wand, beginnt der Keil am Schnittpunkt
        let a0 = p0, a1 = p1, h0 = g0, h1 = g1;
        if (g0 < 0 || g1 < 0) {
          const t = g0 / (g0 - g1);
          const x = { x: p0.x + (p1.x - p0.x) * t, y: p0.y + (p1.y - p0.y) * t };
          if (g0 < 0) { a0 = x; h0 = 0; } else { a1 = x; h1 = 0; }
        }
        const ring = [at(a0, 0), at(a1, 0), at(a1, h1), at(a0, h0)];
        if (dist(ring[0]!, ring[1]!) < 0.05) continue;
        added.push({ s: 'wallCore', k: 'poly', p: ring });
      }
    }
  }
  return added.length ? { ...v, drawing: [...v.drawing, ...added] } : v;
}
