/**
 * Prüfstand gezeichnete Linien (Nutzer 13.12.2026: „alle Gebäude, auch selbstgezeichnete, sollen saubere Grundrisse erhalten“):
 * Baukörper aus dem Linienwerkzeug (Polylinie mit Tiefe und Ausrichtung) → Engine (regenerateBuilding wie die App) → je Block die
 * Rückfallkette des Servers → Sauberkeit (sauberkeit.ts). Läuft nur mit GEZEICHNET=1 (dauert Minuten), GEZEICHNET=<Name> wählt aus,
 * FREIFORM_CLEAN=2 zeigt die Fundstellen.
 */
import { describe, expect, it } from 'vitest';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { regenerateBuilding } from '@plotra/engine';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { mitreWarp } from '@plotra/engine/mitre';
import { blocksOfBuilding, warpModel } from '@/host';
import { planServerChain } from '../integration/serverChain';
import { defectSummary, dumpPlan, planDefects } from './sauberkeit';

type Pt = { x: number; y: number };
const P = (a: number[][]): Pt[] => a.map(([x, y]) => ({ x: x!, y: y! }));
/** Linie aus Schenkellängen und Richtungswechseln (Grad, links positiv) */
function arms(lengths: number[], turns: number[]): Pt[] {
  const out: Pt[] = [{ x: 0, y: 0 }];
  let a = 0;
  lengths.forEach((l, i) => {
    if (i > 0) a += ((turns[i - 1] ?? 0) * Math.PI) / 180;
    const p = out[out.length - 1]!;
    out.push({ x: p.x + l * Math.cos(a), y: p.y + l * Math.sin(a) });
  });
  return out;
}

export const GEZEICHNET: [string, Pt[], number, 'center' | 'left' | 'right'][] = [
  ['Gerade 37,3 × 12', arms([37.3], []), 12, 'center'],
  ['Gerade 63 × 13,5', arms([63], []), 13.5, 'center'],
  ['Gerade 18 × 12 (kurz)', arms([18], []), 12, 'center'],
  ['Gerade 40 × 10,5 (flach)', arms([40], []), 10.5, 'center'],
  ['Gerade 40 × 15 (tief)', arms([40], []), 15, 'center'],
  ['L 90° 30/25 × 12', arms([30, 25], [90]), 12, 'center'],
  ['L 90° 30/25 × 12 rechts', arms([30, 25], [-90]), 12, 'right'],
  ['Knick 120° 30/30 × 12', arms([30, 30], [60]), 12, 'center'],
  ['Knick 100° 28/28 × 12', arms([28, 28], [80]), 12, 'center'],
  ['Knick 75° 30/30 × 12', arms([30, 30], [105]), 12, 'center'],
  ['Knick 150° flach 30/30', arms([30, 30], [30]), 12, 'center'],
  ['Knick 70° rechts 30/30', arms([30, 30], [-110]), 12, 'right'],
  ['Knick 65° 30/30 × 12', arms([30, 30], [115]), 12, 'center'],
  ['Knick 60° 30/30 × 12', arms([30, 30], [120]), 12, 'center'],
  ['Knick 55° 35/30 × 13', arms([35, 30], [125]), 13, 'center'],
  ['Z 2 Knicke 25/20/25', arms([25, 20, 25], [90, -90]), 12, 'center'],
  ['U 40/25/40 × 12', arms([40, 25, 40], [90, 90]), 12, 'center'],
  ['Dresden Haus 1 (2 Knicke)', P([[-16.253, -17.106], [-14.951, 6.267], [8.151, 13.282], [23.054, -2.443]]), 12, 'center'],
  ['Eckmess L 17/12,5 × 13', arms([17, 12.5], [90]), 13, 'center'],
  ['Eckmess L 16,5/13,5 × 13', arms([16.5, 13.5], [90]), 13, 'center'],
  ['Eckmess L 16/12,5 × 13,5', arms([16, 12.5], [90]), 13.5, 'center'],
  ['Leipziger 1 U (13 m)', P([[-28.502, 17.762], [1.157, -34.215], [28.502, -14.695], [-7.242, 34.215]]), 13, 'center'],
  ['Darmstadt Haus 1 (rechts)', P([[15.186, 24.99], [-19.18, -6.066], [-7.314, -25.922]]), 13.5, 'right'],
  ['Darmstadt Haus 3 (rechts)', P([[-18.657, -9.498], [3.43, -13.298], [15.226, 22.796]]), 13.5, 'right'],
];

/** wie der Server (apps/api floorplans.ts placeMitred): gesetzten Plan am Gelenk scheren */
function warpMitre<T>(plan: T, bl: { centerline: Pt[]; mitre?: { start?: number; end?: number } } | undefined): T {
  const m = bl?.mitre;
  if (!m || bl!.centerline.length !== 2 || !(Math.abs(m.start ?? 0) > 1e-6 || Math.abs(m.end ?? 0) > 1e-6)) return plan;
  const f = mitreWarp(bl!.centerline[0], bl!.centerline[1], m) as (p: Pt) => Pt;
  const walk = (v: unknown, key?: string): unknown => {
    if (Array.isArray(v)) return key === 'model' ? v.map((md) => warpModel(md as never, f)) : v.map((x) => walk(x));
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      if (typeof o.x === 'number' && typeof o.y === 'number' && Object.keys(o).every((k) => k === 'x' || k === 'y' || k === 'z')) return { ...o, ...f({ x: o.x, y: o.y as number }) };
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(o)) out[k] = k === 'frame' ? x : walk(x, k);
      return out;
    }
    return v;
  };
  return walk(plan) as T;
}

const sel = process.env.GEZEICHNET;
const shapes = GEZEICHNET.filter(([n]) => !sel || sel === '1' || sel.split(',').some((s) => n.includes(s)));
const clean = process.env.FREIFORM_CLEAN ?? '1';

describe.skipIf(!sel)('Prüfstand gezeichnete Linien', () => {
  for (const [name, points, width, alignment] of shapes) {
    it(name, () => {
      // wie die App beim Zeichnen: regenerate-building mit der gezeichneten Linie (Ergebnis kann ein Verbund aus mehreren Gebäuden sein)
      const footprint = { type: 'polyline', points, width, alignment };
      const building = { id: 'gz', type: 'building', footprint, detailing: { type: 'basic', floors: Array.from({ length: 5 }, (_, i) => ({ height: i === 0 ? 4 : 3, functionId: 'apartments' })), niaToGfaRatio: 0.8 }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, properties: {} };
      const r = regenerateBuilding({ building, blockPlanGenerationParamsList: [], options: { changedParameter: 'reference_line', editedFootprint: footprint } } as never) as { success: boolean; plotraObjects: { type: string; detailing: { type: string; blocks?: { typologyId: string }[] } }[]; messages?: { message: string }[] };
      const bs = r.success ? r.plotraObjects.filter((o) => o.type === 'building') : [];
      let planned = 0;
      let total = 0;
      const fails: string[] = [];
      bs.forEach((b, bi) => {
        const geoms = b.detailing.type === 'detailed' ? blocksOfBuilding(b as never) : [];
        if (!geoms.length) fails.push(`Haus ${bi}: ${b.detailing.type}`);
        geoms.forEach((g, i) => {
          total++;
          const typ = b.detailing.blocks?.[i]?.typologyId ?? '';
          const sc = planServerChain(g, i);
          if (!sc.plan) {
            fails.push(`Haus ${bi} Block ${i} ${typ}: ${sc.runs.map((x) => `${x.stage}:${x.notice.slice(0, 120)}`).join(' | ')}`);
            return;
          }
          planned++;
          const v0 = warpMitre(sc.plan.variants[0], (b.detailing.blocks as never as { centerline: Pt[]; mitre?: { start?: number; end?: number } }[] | undefined)?.[i]);
          const hits = planDefects(v0 as never);
          dumpPlan(`${name}_${bi}_${i}`, v0 as never, hits);
          console.log(`FC | ${name.padEnd(28)} | ${bi}.${i} ${typ.padEnd(16)} ${sc.stage.padEnd(8)} | ${defectSummary(hits)}${clean === '2' ? ' | ' + hits.map((h) => `${h.kind}@${h.at.x.toFixed(1)},${h.at.y.toFixed(1)} ${h.note}`).join('; ') : ''}`);
        });
      });
      console.log(`FF | ${name.padEnd(28)} | ${bs.map((b) => b.detailing.blocks?.map((x) => x.typologyId).join(' ') ?? b.detailing.type).join(' + ') || '-'} | ${planned}/${total} | ${r.success ? fails.join('; ').slice(0, 900) : r.messages?.[0]?.message ?? 'kein Erfolg'}`);
      expect(r).toBeTruthy();
    }, 1_800_000);
  }
});
