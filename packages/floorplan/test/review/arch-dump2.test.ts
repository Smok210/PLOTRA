/**
 * Reviewer dump (round 2, architectural quality). Runs only with REVIEW_DUMP=1.
 * Writes out/review2/<case>-<i>.svg and out/review/<case>.json (compact room/door/window summary per unit).
 */
import { describe, expect, it } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { WorkerInitData } from '@/model';
import { buildDrawModel, toSvgString } from '@/export';
import { makeRulesJson, makeStateProfiles } from '../fixtures/builders';
import { goldenMatrix, hashKey } from '../golden/fixtures';

const RUN = process.env.REVIEW_DUMP === '1';
const OUT = fileURLToPath(new URL('../../out/review2/', import.meta.url));
const INIT: WorkerInitData = { rules: makeRulesJson(), stateProfiles: makeStateProfiles() };

describe.skipIf(!RUN)('review dump', () => {
  for (const c of goldenMatrix()) {
    it(hashKey(c), async () => {
      const { generateSync } = await import('@/gen/pipeline');
      const r = generateSync(c.input, INIT);
      mkdirSync(OUT, { recursive: true });
      const name = `${c.id}-${c.state}`;
      const summary = r.variants.map((v, i) => {
        const dm = buildDrawModel(v, { frame: 'plan', includeFurniture: true, includeGraphs: false, includeAxisGrid: false, labels: true });
        writeFileSync(`${OUT}${name}-${i + 1}.svg`, toSvgString(dm, { theme: 'light', pxPerM: 40 }));
        const fl = v.floor;
        return {
          variant: v.id,
          rank: i + 1,
          funding: c.input.funding ?? null,
          mix: v.metrics.mixCounts,
          score: { S: v.score.S, G: v.score.G, terms: v.score.terms, perUnit: v.score.perUnit },
          findings: [...v.report.hard, ...v.report.warnings, ...v.report.info, ...v.report.notCheckable].map((f) => ({ rule: f.ruleId, sev: f.severity, st: f.status, msg: f.message_de, el: f.elementIds, m: f.measured, r: f.required })),
          cores: fl.cores.map((k) => ({ id: k.id, stair: k.stairRect, landing: k.landing, shafts: k.shafts })),
          circulation: fl.circulation,
          shafts: fl.shafts,
          outline: fl.outline,
          units: fl.units.map((u) => ({
            id: u.id,
            slot: u.slotId,
            type: u.unitType,
            synth: u.synthesizer,
            pattern: u.patternId,
            polygon: u.polygon.outer,
            shaftIds: u.shaftIds,
            rooms: u.rooms.map((rm) => ({
              id: rm.id, tag: rm.tag, type: rm.type, rects: rm.axisRects, net: rm.areaNet, wofl: rm.areaWoFlV,
              minW: rm.minWidth, fac: rm.facadeLength, merged: rm.mergedTags,
            })),
            doors: u.doors.map((d) => ({ id: d.id, between: d.between, c: d.center, w: d.clearWidth, kind: d.kind, wall: d.wallId, swingInto: d.swingInto })),
            openings: u.openings.map((o) => ({ id: o.id, between: o.between, seg: o.seg, w: o.width })),
            windows: u.windows.map((w) => ({ id: w.id, room: w.roomId, c: w.center, w: w.roughWidth, h: w.roughHeight, sill: w.sill, fd: w.isFrenchDoor, rescue: w.isRescue, wall: w.wallId })),
            walls: u.walls.map((w) => ({ id: w.id, a: w.a, b: w.b, t: w.thickness, kind: w.kind, sides: w.sides })),
            probes: u.probes.map((p) => ({ room: p.roomId, kind: p.kind, pass: p.pass, n: p.count, pl: p.placements })),
            freisitz: u.freisitz.map((f) => ({ rect: f.rect, room: f.attachedRoomId, a: f.areaWoFlV })),
          })),
          floorWalls: fl.walls.map((w) => ({ id: w.id, a: w.a, b: w.b, t: w.thickness, kind: w.kind, sides: w.sides, openings: w.openingIds })),
        };
      });
      writeFileSync(`${OUT}${name}.json`, JSON.stringify(summary, null, 1));
      expect(true).toBe(true);
    }, 300_000);
  }
});
