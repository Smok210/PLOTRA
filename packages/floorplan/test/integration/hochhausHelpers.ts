/** Dok. 78 G3: Hilfen der Hochhaus-Tests (Engine → Generator, Sichtprüfung als SVG). */
import { expect } from 'vitest';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '@plotra/engine';
import { blockToGenInputs, generate, newCaches } from '@/host';
import { buildDrawModel, toSvgString } from '@/export';

/** RENDER=1 schreibt den Plan je Abschnitt nach out/hochhaus/ (Sichtprüfung) */
export function renderHH(name: string, v: any): void {
  if (process.env.RENDER !== '1') return;
  const dir = fileURLToPath(new URL('../../out/hochhaus/', import.meta.url));
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${dir}${name}.svg`, toSvgString(buildDrawModel(v, { frame: 'plan', includeFurniture: true, includeGraphs: false, includeAxisGrid: false, labels: true } as any), { pxPerM: 40 }));
}

export const hhBuilding = (len: number, depth: number, floors: number, mittelgang = true, laubengang = false, wegC = false) => {
  const b: any = {
    id: 'hh', type: 'building',
    footprint: { type: 'polyline', points: [{ x: 0, y: 0 }, { x: len, y: 0 }], width: depth, alignment: 'center', ...(laubengang ? { laubengang: [true] } : mittelgang ? { mittelgang: [true] } : {}) },
    detailing: { type: 'basic', floors: Array.from({ length: floors }, () => ({ height: 3, functionId: 'apartments' })), niaToGfaRatio: 0.8 },
    transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 },
    targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: {},
  };
  // Weg C (Dok. 81 Phase G): das Land kennt zwei notwendige Treppenräume bis 30 m (die App setzt das aus dem Land des Projekts)
  const r: any = regenerateBuilding({ building: b, blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'unit_mix' }, ...(wegC ? { userProjectDefaults: { blockPlanConfig: { hochhausWegC: true } } } : {}) } as any);
  expect(r.success).toBe(true);
  return r.plotraObjects[0].detailing.blocks as any[];
};

export function planHH(len: number, depth: number, floors: number, state = 'SN', laubengang = false, wegC = false) {
  const blocks = hhBuilding(len, depth, floors, true, laubengang, wegC);
  const out: { k: number; v: any; r: any; tried: string[] }[] = [];
  for (const [k, bl] of blocks.entries()) {
    let hit: any = null;
    let last: any = null;
    const tried: string[] = [];
    let i = 0;
    for (let t = bl.teilung; t && i < 4 && !hit; t = t.alt, i++) {
      const g: any = blockToGenInputs({ centerline: bl.centerline, width: depth, numberOfFloors: floors, firstFloorHeight: 3, floorHeight: 3, teilung: t, partyEnds: { start: k > 0, end: k < blocks.length - 1 } } as never, { state: state as any, effort: 'normal' });
      const r: any = generate(g.parts[0].input, { caches: newCaches() });
      last = r;
      tried.push(`${t.access}: ${t.fields.map((f: any) => f.unitType).join(',')}: ${r.variants.length} Varianten; ${(r.rejections ?? []).slice(0, 12).map((x: any) => (x.ruleId ?? '') + ' ' + (x.reason_de ?? x.message_de)).join(' / ')}`);
      hit = r.variants.find((x: any) => x.report.hard.length === 0) ?? null;
    }
    out.push({ k, v: hit, r: last, tried });
  }
  return out;
}

