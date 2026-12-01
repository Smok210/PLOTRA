/**
 * Staging 01.12.2026 (Blockrand mit spitzer 84°-Ecke und fast rechtwinkliger 90,7°-Ecke, Teilungen der Engine wie gespeichert):
 * - Abschnitt 4 (AF3_cm_corner, 0,7° neben dem rechten Winkel) fiel zwischen die Achsraster-Toleranz des Adapters (0,52°) und die
 *   Schwelle der Begradigung (1°): schräger Umriss ohne Gelenk-Grundgerüst, „Kein Grundgerüst trägt die Teilung“. Jetzt plant er.
 * - Abschnitt 3 (AF3_c_corner, 84°): rectifyTeilung drehte das 4-Zi-L als Ganzes (auch seinen Streifen im Gelenk) – das Feld zerfiel.
 *   Die Teilung bleibt mit Querkern und vier Wohnungen unplanbar (Engine), aber der Grund wird genannt statt „Kern liegt im
 *   abgeschnittenen Stück“ (kein Teilen bei nur einem Kern).
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { blocksOfBuilding, blockToGenInputs, initData, type EngineBuildingLike } from '@/host';
import { planServerChain } from './serverChain';

const B = JSON.parse(readFileSync(new URL('./__fixtures__/staging-ecken-20261201.json', import.meta.url), 'utf8')) as EngineBuildingLike;

describe('Ecken Staging 01.12.2026', () => {
  it('Abschnitt 4 (90,7°) plant mit der Teilung', () => {
    initData();
    const block = blocksOfBuilding(B)[3]!;
    const g = blockToGenInputs(block, { state: 'SN', effort: 'normal' });
    expect(g.ok && g.parts.length === 1 && !!g.parts[0]!.skew).toBe(true);
    const r = planServerChain(block, 3);
    expect(r.stage).toBe('teilung');
    expect(r.plan?.variants.length).toBeGreaterThan(0);
  });
  it('Abschnitt 3 (84°): Feld im Gelenk nicht zerfallen, kein Teilen bei einem Kern', () => {
    initData();
    const block = blocksOfBuilding(B)[2]!;
    const g = blockToGenInputs(block, { state: 'SN', effort: 'normal' });
    expect(g.ok).toBe(true);
    if (!g.ok) return;
    const l = g.parts[0]!.input.anchoredDivision!.fields.find((f) => (f.rects?.length ?? 0) === 2 && f.unitType === '4Zi')!;
    // der Streifen im Gelenk bleibt achsparallel (nicht mitgedreht)
    const strip = l.rects!.map((r) => r.outer).find((o) => Math.max(...o.map((p) => p.y)) - Math.min(...o.map((p) => p.y)) < 2000)!;
    expect(new Set(strip.map((p) => p.y)).size).toBe(2);
    const r = planServerChain(block, 2);
    expect(r.runs.map((x) => x.stage)).toEqual(['teilung']);
    expect(r.runs[0]!.notice).not.toContain('abgeschnittenen');
  });
});
