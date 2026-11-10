/**
 * RFC 018 §1 – Brandwand an der Innenecke (§ 30 Abs. 6 SächsBO / Art. 28 Abs. 6 BayBO): G4 (L 30 × 32,5 m) Rang 1 je Land
 * mit der zulässigen Brandwandlage (rot, core/fireWall). Läuft nur mit BKG_ERSCHL=1, schreibt nach
 * app/out/erschliessung-G1/brandwand/.
 */
import { describe, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { WorkerInitData } from '@/model';
import { fireWallCuts, mm, plateAxisLength } from '@/core';
import { buildDrawModel, toSvgString } from '@/export';
import { makeGenInput, makeRulesJson, makeStateProfiles } from '../fixtures/builders';

const RUN = process.env.BKG_ERSCHL === '1';
const OUT = fileURLToPath(new URL('../../out/erschliessung-G1/brandwand/', import.meta.url));
const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

describe.skipIf(!RUN)('Brandwand an der Innenecke (RFC 018 §1)', () => {
  for (const st of ['SN', 'BY'] as const) {
    it(`G4 ${st}`, async () => {
      const { generateSync, prepare } = await import('@/gen/pipeline');
      const input = makeGenInput('G4-L-30x32.5', st);
      const r = generateSync(input, INIT);
      const plate = prepare(input, INIT, 0).plate;
      mkdirSync(OUT, { recursive: true });
      const v = r.variants[0];
      const summary = {
        state: st, variants: r.variants.length, axisLengthM: plateAxisLength(plate) / 1000,
        top: r.variants.slice(0, 5).map((x) => ({ S: +x.score.S.toFixed(3), bw: [...x.report.hard, ...x.report.warnings, ...(x.report.passed ?? [])].find((f) => f.ruleId === 'LBO-BRANDWAND-ECKE')?.message_de ?? null, units: x.floor.units.map((u) => `${u.unitType} ${u.metrics.woflv.toFixed(0)}`).join(' | ') })),
      };
      writeFileSync(`${OUT}G4-${st}.json`, JSON.stringify(summary, null, 1));
      if (!v) return;
      const dm = buildDrawModel(v, { frame: 'plan', includeFurniture: false, includeGraphs: false, includeAxisGrid: false, labels: true });
      let svg = toSvgString(dm, { theme: 'light', pxPerM: 40 });
      const cut = fireWallCuts(plate, v.floor.units.map((u) => u.rooms.flatMap((rm) => rm.axisRects)), v.floor.cores.map((c) => [c.stairRect, c.landing, ...(c.liftRect ? [c.liftRect] : [])]), v.floor.circulation.map((c) => c.rect), v.floor.units.flatMap((u) => u.doors.map((d) => d.center)), mm(40))[0];
      const arm = cut ? plate.arms.find((a) => a.id === cut.armId) : undefined;
      if (cut && arm) {
        const b = dm.bbox;
        const m = 1000;
        const [x0, y0, x1, y1] = cut.axis === 'x' ? [cut.pos, arm.rect.y0, cut.pos, arm.rect.y1] : [arm.rect.x0, cut.pos, arm.rect.x1, cut.pos];
        svg = svg.replace('</svg>', `<line x1="${x0 - b.x0 + m}" y1="${b.y1 - y0 + m}" x2="${x1 - b.x0 + m}" y2="${b.y1 - y1 + m}" stroke="#d1242f" stroke-width="260"/><text x="${(x0 + x1) / 2 - b.x0 + m + 400}" y="${b.y1 - (y0 + y1) / 2 + m - 300}" font-size="650" fill="#d1242f" font-weight="bold" font-family="Helvetica, Arial, sans-serif">Brandwand · ${(cut.d / 1000).toFixed(2).replace('.', ',')} m von der Innenecke</text></svg>`);
      }
      writeFileSync(`${OUT}G4-${st}.svg`, svg);
    }, 600_000);
  }
});
