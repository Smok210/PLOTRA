/**
 * Händische Teilung an einer spitzen Ecke (Nutzer 11.12.2026: „wenn ich die Wohnungsgrenzen ändere, erscheinen wieder die rechten
 * Winkel in spitzen Ecken“). Eck-Matrix a-O-84-70x70 (84°-Ecke): die Teilung der Engine plant in Stufe 4 (Bauteilmodell, Wände je
 * Schenkel, die Wohnung am Kern folgt dessen schräger Wand). Dieselbe Teilung mit 0,5 m verschobener Grenze f1|f2 (Vorgabe des
 * Nutzers) bestand bis dahin schon die Stufen 1/2: starr je Lage zurückgedreht – die Wohnung des zweiten Schenkels blieb rechtwinklig
 * vor dem schrägen Kern, der Keil dazwischen ging ins Treppenhaus (Stufe 2) bzw. blieb als Loch (Stufe 1). An spitzen Ecken greift jetzt
 * zuerst das Bauteilmodell.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { moveTeilungBoundaries } from '@plotra/engine';
import { acuteBend, blockToGenInputs, checkPlanDTO, countByRule, generate, IDENTITY_FRAME, initData, newCaches, placeDTO, resetDeriveMemo, resultToDTO, skewAcceptor, type BlockGeometry, type FloorPlanDTO, type PtM } from '@/host';

const GEOM = JSON.parse(readFileSync(new URL('./__fixtures__/eck84-o84-70.json', import.meta.url), 'utf8')) as BlockGeometry;

function plan(geom: BlockGeometry): FloorPlanDTO {
  const g = blockToGenInputs(geom, { state: 'SN', effort: 'normal', skewCoreInner: false }); // wie der Rückfall des Servers: an der 84°-Ecke plant der angerückte Eckkern nicht
  if (!g.ok) throw new Error(g.reason_de);
  const p = g.parts[0]!;
  expect(p.skew?.length).toBe(1);
  const accept = skewAcceptor(p.frame, p.skew);
  resetDeriveMemo();
  const r = generate({ ...p.input, pipeline: 'v2' as const }, { caches: newCaches(), ...(accept ? { accept } : {}) } as Parameters<typeof generate>[1]);
  return placeDTO(resultToDTO(r, IDENTITY_FRAME, { buildingId: 'b', blockIndex: 0, attribution: null, maxVariants: 5 }), p.frame, p.skew);
}

/**
 * Keile zwischen Wohnung und Treppenhaus: Kanten einer Wohnung, die einer Kante des Treppenhauses gegenüberliegen (Mitte ≤ 0,6 m von
 * ihr entfernt, Überlappung längs ≥ 1 m), aber um 1–20° gegen sie gedreht sind – die rechtwinklige Wohnung vor dem schrägen Kern
 */
function wedges(v: FloorPlanDTO['variants'][number]): string[] {
  const edges = (ring: readonly PtM[]) => ring.map((a, i) => [a, ring[(i + 1) % ring.length]!] as const).filter(([a, b]) => Math.hypot(b.x - a.x, b.y - a.y) >= 1);
  const ang = (a: PtM, b: PtM) => (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  const out: string[] = [];
  for (const c of v.circulation)
    for (const [p, q] of edges(c.polygon))
      for (const u of v.units)
        for (const [a, b] of edges(u.polygon)) {
          let d = Math.abs(ang(a, b) - ang(p, q)) % 180;
          d = Math.min(d, 180 - d);
          if (d < 1 || d > 20) continue;
          const L = Math.hypot(q.x - p.x, q.y - p.y);
          const ux = (q.x - p.x) / L, uy = (q.y - p.y) / L;
          const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          const off = Math.abs((m.x - p.x) * -uy + (m.y - p.y) * ux);
          const t0 = Math.min((a.x - p.x) * ux + (a.y - p.y) * uy, (b.x - p.x) * ux + (b.y - p.y) * uy);
          const t1 = Math.max((a.x - p.x) * ux + (a.y - p.y) * uy, (b.x - p.x) * ux + (b.y - p.y) * uy);
          if (off <= 0.6 && Math.min(t1, L) - Math.max(t0, 0) >= 1) out.push(`Wohnung ${u.unitType}: ${d.toFixed(1)}° gegen das Treppenhaus`);
        }
  return out;
}

describe('händische Teilung an der spitzen 84°-Ecke', () => {
  it('verschobene Grenze: Bauteilmodell wie bei der Teilung der Engine, keine rechtwinklige Wohnung vor dem schrägen Kern', () => {
    initData();
    const g0 = blockToGenInputs(GEOM, { state: 'SN', effort: 'normal' });
    expect(g0.ok && acuteBend(g0.parts[0]!.skew![0]!)).toBe(true);
    const t = (GEOM as { teilung: unknown }).teilung;
    // Grenze f1|f2 im zweiten Schenkel um 0,5 m (Vorgabe des Nutzers; vorher Stufen 2,2,2,2)
    const mv = moveTeilungBoundaries(t as Parameters<typeof moveTeilungBoundaries>[0], [{ a: { x: -27.414, y: -28.262 }, b: { x: -28.015, y: -33.98 }, offset: 0.5 }]);
    expect(mv.moved.sort()).toEqual(['f1', 'f2']);
    for (const [name, geom] of [['Engine', GEOM], ['Nutzer', { ...GEOM, teilung: mv.teilung } as BlockGeometry]] as const) {
      const placed = plan(geom);
      expect(placed.variants.length, name).toBeGreaterThan(0);
      for (const v of placed.variants) {
        expect(v.skewStage, name).toBe(4);
        const c = countByRule(checkPlanDTO(v));
        expect(c.LOCH, name).toBe(0);
        expect(c.WAND, name).toBe(0);
        expect(wedges(v), name).toEqual([]);
      }
    }
  }, 600_000);
});
