// Planung am Grundstück (Staging 22.11.2026, Dresden Nicolaistraße): die Planungsauskunft wurde beim Anlegen des Projekts am
// Projektmittelpunkt abgefragt und nach dem Zeichnen des Grundstücks nie erneuert – ein Bebauungsplan, der nur das Grundstück
// erfasst, fehlte dauerhaft. Jetzt: Abfrage an der Grundstücksmitte, und bei geändertem Grundstück wird nur die Planung neu geholt.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import { insertEvaluation, insertProject } from '../src/lib/domain.js';
import { cachedSiteAnalysis, planningStale, setSiteDepsOverride, startSiteAnalysis } from '../src/lib/site/index.js';
import { planningHint } from '../src/lib/site/planning.js';
import type { PlanningHit, SiteDeps } from '../src/lib/site/types.js';

let ctx: Ctx;
let filesDir: string;
/** Breite der Mittelpunkte der abgefragten Kartenausschnitte am Dresdner Dienst ([0, Breite]) */
const asked: [number, number][] = [];
/** alle abgefragten Adressen */
const urls: string[] = [];

/** der Plan liegt nur nördlich von 51,0469 (wie Dresden-Altstadt II Nr. 33 gegenüber dem Projektmittelpunkt) */
const deps: SiteDeps = {
  // unter 1000 ms wartet die OSM-Abfrage nicht zwischen ihren Versuchen
  timeoutMs: 500,
  fetch: async (url) => {
    urls.push(url);
    if (url.includes('interpreter')) return { ok: true, status: 200, text: async () => '{"elements":[]}' };
    if (!url.includes('kommisdd.dresden.de')) return { ok: false, status: 503, text: async () => '' };
    // BBOX in Web-Mercator-Metern (EPSG:3857); Mitte zurück nach Breite
    const bbox = new URL(url).searchParams.get('BBOX')?.split(',').map(Number) ?? [];
    const y = ((bbox[1] ?? 0) + (bbox[3] ?? 0)) / 2;
    const lat = (Math.atan(Math.sinh(y / 6378137)) * 180) / Math.PI;
    const north = lat > 51.0469;
    if (url.includes('NodeId=489')) asked.push([0, lat]);
    const features = url.includes('NodeId=489') && north ? [{ type: 'Feature', properties: { name1: 'Dresden-Altstadt II Nr. 33', name2: 'Nicolaistraße', verf_nr: '3052', plan_stand: 'Öffentliche Auslegung' } }] : [];
    return { ok: true, status: 200, text: async () => JSON.stringify({ type: 'FeatureCollection', features }) };
  },
};

beforeAll(() => {
  filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-planning-plot-'));
  ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: 'demo-password-123', cookieSecure: false, offlineLayers: true, mapboxToken: 'pk.test', mapboxPublicToken: 'pk.test', anthropicApiKey: null });
  setSiteDepsOverride(deps);
});
afterAll(() => {
  setSiteDepsOverride(undefined);
  closeContext(ctx);
  fs.rmSync(filesDir, { recursive: true, force: true });
});

describe('Planung am Grundstück', () => {
  it('ohne Grundstück am Projektmittelpunkt; nach dem Zeichnen wird nur die Planung an der Grundstücksmitte neu abgefragt', async () => {
    const user = ctx.db.prepare('SELECT id FROM users LIMIT 1').get() as { id: string };
    // Projektmittelpunkt 13,7691175 / 51,0466096 – rund 30 m südlich des Plans
    const p = insertProject(ctx, { creatorId: user.id, contextBounds: [13.7641175, 51.0436096, 13.7741175, 51.0496096], contextStatus: 'READY' });
    const first = await startSiteAnalysis(ctx, p.id);
    expect(first?.planning?.hits).toEqual([]);
    expect(first?.planningPlot).toBe('');
    expect(first?.planning?.hint.reason).toContain('Kein Bebauungsplan in Kraft am Grundstück');
    expect(planningStale(ctx, p.id, first!)).toBe(false);

    // Grundstück wie auf Staging: generative Zone, Mitte rund 65 m nördlich des Bezugspunkts
    const zone = { type: 'zone', properties: { type: 'generative-zone' }, footprint: { type: 'polygon', polygon: [{ x: -49, y: 39 }, { x: -49, y: -70 }, { x: 31, y: -89 }, { x: 45, y: -39 }, { x: 49, y: -19 }, { x: 49, y: 40 }, { x: 0, y: 40 }] }, transformation: { position: { x: 8.6, y: 64.7 }, rotation: 73.69 } };
    insertEvaluation(ctx, { projectId: p.id, creatorId: user.id, name: 'Variante 1', plotraObjects: [zone], referencePoint: [13.7691175, 51.0466096], config: {} });
    const cached = cachedSiteAnalysis(ctx, p.id);
    expect(planningStale(ctx, p.id, cached)).toBe(true);

    asked.length = 0;
    const second = await startSiteAnalysis(ctx, p.id);
    expect(second?.planning?.hits.map((h) => [h.label, h.status, h.share])).toEqual([['Dresden-Altstadt II Nr. 33 – Nicolaistraße (3052)', 'in-progress', 'site']]);
    // erste Abfrage = Grundstücksmitte, nicht der Projektmittelpunkt
    expect(asked[0]![1]).toBeGreaterThan(51.047);
    expect(second?.planning?.hint.reason).toMatch(/^Bebauungsplan im Verfahren am Grundstück: Dresden-Altstadt II Nr\. 33 – Nicolaistraße \(3052\) \(§ 33 BauGB möglich\)\. Noch kein Bebauungsplan in Kraft\./);
    expect(planningStale(ctx, p.id, cachedSiteAnalysis(ctx, p.id))).toBe(false);

    // vollständiges Ergebnis, aber die Planung gehört zu einem anderen Grundstück: nur die Planung wird neu abgefragt
    const row = ctx.db.prepare('SELECT data FROM site_analysis WHERE project_id = ?').get(p.id) as { data: string };
    const data = { ...JSON.parse(row.data), failed: [], planningPlot: 'anderes', planning: { ...second!.planning, hits: [] } };
    ctx.db.prepare('UPDATE site_analysis SET data = ? WHERE project_id = ?').run(JSON.stringify(data), p.id);
    expect(planningStale(ctx, p.id, cachedSiteAnalysis(ctx, p.id))).toBe(true);
    urls.length = 0;
    const third = await startSiteAnalysis(ctx, p.id);
    expect(third?.planning?.hits).toHaveLength(1);
    expect(third?.failed).toEqual([]);
    expect(urls.length).toBeGreaterThan(0);
    // weder OSM noch Zensus (Bodenrichtwert-Ebenen des Katalogs gehören zur Planungsabfrage)
    expect(urls.filter((u) => /interpreter|zensus/i.test(u))).toEqual([]);
    // unverändert: kein weiterer Abruf
    urls.length = 0;
    await startSiteAnalysis(ctx, p.id);
    expect(urls).toEqual([]);
  });

  it('Hinweistext: der Plan im Verfahren steht vorn, Teilfläche wird benannt', () => {
    const hit = (o: Partial<PlanningHit>): PlanningHit => ({ layerId: 'dd-bplan', layerName: 'Bebauungspläne Dresden', group: 'planning', label: 'Neustadt Nr. 47 (3093)', details: [], status: 'in-progress', share: 'site', ...o });
    expect(planningHint([hit({})], false, 12, 'complete')).toMatchObject({ paragraph: '34' });
    expect(planningHint([hit({})], false, 12, 'complete').reason.startsWith('Bebauungsplan im Verfahren am Grundstück: Neustadt Nr. 47 (3093)')).toBe(true);
    expect(planningHint([hit({ share: 'part' })], false, 12, 'complete').reason).toContain('auf einem Teil des Grundstücks');
    expect(planningHint([hit({})], false, 12, 'partial').reason).toContain('nicht vollständig');
    expect(planningHint([], false, 12, 'complete').reason.startsWith('Kein Bebauungsplan in Kraft am Grundstück.')).toBe(true);
  });
});
