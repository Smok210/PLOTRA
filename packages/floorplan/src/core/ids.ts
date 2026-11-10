import type { Id } from '@/model';

/**
 * Deterministic id: prefix and parts joined by ':' – e.g. makeId('room', 'u2', 's') = 'room:u2:s'.
 * No random parts, ever (model.ts conventions).
 */
export function makeId(prefix: string, ...parts: (string | number)[]): Id {
  if (!prefix) throw new RangeError('makeId: leeres Präfix');
  let id = prefix;
  for (const p of parts) {
    if (typeof p === 'number') {
      if (!Number.isFinite(p)) throw new RangeError(`makeId: nicht endliche Zahl in '${prefix}'`);
      id += ':' + (p === 0 ? '0' : String(p));
    } else {
      id += ':' + p;
    }
  }
  return id;
}
