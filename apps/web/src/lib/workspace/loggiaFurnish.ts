// Möbel hinter der Loggia umstellen (Nutzer 13.12.2026): wird ein Balkon zur Loggia (oder zurück) bzw. die Loggia verschoben, richtet
// der Raum dahinter sich neu ein – beste geprüfte Standardeinrichtung seiner Raumart (planFurnish.ts) im verkleinerten Umriss. Ein
// Schritt mit der Freisitz-Operation (pushGroup).
import { applyPlanOps } from '@plotra/planedit';
import { isRecess, roomBehindFreisitz } from '@plotra/planedit/planBalcony';
import { refurnishRoom } from '@plotra/planedit/planFurnish';
import type { FpVariant } from './floorPlanDto';
import type { PlanOp } from './planEditTypes';

/**
 * Möbel-Operationen für den Raum hinter dem Freisitz nach `op` (balcony.set bzw. balcony.move einer Loggia); leer, wenn sich nichts
 * ändert, die Raumart kein Programm hat oder nichts passt.
 */
export function loggiaFurnishOps(base: FpVariant, ops: readonly PlanOp[], op: PlanOp, newId: (k: number) => string): PlanOp[] {
  if (op.op !== 'balcony.set' && op.op !== 'balcony.move') return [];
  const before = applyPlanOps(base, ops);
  const was = before.parts?.flatMap((p) => p.balconies).find((b) => b.id === op.id);
  if (!was) return [];
  if (op.op === 'balcony.move' && !isRecess(was)) return [];
  const after = applyPlanOps(base, [...ops, op]);
  if (!after.parts || after.skipped > before.skipped) return [];
  for (const part of after.parts) {
    const b = part.balconies.find((x) => x.id === op.id);
    if (!b) continue;
    const room = b.roomId ? part.rooms.find((r) => r.id === b.roomId) : undefined;
    const poly = room ? roomBehindFreisitz(part, after.variant.units, b) : null;
    if (!room || !poly) return [];
    const r = refurnishRoom(part, poly, room.id, room.type, newId);
    return r ? r.all : [];
  }
  return [];
}
