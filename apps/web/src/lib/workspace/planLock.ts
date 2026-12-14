// Grundriss-Editor E0 (Dok. 56 §2): warum sich ein Bauteil bzw. eine Ansicht nicht bearbeiten lässt. Die Oberfläche zeigt den Grund
// als kurzen Hinweis beim Überfahren oder Anklicken (PlanSheet.svelte); Texte sind englische Schlüssel für t().

import type { FpModel, FpModelFurniture, FpModelWall } from './floorPlanDto';
import { WALL_GRID_M, isEditableWall, wallChain, wallMoveRange } from './planWall';

export type LockReason = 'aussen' | 'kern' | 'schacht' | 'virtuell' | 'bruestung' | 'chain' | 'clear' | 'noref' | 'freisitz' | 'stage3' | 'overview' | 'commercial' | 'stage3-all' | 'pinwheel' | 'ugkern';

/** Hinweistext je Grund (englischer Schlüssel; deutsch in i18n/parts/editor.de.json) */
export const LOCK_TEXT: Record<LockReason, string> = {
  aussen: 'Exterior walls belong to the building shell and are fixed.',
  /** nur noch Zeichenstücke ohne Bauteil (Aufzugsschacht); Kernwände des Treppenhauses sind verschiebbar */
  kern: 'Lift walls are fixed: the lift shaft runs through all floors.',
  schacht: 'Shaft walls cannot be moved as a whole (the shafts run through all floors); drag their ends to reshape them.',
  virtuell: 'Open room boundary without a wall – nothing to move here.',
  bruestung: 'Parapets belong to the facade and are fixed.',
  chain: 'Cannot be moved: the wall continues in a fixed wall.',
  clear: 'Cannot be moved: no room left (clear width at least 0.60 m).',
  noref: 'This piece of furniture has no reference wall and cannot be moved.',
  freisitz: 'The balcony door belongs to its window: click the window.',
  stage3: 'Strongly skewed corner (stage 3): this section cannot be edited yet.',
  overview: 'Overview: open a house to edit its floor plan.',
  commercial: 'No residential floor (e.g. commercial ground floor): there is no floor plan to edit.',
  'stage3-all': 'Strongly skewed corners (stage 3): this floor plan cannot be edited yet.',
  ugkern: 'Walls of the stairwell and airlock stay in place (fire protection).',
  pinwheel: 'Point house: these floor plans were calculated before the editor supported point houses – calculate them again to edit them.'
};

/** Grund, warum eine Wand im Editor nicht verschiebbar ist; null = verschiebbar */
export function wallLock(part: FpModel, w: FpModelWall): LockReason | null {
  // Kernwände (Treppenhaus) sind seit 22.11. verschiebbar wie Trennwände; Treppe, Podest und Aufzug begrenzen (wallMoveRange)
  // UG (Nutzer 13.12.2026): Kernwände tragen dort die Art „aussen“ – eigener Grund statt „Außenwände gehören zur Gebäudehülle“
  const ug = part.rooms.some((r) => r.type === 'GARAGE');
  if (ug && w.kind === 'aussen' && !/^w\d+$/.test(w.id)) return 'ugkern';
  if (w.kind === 'aussen' || w.kind === 'schacht' || w.kind === 'bruestung') return w.kind;
  // offene Grenze zwischen zwei Räumen (Trennlinie ohne Wand): anwählbar wie eine Innenwand – verschieben, löschen (Nutzer 14.12.2026:
  // „Auch die Trennlinie sollte löschbar werden“); offene Kanten mit nur einem Raum bleiben fest
  if (w.kind === 'virtuell' && !isEditableWall(w)) return 'virtuell';
  if (!isEditableWall(w)) return 'virtuell';
  const chain = wallChain(part, w.id);
  // Trennlinie ohne Spielraum zum Verschieben bleibt trotzdem wählbar (löschen)
  if (!chain) return w.kind === 'virtuell' ? null : 'chain';
  const [lo, hi] = wallMoveRange(part, chain);
  if (hi - lo < WALL_GRID_M - 1e-6 && w.kind !== 'virtuell') {
    const fire = ug && [w.roomLeft, w.roomRight].some((id) => { const t = part.rooms.find((r) => r.id === id)?.type; return t === 'SCHLEUSE' || t === 'LANDING'; });
    return fire ? 'ugkern' : 'clear';
  }
  return null;
}

/** Grund, warum ein Möbel nicht greifbar ist; null = greifbar */
export function furnitureLock(part: FpModel, f: FpModelFurniture): LockReason | null {
  return f.refWallId && part.walls.some((w) => w.id === f.refWallId) ? null : 'noref';
}
