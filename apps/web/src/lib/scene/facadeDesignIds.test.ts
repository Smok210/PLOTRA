import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { FACADE_STYLES, FRAME_MATS, RAILINGS, ROOF_MATS, SCOPES, SHADE_KINDS, SIDES, TRIM_DEFAULT, TRIM_KINDS, WALL_MATS, resolveDesign } from './facadeDesign';

/** Liste `export const NAME = [...] as const;` aus der Server-Datei lesen */
function serverList(src: string, name: string): string[] {
  const m = new RegExp(`export const ${name} = \\[([^\\]]*)\\] as const;`).exec(src);
  if (!m) throw new Error(`${name} nicht gefunden`);
  return [...m[1]!.matchAll(/'([^']+)'/g)].map((x) => x[1]!);
}

describe('Kennungen der Fassadengestaltung am Server (apps/api/src/lib/facadeDesign.ts, Dok. 76 §16)', () => {
  const api = readFileSync(fileURLToPath(new URL('../../../../api/src/lib/facadeDesign.ts', import.meta.url)), 'utf8');

  it('Stile, Materialien, Bereiche und Regeln sind dieselben wie in der Web-App', () => {
    expect(serverList(api, 'FACADE_STYLE_IDS')).toEqual(FACADE_STYLES.map((s) => s.id));
    expect(serverList(api, 'WALL_MAT_IDS')).toEqual([...WALL_MATS]);
    expect(serverList(api, 'ROOF_MAT_IDS')).toEqual([...ROOF_MATS]);
    expect(serverList(api, 'FRAME_MAT_IDS')).toEqual([...FRAME_MATS]);
    expect(serverList(api, 'RAILING_IDS')).toEqual([...RAILINGS]);
    expect(serverList(api, 'SCOPE_IDS')).toEqual([...SCOPES]);
    expect(serverList(api, 'SIDE_IDS')).toEqual([...SIDES]);
    expect(serverList(api, 'TRIM_KINDS')).toEqual([...TRIM_KINDS]);
    expect(serverList(api, 'SHADE_KINDS')).toEqual([...SHADE_KINDS]);
  });

  it('Voreinstellung der Gliederung ist dieselbe', () => {
    for (const k of TRIM_KINDS) {
      const m = new RegExp(`${k}: \\{ mat: '([a-z_]+)', size: ([0-9.]+), out: ([0-9.]+) \\}`).exec(api.slice(api.indexOf('export const TRIM_DEFAULT')));
      expect([k, m?.[1], Number(m?.[2]), Number(m?.[3])]).toEqual([k, TRIM_DEFAULT[k].mat, TRIM_DEFAULT[k].size, TRIM_DEFAULT[k].out]);
    }
  });

  it('eine Gestaltung, wie der Server sie schreibt, liest die Web-App vollständig', () => {
    // Form wie applyDesignPatch: Bereiche als { wall }, Gliederung in Metern, Regeln
    const d = resolveDesign({ style: 'brick', wall: 'brick_dark', reveal: 0.22, scopes: { base: { wall: 'concrete' }, street: { wall: 'stone' } }, trims: { band: { mat: 'plaster_white', size: 0.25, out: 0.03 } }, shade: { sides: ['S', 'W'], add: 'awning' }, noise: { from: 'loud' } });
    expect(d).toMatchObject({ style: 'brick', wall: 'brick_dark', reveal: 0.22, shade: { sides: ['S', 'W'], add: 'awning' }, noise: { from: 'loud' } });
    expect(d.scopes.base?.wall).toBe('concrete');
    expect(d.scopes.street?.wall).toBe('stone');
    expect(d.trims.band).toEqual({ mat: 'plaster_white', size: 0.25, out: 0.03 });
  });
});
