/**
 * Händische Teilung (Nutzer 03.12.2026, Staging Neustadt Haus 2 Abschnitt 2): ein Dreispänner, dessen Wohnung über dem Kern auf die
 * Kernbreite verkleinert wurde (Studio). Alle Felder tragen `user`; ihre unveränderten Kanten liegen wie bei Engine-Feldern 0,3 m vor
 * der Kernlinie. Ohne Fang an nahe Kernlinien trug kein Grundgerüst die Teilung („Kern oder Felder passen nicht zum Umriss“).
 */
import { describe, expect, it } from 'vitest';
import fixture from './__fixtures__/dreispaenner-user-teilung.json';
import { blockToGenInputs, type BlockGeometry } from './adapter';
import { generate } from './index';

const plan = (teilung: unknown) => {
  const geom = { ...(fixture as object), teilung, partyEnds: { start: true } } as unknown as BlockGeometry;
  const r = blockToGenInputs(geom, { state: 'SN', pipeline: 'v2', nVariants: 4, effort: 'fast' });
  if (!r.ok) throw new Error(r.reason_de);
  return r.parts.map((p) => generate(p.input));
};

describe('Teilung mit Nutzerfeldern', () => {
  it('Studio über dem Kern: der Generator plant die händische Teilung', () => {
    const res = plan(fixture.teilung);
    expect(res[0]!.variants.length).toBeGreaterThan(0);
    expect(res[0]!.rejections.some((x) => x.ruleId === 'ANCHOR-INCOMPATIBLE')).toBe(false);
  }, 120_000);
});
