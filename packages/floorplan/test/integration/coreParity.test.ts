/**
 * Kern-Vertrag (Dok. 41, Schritt 1c; Nutzer 13.11.2026): die Baukörper-Engine rechnet die Tiefe von Quer- und Längskern
 * aus Geschosshöhe und Aufzugsart (engine coreDepth.ts) genau wie der Generator (coreBaustein.ts). Die Engine misst ab
 * Innenkante der Außenwand, der Generator ab Wandachse (+ 0,15 m).
 */
import { describe, expect, it } from 'vitest';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { hochhausCore, sharedCoreDepth, sharedGalleryDepth } from '@plotra/engine';
import { initData } from '@/host';
import { profileView, resolveProfile } from '@/rules';
import { buildCoreBaustein } from '@/gen/floor/coreBaustein';

describe('Kern-Vertrag Engine ↔ Generator', () => {
  const init = initData();
  const P = profileView(resolveProfile(init.rules, init.stateProfiles, { state: 'SN', funding: 'SN', mode: 'standard' }));
  for (const h of [2800, 2900, 3000, 3100, 3200, 3300, 3400]) {
    for (const stretcher of [false, true]) {
      it(`Geschosshöhe ${h / 1000} m, ${stretcher ? 'Krankentrage' : 'barrierefrei'}`, () => {
        const b: any = { storeys: 5, storeyHeight: h, slabThickness: 250, topFloorFFL: stretcher ? 14000 : 12000 };
        const q = buildCoreBaustein('stairQuer+lift' as any, P, b, 'standard' as any);
        const l = buildCoreBaustein('stairLaengs+lift' as any, P, b, 'standard' as any);
        expect(sharedCoreDepth('quer', h / 1000, stretcher)).toBeCloseTo((q.d - 150) / 1000, 6);
        expect(sharedCoreDepth('laengs', h / 1000, stretcher)).toBeCloseTo((l.d - 150) / 1000, 6);
        // Laubengangkern: Podest = Galeriestreifen, gleiche Breite wie der Querkern
        const g = buildCoreBaustein('stairLaubengang+lift' as any, P, b, 'standard' as any);
        expect(sharedCoreDepth('laubengang', h / 1000, stretcher)).toBeCloseTo((g.d - 150) / 1000, 6);
        expect(g.w).toBe(q.w);
      });
    }
  }
  // Dok. 78 G2: Hochhauskerne K2-F2 / K2-T1 – Außenmaß einschließlich Flurstreifen, je Geschosshöhe gleich
  for (const h of [2800, 2900, 3000, 3100, 3200, 3300, 3400]) {
    it(`Hochhauskerne, Geschosshöhe ${h / 1000} m`, () => {
      const b: any = { storeys: 12, storeyHeight: h, slabThickness: 250 };
      for (const [kind, ek] of [['stairHH-flach', 'flach'], ['stairHH-tief', 'tief'], ['stairHH-A', 'gang'], ['stairHH-AM', 'mittel'], ['stairHH-C', 'flach'], ['stairHH-CT', 'treppe'], ['stairHH-CG', 'gangTreppe'], ['stairHH-CP', 'treppePunkt']] as const) {
        const cb = buildCoreBaustein(kind as any, P, b, 'standard' as any);
        const e = hochhausCore(ek, h / 1000);
        expect(e.w).toBeCloseTo(cb.w / 1000, 6);
        expect(e.d).toBeCloseTo(cb.d / 1000, 6);
      }
    });
  }
  it('Laubengang: Galerie 1,50 m ab Wandachse = Generator design.gallery', () => {
    expect(sharedGalleryDepth()).toBeCloseTo(1.35, 6);
    expect(buildCoreBaustein('stairLaubengang+lift' as any, P, { storeys: 4, storeyHeight: 3000, slabThickness: 250 } as any, 'standard' as any).landing.y1).toBe(1500);
  });
  it('3,0 m ohne Krankentrage: Querkern 5,5 m ab Wandachse (Nutzer-Skizze Vierspänner)', () => {
    expect(sharedCoreDepth('quer', 3, false)).toBeCloseTo(5.35, 6);
  });
});
