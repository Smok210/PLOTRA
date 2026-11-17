/**
 * Podest und Stichflur eines Treppenhauses als eine Fläche (Nutzer 17.11.2026: „Der Stichflur im Treppenhaus sollte die gleiche
 * Farbe wie das Podest haben und damit verbunden sein“).
 *
 * Der Generator führt den Stichflur des Eckkerns (landingExt) und verlängerte Podeste als eigene Erschließungsrechtecke neben dem
 * Podest. Im ausgelieferten Plan standen sie deshalb als getrennte Flächen mit einer Linie dazwischen, und `cores[].landing` nannte
 * nur das Podest – Darstellungen färbten den Stichflur nicht mit. Hier werden aneinanderstoßende Podestflächen im fertigen DTO zu
 * einem Polygon vereinigt: in `circulation`, in `cores[].landing` und in der Zeichnung (eine Fläche statt mehrerer). Das Bauteilmodell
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

/** aneinanderstoßende Podestflächen (Podest, Stichflur, verlängertes Podest) einer Variante zu je einem Polygon vereinigen */
export function mergeLandings<V extends FloorPlanVariantDTO>(v: V): V {
  const landings = v.circulation.filter((c) => c.kind === 'LANDING' && c.polygon.length >= 3);
  if (landings.length < 2) return v;
  // Fuge schließen: aufweiten, vereinigen, zurücknehmen
  const grown = landings.flatMap((c) => offsetPolygon(toMm(c.polygon), JOIN_MM, 'miter'));
  const merged = clipUnion(grown).flatMap((u) => offsetPolygon(u, -JOIN_MM, 'miter'));
  const groups = merged
    .map((u) => {
      const ring = cleanRing(u.outer.map((q) => ({ x: r3(q.x / 1000), y: r3(q.y / 1000) })));
      return { ring, members: landings.filter((c) => inside(centroid(c.polygon), ring)) };
    })
    .filter((gr) => gr.members.length > 1);
  if (!groups.length) return v;
  const groupOf = (c: (typeof landings)[number]) => groups.find((gr) => gr.members.includes(c));

  // Erschließung: je Gruppe eine Fläche an der Stelle des ersten Mitglieds
  const done = new Set<(typeof groups)[number]>();
  const circulation: FloorPlanVariantDTO['circulation'] = [];
  for (const c of v.circulation) {
    const gr = c.kind === 'LANDING' ? groupOf(c) : undefined;
    if (!gr) { circulation.push(c); continue; }
    if (done.has(gr)) continue;
    done.add(gr);
    circulation.push({ kind: 'LANDING', polygon: gr.ring });
  }
  // Kern: Podest = ganze Podestfläche
  const cores = v.cores.map((c) => {
    const gr = groups.find((x) => inside(centroid(c.landing), x.ring));
    return gr ? { ...c, landing: gr.ring } : c;
  });
  // Zeichnung: die Teilflächen (auch das doppelt gezeichnete Podest des Kerns) durch die ganze Fläche ersetzen
  let drawing = v.drawing;
  if (drawing?.length) {
    const drawnOnce = new Set<(typeof groups)[number]>();
    const out: FloorPlanDrawDTO[] = [];
    for (const d of drawing) {
      const gr = d.s === 'core' && d.k === 'poly' ? groups.find((x) => x.members.some((m) => sameRing(m.polygon, d.p))) : undefined;
      if (!gr) { out.push(d); continue; }
      if (drawnOnce.has(gr)) continue;
      drawnOnce.add(gr);
      out.push({ ...d, p: gr.ring });
    }
    drawing = out;
  }
  return { ...v, circulation, cores, ...(drawing ? { drawing } : {}) };
}
