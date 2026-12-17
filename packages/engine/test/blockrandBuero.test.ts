// Blockrand-Büro nach der Referenz (Dok. 121, Nutzer 14.12.2026): Ring um einen Hof, Zweibund mit Ringflur, Treppenkerne an den
// Innenecken der einen Hälfte, Sanitärkerne an denen der anderen, ein Mittelkern im Gegenflügel; Ausbau Zellen oder Open Space.
import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';
import { officeBlockLayouts, officeWings, type OfficeFitOut } from '../src/officeRooms.js';

const P = (a: number[][]) => a.map(([x, y]) => ({ x: x!, y: y! }));
const HOF = P([[0, 0], [50, 0], [50, 50], [0, 50], [0, 0], [14, 14], [14, 36], [36, 36], [36, 14], [14, 14]]);

function plan(fit?: OfficeFitOut) {
  const b0 = { id: 'o', type: 'building', footprint: { type: 'polygon', polygon: HOF }, detailing: { type: 'basic', floors: Array.from({ length: 4 }, (_, i) => ({ height: i === 0 ? 4.5 : 3.75, functionId: 'office' })), niaToGfaRatio: 0.75 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
  const r = regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: HOF } } } as never) as { plotraObjects: { type: string; detailing: { meshDatas: unknown[] } }[] };
  const b = r.plotraObjects.find((o) => o.type === 'building')!;
  const md = b.detailing.meshDatas as { properties: { type: string; unitTypeName?: string; floorIndex?: number; escapeRoute?: number } }[];
  return { md, lays: [...officeBlockLayouts(md as never, 1, fit).values()] };
}

describe('Blockrand-Büro (Referenz Dok. 121)', () => {
  const { md, lays } = plan();
  const fits = lays.flatMap((l) => l.coreFits ?? []);
  it('Treppen- und Sanitärkerne an den Innenecken, alle belegt', () => {
    expect(fits.filter((f) => f.pattern === 'sanitaer').length).toBe(2);
    const stairs = fits.filter((f) => f.items.some((i) => i.kind === 'treppe'));
    expect(stairs.length).toBe(3);
    expect(fits.filter((f) => f.pattern === 'eck').length).toBe(2);
    for (const f of fits) expect(f.doorSpans.length).toBeGreaterThan(0);
  });
  it('Rettungsweg ≤ 35 m in jedem Büro', () => {
    const routes = md.filter((m) => m.properties.floorIndex === 1 && m.properties.escapeRoute !== undefined).map((m) => m.properties.escapeRoute!);
    expect(routes.length).toBeGreaterThan(0);
    expect(Math.max(...routes)).toBeLessThanOrEqual(35);
  });
  it('Open Space auf derselben Struktur', () => {
    // Vorgabe Open Space für alle Büros (Nutzer 17.12.2026); Zellen nur auf Wunsch des Ausbaus
    const open = plan({ '*': 'open' }).lays;
    const cells = plan({ '*': 'cells' }).lays;
    const kinds = (ls: typeof lays) => new Set(ls.flatMap((l) => l.rooms.map((r) => r.kind)));
    expect(kinds(cells).has('open')).toBe(false);
    expect(kinds(open).has('open')).toBe(true);
    expect(kinds(open).has('single')).toBe(false);
    expect(open.flatMap((l) => l.coreFits ?? []).length).toBe(fits.length);
    expect(cells.flatMap((l) => l.coreFits ?? []).length).toBe(fits.length);
  });
  it('Ausbau je Flügel: vier Flügel, nur der Nordflügel als Open Space', () => {
    expect(officeWings(md as never).map((w) => w.wing)).toEqual(['N', 'E', 'S', 'W']);
    const north = plan({ '*': 'cells', 'w:N': 'open' }).lays;
    const open = north.flatMap((l) => l.rooms.filter((r) => r.kind === 'open'));
    expect(open.length).toBeGreaterThan(0);
    // alle Open-Space-Räume liegen in der Nordhälfte des Hofs (y > 25), Zellen gibt es weiter in den anderen Flügeln
    for (const r of open) expect(r.ring.reduce((a, p) => a + p.y, 0) / r.ring.length).toBeGreaterThan(25);
    expect(north.some((l) => l.rooms.some((r) => r.kind === 'double'))).toBe(true);
  });
});
