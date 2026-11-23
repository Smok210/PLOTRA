// Erscheinungsbild des Entwurfs (Dok. 76 §18): Tragen alle Gebäude dieselbe Fassadengestaltung, ist sie das Erscheinungsbild des
// Entwurfs. Neu erzeugte Gebäude (Generieren, gemerkte Variante) übernehmen sie, damit die Gestaltung beim nächsten
// „Generieren“ nicht verloren geht.

import type { PlotraObject } from '../types';

const designOf = (o: PlotraObject): unknown => (o.type === 'building' ? (o.properties as Record<string, unknown> | undefined)?.facadeDesign : undefined);

/** gemeinsame Gestaltung aller Gebäude; null, wenn es keine Gebäude gibt, eines keine hat oder sie sich unterscheiden */
export function schemeDesign(objects: readonly PlotraObject[]): Record<string, unknown> | null {
  let first: string | null = null;
  let design: Record<string, unknown> | null = null;
  for (const o of objects) {
    if (o.type !== 'building') continue;
    const d = designOf(o);
    if (!d || typeof d !== 'object') return null;
    const key = JSON.stringify(d);
    if (first === null) {
      first = key;
      design = d as Record<string, unknown>;
    } else if (key !== first) return null;
  }
  return design;
}

/** Gebäude aus `fresh` (nach Kennung), die noch keine Gestaltung haben, bekommen die des Entwurfs */
export function withSchemeDesign(objects: PlotraObject[], freshIds: ReadonlySet<string>, design: Record<string, unknown> | null): PlotraObject[] {
  if (!design) return objects;
  return objects.map((o) =>
    o.type === 'building' && freshIds.has(o.id) && !designOf(o) ? ({ ...o, properties: { ...(o.properties ?? {}), facadeDesign: structuredClone(design) } } as PlotraObject) : o
  );
}
