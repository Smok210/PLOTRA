// Einblendung der Bewegungsflächen im Grundriss-Editor (Dok. 58): welche Flächen zu zeigen sind und wie (rein, ohne Svelte).
// - gewähltes Möbel: seine Bewegungsflächen (Mindesttiefe als Fläche, Empfehlung als gestrichelte Kante), Fehler rot mit Maß;
//   dazu Flächen anderer Möbel, die es verkürzt
// - beim Ziehen: zusätzlich die Flächen aller Möbel im Umkreis von 0,5 m; rot, wenn das gezogene Möbel sie verkürzt
// Koordinaten gebäudelokal (wie das übrige Plan-Blatt).

import { clearanceZones, nearbyZones, type ClearanceMode, type ZoneState } from '@plotra/engine/clearances';
import { fpModelToBuilding, type FpModel, type PtM } from './floorPlanDto';

export type ClearanceTone = 'own' | 'other' | 'hint' | 'error';
export interface ClearanceShape {
  owner: string;
  zone: string;
  ring: PtM[];
  /** Kante der empfohlenen Tiefe (nur eigene Flächen) */
  rec: PtM[] | null;
  tone: ClearanceTone;
  /** fehlendes Maß in cm (Fehler) bzw. empfohlene Tiefe in cm (Hinweis); null ohne Beschriftung */
  cm: number | null;
  /** Lage der Beschriftung (Mitte der Fläche) */
  at: PtM;
}

/** Abstand, in dem beim Ziehen die Bewegungsflächen der Nachbarn erscheinen (m) */
export const NEAR_M = 0.5;

/**
 * Flächen für die Einblendung. `id` = gewähltes bzw. gezogenes Möbel im Teilstück `part` (Stand samt Vorschau), `dragging` = es wird
 * gerade gezogen.
 */
export function clearanceShapes(part: FpModel, id: string, mode: ClearanceMode, dragging: boolean): ClearanceShape[] {
  const me = part.furniture.find((f) => f.id === id);
  if (!me) return [];
  const group = new Set(part.furniture.filter((f) => (f.group ?? f.id) === (me.group ?? me.id)).map((f) => f.id));
  const B = (r: readonly [number, number][]): PtM[] => r.map((p) => fpModelToBuilding(part.frame, p));
  const mid = (r: readonly PtM[]): PtM => ({ x: r.reduce((s, p) => s + p.x, 0) / r.length, y: r.reduce((s, p) => s + p.y, 0) / r.length });
  const out: ClearanceShape[] = [];
  const shape = (z: ZoneState, tone: ClearanceTone, rec: boolean): ClearanceShape => {
    const ring = B(z.ring);
    return { owner: z.owner, zone: z.id, ring, rec: rec && z.recRing ? B(z.recRing) : null, tone, cm: tone === 'error' ? Math.max(1, Math.round(z.missing * 100)) : tone === 'hint' && z.rec ? Math.round(z.rec * 100) : null, at: mid(ring) };
  };
  // eigene Flächen (bei einem Gruppenglied die des Hauptmöbels)
  const mainId = me.group ?? me.id;
  for (const z of clearanceZones(part, mainId, mode)) out.push(shape(z, z.status === 'error' ? 'error' : z.status === 'hint' ? 'hint' : 'own', true));
  // Flächen anderer Möbel: beim Ziehen alle im Umkreis, sonst nur die, die das Möbel verkürzt
  const seen = new Set(out.map((s) => `${s.owner}|${s.zone}`));
  const near = dragging ? nearbyZones(part, id, mode, NEAR_M) : [];
  const others = new Map<string, ZoneState>(near.map((z) => [`${z.owner}|${z.id}`, z]));
  if (!dragging) {
    for (const f of part.furniture) {
      if (group.has(f.id) || (f.group !== undefined && f.group !== f.id)) continue;
      for (const z of clearanceZones(part, f.id, mode)) if (z.status !== 'ok' && z.blocker && group.has(z.blocker)) others.set(`${z.owner}|${z.id}`, z);
    }
  }
  for (const [k, z] of others) {
    if (seen.has(k)) continue;
    const mine = !!z.blocker && group.has(z.blocker) && z.blockerKind === 'furniture';
    out.push(shape(z, mine && z.status === 'error' ? 'error' : mine && z.status === 'hint' ? 'hint' : 'other', false));
  }
  return out;
}
