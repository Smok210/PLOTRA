/**
 * Prüfstand Freiformen (Nutzer 11.12.2026): Engine-Teilung (regenerateBuilding, Umriss als Polygon) → je Gebäude des Verbunds die Blöcke
 * des Servers (blocksOfBuilding) → Grundriss je Block wie die Rückfallkette des Servers. Ergebnis als Tabelle
 * (FREIFORM_REPORT=1), FREIFORM=<Teil des Namens> wählt Formen aus, FREIFORM_SET=weit den weiten Satz (Größenreihen); ohne FREIFORM_PLANS=1 nur die Teilung. Läuft nur mit FREIFORM oder
 * FREIFORM_PLANS (sonst übersprungen, mit Grundrissen dauert er Minuten).
 */
import { describe, expect, it } from 'vitest';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '@plotra/engine';
import { blockToGenInputs, blocksOfBuilding, generate, IDENTITY_FRAME, newCaches, placeDTO, resultToDTO, type BlockGeometry, type FloorPlanDTO } from '@/host';
import { planServerChain } from '../integration/serverChain';
import { FREIFORMEN, FREIFORMEN_WEIT } from './corpus';
import { defectSummary, dumpPlan, planDefects } from './sauberkeit';

/** FREIFORM_CLEAN=1: Sauberkeit je geplantem Block (Zeilen „FC“), FREIFORM_CLEAN=2 mit Fundstellen */
const clean = process.env.FREIFORM_CLEAN;

const sel = process.env.FREIFORM;
const withPlans = process.env.FREIFORM_PLANS === '1';
const shapes = (process.env.FREIFORM_SET === 'weit' ? FREIFORMEN_WEIT : FREIFORMEN).filter(([n]) => !sel || (process.env.FREIFORM_EXACT ? n === sel : sel.split(',').some((s) => n.includes(s))));

function building(poly: { x: number; y: number }[]) {
  return { id: 'ff', type: 'building', footprint: { type: 'polygon', polygon: poly }, detailing: { type: 'basic', floors: Array.from({ length: 5 }, (_, i) => ({ height: i === 0 ? 3.5 : 3, functionId: 'apartments' })), niaToGfaRatio: 0.8 }, transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
}

/** Rechenzeit des Prozesses (ms, user + system) – unabhängig von der Last anderer Prozesse, anders als die Wanduhr */
const cpuMs = (): number => { const c = process.cpuUsage(); return (c.user + c.system) / 1000; };

/** Punkthaus-Arm: Ersatzkette fanArm → fanArm.alt … wie der Server (FAN_MAX_ALT) */
function planFanArm(g: BlockGeometry): { ok: boolean; why: string; trace: string; variant?: unknown } {
  let spec = (g as { fanArm?: { alt?: unknown; unitType?: string; plateMode?: string; storage?: boolean } }).fanArm;
  const why: string[] = [];
  const trace: string[] = [];
  for (let n = 0; spec && n < 20; n++) {
    const a = blockToGenInputs({ ...g, fanArm: spec } as BlockGeometry, { state: 'SN', effort: 'normal' });
    const tag = `${spec.unitType ?? '?'}/${spec.plateMode ?? 'L'}${(spec as { plateAreaF?: number }).plateAreaF ?? ''}${spec.storage ? '+HWR' : ''}`;
    const t0 = cpuMs();
    let ok = false;
    let plans: FloorPlanDTO[] = [];
    if (a.ok) {
      plans = a.parts.map((p) => placeDTO<FloorPlanDTO>(resultToDTO(generate({ ...p.input, pipeline: 'v2' as const }, { caches: newCaches() } as never), IDENTITY_FRAME, { buildingId: 'b', blockIndex: 0, attribution: null, maxVariants: 3 }), p.frame, p.skew));
      ok = plans.every((p) => p.variants.some((v) => v.conform !== false));
      if (!ok) why.push(`${tag}:${plans.map((p) => String((p as { notice_de?: string }).notice_de ?? `${p.variants.length} Var. nicht konform`).slice(0, 260)).join('/')}`);
    } else why.push(`${tag}:${(a as { reason_de?: string }).reason_de ?? 'nicht ok'}`);
    trace.push(`${tag}${ok ? '✓' : '✗'}${((cpuMs() - t0) / 1000).toFixed(1)}`);
    if (ok) return { ok: true, why: '', trace: trace.join(' '), variant: plans[0]!.variants.find((v) => v.conform !== false) };
    spec = (spec as { alt?: unknown }).alt as typeof spec;
  }
  return { ok: false, why: why.join(' | '), trace: trace.join(' ') };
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
            let trace = '';
            let variant: unknown;
            const tb = cpuMs();
            if ((g as { fanArm?: unknown }).fanArm) {
              const fa = planFanArm(g);
              ok = fa.ok;
              trace = fa.trace;
              variant = fa.variant;
              if (process.env.FREIFORM_LONG) why = fa.why;
            } else {
              const sc = planServerChain(g, i);
              ok = !!sc.plan;
              variant = sc.plan?.variants[0];
              trace = `${(g as { typologyId?: string }).typologyId ?? ''} → ${sc.stage} | ${sc.runs.map((x) => `${x.stage}${x.delivered ? `✓${x.share.toFixed(2)}` : `✗(${x.notice.slice(0, 60)})`}`).join(' ')}`;
              why = sc.runs.map((x) => `${x.stage}:${x.notice.slice(0, process.env.FREIFORM_LONG ? 600 : 70)}`).join(' | ');
            }
            if (process.env.FREIFORM_TIME) console.log(`FT | ${name.padEnd(28)} | ${kinds[bs.indexOf(b)]} ${i} | ${ok ? 'ok' : '--'} | ${((cpuMs() - tb) / 1000).toFixed(1)} s | st=${(variant as { skewStage?: number } | undefined)?.skewStage} | ${trace}`);
            if (ok && clean && variant) {
              const hits = planDefects(variant as never, b.footprint?.type === 'polygon' ? b.footprint.polygon : undefined, (g as { fanArm?: { polygon?: { x: number; y: number }[] } }).fanArm?.polygon);
              dumpPlan(`${name}_${kinds[bs.indexOf(b)]}_${i}`, variant as never, hits, (g as { fanArm?: { polygon?: unknown } }).fanArm?.polygon);
              console.log(`FC | ${name.padEnd(28)} | ${kinds[bs.indexOf(b)]} ${i} ${(g as { typologyId?: string }).typologyId ?? 'Arm'} | ${defectSummary(hits)}${clean === '2' ? ' | ' + hits.map((h) => `${h.kind}@${h.at.x.toFixed(1)},${h.at.y.toFixed(1)} ${h.note}`).join('; ') : ''}`);
            }
            if (ok) planned++;
            else fails.push(`${kinds[bs.indexOf(b)]} Block ${i}${why ? ` [${(g as { typologyId?: string }).typologyId ?? ''} ${why}]` : ''}`);
          });
        }
      const row = { name, divided, parts: kinds.join(' + '), blocks, planned, note: divided ? fails.join('; ') : (r.messages?.[0]?.message ?? '') };
      rows.push(row);
      console.log(`FF | ${name.padEnd(28)} | ${divided ? 'Teilung' : 'MASSE  '} | ${row.parts.padEnd(40)} | ${withPlans ? `${planned}/${blocks}` : '-'} | ${row.note.slice(0, process.env.FREIFORM_LONG ? 4000 : 600)}`);
      expect(row).toBeTruthy();
    }, 1_800_000);
  }
});
