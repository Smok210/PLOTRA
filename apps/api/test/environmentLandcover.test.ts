/**
 * Landbedeckung und blau-grüne OSM-Flächen (apps/api/src/lib/environment/landcover.ts): Kachelnamen und Fenster im
 * WorldCover-Gitter, Zusammensetzen über Kachelgrenzen, Ringe aus Relationen, Zuschnitt, Klassifizierung und die Auskunft
 * GET /api/environment/landcover/:projectId – alles mit eingespielten Werten, nie ein Abruf nach außen.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { Ctx } from '../src/context.js';
import {
  WC_PER_DEG,
  classifyGreenBlue,
  clipRing,
  greenBlueFeatures,
  joinRings,
  landcoverFor,
  readWorldCover,
  worldCoverTileName,
  worldCoverTileUrl,
  worldCoverWindow,
  type Bounds,
} from '../src/lib/environment/landcover.js';
import { setLandcoverSourceOverride } from '../src/routes/environment.js';
import { DEMO_EMAIL } from '../src/seed.js';

describe('WorldCover-Gitter', () => {
  it('Kachelname nach Südwestecke der 3°-Kachel, auch südlich und westlich', () => {
    expect(worldCoverTileName(12.37, 51.34)).toBe('N51E012');
    expect(worldCoverTileName(13.4, 52.5)).toBe('N51E012');
    expect(worldCoverTileName(-0.1, 51.5)).toBe('N51W003');
    expect(worldCoverTileName(-43.2, -22.9)).toBe('S24W045');
    expect(worldCoverTileUrl('N51E012')).toBe('https://esa-worldcover.s3.eu-central-1.amazonaws.com/v200/2021/map/ESA_WorldCover_10m_2021_v200_N51E012_Map.tif');
  });

  it('Fenster auf Zellkanten, zu große Grenzen werden abgelehnt', () => {
    const w = worldCoverWindow([12.37, 51.33, 12.38, 51.34])!;
    expect(w.x1 - w.x0).toBe(120);
    expect(w.yTop - w.yBottom).toBe(120);
    expect(w.tiles.map((t) => t.name)).toEqual(['N51E012']);
    expect(worldCoverWindow([12, 51, 13, 52])).toBeNull();
  });

  it('setzt das Raster über eine Kachelgrenze aus beiden Kacheln zusammen (Nord oben)', async () => {
    // 2 Zellen westlich und 3 Zellen östlich von 15° O, 2 Zeilen hoch
    const b: Bounds = [15 - 2 / WC_PER_DEG, 51.5, 15 + 3 / WC_PER_DEG, 51.5 + 2 / WC_PER_DEG];
    const calls: { url: string; win: number[] }[] = [];
    const g = (await readWorldCover(b, async (url, win) => {
      calls.push({ url, win });
      const n = (win[2] - win[0]) * (win[3] - win[1]);
      // West-Kachel: Wasser (80), Ost-Kachel: bebaut (50); erste Zeile anders (Baum 10), um die Zeilenlage zu prüfen
      const west = url.includes('E012');
      return Uint8Array.from({ length: n }, (_, i) => (i < win[2] - win[0] ? 10 : west ? 80 : 50));
    }))!;
    expect(calls.map((c) => c.url.match(/N51E0\d\d/)![0]).sort()).toEqual(['N51E012', 'N51E015']);
    const west = calls.find((c) => c.url.includes('E012'))!;
    expect(west.win[2]).toBe(3 * WC_PER_DEG);
    expect(g.w).toBe(5);
    expect(g.h).toBe(2);
    expect([...g.data]).toEqual([10, 10, 10, 10, 10, 80, 80, 50, 50, 50]);
    expect(g.bounds[0]).toBeCloseTo(b[0], 9);
  });

  it('ohne lesbare Kachel: null', async () => {
    expect(await readWorldCover([12.37, 51.33, 12.38, 51.34], async () => null)).toBeNull();
  });
});

describe('OSM-Flächen', () => {
  it('klassifiziert Gewässer, Schutzgebiete, Wald und Grün', () => {
    expect(classifyGreenBlue({ natural: 'water' })).toBe('water');
    expect(classifyGreenBlue({ waterway: 'stream' })).toBe('waterway');
    expect(classifyGreenBlue({ waterway: 'riverbank' })).toBe('water');
    expect(classifyGreenBlue({ boundary: 'protected_area', natural: 'wood' })).toBe('protected');
    expect(classifyGreenBlue({ leisure: 'nature_reserve' })).toBe('protected');
    expect(classifyGreenBlue({ landuse: 'forest' })).toBe('wood');
    expect(classifyGreenBlue({ natural: 'wetland' })).toBe('wetland');
    expect(classifyGreenBlue({ leisure: 'park' })).toBe('green');
    expect(classifyGreenBlue({ landuse: 'allotments' })).toBe('green');
    expect(classifyGreenBlue({ building: 'yes' })).toBeNull();
  });

  it('verbindet Relationswege (auch umgedreht) zu einem Ring', () => {
    const rings = joinRings([
      [[0, 0], [1, 0]],
      [[1, 1], [1, 0]],
      [[1, 1], [0, 1], [0, 0]],
    ]);
    expect(rings).toHaveLength(1);
    expect(rings[0]![0]).toEqual([0, 0]);
    expect(rings[0]).toHaveLength(5);
  });

  it('schneidet Flächen am Ausschnitt zu', () => {
    const r = clipRing([[-1, -1], [2, -1], [2, 2], [-1, 2]], [0, 0, 1, 1]);
    const xs = r.map((p) => p[0]);
    const ys = r.map((p) => p[1]);
    expect(Math.min(...xs)).toBe(0);
    expect(Math.max(...xs)).toBe(1);
    expect(Math.min(...ys)).toBe(0);
    expect(Math.max(...ys)).toBe(1);
    expect(clipRing([[5, 5], [6, 5], [6, 6]], [0, 0, 1, 1])).toHaveLength(0);
  });

  it('macht aus Elementen zugeschnittene Flächen und gekürzte Linien', () => {
    const b: Bounds = [0, 0, 1, 1];
    const f = greenBlueFeatures(
      [
        { type: 'way', tags: { leisure: 'park', name: 'Stadtpark' }, geometry: [{ lon: 0.2, lat: 0.2 }, { lon: 0.4, lat: 0.2 }, { lon: 0.4, lat: 0.4 }, { lon: 0.2, lat: 0.2 }] },
        { type: 'way', tags: { waterway: 'river' }, geometry: [{ lon: -3, lat: 0.5 }, { lon: -2, lat: 0.5 }, { lon: 0.5, lat: 0.5 }, { lon: 3, lat: 0.5 }] },
        { type: 'way', tags: { highway: 'residential' }, geometry: [{ lon: 0, lat: 0 }, { lon: 1, lat: 1 }] },
        { type: 'way', tags: { natural: 'water' }, geometry: [{ lon: 5, lat: 5 }, { lon: 6, lat: 5 }, { lon: 6, lat: 6 }, { lon: 5, lat: 5 }] },
      ],
      b,
    );
    expect(f.map((x) => x.kind)).toEqual(['green', 'waterway']);
    expect(f[0]!.name).toBe('Stadtpark');
    expect(f[0]!.rings![0]).toHaveLength(3);
    expect(f[1]!.line).toEqual([[-2, 0.5], [0.5, 0.5], [3, 0.5]]);
    expect(f[1]!.widthM).toBe(15);
  });

  it('Teilausfall: Landbedeckung ohne OSM bleibt nutzbar', async () => {
    const r = await landcoverFor([12.37, 51.33, 12.371, 51.331], {
      readWorldCover: async (b) => ({ w: 2, h: 1, bounds: b, data: Uint8Array.from([50, 10]) }),
      overpass: async () => {
        throw new Error('overpass 504');
      },
    });
    expect(Buffer.from(r.landcover!.data, 'base64')).toEqual(Buffer.from([50, 10]));
    expect(r.features).toBeNull();
    expect(r.sources.map((s) => [s.id, s.ok])).toEqual([['esa-worldcover-2021', true], ['osm', false]]);
  });
});

describe('GET /api/environment/landcover/:projectId', () => {
  const PASSWORD = 'demo-password-123';
  let ctx: Ctx;
  let app: ReturnType<typeof createApp>;
  let filesDir: string;
  let projectId: string;
  let seen: Bounds | null = null;

  beforeAll(() => {
    filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-landcover-test-'));
    ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1000 }, { seed: true });
    app = createApp(ctx);
    const userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
    projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
    ctx.db.prepare('UPDATE projects SET context_bounds = ? WHERE id = ?').run(JSON.stringify([12.37, 51.33, 12.38, 51.34]), projectId);
  });
  afterEach(() => setLandcoverSourceOverride(undefined));
  afterAll(() => {
    closeContext(ctx);
    fs.rmSync(filesDir, { recursive: true, force: true });
  });

  const auth = async () => {
    const res = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
    return { Authorization: `Bearer ${res.body.accessToken as string}` };
  };

  it('ohne Anmeldung 401', async () => {
    await request(app).get(`/api/environment/landcover/${projectId}`).expect(401);
  });

  it('in Tests ohne eingespielte Quelle abgeschaltet (keine Abfrage nach außen)', async () => {
    const res = await request(app).get(`/api/environment/landcover/${projectId}`).set(await auth()).expect(200);
    expect(res.body).toEqual({ enabled: false, landcover: null, features: null, sources: [] });
  });

  it('liefert Klassenraster und Flächen für die Projektgrenzen', async () => {
    setLandcoverSourceOverride({
      readWorldCover: async (b) => ((seen = b), { w: 3, h: 1, bounds: b, data: Uint8Array.from([50, 80, 10]) }),
      overpass: async () => [{ type: 'way', tags: { natural: 'water' }, geometry: [{ lon: 12.371, lat: 51.331 }, { lon: 12.372, lat: 51.331 }, { lon: 12.372, lat: 51.332 }, { lon: 12.371, lat: 51.331 }] }],
    });
    const res = await request(app).get(`/api/environment/landcover/${projectId}`).set(await auth()).expect(200);
    expect(seen).toEqual([12.37, 51.33, 12.38, 51.34]);
    expect(res.body.enabled).toBe(true);
    expect(res.body.landcover.w).toBe(3);
    expect([...Buffer.from(res.body.landcover.data, 'base64')]).toEqual([50, 80, 10]);
    expect(res.body.features[0].kind).toBe('water');
    expect(res.body.sources.every((s: { ok: boolean }) => s.ok)).toBe(true);
  });
});
