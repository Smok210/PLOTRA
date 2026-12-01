/**
 * Neue Wohnungsmuster aus dem Chat (get_floor_plan_patterns, design_unit_pattern, set_unit_pattern_status) mit dem echten
 * Grundriss-Paket: Anleitung, Prüfung mit Gründen, Prüfstand, Entwurf beim Büro, Freigabe → Muster in der Grundrissberechnung.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { toolByName } from '../src/lib/agent/registry.js';
import type { ToolCtx } from '../src/lib/agent/tools.js';
import { activeUnitPatterns, listUnitPatterns } from '../src/lib/unitPatterns.js';
import { activeAccessVariantIds, listAccessVariants, withAccessVariants } from '../src/lib/accessVariants.js';
import { DEMO_EMAIL } from '../src/seed.js';
import type { UserRow } from '../src/lib/auth.js';

type Obj = Record<string, any>;
let ctx: Ctx;
let filesDir: string;
let user: UserRow;
const cards: Obj[] = [];

const tctx = () => ({ ctx, user, access: { project: { id: 'p1' } }, evaluationId: null, lang: 'de', onPattern: (v: Obj) => cards.push(v) }) as unknown as ToolCtx;
const guide = toolByName('get_floor_plan_patterns')!;
const design = toolByName('design_unit_pattern')!;
const status = toolByName('set_unit_pattern_status')!;

beforeAll(() => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-pat-test-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: 'demo-password-123', cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1000 }, { seed: true });
  ctx.db.prepare("UPDATE users SET plan_type = 'STUDIO' WHERE email = ?").run(DEMO_EMAIL);
  user = ctx.db.prepare('SELECT * FROM users WHERE email = ?').get(DEMO_EMAIL) as UserRow;
});
afterAll(() => {
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

describe('Wohnungsmuster aus dem Chat', () => {
  let example: Obj;

  it('Anleitung: Format, Verträge und Beispiele des Typs', async () => {
    const out = (await guide.run(guide.schema.parse({ unitType: '3Zi' }), tctx())) as Obj;
    expect(out.guide.format_de.join(' ')).toMatch(/Prüfstand/);
    expect(out.guide.contracts.some((c: Obj) => c.name === 'C3_WK')).toBe(true);
    example = out.guide.examples.find((e: Obj) => e.unitType === '3Zi');
    expect(example).toBeTruthy();
    expect(out.officePatterns).toEqual([]);
  });

  it('fehlerhaftes Muster: Gründe zum Nachbessern, nichts gespeichert', async () => {
    await expect(design.run(design.schema.parse({ pattern: { ...example, contract: 'C2_WK' } }), tctx())).rejects.toThrow(/gehört zu 2Zi/);
    await expect(design.run(design.schema.parse({ pattern: { ...example, axiom: 'NIX' } }), tctx())).rejects.toThrow(/Axiom/);
    expect(listUnitPatterns(ctx, user)).toEqual([]);
  });

  it('gültiges Muster: Prüfstand, Entwurf beim Büro, Karte mit Beispielgrundriss', async () => {
    const out = (await design.run(design.schema.parse({ pattern: { ...example, label_de: '3 Zi Testmuster mit Wohnküche an der Fassade' } }), tctx())) as Obj;
    expect(out.saved).toBe(true);
    expect(out.status).toBe('draft');
    expect(out.bench.works).toBe(true);
    expect(out.bench.derivedFields).toBeGreaterThan(0);
    expect(out.bench.exampleRooms.length).toBeGreaterThan(3);
    expect(cards.at(-1)).toMatchObject({ id: out.id, status: 'draft' });
    expect(cards.at(-1)!.preview.rooms.length).toBeGreaterThan(3);
    // Entwurf: keine Berechnung nutzt ihn
    expect(await activeUnitPatterns(ctx, user)).toBeNull();
    example.__id = out.id;
  }, 120_000);

  it('Freigabe: Text der Karte, danach geht das Muster in die Grundrissberechnung; Ausschalten nimmt es heraus', async () => {
    const id = example.__id as string;
    expect(status.describe!(status.schema.parse({ id, status: 'active' }), tctx())).toBe('Wohnungsmuster „3 Zi Testmuster mit Wohnküche an der Fassade“ für alle Grundrisse des Büros freigeben');
    await status.run(status.schema.parse({ id, status: 'active' }), tctx());
    const act = await activeUnitPatterns(ctx, user);
    expect(act?.labels).toEqual(['3 Zi Testmuster mit Wohnküche an der Fassade']);
    expect((act?.patterns[0] as Obj).id).toBe(id);
    await status.run(status.schema.parse({ id, status: 'off' }), tctx());
    expect(await activeUnitPatterns(ctx, user)).toBeNull();
    await status.run(status.schema.parse({ id, status: 'delete' }), tctx());
    expect(listUnitPatterns(ctx, user)).toEqual([]);
  });

  it('ohne Studio-Tarif kein eigenes Muster', async () => {
    const free = { ...user, plan_type: 'FREE' } as UserRow;
    await expect(design.run(design.schema.parse({ pattern: example }), { ...tctx(), user: free } as ToolCtx)).rejects.toThrow(/Studio/);
  });

  describe('Erschließungsvarianten', () => {
    const access = toolByName('design_access_variant')!;
    const accStatus = toolByName('set_access_variant_status')!;

    it('Laubengang mit 7 Wohnungen auf 34–40 m: Felder zu schmal, nicht gespeichert, mit Breiten', async () => {
      const out = (await access.run(access.schema.parse({ label: 'Laubengang 7 Wohnungen', kind: 'LG', unitsPerSection: 7, unitTypes: ['1Zi', '2Zi'], depthM: [10, 11.5], lengthM: [34, 40] }), tctx())) as Obj;
      expect(out.saved).toBe(false);
      expect(out.cases[0].failing.join(' ')).toMatch(/planbar/);
      expect(out.cases[0].units[0]).toMatch(/Zi$/);
      expect(listAccessVariants(ctx, user)).toEqual([]);
    });

    it('Spänner mit 5 Wohnungen 2–3 Zi: gespeichert als Entwurf mit Skizze; Freigabe → Generierung des Büros', async () => {
      const n = cards.length;
      const out = (await access.run(access.schema.parse({ label: 'Fünfspänner 2–3 Zi', kind: 'SP', unitsPerSection: 5, unitTypes: ['2Zi', '3Zi'], depthM: [12, 13], lengthM: [26, 32] }), tctx())) as Obj;
      expect(out.saved).toBe(true);
      expect(out.id).toMatch(/^KX-SP5-12-/);
      // kein echter Fünfspänner: zwei Kerne (3 + 2), der Hinweis sagt es dem Assistenten
      expect(out.cases[0].unitsPerCore.length).toBe(2);
      expect(out.cases[0].unitsWithoutCore).toBe(0);
      expect(out.coreNote).toMatch(/NOT a 5-Spänner/);
      // Probe mit dem Grundrissgenerator (falls der Dienst im Test läuft): jede Wohnung mit Eingang
      if ((out.probe as Obj).run) expect(out.probe).toMatchObject({ ok: true, fields: 5, entrances: 5 });
      expect(out.sectionsOk).toBeGreaterThan(0);
      expect(cards.length).toBe(n + 1);
      expect(cards.at(-1)).toMatchObject({ kind: 'access', status: 'draft' });
      expect(cards.at(-1)!.sketch.fields).toHaveLength(5);
      // Entwurf: nur gezielt (generate_zone accessVariant), nicht allgemein
      expect(withAccessVariants(ctx, user, {})).toEqual({});
      expect(withAccessVariants(ctx, user, {}, out.id).blockPlanConfig).toEqual({ customFamilies: [out.id], onlyCustomFamilies: true });
      expect(accStatus.describe!(accStatus.schema.parse({ id: out.id, status: 'active' }), tctx())).toBe('Erschließungsvariante „Fünfspänner 2–3 Zi“ für alle Generierungen des Büros freigeben');
      await accStatus.run(accStatus.schema.parse({ id: out.id, status: 'active' }), tctx());
      expect(activeAccessVariantIds(ctx, user)).toEqual([out.id]);
      expect(withAccessVariants(ctx, user, { blockPlanConfig: { outerWallThickness: 0.4 } }).blockPlanConfig).toEqual({ outerWallThickness: 0.4, customFamilies: [out.id] });
      await accStatus.run(accStatus.schema.parse({ id: out.id, status: 'delete' }), tctx());
      expect(listAccessVariants(ctx, user)).toEqual([]);
    }, 240_000);

    it('ungültige Bereiche: Gründe', async () => {
      await expect(access.run(access.schema.parse({ label: 'Laubengang lang', kind: 'LG', unitsPerSection: 5, unitTypes: ['2Zi'], depthM: [10, 11], lengthM: [40, 55] }), tctx())).rejects.toThrow(/Länge/);
    });
  });

  describe('Erschließung kombinieren: Eckkern mit Laubengängen', () => {
    const tool = toolByName('set_building_access')!;
    const lBuilding = (legs: [number, number], depth = 11) => ({
      id: 'L1', type: 'building',
      footprint: { type: 'polyline', points: [{ x: 0, y: legs[1] }, { x: 0, y: 0 }, { x: legs[0], y: 0 }], width: depth, alignment: 'center' },
      transformation: { position: { x: 0, y: 0, z: 0 }, rotation: 0 },
      detailing: { type: 'detailed', blocks: [] },
      properties: { isLocked: false, isVisible: true },
    });
    const draftCtx = (objects: Obj[]) => ({ ...tctx(), draft: { ev: { id: 'e1', project_id: 'p1', plotra_objects: JSON.stringify(objects), config: '{}', statistics: '[]', version: 1 } } }) as unknown as ToolCtx & { draft: { ev: Obj } };

    it('kurzes L 24 × 24 m außen (Schenkel 18,5 m Mittellinie): Eckkern mit zwei Laubengängen', async () => {
      const t = draftCtx([lBuilding([18.5, 18.5])]);
      const out = (await tool.run(tool.schema.parse({ buildingId: 'L1', access: 'cornerCoreGalleries' }), t)) as Obj;
      if ((out.probe as Obj).run) expect(out.probe).toMatchObject({ accessAsRequested: true, allEntered: true });
    }, 300_000);

    it('L 28 × 28 m, 11 m tief: ein Eckabschnitt mit Eckkern und zwei Galerien; der Generator erschließt jede Wohnung', async () => {
      const t = draftCtx([lBuilding([28, 28])]);
      const out = (await tool.run(tool.schema.parse({ buildingId: 'L1', access: 'cornerCoreGalleries' }), t)) as Obj;
      const b = JSON.parse(t.draft.ev.plotra_objects).find((o: Obj) => o.id === 'L1');
      expect(b.footprint.eckkern).toBe(true);
      expect(b.detailing.blocks).toHaveLength(1);
      expect(b.detailing.blocks[0].teilung).toMatchObject({ eckkern: true, access: 'laubengang' });
      expect(b.detailing.blocks[0].teilung.cores).toHaveLength(1);
      if ((out.probe as Obj).run) {
        expect(out.probe).toMatchObject({ planned: true, allEntered: true, cornerCore: true, galleriesFromCornerCore: 2, outsideStair: true, accessAsRequested: true });
      }
      // zurück
      await tool.run(tool.schema.parse({ buildingId: 'L1', access: 'standard' }), t);
      const b2 = JSON.parse(t.draft.ev.plotra_objects).find((o: Obj) => o.id === 'L1');
      expect(b2.footprint.eckkern).toBeUndefined();
      expect(b2.detailing.blocks.some((x: Obj) => /^LGE/.test(x.typologyId))).toBe(false);
    }, 300_000);

    it('nicht möglich: mit Gründen (Schenkel zu lang, Tiefe)', async () => {
      await expect(tool.run(tool.schema.parse({ buildingId: 'L1', access: 'cornerCoreGalleries' }), draftCtx([lBuilding([40, 28])]))).rejects.toThrow(/wing 2 is 40 m/);
      await expect(tool.run(tool.schema.parse({ buildingId: 'L1', access: 'cornerCoreGalleries' }), draftCtx([lBuilding([28, 28], 13)]))).rejects.toThrow(/depth 13 m/);
    });
  });
});
