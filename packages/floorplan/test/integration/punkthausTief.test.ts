/**
 * Nutzer 30.11.2026: gezeichnete gerade Umrisse tiefer als 18,5 m (z. B. 22 × 22 m) blieben ohne Wohnungen; Punktgrundrisse hängen vom
 * Seitenverhältnis ab. „Rechteckfelder ausbauen“: bis 22 m Tiefe das Punkthaus aus der Linie mit vier Rechteckfeldern um den Kern
 * (Grenzen gemessen, typologies.isDeepPointBlock), Ende zu Ende bis zum regelkonformen Grundriss jeder Wohnung; jenseits der Grenze bis
 * 1:1,8 der Mittelkern (Fächerteilung), darüber ein Baukörper mit Hinweis.
 */
import { describe, expect, it } from 'vitest';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '@plotra/engine';
import { blockToGenInputs, blocksOfBuilding, generate, newCaches, resetDeriveMemo } from '@/host';

const rect = (L: number, D: number) => [{ x: 0, y: 0 }, { x: L, y: 0 }, { x: L, y: D }, { x: 0, y: D }];
function drawn(L: number, D: number) {
  const b = { id: `r${L}x${D}`, type: 'building', footprint: { type: 'polygon', polygon: rect(L, D) }, detailing: { type: 'basic', floors: Array.from({ length: 5 }, (_, i) => ({ height: i === 0 ? 4 : 3, functionId: 'apartments' })), niaToGfaRatio: 0.8 }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
  // wie die App nach dem Zeichnen (store.divideDrawn)
  return regenerateBuilding({ building: b, options: { changedParameter: 'reference_line', editedFootprint: b.footprint } } as never) as any;
}
function planLine(b: any): { fails: string[]; units: string[] } {
  const fails: string[] = [];
  const units: string[] = [];
  const bl = blocksOfBuilding(b);
  bl.forEach((geom: any, i: number) => {
    const g = blockToGenInputs(geom, { state: 'SN', effort: 'normal' } as never);
    if (!g.ok) return void fails.push(`Abschnitt ${i + 1}: ${g.reason_de}`);
    for (const part of g.parts) {
      resetDeriveMemo();
      const r = generate({ ...part.input, pipeline: 'v2' }, { caches: newCaches() });
      const v = r.variants.find((x) => x.report.hard.length === 0);
      if (!v) fails.push(`Abschnitt ${i + 1}: keine regelkonforme Variante (${r.variants.length} Varianten, ${r.variants[0]?.report.hard.map((h: any) => h.ruleId).join(',') ?? '–'})`);
      else units.push(...v.floor.units.map((u) => u.unitType));
    }
  });
  return { fails, units };
}

describe('tiefe gezeichnete Umrisse → Punkthaus nach Seitenverhältnis', () => {
  // [Länge, Tiefe]: Grenzfälle der Messung (typologies.isDeepPointBlock) – je Tiefe die längste Form mit vier planbaren Rechteckfeldern
  const rectFields: [number, number][] = [[19, 19], [27, 19], [20, 20], [27.5, 20.5], [21, 21], [23, 21], [22.5, 21.5], [22, 22]];
  for (const [L, D] of rectFields)
    it(`${L} × ${D} m (1:${(L / D).toFixed(2)}): vier Rechteckfelder um den Kern, jedes mit regelkonformem Grundriss`, () => {
      const r = drawn(L, D);
      expect(r.success).toBe(true);
      const b = r.plotraObjects[0];
      expect(b.detailing.type).toBe('detailed');
      expect(b.detailing.blocks).toHaveLength(1);
      expect(b.detailing.blocks[0].teilung.cores).toHaveLength(1);
      expect(b.detailing.blocks[0].teilung.fields).toHaveLength(4);
      const { fails, units } = planLine(b);
      expect(fails).toEqual([]);
      expect(units).toHaveLength(4);
    }, 300_000);

  it('knapp jenseits der Grenze (28 × 20, 24 × 21, 23 × 22, 23 × 23, 24 × 24, 30,4 × 19 m) und bis 1:1,8: Mittelkern-Teilung als Rückfall', () => {
    for (const [L, D] of [[28, 20], [24, 21], [23, 22], [23, 23], [24, 24], [30.4, 19]] as const) {
      const r = drawn(L, D);
      expect(r.success, `${L} × ${D}`).toBe(true);
      expect(r.plotraObjects[0].detailing.fan, `${L} × ${D}`).toBeTruthy();
    }
  });

  it('über 1:1,8 zu langgestreckt für ein Punkthaus: Baukörper mit Hinweis statt Abschnitten ohne Wohnungen', () => {
    for (const [L, D] of [[40, 20], [38, 21], [50, 24]] as const) {
      const r = drawn(L, D);
      expect(r.success, `${L} × ${D}`).toBe(false);
      expect(r.plotraObjects[0].detailing.type).toBe('basic');
      expect(r.messages[0].message).toContain('too elongated for a point house');
    }
  });

  it('bis 18,5 m Tiefe unverändert Liniengebäude (Riegel bzw. Punkthaus aus der Linie)', () => {
    for (const [L, D] of [[18, 18], [40, 13], [32, 18.5]] as const) {
      const r = drawn(L, D);
      expect(r.success, `${L} × ${D}`).toBe(true);
      expect(r.plotraObjects[0].detailing.type).toBe('detailed');
    }
  });
});
