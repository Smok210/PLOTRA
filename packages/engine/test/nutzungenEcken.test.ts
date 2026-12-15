// Parität Wohnen (Dok. 121): Büro, Hotel und Wohnheim an schiefen Ecken – Winkel von 60° bis 150° Innenwinkel, Vielecke
import { describe, expect, it } from 'vitest';
import { regenerateBuilding } from '../src/generate.js';
import { DEFAULT_UNIT_DISTRIBUTION } from '../src/index.js';
import { officeBlockLayouts } from '../src/officeRooms.js';
import { lodgingBlockLayouts } from '../src/lodgingRooms.js';

const D = 15;
const winkel = (deg: number) => {
  const a = (deg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a), k = D / Math.tan(a) + D / sa;
  return [[0, 0], [50, 0], [50, D], [k, D], [k + 40 * ca, D + 40 * sa], [40 * ca, 40 * sa]].map(([x, y]) => ({ x: x!, y: y! }));
};
const regen = (poly: { x: number; y: number }[], use: string) => {
  const b0 = {
    id: 'b', type: 'building', footprint: { type: 'polygon', polygon: poly },
    detailing: { type: 'basic', floors: Array.from({ length: 4 }, (_, i) => ({ height: i === 0 ? 4.5 : 3.5, functionId: use })), niaToGfaRatio: 0.75 },
    transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true }
  };
  const r = regenerateBuilding({ building: b0, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as unknown as { plotraObjects: { type: string; detailing: { type: string; meshDatas?: unknown[] } }[] };
  return r.plotraObjects.filter((o) => o.type === 'building');
};

describe('Nutzungen an schiefen Ecken (Parität Wohnen)', () => {
  for (const deg of [60, 66, 75, 84, 90, 96, 105, 120, 135, 150])
    for (const use of ['office', 'hotel', 'student'])
      it(`${use} Winkel ${deg}°`, () => {
        const bs = regen(winkel(deg), use);
        expect(bs.length).toBeGreaterThan(0);
        // Parität: so viele Teile mit Grundriss wie das Wohnen an derselben Form (spitze Winkel < 70° bleiben auch dort teils einfach)
        const wohnen = regen(winkel(deg), 'apartments').filter((b) => b.detailing.type !== 'detailed').length;
        expect(bs.filter((b) => b.detailing.type !== 'detailed').length, 'Teile ohne Grundriss höchstens wie Wohnen').toBeLessThanOrEqual(wohnen);
        let wp = 0, rooms = 0, sections = 0;
        const bad: string[] = [];
        for (const b of bs) {
          if (b.detailing.type !== 'detailed') continue;
          const md = b.detailing.meshDatas as never;
          if (use === 'office') {
            for (const [, L] of officeBlockLayouts(md, 1)) {
              sections++;
              wp += L.workplaces;
              for (const f of L.findings) if (f.kind === 'noAccess' || f.kind === 'unitNoCore') bad.push(f.kind);
            }
          } else {
            for (const [, L] of lodgingBlockLayouts(md, 1)) {
              sections++;
              const guests = L.rooms.filter((r: { kind: string }) => r.kind === 'guest' || r.kind === 'student');
              rooms += guests.length;
              for (const r of guests as { area: number }[]) if (r.area < 9) bad.push(`Zimmer ${r.area} m²`);
              for (const f of L.findings) if (f.kind === 'noAccess' || f.kind === 'unitNoCore') bad.push(f.kind);
            }
          }
        }
        console.log(`${use} ${deg}°: ${sections} Abschnitte, ${use === 'office' ? `${wp} AP` : `${rooms} Zimmer`}${bad.length ? ', ' + bad.join(' ') : ''}`);
        expect(sections).toBeGreaterThan(0);
        expect(use === 'office' ? wp : rooms).toBeGreaterThan(deg < 70 ? 4 : use === 'office' ? 20 : 8);
        expect(bad).toEqual([]);
      }, 120_000);
});

/** regelmäßiges Vieleck mit Umkreisdurchmesser d (Solitär) */
const vieleck = (n: number, d: number) => Array.from({ length: n }, (_, k) => ({ x: (d / 2) * Math.cos((2 * Math.PI * k) / n), y: (d / 2) * Math.sin((2 * Math.PI * k) / n) }));
describe('Nutzungen als Vieleck (Parität Wohnen: Fünfeck, Sechseck, Achteck)', () => {
  for (const [n, d] of [[5, 34], [6, 36], [8, 38]] as const)
    for (const use of ['office', 'hotel', 'student'])
      it(`${use} ${n}-Eck Ø ${d} m`, () => {
        const bs = regen(vieleck(n, d), use);
        expect(bs.length).toBeGreaterThan(0);
        const wohnen = regen(vieleck(n, d), 'apartments').filter((b) => b.detailing.type !== 'detailed').length;
        expect(bs.filter((b) => b.detailing.type !== 'detailed').length, 'Teile ohne Grundriss höchstens wie Wohnen').toBeLessThanOrEqual(wohnen);
        let n2 = 0;
        const bad: string[] = [];
        for (const b of bs) {
          if (b.detailing.type !== 'detailed') continue;
          const md = b.detailing.meshDatas as never;
          const lays = use === 'office' ? officeBlockLayouts(md, 1) : lodgingBlockLayouts(md, 1);
          for (const [, L] of lays) {
            n2 += use === 'office' ? L.workplaces : L.rooms.filter((r: { kind: string }) => r.kind === 'guest' || r.kind === 'student').length;
            for (const f of L.findings) if (f.kind === 'noAccess' || f.kind === 'unitNoCore') bad.push(f.kind);
          }
        }
        console.log(`${use} ${n}-Eck: ${n2} ${use === 'office' ? 'AP' : 'Zimmer'}${bad.length ? ', ' + bad.join(' ') : ''}`);
        expect(n2).toBeGreaterThan(n === 5 ? 4 : use === 'office' ? 15 : 6);
        expect(bad).toEqual([]);
      }, 120_000);
});
