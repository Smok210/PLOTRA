/**
 * Offene Winkel der Eck-Matrix (02.12.2026):
 * - 96°-Ecke bei 11,5 m Tiefe (d-O-84-70x70-t11.5, Abschnitt 3): Abstellraum (Flügel A) und Bad (Flügel B) hingen über eine
 *   durchlaufende Innenwand (fünf Wandstücke einer Wohnung) zusammen – Kette starrer Räume, Bauteilmodell unmöglich, Rückfall auf den
 *   Übergang (Stufe 3: WAND 27, TÜR 7). Jetzt teilt das Bauteilmodell die Linie an einem T-Stoß; die Diele nimmt den Knick auf.
 * - 102°-Keil (a-O-78-90x60, Abschnitt 4): die Segmentierung bemaß den Keil für den kleinen Aufzug, mit 6 Geschossen passte der Kern
 *   nicht – keine Teilung, kein Grundriss. Danach: Balkon als Parallelogramm, Fenster über dem Wandende.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { blockToGenInputs, checkPlanDTO, countByRule, generate, initData, newCaches, placeDTO, resultToDTO, skewAcceptor, IDENTITY_FRAME, type BlockGeometry, type FloorPlanDTO } from '@/host';

const load = (f: string) => JSON.parse(readFileSync(new URL(`./__fixtures__/${f}`, import.meta.url), 'utf8')) as BlockGeometry;

function plan(geom: BlockGeometry): FloorPlanDTO[] {
  initData();
  const g = blockToGenInputs(geom, { state: 'SN', effort: 'normal' });
  if (!g.ok) throw new Error(g.reason_de);
  return g.parts.map((p) => {
    const accept = skewAcceptor(p.frame, p.skew);
    const r = generate({ ...p.input, pipeline: 'v2' as const }, { caches: newCaches(), ...(accept ? { accept } : {}) } as Parameters<typeof generate>[1]);
    return placeDTO(resultToDTO(r, IDENTITY_FRAME, { buildingId: 'b', blockIndex: 0, attribution: null, maxVariants: 5 }), p.frame, p.skew);
  });
}

describe('offene Winkel der Eck-Matrix', () => {
  it('96° bei 11,5 m Tiefe: Bauteilmodell mit geteilter Wandlinie statt Übergang', () => {
    const [p] = plan(load('eck96-t115.json'));
    expect(p!.variants.length).toBeGreaterThan(0);
    for (const v of p!.variants) {
      expect(v.skewStage).toBe(4);
      const c = countByRule(checkPlanDTO(v));
      expect([c.WAND, c.TUER, c.LOCH, c.RECHTWINKLIG, c.PFEILER]).toEqual([0, 0, 0, 0, 0]);
    }
  }, 600000);

  it('102°-Keil: Teilung vorhanden, Balkon rechtwinklig, Fenster auf der Wand', () => {
    const geom = load('keil102-o78-90x60.json');
    expect(geom.teilung?.knot?.kind).toBe('keil');
    const [p] = plan(geom);
    expect(p!.variants.length).toBeGreaterThan(0);
    for (const v of p!.variants) {
      const viol = checkPlanDTO(v);
      expect(viol.filter((x) => x.rule === 'PFEILER' || (x.rule === 'RECHTWINKLIG' && x.code.startsWith('BALKON')))).toEqual([]);
      // übrig bleibt höchstens der Knick der Kernwand an der Podestecke (die echte Ecke des Treppenhauses, Dok. 97)
      expect(viol.filter((x) => x.rule === 'WAND' && !x.detail.startsWith('core-Wand'))).toEqual([]);
    }
  }, 600000);
});
