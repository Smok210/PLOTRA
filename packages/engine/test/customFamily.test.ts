/**
 * Erschließungsvarianten des Büros (Nutzer 29.11.2026): Kennung beschreibt die Familie, Auswahl nur mit BlockPlanConfig.customFamilies,
 * Prüfstand über Tiefe und Länge.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_BLOCK_PLAN_CONFIG, DEFAULT_PARKING_CONFIG, benchCustomFamily, generateOnParcel, customFamilyErrors, customFamilyId, parseCustomFamilyId } from '../src/index.js';
import { chooseFamily, familyOf, getVariants, isLaubengangId } from '../src/typologies.js';

describe('Erschließungsvarianten des Büros', () => {
  const lg7 = { kind: 'LG' as const, spans: 7, units: ['Studio', '1-bed'] as never[], width: [10, 11.5] as [number, number], length: [34, 40] as [number, number] };

  it('Kennung hin und zurück; Familie aus der Kennung; Grenzen je Art', () => {
    const id = customFamilyId(lg7);
    expect(id).toBe('KX-LG7-S1-1000-1150-3400-4000');
    expect(parseCustomFamilyId(id)).toMatchObject({ kind: 'LG', spans: 7, units: ['Studio', '1-bed'] });
    const f = familyOf(id)!;
    expect(f).toMatchObject({ spans: 7, laubengang: true });
    expect(isLaubengangId(id)).toBe(true);
    expect(getVariants(id).every((v) => v.units.length === 7)).toBe(true);
    expect(customFamilyErrors({ ...lg7, length: [40, 50] }).join()).toMatch(/Länge/);
    expect(customFamilyErrors({ ...lg7, kind: 'MG', spans: 4 }).join()).toMatch(/Wohnungen/);
    expect(parseCustomFamilyId('KX-LG7-S1-1000-1150-3400-5000')).toBeNull();
  });

  it('gewählt nur, wenn das Büro sie freigegeben hat; „nur Büro“ erzwingt sie, wo sie passt', () => {
    const ctx = { width: 10.5, length: 38, startGable: true, endGable: true, corner: false, laubengang: true };
    const id = customFamilyId({ ...lg7, priority: 50 });
    expect(chooseFamily(ctx)).not.toBe(id);
    expect(chooseFamily(ctx, { ...DEFAULT_BLOCK_PLAN_CONFIG, customFamilies: [id], onlyCustomFamilies: true })).toBe(id);
    // außerhalb ihres Bereichs: wie bisher
    expect(chooseFamily({ ...ctx, length: 25 }, { ...DEFAULT_BLOCK_PLAN_CONFIG, customFamilies: [id], onlyCustomFamilies: true })).not.toBe(id);
  });

  it('Prüfstand: Laubengang mit 7 Wohnungen 1–2 Zi teilt, Felder mit Messung, Skizze', () => {
    const b = benchCustomFamily(lg7);
    expect(b.errors).toEqual([]);
    expect(b.cases.length).toBeGreaterThan(2);
    expect(b.cases.every((c) => c.fields === 7)).toBe(true);
    expect(b.sketch?.fields).toHaveLength(7);
    expect(b.sketch?.access.length).toBeGreaterThan(0);
    expect(b.casesOk).toBe(0);
    expect(b.cases[0]!.failing.join(' ')).toMatch(/planbar/);
  });

  it('Prüfstand: Spänner mit 5 Wohnungen und unpassende Angaben', () => {
    const sp5 = benchCustomFamily({ kind: 'SP', spans: 5, units: ['1-bed', '2-bed'] as never[], width: [12, 13], length: [26, 32] });
    expect(sp5.cases.length).toBeGreaterThan(0);
    // fünf Wohnungen je Abschnitt: zwei Kerne (3 + 2), kein echter Fünfspänner
    for (const c of sp5.cases) {
      expect(c.cores).toBe(2);
      expect(c.noCore).toBe(0);
      expect([...c.unitsPerCore].sort()).toEqual([2, 3]);
    }
    expect(sp5.maxUnitsPerCore).toBe(3);
    expect(sp5.probes.length).toBeGreaterThan(0);
    expect(sp5.probes[0]!.teilung.fields).toHaveLength(5);
    expect(benchCustomFamily({ ...lg7, spans: 12 }).errors.join()).toMatch(/Wohnungen/);
  });

  it('Generierung: mit freigegebener Variante (nur Büro) teilen die passenden Abschnitte mit ihr', () => {
    const lg5 = customFamilyId({ kind: 'LG', spans: 3, units: ['1-bed', '2-bed'] as never[], width: [10, 11], length: [16, 26] });
    expect(benchCustomFamily(parseCustomFamilyId(lg5)!).ok).toBe(true);
    const zone = { id: 'zone-kx', type: 'zone', footprint: { type: 'polygon', polygon: [{ x: -40, y: -12 }, { x: 40, y: -12 }, { x: 40, y: 12 }, { x: -40, y: 12 }] }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Z' } } as never;
    const inputs = { slabBuildings: true, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false, pointHouseBuildings: false, slabDepth: 10.5, laubengang: true } as never;
    const ids = (r: ReturnType<typeof generateOnParcel>) => r.plotraObjects.filter((o) => o.type === 'building').flatMap((b: any) => b.detailing.blocks.map((bl: any) => bl.typologyId as string));
    const off = ids(generateOnParcel({ generativeZone: zone, inputs, seed: 1 }));
    const on = ids(generateOnParcel({ generativeZone: zone, inputs, seed: 1, globalInputs: { blockPlanConfig: { ...DEFAULT_BLOCK_PLAN_CONFIG, customFamilies: [lg5], onlyCustomFamilies: true }, parkingConfig: DEFAULT_PARKING_CONFIG } as never }));
    expect(off.some((id) => id.startsWith('KX-'))).toBe(false);
    expect(on).toContain(lg5);
  });
});
