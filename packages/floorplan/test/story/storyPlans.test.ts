// Landing-Story (Nutzer 07.11.2026: „richtige Grundrisse, wie es unser Generator auch tun würde“): rechnet die
// Regelgeschosse der fünf Häuser des Beispielblocks mit dem echten Generator und schreibt die Zeichnung (DrawModel,
// in Grundstückskoordinaten) nach src/ui/journey/storyPlans.json. Nur mit BKG_STORY=1 (≈ 2 min).
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { DrawPrimitive, GenInput, Polygon, Typology, Variant, WorkerInitData } from '@/model';
import { buildDrawModel } from '@/export/drawModel';
import { toPlanPoint } from '@/geom';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { STORY_HOUSES } from './storyModel';
import { defects } from './defects';

const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };
const box = (w: number, d: number): Polygon => ({ outer: [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: d }, { x: 0, y: d }] });
const EDGE = { S: 0, E: 1, N: 2, W: 3 } as const;
const MIX: Record<string, GenInput['mix']> = {
  dreisp: [{ unitType: '2Zi', share: 0.34 }, { unitType: '4Zi', share: 0.66 }],
  punkt: [{ unitType: '2Zi', share: 0.75 }, { unitType: '3Zi', share: 0.25 }],
  laubengang: [{ unitType: '2Zi', share: 0.6 }, { unitType: '4Zi', share: 0.4 }],
  mittelgang: [{ unitType: '2Zi', share: 0.5 }, { unitType: '3Zi', share: 0.5 }],
  vierspaenner: [{ unitType: '2Zi', share: 0.5 }, { unitType: '3Zi', share: 0.5 }],
  winkel: [{ unitType: '2Zi', share: 0.4 }, { unitType: '4Zi', share: 0.6 }],
};
const typologyOf = (v: Variant) => v.decisionPath.skeletonKey.split('|')[0] as Typology;
const r1 = (x: number) => Math.round(x);

describe.skipIf(!process.env.BKG_STORY)('Landing-Story: Grundrisse aus dem Generator', () => {
  it('schreibt storyPlans.json', async () => {
    const { generateSync } = await import('@/gen/pipeline');
    const out: unknown[] = [];
    for (const h of STORY_HOUSES) {
      const base = makeGenInput('G2-Z3-30x12.5', 'SN');
      const W = h.w * 1000, D = h.d * 1000;
      const input: GenInput = {
        ...base, outline: h.outline ? { outer: h.outline.map(([x, y]) => ({ x: x * 1000, y: y * 1000 })) } : box(W, D), mix: MIX[h.mix]!,
        building: { ...base.building, storeys: h.storeys, topFloorFFL: (h.storeys - 1) * 3000 },
      };
      const tags = [...(h.gallery ? [{ edgeIndex: EDGE[h.gallery], tags: ['gallery' as const] }] : []), ...(h.noisy ? [{ edgeIndex: EDGE[h.noisy], tags: ['noisy' as const] }] : [])];
      if (tags.length) input.facadeTags = tags; else delete input.facadeTags;
      const r = generateSync(input, INIT);
      // Nutzer 07.11.2026 („absolut idealisierter Zustand“): nur Varianten ohne harte Befunde mit der bevorzugten
      // Erschließung, davon die mit den wenigsten Mängeln gegen die Büroziele (test/story/defects.ts), dann nach S
      const clean = r.variants.filter((x) => !x.flags.exploration && x.report.hard.length === 0 && (h.prefer === 'any' || typologyOf(x) === h.prefer))
        .map((x) => ({ x, d: defects(x, W, D) })).sort((p, q) => p.d.length - q.d.length || q.x.score.S - p.x.score.S);
      const v = clean[0]?.x;
      expect(v, `${h.id}: keine saubere Variante (${r.variants.map((x) => `${x.decisionPath.skeletonKey} hart ${x.report.hard.map((f) => f.ruleId).join(',')}`).join(' / ')})`).toBeDefined();
      if (!v) continue;
      const dm = buildDrawModel(v, { frame: 'plan', includeFurniture: true, includeGraphs: false, includeAxisGrid: false, labels: true });
      // Generator: y nach Norden, Grundstück: y von der Straße (Norden) weg ⇒ Y_plot = y0 + D − y; Zeichnung: Planrahmen
      // mit y nach oben ⇒ y_draw = −Y_plot (PlanSvg spiegelt beim Zeichnen)
      const X = (x: number) => r1(h.x * 1000 + x), Yd = (y: number) => r1(-(h.y * 1000 + D - y));
      const prims = dm.primitives.map((p: DrawPrimitive) => {
        const q: Record<string, unknown> = { k: p.kind, s: p.style, p: p.pts.flatMap((a) => [X(a.x), Yd(a.y)]) };
        if (p.closed) q.c = 1;
        if (p.arc) q.a = [X(p.arc.center.x), Yd(p.arc.center.y), r1(p.arc.r), p.arc.startDeg, p.arc.endDeg];
        if (p.text) q.t = p.text;
        if (p.textHeight) q.h = p.textHeight;
        if (p.zone) q.z = p.zone;
        if (p.roomType) q.rt = p.roomType;
        if (p.unitId) q.u = p.unitId;
        return q;
      });
      const P = (a: { x: number; y: number }) => toPlanPoint(a, v.floor.frameRotationDeg, v.floor.frameOrigin);
      const plot = (a: { x: number; y: number }) => { const b = P(a); return [Math.round((h.x + b.x / 1000) * 100) / 100, Math.round((h.y + (D - b.y) / 1000) * 100) / 100]; };
      // Räume je Wohnung für den 3D-Schnitt (Meter, Grundstückskoordinaten)
      const units = v.floor.units.map((u) => ({
        id: u.id, type: u.unitType, woflv: Math.round((u.metrics?.woflv ?? 0) * 10) / 10,
        rooms: u.rooms.map((rm) => ({ z: rm.zone, t: rm.type, p: rm.polygonNet.outer.flatMap(plot) })),
      }));
      const cores = v.floor.cores.map((c) => {
        const pts = [c.stairRect, c.landing, ...(c.liftRect ? [c.liftRect] : [])].flatMap((q) => [P({ x: q.x0, y: q.y0 }), P({ x: q.x1, y: q.y1 })]);
        const x0 = Math.min(...pts.map((q) => q.x)), x1 = Math.max(...pts.map((q) => q.x)), y0 = Math.min(...pts.map((q) => q.y)), y1 = Math.max(...pts.map((q) => q.y));
        return { x: h.x + x0 / 1000, y: h.y + (D - y1) / 1000, w: (x1 - x0) / 1000, d: (y1 - y0) / 1000, lift: !!c.liftRect };
      });
      // Fenster und Freisitze für die Isometrie (Nutzer 07.11.2026: „Fenster sollen dem Grundriss mit Balkonen
      // entsprechen“): Seite des Hausrechtecks, Lage entlang der Fassade, Breite, Brüstung, Höhe (m, Grundstück)
      // Seite aus der Ausrichtung des Fensters (Azimut der Außenseite, 0 = Norden = Grundstück y klein)
      const allWindows = [...v.floor.units.flatMap((u) => u.windows), ...v.floor.cores.flatMap((c) => (c.window ? [c.window] : []))];
      const windows = allWindows.map((w) => {
        const [x, y] = plot(w.center) as [number, number];
        const sd = (['N', 'E', 'S', 'W'] as const)[((Math.round((((w.azimuth % 360) + 360) % 360) / 90) % 4) + 4) % 4]!;
        const ns = sd === 'N' || sd === 'S';
        return { s: sd, a: Math.round((ns ? x : y) * 100) / 100, p: Math.round((ns ? y : x) * 100) / 100, w: w.roughWidth / 1000, sill: w.sill / 1000, h: w.roughHeight / 1000, door: w.isFrenchDoor ? 1 : 0 };
      });
      const balconies = v.floor.units.flatMap((u) => u.freisitz).map((f) => {
        const [x0, y0] = plot({ x: f.rect.x0, y: f.rect.y0 }) as [number, number];
        const [x1, y1] = plot({ x: f.rect.x1, y: f.rect.y1 }) as [number, number];
        return { k: f.kind, x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), d: Math.abs(y1 - y0) };
      });
      const m = v.metrics;
      out.push({
        id: h.id, typology: typologyOf(v), skeleton: v.decisionPath.skeletonKey, hard: v.report.hard.length, defects: defects(v, W, D), rank: v.rank, S: Math.round(v.score.S * 1000) / 1000, variants: r.variants.length,
        bgf: Math.round(m.bgf), wf: Math.round(m.wfTotal), aVF: Math.round(m.aVF), eff: Math.round(m.eff * 1000) / 1000,
        escape: Math.round(Math.max(0, ...m.escape.map((e) => e.maxDistance)) / 100) / 10,
        units, cores, windows, balconies, prims,
      });
    }
    writeFileSync(resolve(__dirname, '../../src/ui/journey/storyPlans.json'), JSON.stringify(out));
  }, 900_000);
});
