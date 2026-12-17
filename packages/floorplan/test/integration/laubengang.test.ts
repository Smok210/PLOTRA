/**
 * Laubengang der Engine (14.11.2026) im Pfad v2: ein echter Laubengang-Abschnitt aus planBlock (Galerie an der Nordfassade,
 * Laubengangkern, Felder an der Galerie) wird mit der Teilung geplant – genau dieses Grundgerüst, Wohnungstüren an der
 * Galerie, Kern an der Galerie, keine Schlafraumfenster zur Galerie (C-H7), regelkonform.
 */
import { describe, expect, it } from 'vitest';
// @ts-ignore – Workspace-Paket ohne Typ-Abhängigkeit in diesem Paket
import { DEFAULT_BLOCK_PLAN_CONFIG, planBlock } from '@plotra/engine';
import { blockToGenInputs, generate, newCaches, resultToDTO, IDENTITY_FRAME, type FloorPlanModelDTO } from '@/host';

const sectionInput = (len: number, depth: number, units: any[]) => {
  const centerline = [{ x: 0, y: 0 }, { x: len, y: 0 }];
  const plan: any = planBlock({
    centerline, width: depth, typologyId: 'LG4_a', variantId: '1', units, numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3,
    floorFunctionIds: Array(5).fill('apartments'), startGable: true, endGable: true, blockIndex: 0, buildingId: 'lg', cfg: DEFAULT_BLOCK_PLAN_CONFIG, flipped: true,
  });
  const g = blockToGenInputs({ centerline, width: depth, numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3, teilung: plan.teilung } as never, { state: 'SN', effort: 'normal' });
  if (!g.ok) throw new Error(g.reason_de);
  return { plan, input: g.parts[0]!.input };
};

describe('Laubengang der Teilung (v2)', () => {
  for (const depth of [10.5, 11.5]) {
    it(`30 × ${depth} m, 2 Zi / 1 Zi: konform mit Galerie, Kern und Türen an der Galerie`, () => {
      const { plan, input } = sectionInput(30, depth, ['1-bed', 'Studio', '1-bed', 'Studio']);
      expect(input.pipeline).toBe('v2');
      expect(input.facadeTags?.some((t: any) => t.tags.includes('gallery'))).toBe(true);
      const r = generate(input, { caches: newCaches() });
      expect(r.rejections.map((x: any) => x.ruleId)).not.toContain('ANCHOR-INCOMPATIBLE');
      const v = r.variants.find((x: any) => x.report.hard.length === 0);
      expect(v).toBeDefined();
      const fl: any = v!.floor;
      // Typen wie in der Teilung
      const zi: Record<string, string> = { Studio: '1Zi', '1-bed': '2Zi', '2-bed': '3Zi' };
      expect(fl.units.map((u: any) => u.unitType)).toEqual(plan.teilung.fields.map((f: any) => zi[f.unitType]));
      // Laubengangkern an der Galerie, Galerie durchgehend (Stücke links und rechts des Podests)
      expect(fl.cores).toHaveLength(1);
      expect(fl.cores[0].placement.baustein.kind).toBe('stairLaubengang+lift');
      const gal = fl.circulation.filter((c: any) => c.kind === 'GALLERY');
      const land = fl.circulation.filter((c: any) => c.kind === 'LANDING');
      expect(gal.length).toBeGreaterThan(0);
      const xs = [...gal, ...land].map((c: any) => [c.rect.x0, c.rect.x1]).sort((a: number[], b: number[]) => a[0]! - b[0]!);
      for (let i = 1; i < xs.length; i++) expect(xs[i]![0]).toBeLessThanOrEqual(xs[i - 1]![1]! + 1);
      const gy = gal[0].rect.y0;
      // jede Wohnungstür liegt an der Galerie
      for (const u of fl.units) {
        const d: any = u.doors.find((x: any) => x.id === u.entranceDoorId);
        expect(d).toBeDefined();
        expect(Math.abs(d.center.y - gy)).toBeLessThan(300);
      }
      // Nutzer 17.12.2026: der Laubengang ist eine Dachaufsicht wie Balkon/Dachterrasse – auf seiner offenen Seite nur Brüstung,
      // keine Außenwandstummel an den Ecken, keine Außenwand mit Fenster vor dem Podest
      const line = Math.max(...gal.map((c: any) => c.rect.y1));
      const onLine = fl.walls.filter((w: any) => Math.abs(w.a.y - w.b.y) < 1 && Math.abs(w.a.y - line) <= 400);
      const parapets = onLine.filter((w: any) => w.kind === 'gallery');
      expect(parapets.length).toBeGreaterThan(0);
      const gx0 = Math.min(...[...gal, ...land].map((c: any) => c.rect.x0)), gx1 = Math.max(...[...gal, ...land].map((c: any) => c.rect.x1));
      const outerOnGallery = onLine.filter((w: any) => w.kind === 'outer' && Math.max(w.a.x, w.b.x) > gx0 - 400 && Math.min(w.a.x, w.b.x) < gx1 + 400);
      expect(outerOnGallery.map((w: any) => `${w.id} ${Math.abs(w.b.x - w.a.x)} mm`)).toEqual([]);
      // C-H7: keine Schlafraumfenster zur Galerie
      const rep = v!.report;
      expect([...rep.hard, ...rep.warnings].filter((f: any) => f.ruleId === 'C-H7')).toEqual([]);
      expect(rep.passed.some((f: any) => f.ruleId === 'C-H7')).toBe(true);
    }, 120_000);
  }

  it('Baukörper ohne Teilung (freie Suche, Tiefe 10 m): ein Kern im Umriss, kein Aufzugsturm vor der Galerie', () => {
    const centerline = [{ x: 0, y: 0 }, { x: 30, y: 0 }];
    const g = blockToGenInputs({ centerline, width: 10, numberOfFloors: 5, firstFloorHeight: 3, floorHeight: 3 } as never, { state: 'SN', effort: 'normal' });
    if (!g.ok) throw new Error(g.reason_de);
    const input = g.parts[0]!.input;
    expect(input.coresInsideOutline).toBe(true);
    const r = generate(input, { caches: newCaches() });
    const xs = input.outline.outer.map((p: any) => p.x);
    const ys = input.outline.outer.map((p: any) => p.y);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    expect(r.variants.length).toBeGreaterThan(0);
    for (const v of r.variants as any[]) {
      // ein Kern: ein zweiter bediente nur 15 m Galerie (unter LG_MIN_GALLERY_PER_CORE_MM, Prüfung 15.11.2026: zwei Kerne für drei
      // Wohnungen, 3D zeigte die Teilung der Engine mit einem)
      expect(v.floor.cores).toHaveLength(1);
      for (const c of v.floor.cores) {
        expect(c.placement.baustein.kind).not.toBe('stairLaubengang+liftOutside');
        expect(c.placement.baustein.kind).not.toBe('liftOutside');
        const q = c.placement.rect;
        expect(q.x0 >= x0 - 1 && q.x1 <= x1 + 1 && q.y0 >= y0 - 1 && q.y1 <= y1 + 1).toBe(true);
      }
    }
  }, 300_000);

  it('Bauteilmodell (DTO 34/35): Wände zur Galerie sind Außenwände mit facade galerie, Fassaden mit noWindows facade nowindows, sonst ohne', () => {
    const { input } = sectionInput(30, 10.5, ['1-bed', 'Studio', '1-bed', 'Studio']);
    // Ostgiebel (Kante 1) als Brandwand zum Nachbarhaus
    const inp = { ...input, facadeTags: [...(input.facadeTags ?? []), { edgeIndex: 1, tags: ['noWindows'] }] };
    const r = generate(inp, { caches: newCaches() });
    const dto: any = resultToDTO(r, IDENTITY_FRAME, { buildingId: '', blockIndex: 0, attribution: null, maxVariants: 1 });
    const md: FloorPlanModelDTO = dto.variants[0].model[0];
    const v: any = r.variants[0];
    const gy = v.floor.circulation.find((c: any) => c.kind === 'GALLERY').rect.y0 / 1000;
    const xMax = Math.max(...md.walls.flatMap((w) => [w.a[0], w.b[0]]));
    const gal = md.walls.filter((w) => w.facade === 'galerie');
    const blind = md.walls.filter((w) => w.facade === 'nowindows');
    // Galerie: die Wände zwischen Wohnung und Laubengang (ab DTO 35 Außenwände in Außenwandstärke; auf einer Seite der Galerieraum)
    // auf der Galerielinie
    expect(gal.length).toBeGreaterThanOrEqual(2);
    for (const w of gal) {
      expect(w.kind).toBe('aussen');
      const sides = [w.roomLeft, w.roomRight].map((id) => md.rooms.find((x) => x.id === id));
      expect(sides.filter((x) => x?.type === 'GALLERY')).toHaveLength(1);
      expect(sides.filter((x) => x?.unitId)).toHaveLength(0);
      expect(Math.abs(w.a[1] - gy)).toBeLessThan(0.01);
      expect(Math.abs(w.b[1] - gy)).toBeLessThan(0.01);
      expect(w.thickness).toBeGreaterThan(0.2);
    }
    // die Brüstung auf der offenen Seite bleibt Brüstung (dünn, ohne Fassade); sie und die echte Fassade dahinter sind keine
    // Galeriewände (wie der Generator)
    const parapets = md.walls.filter((w) => w.kind === 'bruestung');
    expect(parapets.length).toBeGreaterThan(0);
    for (const w of parapets) {
      expect(w.facade).toBeUndefined();
      expect(w.thickness).toBeLessThan(0.2);
    }
    // nowindows: nur Außenwände auf dem Ostgiebel, ohne Fenster
    expect(blind.length).toBeGreaterThan(0);
    for (const w of blind) {
      expect(w.kind).toBe('aussen');
      expect(Math.abs(w.a[0] - xMax)).toBeLessThan(0.2);
      expect(md.windows.some((f) => f.wallId === w.id)).toBe(false);
    }
    // Innen-, Trenn- und Kernwände ohne Feld; Fenster an der Galerie nie in Schlafräumen, Brüstung ≥ 0,90 m
    expect(md.walls.filter((w) => w.facade && w.kind !== 'aussen')).toEqual([]);
    const galIds = new Set(gal.map((w) => w.id));
    const atGallery = md.windows.filter((f) => galIds.has(f.wallId));
    expect(atGallery.length).toBeGreaterThan(0);
    for (const f of atGallery) {
      expect(['SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER']).not.toContain(md.rooms.find((x) => x.id === f.roomId)?.type);
      expect(f.sill).toBeGreaterThanOrEqual(0.9);
    }
  }, 120_000);
});
