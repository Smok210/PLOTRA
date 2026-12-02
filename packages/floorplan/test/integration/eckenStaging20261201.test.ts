/**
 * Staging 01.12.2026 (Blockrand mit spitzer 84°-Ecke und fast rechtwinkliger 90,7°-Ecke, Teilungen der Engine wie gespeichert):
 * - Abschnitt 4 (AF3_cm_corner, 0,7° neben dem rechten Winkel) fiel zwischen die Achsraster-Toleranz des Adapters (0,52°) und die
 *   Schwelle der Begradigung (1°): schräger Umriss ohne Gelenk-Grundgerüst, „Kein Grundgerüst trägt die Teilung“. Jetzt plant er.
 * - Abschnitt 3 (AF3_c_corner, 84°): rectifyTeilung drehte das 4-Zi-L als Ganzes (auch seinen Streifen im Gelenk) – das Feld zerfiel.
 *   Die Teilung bleibt mit Querkern und vier Wohnungen unplanbar (Engine), aber der Grund wird genannt statt „Kern liegt im
 *   abgeschnittenen Stück“ (kein Teilen bei nur einem Kern).
 * - Neu segmentiert (Engine 02.12.2026): die 33,6-m-Seite zwischen den beiden Ecken passte in kein Schenkelfenster; bisher bekam
 *   jeder Schenkel die Hälfte, der zweite Schenkel der 84°-Ecke wurde 16,8 m lang (Arm hinter dem Kern 9,45 × 12 m, größer als jede
 *   Wohnung). Jetzt dreht die Segmentierung die Ecke um (beide Schenkel auf der Seite sind erste) – Eckkern mit Stichflur, der
 *   Generator plant den Abschnitt.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { blocksOfBuilding, blockToGenInputs, initData, type EngineBuildingLike } from '@/host';
import { planServerChain } from './serverChain';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { createDetailedBuilding, DEFAULT_BLOCK_PLAN_CONFIG } from '@plotra/engine';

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
  it('Abschnitt 3 (84°) neu segmentiert: Eckkern mit Stichflur, Generator plant', () => {
    const res = createDetailedBuilding({
      footprint: B.footprint,
      transformation: (B as unknown as { transformation: unknown }).transformation,
      buildingSpecification: {
        targetUnitDistribution: (B as unknown as { targets: { targetUnitDistribution: unknown } }).targets.targetUnitDistribution,
        blockPlanConfig: DEFAULT_BLOCK_PLAN_CONFIG, startIsGable: true, endIsGable: true, numberOfFloors: 7, firstFloorHeight: 4, floorHeight: 3, isClosed: false,
      },
    });
    const nb = res.plotraObjects.find((o: { type: string }) => o.type === 'building') as EngineBuildingLike;
    const raw = (nb as unknown as { detailing: { blocks: { typologyId: string; centerline: { x: number; y: number }[]; teilung: { cores: { rect: { x: number; y: number }[] }[] } }[] } }).detailing.blocks;
    const ki = raw.findIndex((b) => b.typologyId === 'AF3_c_corner');
    const legs = raw[ki]!.centerline.slice(1).map((p, i) => Math.hypot(p.x - raw[ki]!.centerline[i]!.x, p.y - raw[ki]!.centerline[i]!.y));
    // kein zweiter Schenkel über dem Fenster (12,5 m bei 13 m Tiefe, mit Zuschlag der spitzen Ecke)
    expect(Math.min(...legs)).toBeLessThan(12.5 + 0.7);
    // Eckkern mit Stichflur (6,75 m breit) statt Querkern (5,13 m)
    const c = raw[ki]!.teilung.cores[0]!.rect;
    const side = Math.max(Math.hypot(c[1]!.x - c[0]!.x, c[1]!.y - c[0]!.y), Math.hypot(c[2]!.x - c[1]!.x, c[2]!.y - c[1]!.y));
    expect(side).toBeGreaterThan(6.5);
    initData();
    const block = blocksOfBuilding(nb)[ki]!;
    const r = planServerChain(block, ki);
    // die Teilung selbst plant (die Rückfallkette darf eine Ersatzteilung mit kleinerem Erschließungsanteil vorziehen)
    expect(r.runs[0]!.stage).toBe('teilung');
    expect(r.runs[0]!.delivered).toBe(true);
    expect(r.plan?.variants.length).toBeGreaterThan(0);
  }, 300000);
});
