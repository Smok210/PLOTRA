/**
 * Dok. 52 E5 (Grundriss-Editor → Teilung): Der Nutzer verschiebt eine Wohnungstrennwand, die Engine übernimmt die neue Feldgrenze in
 * die Teilung (moveTeilungBoundaries). Echter Generatorlauf (v2, wie der Server) an einem Riegel-Abschnitt: die beiden Wohnungen an
 * der Grenze folgen der Vorgabe – die eine wird um den Versatz breiter, die andere schmaler; alle anderen bleiben. Die Trennwand endet
 * am Kern: nur das Stück der Feldgrenze längs der Wand wandert (L-Feld), und die Kante rastet nicht auf die Kernlinie zurück
 * (AnchoredField.user, segmentDP partitionFromFields).
 */
import { describe, expect, it } from 'vitest';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { generateOnParcel, moveTeilungBoundaries } from '@plotra/engine';
import { blockToGenInputs, blocksOfBuilding, generate, newCaches, resetDeriveMemo } from '@/host';

type Pt = { x: number; y: number };
const R = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

const zone = {
  id: 'zone-e5', type: 'zone',
  footprint: { type: 'polygon', polygon: R(-24, -10, 24, 10) },
  transformation: { position: { x: 0, y: 0 }, rotation: 0 },
  properties: { isLocked: true, isVisible: true, type: 'generative-zone', name: 'Z' },
};

/** gemeinsame Kante x = const zweier Felder (Riegel längs x), je Kachel – so lang wie die Trennwand zwischen ihnen */
function sharedX(t: { fields: { id: string; rects: Pt[][] }[] }): { a: Pt; b: Pt } | null {
  const xs = (r: Pt[]) => r.map((p) => p.x);
  const ys = (r: Pt[]) => r.map((p) => p.y);
  for (const fa of t.fields) for (const fb of t.fields) {
    if (fa === fb) continue;
    for (const ta of fa.rects) for (const tb of fb.rects) {
      if (Math.abs(Math.max(...xs(ta)) - Math.min(...xs(tb))) > 1e-6) continue;
      const y0 = Math.max(Math.min(...ys(ta)), Math.min(...ys(tb)));
      const y1 = Math.min(Math.max(...ys(ta)), Math.max(...ys(tb)));
      if (y1 - y0 > 2) return { a: { x: Math.max(...xs(ta)), y: y0 }, b: { x: Math.max(...xs(ta)), y: y1 } };
    }
  }
  return null;
}

const ext = (poly: { outer: Pt[] }, k: 'x' | 'y') => Math.max(...poly.outer.map((p) => p[k])) - Math.min(...poly.outer.map((p) => p[k]));
const mid = (poly: { outer: Pt[] }): Pt => ({ x: poly.outer.reduce((s, p) => s + p.x, 0) / poly.outer.length, y: poly.outer.reduce((s, p) => s + p.y, 0) / poly.outer.length });
const inRect = (p: Pt, r: { outer: Pt[] }) => p.x >= Math.min(...r.outer.map((q) => q.x)) && p.x <= Math.max(...r.outer.map((q) => q.x)) && p.y >= Math.min(...r.outer.map((q) => q.y)) && p.y <= Math.max(...r.outer.map((q) => q.y));

describe('Teilung mit Vorgabe des Nutzers: echter Generatorlauf', () => {
  it('Riegel: verschobene Trennwand (0,5 m) – die Wohnungsbreiten folgen der Vorgabe', () => {
    const res = generateOnParcel({
      generativeZone: zone as never,
      inputs: { slabBuildings: true, lShapedBuildings: false, uShapedBuildings: false, oShapedBuildings: false, pointHouseBuildings: false, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 4 } as never,
      plotraObjects: [],
      seed: 1,
    });
    const b = res.plotraObjects.find((o: { type: string }) => o.type === 'building') as any;
    const bi = b.detailing.blocks.findIndex((bl: any) => bl.centerline.length === 2 && bl.teilung && sharedX(bl.teilung));
    expect(bi).toBeGreaterThanOrEqual(0);
    const t0 = b.detailing.blocks[bi].teilung;
    const edge = sharedX(t0)!;
    // Wand a→b nach +y, linke Normale −x: Versatz −0,5 m schiebt die Grenze um 0,5 m nach +x
    const mv = moveTeilungBoundaries(t0, [{ ...edge, offset: -0.5 }]);
    expect(mv.moved.length, JSON.stringify([edge, mv.rejected])).toBe(2);
    const edited = structuredClone(b);
    edited.detailing.blocks[bi].teilung = mv.teilung;

    const run = (bld: unknown) => {
      const g = blockToGenInputs(blocksOfBuilding(bld as never)[bi]!, { state: 'SN', effort: 'fast' });
      if (!g.ok) throw new Error(g.reason_de);
      expect(g.parts.length).toBe(1);
      const input = g.parts[0]!.input;
      resetDeriveMemo();
      const r = generate({ ...input, pipeline: 'v2' }, { caches: newCaches() });
      const v = r.variants[0];
      expect(v, r.rejections.map((x) => `${x.ruleId}: ${x.message_de}`).join(' ; ')).toBeDefined();
      return { input, v: v! };
    };
    const t = Date.now();
    const before = run(b);
    const after = run(edited);
    console.log(`zwei Läufe ${((Date.now() - t) / 1000).toFixed(1)} s`);
    // Achse der Verschiebung im Plan: die Koordinate, in der sich die Feld-Rechtecke unterscheiden
    const fb = before.input.anchoredDivision!.fields;
    const fa = after.input.anchoredDivision!.fields;
    const k: 'x' | 'y' = fb.some((f, i) => ext(f.rect, 'x') !== ext(fa[i]!.rect, 'x')) ? 'x' : 'y';
    const widths = (v: typeof before.v, fields: typeof fa) => fields.map((f) => {
      const u = v.floor.units.find((x) => inRect(mid(x.polygon), f.rect));
      return u ? ext(u.polygon, k) : NaN;
    });
    const wb = widths(before.v, fb);
    const wa = widths(after.v, fa);
    console.log('Wohnungsbreiten (mm) vorher', wb, 'nachher', wa);
    const diffs = wa.map((w, i) => Math.round(w - wb[i]!));
    // genau zwei Wohnungen ändern sich, um +500 und −500 mm; die übrigen bleiben
    expect(diffs.filter((d) => d !== 0).sort((x, y) => x - y)).toEqual([-500, 500]);
    // Typen der Felder bleiben
    expect(after.v.floor.units.map((u) => u.unitType).sort()).toEqual(before.v.floor.units.map((u) => u.unitType).sort());
  }, 120_000);
});
