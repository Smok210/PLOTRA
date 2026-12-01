/**
 * Knotenmodul „Kern im Keil“ (Dok. 70): stumpfe Ecken (100–150° Innenwinkel) als Flügel – Fugenabschnitt – Keil – Fugenabschnitt – Flügel.
 * Ende-zu-Ende wie der Server: Engine → Teilung → Generator (v2) → Setzen.
 *  - Schritt 1: ein gerades Stück ohne eigenen Kern, erschlossen vom Kern im Nachbarstück (Tür in der Trennwand), plant regelkonform;
 *    der externe Kern steht weder in Zeichnung noch Kernliste dieses Stücks.
 *  - Schritt 2/3: Winkel 2 × 30 m, 13 m tief, 120° und 135° (150° mit 34-m-Schenkeln: der Keil ist dort 7,1 m in Flügel A verlängert):
 *    jeder Abschnitt hat regelkonforme Grundrisse; im Keil Eckkern und Eckwohnung, die Abbildung auf die Schrägen vergrößert Räume nur.
 */
import { describe, expect, it } from 'vitest';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { DEFAULT_UNIT_DISTRIBUTION, regenerateBuilding } from '@plotra/engine';
import { readFileSync } from 'node:fs';
import { blockToGenInputs, blocksOfBuilding, checkPlanDTO, countByRule, facadeDirections, generate, IDENTITY_FRAME, newCaches, placeDTO, resetDeriveMemo, resultToDTO, type FloorPlanDTO } from '@/host';

function winkel(deg: number, leg = 30) {
  const t = ((180 - deg) * Math.PI) / 180;
  const pts = [{ x: -leg, y: 0 }, { x: 0, y: 0 }, { x: leg * Math.cos(t), y: leg * Math.sin(t) }];
  return { id: `kn${deg}`, type: 'building', footprint: { type: 'polyline', points: pts, width: 13 }, detailing: { type: 'basic', floors: Array.from({ length: 5 }, (_, i) => ({ height: i === 0 ? 3.5 : 3, functionId: 'apartments' })), niaToGfaRatio: 0.8 }, transformation: { position: { x: 0, y: 0 }, rotation: 0 }, targets: { targetUnitDistribution: structuredClone(DEFAULT_UNIT_DISTRIBUTION) }, properties: { isLocked: false, isVisible: true } };
}
const ringArea = (p: { x: number; y: number }[]) => Math.abs(p.reduce((s, q, i) => s + q.x * p[(i + 1) % p.length]!.y - p[(i + 1) % p.length]!.x * q.y, 0)) / 2;

describe('Knotenmodul „Kern im Keil“ (Dok. 70)', () => {
  it('Schritt 1: gerades Stück mit Kern im Nachbarstück – Tür in der Trennwand, regelkonform, Kern nicht im Plan', () => {
    const L = 7;
    const block = {
      centerline: [{ x: 0, y: 0 }, { x: L, y: 0 }], width: 13, numberOfFloors: 5, firstFloorHeight: 3.5, floorHeight: 3, partyEnds: { start: true, end: true },
      teilung: {
        schema: 'plotra-teilung/1' as const, revision: 18, typologyId: 'KN_fuge', variantId: '1', cores: [],
        // Kern jenseits des Endes (im Keil), Flur an der Trennwand nahe der Innenfassade
        externalCores: [{ id: 'k', kind: 'stair+lift' as const, rect: [{ x: L + 0.1, y: 1 }, { x: L + 6.85, y: 1 }, { x: L + 6.85, y: 6.5 }, { x: L + 0.1, y: 6.5 }], external: { a: { x: L, y: 4 }, b: { x: L, y: 6.5 } } }],
        fields: [{ id: 'f', coreId: 'k', unitType: '2-bed', nominalAreaM2: 76, rects: [[{ x: 0, y: -6.5 }, { x: L, y: -6.5 }, { x: L, y: 6.5 }, { x: 0, y: 6.5 }]] }],
      },
    };
    const g = blockToGenInputs(block as never, { state: 'SN', effort: 'normal' });
    expect(g.ok).toBe(true);
    if (!g.ok) return;
    const input = g.parts[0]!.input;
    expect(input.fixedCores?.[0]?.external).toBeTruthy();
    resetDeriveMemo();
    const r = generate(input, { caches: newCaches() });
    expect(r.variants.filter((v) => v.report.hard.length === 0).length).toBeGreaterThan(0);
    const dto = placeDTO<FloorPlanDTO>(resultToDTO(r, IDENTITY_FRAME, { buildingId: 'b', blockIndex: 0, attribution: null }), g.parts[0]!.frame);
    const v = dto.variants[0]!;
    expect(v.cores).toHaveLength(0);
    expect(v.circulation).toHaveLength(0);
    // Wohnungstür in der Trennwand am Flur des Kerns (x = L, 4 … 6,5 m)
    const door = v.doors.find((d) => d.kind === 'entrance')!;
    expect(Math.abs(door.a.x - L)).toBeLessThan(0.2);
    expect(Math.min(door.a.y, door.b.y)).toBeGreaterThanOrEqual(4 - 0.15);
    // nichts jenseits der Trennwand
    for (const d of v.drawing) for (const p of d.p) expect(p.x).toBeLessThanOrEqual(L + 1e-3);
  }, 600_000);

  for (const [deg, leg] of [[100, 30], [110, 30], [120, 30], [135, 30], [150, 30]] as const) {
    it(`Winkel ${deg}° (Schenkel ${leg} m): alle Abschnitte regelkonform, polygonales Treppenhaus, Eckwohnung, Fuß an Fugenwohnung A`, () => {
      const b = (regenerateBuilding({ building: winkel(deg, leg), blockPlanGenerationParamsList: [{ blockIndex: 0, isStartGable: true, isEndGable: true }], options: { changedParameter: 'unit_mix' } } as never) as any).plotraObjects[0];
      const ids: string[] = b.detailing.blocks.map((x: any) => x.typologyId);
      expect(ids).toContain('KN_keil');
      blocksOfBuilding(b).forEach((geom, i) => {
        const gi = blockToGenInputs(geom, { state: 'SN', effort: 'fast' });
        expect(gi.ok, `${ids[i]}`).toBe(true);
        if (!gi.ok) return;
        const part = gi.parts[0]!;
        resetDeriveMemo();
        const r = generate(part.input, { caches: newCaches() });
        expect(r.variants.filter((v) => v.report.hard.length === 0).length, `Abschnitt ${i} (${ids[i]})`).toBeGreaterThan(0);
        const raw = resultToDTO(r, IDENTITY_FRAME, { buildingId: 'b', blockIndex: i, attribution: null });
        const dto = placeDTO<FloorPlanDTO>(raw, part.frame, part.skew);
        expect(dto.variants.length).toBeGreaterThan(0);
        const sum = (rs: { polygon: { x: number; y: number }[] }[]) => rs.reduce((s, r) => s + ringArea(r.polygon), 0);
        const knot = (geom.teilung as { knot?: { kind: string; footX: number; s: number } } | undefined)?.knot;
        if (knot?.kind === 'fuge' && knot.footX > -knot.s + 1) {
          // Fugenwohnung A: der Fuß unter dem Treppenhaus vergrößert die Räume am Ende
          const w = dto.variants[0]!;
          const pre = raw.variants.find((x) => x.key === w.key)!;
          expect(sum(w.units[0]!.rooms)).toBeGreaterThan(sum(pre.units[0]!.rooms) + 5);
        }
        if (ids[i] !== 'KN_keil') return;
        const v = dto.variants[0]!;
        expect(v.conform).toBe(true);
        expect(v.cores).toHaveLength(1);
        expect(v.units).toHaveLength(1);
        // Wohnfläche nach dem Setzen auf die Schrägen höchstens 15 % kleiner (Regelprüfung je Raum in knotCheck)
        const before = raw.variants.find((x) => x.key === v.key)!;
        expect(sum(v.units[0]!.rooms)).toBeGreaterThan(0.85 * sum(before.units[0]!.rooms));
        // Umriss = Keil ohne Fuß: größer als die rechtwinklig geplante Eckwohnung
        expect(ringArea(v.outline)).toBeGreaterThan(ringArea(before.outline));
        // Bauteilmodell im Gebäuderahmen (bearbeitbar), wenigstens für die beste Variante
        expect(v.model?.[0]?.skew?.rectified).toBe(false);
      });
    }, 900_000);
  }

  // Nutzermeldung 30.11.2026: Winkelbau mit 102° Innenwinkel, 13 m tief – Abstellraum unter der Wand zum Fuß lief als Splitter aus,
  // Wände knickten, die Ecke ließ sich nicht bearbeiten. Dok. 97 Stufe 1: die Eckwohnung wird neu gezogen (Raumfolge der Platte, Wände
  // als Geraden in Rahmen B bzw. A).
  it('Winkelbau 102° (Nutzermeldung): Eckwohnung neu gezogen – kein Splitter, keine Knicke, rechte Winkel in beiden Rahmen, bearbeitbar', () => {
    const b = JSON.parse(readFileSync(new URL('../fixtures/winkel102-keil.json', import.meta.url), 'utf8')).building;
    const geom = blocksOfBuilding(b)[2]!;
    expect((geom.teilung as { knot?: { kind: string } }).knot?.kind).toBe('keil');
    const gi = blockToGenInputs(geom, { state: 'SN', effort: 'normal', nVariants: 10 } as never);
    expect(gi.ok).toBe(true);
    if (!gi.ok) return;
    const part = gi.parts[0]!;
    resetDeriveMemo();
    const r = generate({ ...part.input, pipeline: 'v2' }, { caches: newCaches() });
    const dto = placeDTO<FloorPlanDTO>(resultToDTO(r, IDENTITY_FRAME, { buildingId: 'b', blockIndex: 2, attribution: null, maxVariants: 5 }), part.frame, part.skew);
    const v = dto.variants[0]!;
    expect(v).toBeTruthy();
    const counts = countByRule(checkPlanDTO(v));
    expect(counts.WAND).toBe(0);
    expect(counts.STREIFEN).toBe(0);
    expect(counts.RECHTWINKLIG).toBe(0);
    // höchstens ein Raum mit dem Winkel zwischen den Flügeln (der Raum an der Wand zum Fuß, Regel 3)
    expect(counts.TRAPEZ).toBeLessThanOrEqual(1);
    expect(v.model?.[0]?.skew?.rectified).toBe(false);
    // jede Innenwand läuft in Richtung Flügel A oder B (rechtwinklig oder parallel zu einer Fassade)
    const dirs = facadeDirections(v.outline);
    const dev = (w: { a: { x: number; y: number }; b: { x: number; y: number } }) => {
      const d = ((Math.atan2(w.b.y - w.a.y, w.b.x - w.a.x) * 180) / Math.PI + 360) % 90;
      return Math.min(...dirs.map((x) => Math.min(Math.abs(d - x), 90 - Math.abs(d - x))));
    };
    for (const w of v.walls.filter((x) => x.kind === 'inner' && Math.hypot(x.b.x - x.a.x, x.b.y - x.a.y) > 0.3)) expect(dev(w)).toBeLessThan(0.5);
  }, 600_000);

  // Dok. 97 Stufe 2: die Fugenwohnung A daneben (Fuß unter dem Treppenhaus) wird ebenso neu gezogen – vorher knickten Kern- und
  // Innenwände um 12°, die Diele lief unter der Seite des Treppenhauses als Streifen aus, das Bad wurde zum Trapez.
  it('Winkelbau 102° (Nutzermeldung): Fugenwohnung A neu gezogen – Wände im Rahmen A, Tür im Podestende, bearbeitbar', () => {
    const b = JSON.parse(readFileSync(new URL('../fixtures/winkel102-keil.json', import.meta.url), 'utf8')).building;
    const geom = blocksOfBuilding(b)[1]!;
    const knot = (geom.teilung as { knot?: { kind: string; P2: { x: number; y: number }; P2s: { x: number; y: number }; origin: { x: number; y: number }; ex: { x: number; y: number }; ey: { x: number; y: number } } }).knot!;
    expect(knot.kind).toBe('fuge');
    const gi = blockToGenInputs(geom, { state: 'SN', effort: 'normal', nVariants: 10 } as never);
    expect(gi.ok).toBe(true);
    if (!gi.ok) return;
    const part = gi.parts[0]!;
    resetDeriveMemo();
    const r = generate({ ...part.input, pipeline: 'v2' }, { caches: newCaches() });
    const dto = placeDTO<FloorPlanDTO>(resultToDTO(r, IDENTITY_FRAME, { buildingId: 'b', blockIndex: 1, attribution: null, maxVariants: 5 }), part.frame, part.skew);
    const v = dto.variants[0]!;
    expect(v).toBeTruthy();
    const counts = countByRule(checkPlanDTO(v));
    expect(counts.WAND).toBe(0);
    expect(counts.STREIFEN).toBe(0);
    expect(counts.RECHTWINKLIG).toBe(0);
    // ein Raum mit dem Winkel des Treppenhauses (die Diele am Podestende, Regel 3)
    expect(counts.TRAPEZ).toBeLessThanOrEqual(1);
    expect(v.model?.[0]?.skew?.rectified).toBe(false);
    // Wohnungstür im Podestende (P2 → P2s, Rahmen A)
    const toA = (q: { x: number; y: number }) => ({ x: (q.x - knot.origin.x) * knot.ex.x + (q.y - knot.origin.y) * knot.ex.y, y: (q.x - knot.origin.x) * knot.ey.x + (q.y - knot.origin.y) * knot.ey.y });
    const door = v.doors.find((d) => d.kind === 'entrance')!;
    const m = toA({ x: (door.a.x + door.b.x) / 2, y: (door.a.y + door.b.y) / 2 });
    expect(m.x).toBeGreaterThan(Math.min(knot.P2.x, knot.P2s.x) - 0.1);
    expect(m.x).toBeLessThan(Math.max(knot.P2.x, knot.P2s.x) + 0.1);
  }, 600_000);
});
