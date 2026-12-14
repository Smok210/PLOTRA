// Darmstadt Bezirk 5 (Nutzer 14.12.2026): Gebäude aus dem Staging-Szenario mit gespeicherter Teilung und Prüfung auf Splitter/Löcher
import { readFileSync } from 'node:fs';
import polygonClipping, { type MultiPolygon } from 'polygon-clipping';
import { applyTeilungVolumes, regenerateBuilding, ringMinWidth } from '@plotra/engine';
import type { BuildingObject } from '../../types';
import { extractFloor } from '../floorPlan';
const load = (id: string) => JSON.parse(readFileSync(new URL(`../../../../../../packages/floorplan/test/fixtures/darmstadt-${id}.json`, import.meta.url), 'utf8'));
export const area = (mp: MultiPolygon) => mp.reduce((s, pg) => s + pg.reduce((t, r, i) => { let a = 0; for (let k = 0; k < r.length - 1; k++) a += r[k]![0] * r[k + 1]![1] - r[k + 1]![0] * r[k]![1]; return t + (i ? -1 : 1) * Math.abs(a / 2); }, 0), 0);

export function withStoredTeilung(id: string, fresh = false): BuildingObject {
  const src = load(id);
  if (fresh) for (const bl of src.detailing.blocks) delete bl.teilung;
  const res = regenerateBuilding({ building: src, options: {} } as never);
  let b = res.plotraObjects!.find((o) => o.type === 'building') as unknown as BuildingObject;
  const blocks = (b.detailing as unknown as { blocks: { teilung: unknown }[] }).blocks;
  src.detailing.blocks.forEach((bl: { teilung: unknown }, k: number) => { if (blocks[k] && bl.teilung) blocks[k]!.teilung = JSON.parse(JSON.stringify(bl.teilung)); });
  for (let k = 0; k < blocks.length; k++) b = applyTeilungVolumes(b as never, k) as unknown as BuildingObject;
  return b;
}


type T = { fields: { id: string; rects: { x: number; y: number }[][] }[] };
const ringA = (r: { x: number; y: number }[]) => Math.abs(r.reduce((s, p, i) => s + p.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * p.y, 0) / 2);
export function defects(b: BuildingObject): string[] {
  const out: string[] = [];
  const det = b.detailing as unknown as { blocks: { teilung: T }[] };
  det.blocks.forEach((bl, k) => {
    for (const f of bl.teilung.fields) for (const r of f.rects) {
      const a = ringA(r), w = ringMinWidth(r as never);
      if (a < 1 || w < 0.35) out.push(`Splitter ${k}/${f.id} ${a.toFixed(2)} m² ${w.toFixed(2)} m`);
    }
  });
  const fp = extractFloor(b, 1);
  if (!fp) return [...out, 'kein Geschoss'];
  const rg = (r: [number, number][]) => [[...r, r[0]!]] as never;
  const filled = polygonClipping.union(...([...fp.units.flatMap((u) => u.rings.map((r) => rg(r as never))), ...fp.cores.map((r) => rg(r as never))] as [never]));
  const holes = polygonClipping.difference(polygonClipping.union(...(fp.outline.map((r) => rg(r as never)) as [never])), filled).filter((pg) => area([pg]) > 0.05);
  // Haarfugen (unter 5 cm breit) verschwinden unter der Wand (12,5 cm) – nur echte Lücken zählen
  for (const h of holes) {
    const r = h[0]!; let per = 0; for (let i = 0; i < r.length - 1; i++) per += Math.hypot(r[i + 1]![0] - r[i]![0], r[i + 1]![1] - r[i]![1]);
    const w = (2 * area([h])) / Math.max(per, 1e-9); // mittlere Dicke eines schmalen Streifens
    if (w >= 0.05) out.push(`Loch ${area([h]).toFixed(2)} m² ${w.toFixed(2)} m breit bei ${h[0]![0]!.map((v) => v.toFixed(1))}`);
  }
  for (const u of fp.units) if (u.rings.length > 1) out.push(`Wohnung ${u.key} in ${u.rings.length} Stücken`);
  return out;
}

