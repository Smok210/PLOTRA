/**
 * Prüfstand Freiformen (Nutzer 11.12.2026): Engine-Teilung (regenerateBuilding, Umriss als Polygon) → je Gebäude des Verbunds die Blöcke
 * des Servers (blocksOfBuilding) → Grundriss je Block wie die Rückfallkette des Servers. Ergebnis als Tabelle
 * (FREIFORM_REPORT=1), FREIFORM=<Teil des Namens> wählt Formen aus, FREIFORM_SET=weit den weiten Satz (Größenreihen); ohne FREIFORM_PLANS=1 nur die Teilung. Läuft nur mit FREIFORM oder
 * FREIFORM_PLANS (sonst übersprungen, mit Grundrissen dauert er Minuten).
 */
import { describe, expect, it } from 'vitest';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '@plotra/engine';
import { blockToGenInputs, blocksOfBuilding, generate, IDENTITY_FRAME, newCaches, placeDTO, resultToDTO, type BlockGeometry } from '@/host';
import { planServerChain } from '../integration/serverChain';
import { FREIFORMEN, FREIFORMEN_WEIT } from './corpus';

const sel = process.env.FREIFORM;
const withPlans = process.env.FREIFORM_PLANS === '1';
const shapes = (process.env.FREIFORM_SET === 'weit' ? FREIFORMEN_WEIT : FREIFORMEN).filter(([n]) => !sel || sel.split(',').some((s) => n.includes(s)));

function building(poly: { x: number; y: number }[]) {
  return { id: 'ff', type: 'building', footprint: { type: 'polygon', polygon: poly }, detailing: { type: 'basic', floors: Array.from({ length: 5 }, (_, i) => ({ height: i === 0 ? 3.5 : 3, functionId: 'apartments' })), niaToGfaRatio: 0.8 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
}

/** Punkthaus-Arm: Ersatzkette fanArm → fanArm.alt … wie der Server (FAN_MAX_ALT) */
function planFanArm(g: BlockGeometry): boolean {
  let spec = (g as { fanArm?: { alt?: unknown } }).fanArm;
  for (let n = 0; spec && n < 12; n++) {
    const a = blockToGenInputs({ ...g, fanArm: spec } as BlockGeometry, { state: 'SN', effort: 'normal' });
    if (a.ok) {
      const plans = a.parts.map((p) => placeDTO(resultToDTO(generate({ ...p.input, pipeline: 'v2' as const }, { caches: newCaches() } as never), IDENTITY_FRAME, { buildingId: 'b', blockIndex: 0, attribution: null, maxVariants: 3 }), p.frame, p.skew));
      if (plans.every((p) => p.variants.some((v) => v.conform !== false))) return true;
    }
    spec = (spec as { alt?: unknown }).alt as typeof spec;
  }
  return false;
}

export interface Row { name: string; divided: boolean; parts: string; blocks: number; planned: number; note: string }
export const rows: Row[] = [];

describe.skipIf(!sel && !withPlans && !process.env.FREIFORM_SET)('Prüfstand Freiformen', () => {
  for (const [name, poly] of shapes) {
    it(name, () => {
      const r = regenerateBuilding({ building: building(poly), blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: { type: 'polygon', polygon: poly } } } as never) as { success: boolean; messages?: { message: string }[]; plotraObjects: any[] };
      const bs = r.plotraObjects.filter((o) => o.type === 'building');
      const kinds = bs.map((b) => (b.detailing.type === 'detailed' ? `Linie(${b.detailing.blocks.length})` : b.detailing.fan ? `Fächer-${b.detailing.fan.layout ?? '?'}(${b.detailing.fan.units.length})` : b.properties?.hub ? 'Knoten' : 'Masse'));
      const divided = r.success && bs.every((b) => b.detailing.type === 'detailed' || !!b.detailing.fan || !!b.properties?.hub);
      let blocks = 0;
      let planned = 0;
      const fails: string[] = [];
      if (withPlans && divided)
        for (const b of bs.filter((x) => !x.properties?.hub)) {
          const geoms = blocksOfBuilding(b);
          if (!geoms.length) fails.push(`${kinds[bs.indexOf(b)]}: keine Planblöcke`);
          geoms.forEach((g, i) => {
            blocks++;
            let why = '';
            let ok: boolean;
            if ((g as { fanArm?: unknown }).fanArm) ok = planFanArm(g);
            else {
              const sc = planServerChain(g, i);
              ok = !!sc.plan;
              why = sc.runs.map((x) => `${x.stage}:${x.notice.slice(0, process.env.FREIFORM_LONG ? 600 : 70)}`).join(' | ');
            }
            if (ok) planned++;
            else fails.push(`${kinds[bs.indexOf(b)]} Block ${i}${why ? ` [${g.typologyId ?? ''} ${why}]` : ''}`);
          });
        }
      const row = { name, divided, parts: kinds.join(' + '), blocks, planned, note: divided ? fails.join('; ') : (r.messages?.[0]?.message ?? '') };
      rows.push(row);
      console.log(`FF | ${name.padEnd(28)} | ${divided ? 'Teilung' : 'MASSE  '} | ${row.parts.padEnd(40)} | ${withPlans ? `${planned}/${blocks}` : '-'} | ${row.note.slice(0, 600)}`);
      expect(row).toBeTruthy();
    }, 1_800_000);
  }
});
