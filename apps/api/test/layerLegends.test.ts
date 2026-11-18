/**
 * Legenden der Kartenebenen (lib/layerLegends.ts): Ableitung der Legenden-Adresse allein aus dem Katalog, Prüfung der Antworten
 * (Fehlermeldung, leeres Bild, riesiges Bild → Kataloglegende bzw. Hinweis), Symbole ohne Beschriftung mit Text aus dem Katalog,
 * ArcGIS-Legende, Zwischenspeicher, Route nur für Katalogebenen. Eingespielte Antworten – nie Live-Dienste.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { closeContext, createApp, createContext } from '../src/app.js';
import type { AppConfig } from '../src/config.js';
import type { Ctx } from '../src/context.js';
import { layerCatalog, type CatalogLayer } from '../src/lib/layerCatalog.js';
import { isBlankPng, isFullyTransparent, pngSize } from '../src/lib/layerImages.js';
import { LEGEND_LIMITS, checkLegendPng, clearLegendCache, fetchLayerLegend, layerLegends, legendRequests, parseArcgisLegend, type LegendDeps } from '../src/lib/layerLegends.js';
import { DEMO_EMAIL } from '../src/seed.js';

/** PNG (RGBA, 8 Bit) aus einer Pixelfunktion */
function png(w: number, h: number, px: (x: number, y: number) => [number, number, number, number]): Buffer {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const v of b) c = crcTable[(c ^ v) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw.set(px(x, y), y * (w * 4 + 1) + 1 + x * 4);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const RED: [number, number, number, number] = [200, 30, 30, 255];
const WHITE: [number, number, number, number] = [255, 255, 255, 255];
/** Legende mit Inhalt: weiße Fläche mit rotem Kästchen */
const legendPng = (w = 120, h = 60) => png(w, h, (x, y) => (x > 4 && x < 16 && y > 4 && y < 16 ? RED : WHITE));
const XML_ERROR = Buffer.from('<?xml version="1.0"?><ServiceExceptionReport><ServiceException code="OperationNotSupported">GetLegendGraphic</ServiceException></ServiceExceptionReport>');

const cfg = (over: Partial<AppConfig> = {}) => ({ mapboxPublicToken: 'pk.test', publicBaseUrl: 'http://localhost:8787', offlineLayers: false, filesDir: fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-leg-')), ...over }) as unknown as AppConfig;
const layer = (id: string): CatalogLayer => layerCatalog(cfg()).find((l) => l.layerId === id)!;
/** Katalogebene mit einer Legende „aus dem Dienst“ – seit Dok. 56 §2 nur noch für den Prüflauf (allowServiceImages) */
const svc = (id: string, legend: CatalogLayer['legend'] = {}): CatalogLayer => ({ ...layer(id), legend });
const NIGHT = [
  { color: '#b8d6d1', label: '50–54 dB(A)' },
  { color: '#e2f2bf', label: '55–59 dB(A)' },
  { color: '#f3c683', label: '60–64 dB(A)' },
  { color: '#cd463e', label: '65–69 dB(A)' },
  { color: '#75085c', label: '> 70 dB(A)' },
];

/** Ersatz-fetch: Antwort je Abfrage; merkt sich die Adressen */
function fake(answer: (url: URL) => { body: Buffer; type?: string; status?: number } | Error): LegendDeps & { urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    allowServiceImages: true,
    fetch: async (url, init) => {
      urls.push(url);
      expect(init.redirect).toBe('error');
      const a = answer(new URL(url));
      if (a instanceof Error) throw a;
      const status = a.status ?? 200;
      return { ok: status >= 200 && status < 300, status, headers: { get: (n: string) => (n.toLowerCase() === 'content-type' ? (a.type ?? 'image/png') : null) }, arrayBuffer: async () => new Uint8Array(a.body).buffer as ArrayBuffer };
    },
  };
}

beforeEach(() => clearLegendCache());

describe('Legenden-Adresse: nur aus dem Katalog', () => {
  it('WMS: je Layername ein GetLegendGraphic an Host und Pfad des Katalogeintrags', () => {
    const reqs = legendRequests(layer('germany-road-noise-lden'), cfg());
    expect(reqs.map((r) => (r.kind === 'wms' ? r.name : ''))).toEqual(['27', '30']);
    const u = new URL(reqs[0]!.url);
    expect(`${u.origin}${u.pathname}`).toBe('https://datahub.uba.de/server/services/VeLa/LK/MapServer/WMSServer');
    expect(Object.fromEntries(u.searchParams)).toEqual({ service: 'WMS', request: 'GetLegendGraphic', version: '1.3.0', format: 'image/png', layer: '27', sld_version: '1.1.0' });
    // WMS 1.1.1 ohne sld_version
    expect(new URL(legendRequests(layer('by-dop'), cfg())[0]!.url).searchParams.get('sld_version')).toBeNull();
  });

  it('ArcGIS-Export: /legend?f=json desselben MapServers mit den gezeigten Layern; Kachelebenen (Mapbox) ohne Abfrage', () => {
    expect(legendRequests(layer('saxony-flood-zones'), cfg())).toEqual([{ kind: 'arcgis', url: 'https://luis.sachsen.de/arcgis/rest/services/wasser/ueg_uegef/MapServer/legend?f=json', show: ['0', '1'] }]);
    expect(legendRequests(layer('mapbox-satellite'), cfg())).toEqual([]);
  });

  it('jede Abfrage aller Katalogebenen bleibt auf dem Host der Ebene (https)', () => {
    for (const l of layerCatalog(cfg())) {
      const host = new URL(l.serviceUrl.replace('{bbox-epsg-3857}', '0')).host;
      for (const r of legendRequests(l, cfg())) {
        expect(new URL(r.url).host, l.layerId).toBe(host);
        expect(new URL(r.url).protocol).toBe('https:');
      }
    }
  });
});

describe('PNG-Prüfung', () => {
  it('Größe, leeres Bild (einfarbig oder durchsichtig), Bild mit Inhalt', () => {
    expect(pngSize(legendPng(120, 60))).toEqual({ width: 120, height: 60 });
    expect(pngSize(XML_ERROR)).toBeNull();
    expect(isBlankPng(png(35, 5, () => WHITE))).toBe(true);
    expect(isBlankPng(png(20, 20, () => [0, 0, 0, 0]))).toBe(true);
    expect(isBlankPng(png(20, 20, (x) => [x, 0, 0, 0]))).toBe(true);
    expect(isBlankPng(legendPng())).toBe(false);
    // die Vorschau-Prüfung der Kartenbilder arbeitet unverändert
    expect(isFullyTransparent(png(8, 8, () => [0, 0, 0, 0]))).toBe(true);
    expect(isFullyTransparent(png(8, 8, (x, y) => (x === 7 && y === 7 ? RED : [0, 0, 0, 0])))).toBe(false);
  });

  it('checkLegendPng: Fehlermeldung, riesiges Bild, leeres Bild', () => {
    expect(checkLegendPng(legendPng(), 'image/png')).toEqual({ ok: true, width: 120, height: 60 });
    expect(checkLegendPng(XML_ERROR, 'text/xml')).toEqual({ ok: false, issue: 'Dienst bietet keine Legende an (Fehlermeldung statt Bild)' });
    expect(checkLegendPng(legendPng(300, LEGEND_LIMITS.maxHeight + 1), 'image/png')).toMatchObject({ ok: false, issue: expect.stringContaining('zu groß') });
    expect(checkLegendPng(png(35, 5, () => WHITE), 'image/png')).toEqual({ ok: false, issue: 'leeres Legendenbild' });
  });
});

describe('Legende einer Ebene', () => {
  it('aus dem Dienst: Bilder als data:-URL, gleiche Bilder mehrerer Layer nur einmal', async () => {
    const deps = fake(() => ({ body: legendPng(108, 108) }));
    const g = await fetchLayerLegend(svc('germany-road-noise-lden', { title: 'Lärmpegelklasse Lden' }), cfg(), deps);
    expect(deps.urls).toHaveLength(2);
    expect(g).toMatchObject({ layerId: 'germany-road-noise-lden', origin: 'service', title: 'Lärmpegelklasse Lden', entries: [] });
    expect(g.images).toHaveLength(1);
    expect(g.images[0]).toMatchObject({ width: 108, height: 108 });
    expect(g.images[0]!.src.startsWith('data:image/png;base64,')).toBe(true);
    expect(g.serviceIssue).toBeUndefined();
  });

  it('Dienst liefert nichts Brauchbares (Fehler, leer, riesig, nicht erreichbar): hinterlegte Lärmpegelklassen in dB aus dem Katalog', async () => {
    for (const bad of [() => ({ body: XML_ERROR, type: 'text/xml' }), () => ({ body: png(100, 100, () => WHITE) }), () => ({ body: legendPng(380, 2580) }), () => ({ body: Buffer.alloc(0), status: 503 }), () => new Error('ECONNREFUSED')]) {
      const g = await fetchLayerLegend(svc('germany-road-noise-night', { title: 'Lärmpegelklasse Lnight', classes: NIGHT }), cfg(), fake(bad as never));
      expect(g.origin).toBe('catalog');
      expect(g.entries.map((e) => e.label)).toEqual(['50–54 dB(A)', '55–59 dB(A)', '60–64 dB(A)', '65–69 dB(A)', '> 70 dB(A)']);
      expect(g.entries.every((e) => /^#[0-9a-f]{6}$/.test(e.color ?? ''))).toBe(true);
      expect(g.serviceIssue).toBeTruthy();
    }
  });

  it('ohne Ersatz im Katalog: klarer Hinweis „keine Legende vom Dienst“ mit Grund', async () => {
    const g = await fetchLayerLegend(svc('be-fnp'), cfg(), fake(() => ({ body: XML_ERROR, type: 'text/xml' })));
    expect(g).toMatchObject({ origin: 'none', entries: [], images: [], note: 'Keine Legende vom Dienst.' });
    expect(g.serviceIssue).toContain('Fehlermeldung statt Bild');
  });

  it('Symbol ohne Beschriftung (18 × 18 px): Text aus dem Katalog; leere Symbole entfallen', async () => {
    const deps = fake((u) => ({ body: ['15', '18', '21'].includes(u.searchParams.get('layer')!) ? png(18, 18, () => WHITE) : png(18, 18, (x, y) => (x === 0 || y === 0 || x === 17 || y === 17 ? RED : WHITE)) }));
    const g = await fetchLayerLegend(svc('nw-brw', { labels: { '14': 'Bodenrichtwertzone', '17': 'Bodenrichtwertzone', '20': 'Bodenrichtwertzone' } }), cfg(), deps);
    expect(deps.urls).toHaveLength(6);
    // drei gleiche Symbole → eine Zeile
    expect(g.origin).toBe('service');
    expect(g.entries).toHaveLength(1);
    expect(g.entries[0]).toMatchObject({ label: 'Bodenrichtwertzone' });
    expect(g.entries[0]!.image!.startsWith('data:image/png;base64,')).toBe(true);
    expect(g.serviceIssue).toContain('15: leeres Legendenbild');
  });

  it('bewusst ohne Legende bzw. Legende aus dem Katalog: kein Abruf', async () => {
    const deps = fake(() => ({ body: legendPng() }));
    expect(await fetchLayerLegend(layer('sn-dop'), cfg(), deps)).toMatchObject({ origin: 'none', note: 'Luftbild (Foto) – keine Legende.' });
    const rain = await fetchLayerLegend(layer('germany-heavy-rain-hazard'), cfg(), deps);
    expect(rain.origin).toBe('catalog');
    expect(rain.entries).toHaveLength(6);
    expect(rain.entries[0]).toEqual({ label: '10 bis < 30 cm', color: '#ccecff', shape: 'fill' });
    expect((await fetchLayerLegend(layer('bb-flurstuecke'), cfg(), deps)).entries[0]).toMatchObject({ color: '#000000', shape: 'line' });
    expect(deps.urls).toEqual([]);
  });

  it('ArcGIS-Legende: Symbole mit Text der gezeigten Layer; ohne Text der Name des Layers', async () => {
    const img = png(20, 20, () => RED).toString('base64');
    const doc = JSON.stringify({
      layers: [
        { layerId: 0, layerName: 'ueberschwemmungsgefaehrdete_Gebiete', legend: [{ label: '§ 75 Abs. 1 Nr. 1 SächsWG', imageData: img, contentType: 'image/png' }, { label: '', imageData: img, contentType: 'image/png' }] },
        { layerId: 1, layerName: 'festgesetzt', legend: [{ label: 'festgesetzt', imageData: img, contentType: 'image/png' }, { label: 'x', imageData: '<script>', contentType: 'image/png' }, { label: 'y', imageData: img, contentType: 'image/svg+xml' }] },
        { layerId: 7, layerName: 'nicht gezeigt', legend: [{ label: 'fremd', imageData: img, contentType: 'image/png' }] },
      ],
    });
    expect(parseArcgisLegend(doc, ['0', '1'])!.map((e) => e.label)).toEqual(['§ 75 Abs. 1 Nr. 1 SächsWG', 'ueberschwemmungsgefaehrdete Gebiete', 'festgesetzt']);
    expect(parseArcgisLegend('<html>', ['0'])).toBeNull();
    const g = await fetchLayerLegend(svc('saxony-flood-zones'), cfg(), fake(() => ({ body: Buffer.from(doc), type: 'application/json' })));
    expect(g).toMatchObject({ origin: 'service', images: [] });
    expect(g.entries).toHaveLength(3);
  });

  it('Kartendienste abgeschaltet: kein Abruf, Kataloglegende bzw. Hinweis', async () => {
    const deps = fake(() => ({ body: legendPng() }));
    const g = await fetchLayerLegend(layer('germany-road-noise-lden'), cfg({ offlineLayers: true }), deps);
    expect(g.origin).toBe('catalog');
    expect(deps.urls).toEqual([]);
  });
});

describe('Zwischenspeicher und Route', () => {
  it('Standard (Dok. 56 §2): nur Vektorlegenden aus dem Katalog, kein Abruf beim Dienst, keine Legendenbilder', async () => {
    const c = cfg();
    const urls: string[] = [];
    const deps: LegendDeps = { fetch: async (url) => (urls.push(url), Promise.reject(new Error('kein Abruf erwartet'))) };
    const got = await layerLegends(c, ['germany-radon-bfs', 'gibt-es-nicht', 'germany-radon-bfs', 'de-zensus-miete'], deps);
    expect(got.map((g) => g.layerId)).toEqual(['germany-radon-bfs', 'de-zensus-miete']);
    expect(got.every((g) => g.origin === 'catalog' && g.images.length === 0 && g.entries.length > 0)).toBe(true);
    expect(urls).toEqual([]);
    // Ebene ohne Klassen im Katalog: Hinweis statt Bild des Dienstes
    const plain = await fetchLayerLegend(svc('germany-radon-bfs'), c, deps);
    expect(plain).toMatchObject({ origin: 'none', images: [] });
    expect(urls).toEqual([]);
  });

  it('jede Katalogebene außer Luftbildern und Grundkarten hat eine Vektorlegende', () => {
    const missing = layerCatalog(cfg())
      .filter((l) => l.legend?.from !== 'none')
      .filter((l) => !(l.legend?.classes?.length))
      .map((l) => l.layerId);
    expect(missing).toEqual([]);
  });

  describe('GET /api/mapbox/layer-legend', () => {
    const PASSWORD = 'demo-password-123';
    let ctx: Ctx;
    let app: ReturnType<typeof createApp>;
    let filesDir: string;
    beforeAll(() => {
      filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-leg-route-'));
      ctx = createContext({ dbPath: ':memory:', filesDir, seedPassword: PASSWORD, cookieSecure: false, offlineLayers: true, anthropicApiKey: null }, { seed: true });
      app = createApp(ctx);
    });
    afterAll(() => {
      closeContext(ctx);
      fs.rmSync(filesDir, { recursive: true, force: true });
    });

    it('nur angemeldet; nennt Ids, nie URLs – unbekannte und unzulässige Angaben entfallen', async () => {
      await request(app).get('/api/mapbox/layer-legend').query({ layerIds: 'sn-dop' }).expect(401);
      const login = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: PASSWORD }).expect(200);
      const h = { Authorization: `Bearer ${login.body.accessToken as string}` };
      const r = await request(app).get('/api/mapbox/layer-legend').query({ layerIds: 'germany-heavy-rain-hazard,sn-dop,https://example.org/wms,../etc,unbekannt' }).set(h).expect(200);
      expect(r.body.map((g: { layerId: string; origin: string }) => [g.layerId, g.origin])).toEqual([['germany-heavy-rain-hazard', 'catalog'], ['sn-dop', 'none']]);
      expect((await request(app).get('/api/mapbox/layer-legend').set(h).expect(200)).body).toEqual([]);
    });
  });
});
