// Dok. 52 E5 (erster Schnitt): verschobene Wohnungstrennwände eines bearbeiteten Grundrisses → Teilung des Gebäudes als Vorgabe.
//
// Ausgangsfassung und bearbeitete Fassung eines Abschnitts werden verglichen: jede Trennwand (`kind: 'trenn'`), deren Achse quer
// verschoben ist, wird eine Grenzverschiebung (gebäude-lokale Meter). Die Engine überträgt sie auf die Felder der Teilung
// (moveTeilungBoundaries: nur Feldkanten auf der Wandachse, Kerne und übrige Felder bleiben) und markiert die Felder als Vorgabe
// des Nutzers (Teilung.user). Mit der so angepassten Teilung plant der Grundrissdienst die Wohnungsgrenzen an der neuen Stelle; die
// Engine behält sie bei jeder Neuberechnung des Baukörpers mit gleicher Geometrie.
//
// Schiefe Teilstücke (Modell mit `skew`) bleiben außen vor: ihr Modellrahmen ist nicht der gebäudelokale.

import { moveTeilungBoundaries, type BoundaryMove, type Teilung } from '@plotra/engine';
import type { BuildingObject } from '../types';
import { fpModelToBuilding, parseFpModel, type FpModel, type FpModelWall, type FpVariant, type PtM } from './floorPlanDto';
import { applyPlanOps, type PlanOp } from './planEdit';

/** kleinster Versatz, der als Verschiebung zählt (m) */
const MIN_SHIFT_M = 0.01;

const axisOf = (w: Pick<FpModelWall, 'a' | 'b'>) => {
  const dx = w.b[0] - w.a[0], dy = w.b[1] - w.a[1];
  const len = Math.hypot(dx, dy) || 1;
  return { ex: dx / len, ey: dy / len };
};

/** Trennwände, deren Achse in der bearbeiteten Fassung quer zur Ausgangslage verschoben ist, als Grenzverschiebungen (gebäudelokal) */
export function divisionMoves(base: FpVariant, edited: FpVariant): BoundaryMove[] {
  const before = parseFpModel(base);
  const after = parseFpModel(edited);
  if (!before || !after || before.length !== after.length) return [];
  const out: BoundaryMove[] = [];
  before.forEach((part: FpModel, pi) => {
    const next = after[pi]!;
    if (part.skew || next.skew) return;
    for (const w of part.walls) {
      if (w.kind !== 'trenn' || !(w.thickness > 0)) continue;
      const v = next.walls.find((x) => x.id === w.id);
      if (!v) continue;
      const { ex, ey } = axisOf(w);
      const n = [-ey, ex] as const;
      // Versatz längs der linken Normalen (Mittelpunkt der neuen Achse gegen die alte)
      const mx = (v.a[0] + v.b[0]) / 2 - w.a[0], my = (v.a[1] + v.b[1]) / 2 - w.a[1];
      const off = mx * n[0] + my * n[1];
      if (Math.abs(off) < MIN_SHIFT_M) continue;
      const a = fpModelToBuilding(part.frame, w.a);
      const b = fpModelToBuilding(part.frame, w.b);
      // Normale im gebäudelokalen Rahmen (der Modellrahmen ist gedreht, aber nicht gespiegelt oder gestreckt – trotzdem nachrechnen)
      const pn = fpModelToBuilding(part.frame, [w.a[0] + n[0], w.a[1] + n[1]]);
      const bl = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      const leftB = { x: -(b.y - a.y) / bl, y: (b.x - a.x) / bl };
      const sign = Math.sign((pn.x - a.x) * leftB.x + (pn.y - a.y) * leftB.y) || 1;
      out.push({ a, b, offset: Math.round(off * sign * 10000) / 10000 });
    }
  });
  return out;
}

/**
 * Passt die Teilung überhaupt zu diesem Plan? Ja, wenn mindestens eine Trennwand der Ausgangsfassung auf einer Feldgrenze liegt.
 * Nein (Browsertest 18.11.): der Plan stammt aus einer anderen Teilung – z. B. wurde der Baukörper seitdem neu gerechnet (andere
 * Geschosszahl, Lärm). Ebenso, wenn der Generator von der Teilung abweicht (Haus 2 Neustadt, LG4: Wohnung 10,9 m statt Feld 7,01 m). Dann ist
 * „keine passende Grenze“ irreführend; der Hinweis sagt, dass der Plan der Teilung nicht folgt.
 */
export function teilungMatchesPlan(t: Teilung, base: FpVariant): boolean {
  const parts = parseFpModel(base);
  if (!parts) return false;
  const probes: BoundaryMove[] = [];
  for (const part of parts) {
    if (part.skew) continue;
    for (const w of part.walls) {
      if (w.kind !== 'trenn' || !(w.thickness > 0)) continue;
      probes.push({ a: fpModelToBuilding(part.frame, w.a), b: fpModelToBuilding(part.frame, w.b), offset: 0.001 });
    }
  }
  if (!probes.length) return true;
  return probes.some((p) => !moveTeilungBoundaries(t, [p]).rejected.some((r) => r.reason === 'no-boundary'));
}

export interface UserDivision {
  /** Teilung mit den neuen Feldgrenzen (Teilung.user markiert die Felder) */
  teilung: Teilung;
  /** Felder mit geänderten Grenzen */
  moved: string[];
  /** Grenzverschiebungen aus der Bearbeitung */
  moves: BoundaryMove[];
  /** Verschiebungen ohne passende Feldgrenze, mit zu schmalem Feld oder Überschneidung */
  rejected: number;
  /** die Teilung des Gebäudes ist nicht die, aus der der Plan entstand (keine Trennwand der Ausgangsfassung liegt auf einer Feldgrenze) */
  foreign: boolean;
}

const teilungOf = (b: BuildingObject, blockIndex: number): Teilung | undefined =>
  b.detailing.type === 'detailed' ? (b.detailing.blocks[blockIndex]?.teilung as Teilung | undefined) : undefined;

/**
 * Teilung des Abschnitts nach den Trennwand-Verschiebungen der Bearbeitung. null ohne Teilung oder ohne verschobene Trennwand.
 * `moved` leer: die Teilung entspricht der Bearbeitung schon (übernommen) oder keine Verschiebung passt zu einer Feldgrenze.
 */
export function userDivision(b: BuildingObject, blockIndex: number, base: FpVariant, edited: FpVariant): UserDivision | null {
  const t = teilungOf(b, blockIndex);
  if (!t?.fields?.length) return null;
  const moves = divisionMoves(base, edited);
  if (!moves.length) return null;
  const r = moveTeilungBoundaries(t, moves);
  const foreign = !r.moved.length && !t.user && !teilungMatchesPlan(t, base);
  return { teilung: r.teilung, moved: r.moved, moves, rejected: r.rejected.length, foreign };
}

/**
 * Stand der Teilung zur Bearbeitung: 'none' = keine verschobene Trennwand; 'pending' = die Bearbeitung ändert Feldgrenzen, die
 * Teilung des Gebäudes kennt sie noch nicht; 'applied' = die Teilung trägt die Grenzen der Bearbeitung als Vorgabe;
 * 'unmatched' = verschobene Trennwände, aber keine passende Feldgrenze (z. B. schiefe Ecke); 'foreign' = der Plan entstand aus einer
 * anderen Teilung als der jetzigen des Gebäudes oder weicht von ihr ab.
 */
export type DivisionState = 'none' | 'pending' | 'applied' | 'unmatched' | 'foreign';
export function divisionState(d: UserDivision | null, b: BuildingObject, blockIndex: number): DivisionState {
  if (!d) return 'none';
  if (d.moved.length) return 'pending';
  if (d.foreign) return 'foreign';
  return teilungOf(b, blockIndex)?.user && d.rejected < d.moves.length ? 'applied' : 'unmatched';
}

/** Gebäude mit der Teilung als Vorgabe für einen Abschnitt (Kopie; die Volumen folgen dem Grundriss über die 3D-Übernahme) */
export function withTeilung(b: BuildingObject, blockIndex: number, teilung: Teilung): BuildingObject {
  if (b.detailing.type !== 'detailed') return b;
  const blocks = b.detailing.blocks.map((bl, i) => (i === blockIndex ? { ...bl, teilung: JSON.parse(JSON.stringify(teilung)) } : bl));
  return { ...b, detailing: { ...b.detailing, blocks } };
}

/** Vorgabe des Nutzers am Abschnitt aufheben (Feldgrenzen bleiben; die nächste Neuberechnung des Baukörpers teilt wieder selbst) */
export function withoutUserDivision(b: BuildingObject, blockIndex: number): BuildingObject {
  const t = teilungOf(b, blockIndex);
  if (!t?.user) return b;
  const { user: _u, ...rest } = t;
  void _u;
  return withTeilung(b, blockIndex, rest as Teilung);
}

/**
 * Operationen, die in der Teilung aufgegangen sind: Verschiebungen von Trennwänden, deren Endlage schon eine Feldgrenze der
 * Nutzerteilung ist. Beim „Neu anwenden“ auf einen neu berechneten Plan entfallen sie – der Plan hat die Grenze schon an der neuen
 * Stelle, ein zweites Verschieben ginge um den Versatz zu weit. Nicht übernommene Verschiebungen (andere Wand, keine passende Grenze)
 * bleiben (Review 18.11.: vorher galt jede Trennwand-Verschiebung als aufgegangen, sobald die Teilung irgendeine Vorgabe trug).
 * `ops`: alle Operationen der Bearbeitung (mehrere Schritte an derselben Wand ergeben zusammen die Endlage).
 */
export function absorbedByDivision(b: BuildingObject, blockIndex: number, base: FpVariant, ops: readonly PlanOp[] = []): (op: PlanOp) => boolean {
  const t = teilungOf(b, blockIndex);
  if (!t?.user) return () => false;
  const parts = parseFpModel(base);
  const trenn = new Set((parts ?? []).flatMap((p) => p.walls.filter((w) => w.kind === 'trenn').map((w) => w.id)));
  const cache = new Map<string, boolean>();
  return (op) => {
    if (op.op !== 'wall.move' || !trenn.has(op.id)) return false;
    let hit = cache.get(op.id);
    if (hit === undefined) {
      const own = ops.filter((o) => o.op === 'wall.move' && o.id === op.id);
      const res = applyPlanOps(base, own.length ? own : [op]);
      const moves = res.parts ? divisionMoves(base, res.variant) : [];
      const r = moves.length ? moveTeilungBoundaries(t, moves) : null;
      hit = !!r && !r.moved.length && !r.rejected.length;
      cache.set(op.id, hit);
    }
    return hit;
  };
}

export type { PtM };
