/**
 * Raumanordnung einer Wohnung ohne Maße (Nutzer 05.12.2026: „Varianten sollten es nur sein, wenn wirklich die Anordnung von
 * Räumen vertauscht wurde“ – eine um 30 cm verschobene Trennwand ist keine eigene Variante).
 *
 * Zwei Grundrisse haben dieselbe Signatur, wenn jede Raumart an denselben Seiten des Felds liegt und dieselben Nachbarn in
 * denselben Richtungen hat. Flächen und Wandlagen zählen nicht. Gleichartige Räume (zwei Zimmer) werden über ihre Nachbarschaft
 * unterschieden (zwei Runden Weisfeiler-Lehman), die Signatur hängt also nicht von Tags oder der Reihenfolge der Räume ab.
 */
import type { RoomRect } from '@/model';

/** gemeinsame Wand bzw. Fassadenanteil ab dieser Länge (mm): kürzere Berührungen ändern sich schon beim Verschieben einer Wand */
const MIN_CONTACT = 600;
/** Toleranz für „gleiche Wandachse“ (mm) */
const EPS = 20;

type Dir = 'N' | 'E' | 'S' | 'W';

/**
 * Schlafen und Zimmer sind beide Individualräume: welcher „Schlafen“ heißt, entscheidet die Größe – eine verschobene Trennwand
 * tauscht sonst nur die Bezeichnung zweier gleich gelegener Räume.
 */
const classOf = (t: string): string => (t === 'SCHLAFEN' || t === 'ZIMMER' ? 'INDIVIDUAL' : t);

const overlap = (a0: number, a1: number, b0: number, b1: number): number => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));

/** Signatur der Raumanordnung (Raumarten, Fassadenseiten, Nachbarn mit Richtung) – gleich = dieselbe Anordnung */
export function arrangementSignature(rooms: readonly RoomRect[]): string {
  const all = rooms.flatMap((r) => r.rects);
  if (!all.length) return '';
  const bx0 = Math.min(...all.map((q) => q.x0));
  const by0 = Math.min(...all.map((q) => q.y0));
  const bx1 = Math.max(...all.map((q) => q.x1));
  const by1 = Math.max(...all.map((q) => q.y1));

  // Fassadenseiten je Raum (Rand des Felds; y wächst nach „N“ – nur die Richtung zählt, nicht die Himmelsrichtung)
  const sides = rooms.map((r) => {
    const len: Record<Dir, number> = { N: 0, E: 0, S: 0, W: 0 };
    for (const q of r.rects) {
      if (Math.abs(q.x0 - bx0) <= EPS) len.W += q.y1 - q.y0;
      if (Math.abs(q.x1 - bx1) <= EPS) len.E += q.y1 - q.y0;
      if (Math.abs(q.y0 - by0) <= EPS) len.S += q.x1 - q.x0;
      if (Math.abs(q.y1 - by1) <= EPS) len.N += q.x1 - q.x0;
    }
    return (Object.keys(len) as Dir[]).filter((d) => len[d] >= MIN_CONTACT).join('');
  });

  // Nachbarn: gemeinsame Wand je Richtung (von i aus gesehen liegt j im Osten, …)
  const nb: { j: number; d: Dir }[][] = rooms.map(() => []);
  for (let i = 0; i < rooms.length; i++) {
    for (let j = i + 1; j < rooms.length; j++) {
      const len: Record<Dir, number> = { N: 0, E: 0, S: 0, W: 0 };
      for (const a of rooms[i]!.rects) {
        for (const b of rooms[j]!.rects) {
          if (Math.abs(a.x1 - b.x0) <= EPS) len.E += overlap(a.y0, a.y1, b.y0, b.y1);
          if (Math.abs(a.x0 - b.x1) <= EPS) len.W += overlap(a.y0, a.y1, b.y0, b.y1);
          if (Math.abs(a.y1 - b.y0) <= EPS) len.N += overlap(a.x0, a.x1, b.x0, b.x1);
          if (Math.abs(a.y0 - b.y1) <= EPS) len.S += overlap(a.x0, a.x1, b.x0, b.x1);
        }
      }
      const back: Record<Dir, Dir> = { N: 'S', S: 'N', E: 'W', W: 'E' };
      for (const d of Object.keys(len) as Dir[]) {
        if (len[d] < MIN_CONTACT) continue;
        nb[i]!.push({ j, d });
        nb[j]!.push({ j: i, d: back[d] });
      }
    }
  }

  let label = rooms.map((r, i) => `${classOf(r.type)}[${sides[i]}]`);
  for (let round = 0; round < 2; round++) {
    label = label.map((l, i) => `${l}(${nb[i]!.map((n) => `${n.d}:${label[n.j]}`).sort().join(',')})`);
  }
  return [...label].sort().join('|');
}
