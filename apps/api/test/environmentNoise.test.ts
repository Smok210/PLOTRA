/**
 * Lärmkarten (Dok. 49 U1, UMW-L6–L8): Klassen-Parser, Antworten des UBA-Dienstes (aufgezeichnete Fixtures, nie Live-Dienste),
 * Eigenabschirmung (Hof, Rückseite), La/LPB/Lnight, Zeitgrenze und Wiederholung der WMS-Abfrage, Ausfall des Dienstes → Rückfall mit
 * Grund, Rückfall ohne Umweltwerte im Grundriss-Dienst.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyEnvironment, buildingFacades, buildingFootprints, clearEnvironmentCache, computeEnvironment, envQueryOf } from '../src/lib/environment/index.js';
import {
  NOISE_LAYER_GROUPS, SHIELDING_DB, UBA_NOISE_ATTRIBUTION, classOfLpb, energySum, isJointEnd, laOfSide, levelsOfFeatures, lpbOfLa, noiseForFacades, parseNoiseClass, probePoints,
} from '../src/lib/environment/noise.js';
import { getFeatureInfoUrl, lonLatToWebMercator, localToLonLat, parseGeoJsonFeatureInfo, settleLimited, wmsGetFeatureInfo, WmsQueryError } from '../src/lib/environment/wmsQuery.js';
import { closeContext, createApp, createContext } from '../src/app.js';
import { hasEnvironmentValues, setFloorplanOverride, withoutEnvironmentValues, type FloorplanModule } from '../src/lib/floorplans.js';
import { DEMO_EMAIL } from '../src/seed.js';
import type { EnvDeps, EnvQuery } from '../src/lib/environment/types.js';
import { toLocal, type LonLat } from '../src/lib/geo.js';

const FX = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/environment/noise');
const fx = (name: string) => fs.readFileSync(path.join(FX, name), 'utf8');
const BLR = fx('ballungsraum-strasse-schiene.json');
const BLR_EDGE = fx('ballungsraum-klassengrenze.json');
const HLQ = fx('hauptverkehr-strasse-schiene.json');
const EMPTY = fx('leer.json');
const REF: LonLat = [13.7358048, 51.0638099];

const res = (text: string, status = 200) => ({ ok: status >= 200 && status < 300, status, text: async () => text });
/** Punkt einer Abfrage in Projekt-Koordinaten (Mitte der BBOX, EPSG:3857 → WGS84 → lokal) */
function pointOf(url: string): { x: number; y: number; layers: string } {
  const u = new URL(url);
  const [x0, y0, x1, y1] = u.searchParams.get('BBOX')!.split(',').map(Number) as [number, number, number, number];
  const mx = (x0 + x1) / 2;
  const my = (y0 + y1) / 2;
  const lon = (mx / 6378137) * (180 / Math.PI);
  const lat = (2 * Math.atan(Math.exp(my / 6378137)) - Math.PI / 2) * (180 / Math.PI);
  const p = toLocal([lon, lat], REF);
  return { ...p, layers: u.searchParams.get('QUERY_LAYERS')! };
}
const isHlq = (layers: string) => layers === NOISE_LAYER_GROUPS[1].layers.join(',');

/** Ersatz-fetch: Antwort je Punkt und Ebenengruppe; zählt Abfragen */
function fakeDeps(answer: (p: { x: number; y: number; hlq: boolean }) => string | number | Error): EnvDeps & { urls: string[] } {
  const urls: string[] = [];
  return {
    urls,
    timeoutMs: 1000,
    fetch: async (url) => {
      urls.push(url);
      const p = pointOf(url);
      const a = answer({ x: p.x, y: p.y, hlq: isHlq(p.layers) });
      if (a instanceof Error) throw a;
      if (typeof a === 'number') return res('<html>Fehler</html>', a);
      return res(a);
    },
  };
}

/** Zeile 30 × 12 m entlang x (Nordseite = links, Südseite = rechts) */
const row = () => ({
  id: 'b1',
  footprint: { type: 'polyline', width: 12 },
  transformation: { position: { x: 0, y: 0 }, rotation: 0 },
  detailing: { type: 'detailed', blocks: [{ centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }], numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3 }] },
});

/** geschlossener Blockrand 60 × 60 m (Mittellinie), vier Blöcke gegen den Uhrzeigersinn: links = Hof */
const ring = () => {
  const P = [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 60 }, { x: 0, y: 60 }];
  return {
    id: 'r1',
    footprint: { type: 'polyline', width: 12, points: [...P, P[0]] },
    transformation: { position: { x: 0, y: 0 }, rotation: 0 },
    detailing: { type: 'detailed', blocks: P.map((p, i) => ({ centerline: [p, P[(i + 1) % 4]!], numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3 })) },
  };
};

const query = (b: Record<string, unknown>): EnvQuery => ({ ref: REF, facades: buildingFacades(b), footprints: buildingFootprints(b), context: [], own: [] });

describe('UMW-L6 Klassen-Parser und Antworten des UBA-Dienstes', () => {
  it('Lärmpegelklassen: Klassenobergrenze als Pegel, offene Klasse > 75 mit 79 angesetzt, Unbekanntes null', () => {
    expect(parseNoiseClass('Lden6569')).toEqual({ metric: 'lden', lo: 65, hi: 69, open: false, db: 69 });
    expect(parseNoiseClass('Lnight5054')).toEqual({ metric: 'lnight', lo: 50, hi: 54, open: false, db: 54 });
    expect(parseNoiseClass('LdenGreaterThan75')).toEqual({ metric: 'lden', lo: 75, hi: 79, open: true, db: 79 });
    expect(parseNoiseClass('LnightGreaterThan70')?.db).toBe(74);
    for (const x of ['', 'Lden', 'Lden7065', 'foo', 42, null]) expect(parseNoiseClass(x)).toBeNull();
  });

  it('Antwort lesen: je Quelle und Größe die höchste Klasse (an Klassengrenzen mehrere Flächen → die höhere)', () => {
    const blr = levelsOfFeatures(parseGeoJsonFeatureInfo(BLR));
    expect(blr.road?.lden?.db).toBe(69);
    expect(blr.road?.lnight?.db).toBe(59);
    expect(blr.rail?.lden?.db).toBe(64);
    expect(blr.rail?.lnight?.db).toBe(64);
    const edge = levelsOfFeatures(parseGeoJsonFeatureInfo(BLR_EDGE));
    expect(edge.rail?.lden?.db).toBe(74);
    expect(edge.rail?.lnight?.db).toBe(69);
    expect(edge.road).toBeUndefined();
    const hlq = levelsOfFeatures(parseGeoJsonFeatureInfo(HLQ));
    expect(hlq.rail?.lden?.db).toBe(69);
    expect(hlq.rail?.lnight?.db).toBe(64);
    expect(parseGeoJsonFeatureInfo(EMPTY)).toEqual([]);
  });

  it('keine FeatureCollection (Fehlerseite, ServiceException) → WmsQueryError parse', () => {
    expect(() => parseGeoJsonFeatureInfo('<?xml version="1.0"?><ServiceExceptionReport/>')).toThrow(WmsQueryError);
    expect(() => parseGeoJsonFeatureInfo('{"type":"Feature"}')).toThrow(/FeatureCollection/);
  });

  it('GetFeatureInfo-URL: WMS 1.3.0, EPSG:3857, geo+json, 5 Merkmale; Umrechnung lokal ↔ WGS84 ↔ Web-Mercator', () => {
    const at = localToLonLat({ x: 100, y: -50 }, REF);
    const back = toLocal(at, REF);
    expect(back.x).toBeCloseTo(100, 2);
    expect(back.y).toBeCloseTo(-50, 2);
    const m = lonLatToWebMercator(REF);
    expect(m.x).toBeCloseTo(1529062.8, 0);
    expect(m.y).toBeCloseTo(6632588.7, 0);
    const u = new URL(getFeatureInfoUrl({ url: 'https://example.invalid/WMSServer', layers: ['27', '26'], at: REF }));
    expect(Object.fromEntries(u.searchParams)).toMatchObject({ SERVICE: 'WMS', VERSION: '1.3.0', REQUEST: 'GetFeatureInfo', CRS: 'EPSG:3857', QUERY_LAYERS: '27,26', INFO_FORMAT: 'application/geo+json', FEATURE_COUNT: '5', I: '1', J: '1' });
  });
});

describe('UMW-L8 maßgeblicher Außenlärmpegel', () => {
  it('Straße und Schiene: Nachtregel, Schiene −5 dB, energetische Summe; LPB und Klasse', () => {
    // Straße Lden 69/Lnight 59: Differenz 10 → La 72; Schiene 69/64 → −5 dB → 64/59, Differenz 5 < 10 → 59 + 13 = 72
    const r = laOfSide({ road: { lden: 69, lnight: 59 }, rail: { lden: 69, lnight: 64 } })!;
    expect(r.perSource).toEqual({ road: 72, rail: 72 });
    expect(r.la).toBe(75);
    expect(r.lnight).toBe(65);
    expect(r.lden).toBe(72);
    expect(lpbOfLa(r.la)).toBe('V');
    expect(classOfLpb('V')).toBe('very_loud');
    expect([55, 60, 60.1, 65, 70, 75, 80, 80.1].map(lpbOfLa)).toEqual(['I', 'II', 'III', 'III', 'IV', 'V', 'VI', 'VII']);
    expect(classOfLpb('II')).toBe('quiet');
    expect(classOfLpb('III')).toBe('moderate');
    expect(classOfLpb('IV')).toBe('loud');
    expect(energySum([60, 60])).toBeCloseTo(63.01, 2);
    expect(laOfSide({})).toBeNull();
  });
});

describe('Anbieter Lärm mit eingespielten Antworten', () => {
  it('Zeile: Nordseite laut aus der Karte, Südseite ohne Kartenwert → Rückseite −10 dB (höchstens unter der Schwelle); Stirnseiten −3 dB', async () => {
    // laut nur vor der Nordfassade (Stützpunkte bei y = 9), sonst nichts kartiert
    const deps = fakeDeps(({ y, hlq }) => (y > 7 ? (hlq ? HLQ : BLR) : EMPTY));
    const r = await noiseForFacades(query(row()), deps);
    expect(r.sources.map((s) => s.ok)).toEqual([true, true]);
    expect(r.sources[0]!.attribution).toBe(UBA_NOISE_ATTRIBUTION);
    const sn = r.value![0]!.sideNoise!;
    // Nordseite: Straße 69/59, Schiene max(64, 69)/max(64, 64) → La 75, Lnight 65
    expect(sn.left).toMatchObject({ levelDbA: 75, levelNightDbA: 65, levelDenDbA: 72, lpb: 'V', class: 'very_loud' });
    expect(sn.left!.source_de).toContain('Lärmkarte UBA 2022');
    expect(sn.left!.source_de).toContain('orientierend');
    expect(sn.left!.detail).toMatchObject({ kind: 'exposed', shielding: null, note_de: 'orientierend, ersetzt kein Gutachten', rwGesDb: 45 });
    // Südseite: Karte leer → min(54, 69 − 10) = 54 bzw. min(49, 59 − 10) = 49 je Quelle
    expect(sn.right!.detail).toMatchObject({ kind: 'exposed', shielding: { kind: 'rueckseite', db: -SHIELDING_DB.rueckseite } });
    expect((sn.right!.detail as { sources: Record<string, { lden: number; lnight: number }> }).sources.road).toMatchObject({ lden: 54, lnight: 49 });
    // Straße 54/49: Differenz 5 < 10 → 49 + 13 = 62; Schiene −5 → 49/44 → 57; Summe 63,2 dB = LPB III (Nachtregel, konservativ)
    expect(sn.right!.levelDbA).toBe(63.2);
    expect(sn.right!.class).toBe('moderate');
    expect(sn.right!.levelNightDbA).toBe(52);
    // Stirnseiten: Karte leer → lauteste Längsseite − 3 dB, höchstens Schwelle − 1
    expect(sn.start!.detail).toMatchObject({ shielding: { kind: 'stirnseite', db: -3 } });
    expect((sn.start!.detail as { sources: Record<string, { lden: number }> }).sources.rail!.lden).toBe(54);
  });

  it('geschlossener Ring: Hofseiten nie abgefragt, lauteste Außenfassade − 20 dB; Abfragen gebündelt (langsame Gruppe je Seite einmal)', async () => {
    const b = ring();
    const deps = fakeDeps(({ hlq }) => (hlq ? HLQ : BLR));
    const r = await noiseForFacades(query(b), deps);
    // kein Stützpunkt im Hof (Innenfläche 12 < x,y < 48 der Mittellinie minus halbe Tiefe)
    for (const u of deps.urls) {
      const p = pointOf(u);
      expect(p.x > 6 && p.x < 54 && p.y > 6 && p.y < 54, `Hofpunkt ${p.x},${p.y}`).toBe(false);
    }
    const hlqCalls = deps.urls.filter((u) => isHlq(pointOf(u).layers)).length;
    expect(hlqCalls).toBe(4);
    expect(r.value).toHaveLength(4);
    for (const be of r.value!) {
      expect(be.sideNoise!.right!.detail).toMatchObject({ kind: 'exposed' });
      expect(be.sideNoise!.right!.levelDbA).toBe(75);
      const hof = be.sideNoise!.left!;
      expect(hof.detail).toMatchObject({ kind: 'hof', shielding: { kind: 'hof', db: -20 } });
      // Straße 49/39 → La 52, Schiene 49/44 → 39 + 13 = 52 → 55,0 dB (LPB I); Lnight 39 ⊕ 44 = 45,2 → 45
      expect(hof.levelDbA).toBe(55);
      expect(hof.lpb).toBe('I');
      expect(hof.class).toBe('quiet');
      expect(hof.levelNightDbA).toBe(45);
      expect(hof.source_de).toContain('Hofseite -20 dB');
      // Stöße zwischen den Blöcken sind keine Fassaden
      expect(be.sideNoise!.start).toBeUndefined();
      expect(be.sideNoise!.end).toBeUndefined();
    }
  });

  it('nichts kartiert: keine Werte (nicht „ruhig“), Hinweis; die bisherigen Annahmen gelten', async () => {
    const r = await noiseForFacades(query(ring()), fakeDeps(() => EMPTY));
    expect(r.value).toBeUndefined();
    expect(r.sources.every((s) => s.ok)).toBe(true);
    expect(r.notes_de!.join(' ')).toMatch(/nichts kartiert.*nicht „ruhig“/);
  });

  it('Ausfall des Dienstes: keine Werte, Quelle mit Grund; computeEnvironment speichert nicht, applyEnvironment lässt das Gebäude unverändert', async () => {
    clearEnvironmentCache();
    const deps = fakeDeps(() => 503);
    const r = await noiseForFacades(query(row()), { ...deps }, { retries: 1 });
    expect(r.value).toBeUndefined();
    expect(r.sources.every((s) => !s.ok)).toBe(true);
    expect(r.sources[0]!.reason_de).toMatch(/HTTP 503.*Dienst nicht erreichbar, es gelten die bisherigen Annahmen/);
    // je Abfrage 1 + 1 Wiederholung
    const asks = new Set(deps.urls).size;
    expect(deps.urls.length).toBe(2 * asks);
    const b = row();
    const env = await computeEnvironment(envQueryOf({ context_buildings: '[]' }, REF, b), fakeDeps(() => new Error('ECONNREFUSED')));
    expect(env.blocks).toEqual([]);
    expect(env.sources.some((s) => !s.ok && /Netzfehler/.test(s.reason_de ?? ''))).toBe(true);
    expect(applyEnvironment(b, env)).toEqual(b);
  });

  it('teilweiser Ausfall: Fassade ohne Antwort der langsamen Gruppe bleibt ohne Wert (keine Unterschätzung), Hinweis', async () => {
    const r = await noiseForFacades(query(row()), fakeDeps(({ y, hlq }) => (hlq && y < 7 ? 500 : y > 7 ? (hlq ? HLQ : BLR) : EMPTY)), { retries: 0 });
    expect(r.sources[1]!.ok).toBe(false);
    expect(r.notes_de!.join(' ')).toMatch(/ohne vollständige Kartenabfrage/);
    const sn = r.value![0]!.sideNoise!;
    expect(sn.left!.levelDbA).toBe(75);
    // Südseite ohne vollständige Abfrage: kein Kartenwert, keine Rückseitenableitung
    expect(sn.right).toBeUndefined();
  });

  it('Werte gelangen über applyEnvironment in die Blockdaten (ohne Herleitung), eigene Angabe hat Vorrang', async () => {
    clearEnvironmentCache();
    const b = row();
    (b.detailing.blocks[0] as Record<string, unknown>)['sideNoise'] = { right: { class: 'moderate', source_de: 'manuell' } };
    const env = await computeEnvironment(envQueryOf({ context_buildings: '[]' }, REF, b), fakeDeps(({ y, hlq }) => (y > 7 ? (hlq ? HLQ : BLR) : EMPTY)));
    const out = applyEnvironment(b, env) as ReturnType<typeof row>;
    const sn = (out.detailing.blocks[0] as Record<string, unknown>)['sideNoise'] as Record<string, Record<string, unknown>>;
    expect(sn['right']).toEqual({ class: 'moderate', source_de: 'manuell' });
    expect(sn['left']).toMatchObject({ levelDbA: 75, levelNightDbA: 65, levelDenDbA: 72, lpb: 'V' });
    expect(sn['left']!['detail']).toBeUndefined();
  });

  it('Stützpunkte: 1–4 je Abschnitt 3 m vor der Fassade, nicht in eigenen Baukörpern', () => {
    const b = row();
    const f = buildingFacades(b);
    const left = f.find((s) => s.side === 'left')!;
    const pts = probePoints(left, buildingFootprints(b));
    expect(pts.length).toBe(4);
    for (const p of pts) expect(p.y).toBeCloseTo(9, 6);
    // Stoß an der Ecke des Rings (Stirnseitenmitten fallen zusammen) bzw. an der Längsseite eines anderen Blocks: keine Fassade
    const rf = buildingFacades(ring());
    for (const e of rf.filter((s) => s.side === 'start' || s.side === 'end')) expect(isJointEnd(e, rf)).toBe(true);
    const t = { ...row(), detailing: { type: 'detailed', blocks: [row().detailing.blocks[0]!, { centerline: [{ x: 15, y: 6 }, { x: 15, y: 30 }], numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3 }] } };
    const tf = buildingFacades(t);
    expect(isJointEnd(tf.find((s) => s.blockIndex === 1 && s.side === 'start')!, tf)).toBe(true);
    expect(isJointEnd(tf.find((s) => s.blockIndex === 1 && s.side === 'end')!, tf)).toBe(false);
    expect(isJointEnd(tf.find((s) => s.blockIndex === 0 && s.side === 'start')!, tf)).toBe(false);
  });
});

describe('WMS-Abfrage: Zeitgrenze, Wiederholung, Parallelität', () => {
  const q = { url: 'https://example.invalid/WMSServer', layers: ['27'], at: REF };

  it('Wiederholung nach HTTP 503, dann Erfolg; 4xx ohne Wiederholung', async () => {
    let n = 0;
    const ok = await wmsGetFeatureInfo({ timeoutMs: 1000, fetch: async () => (++n === 1 ? res('', 503) : res(BLR)) }, q, { retries: 2 });
    expect(n).toBe(2);
    expect(ok.length).toBe(4);
    let m = 0;
    await expect(wmsGetFeatureInfo({ timeoutMs: 1000, fetch: async () => (m++, res('', 404)) }, q, { retries: 2 })).rejects.toMatchObject({ reason: 'http' });
    expect(m).toBe(1);
  });

  it('Zeitgrenze je Versuch: hängende Antwort → timeout nach allen Versuchen', async () => {
    let n = 0;
    const hang: EnvDeps['fetch'] = (_u, init) => {
      n++;
      return new Promise((_r, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))));
    };
    await expect(wmsGetFeatureInfo({ timeoutMs: 20, fetch: hang }, q, { retries: 1 })).rejects.toMatchObject({ reason: 'timeout' });
    expect(n).toBe(2);
  });

  it('settleLimited: höchstens n gleichzeitig, Ergebnisse in Eingabereihenfolge', async () => {
    let active = 0;
    let peak = 0;
    const tasks = Array.from({ length: 9 }, (_, i) => async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      if (i === 4) throw new Error('x');
      return i;
    });
    const out = await settleLimited(tasks, 3);
    expect(peak).toBe(3);
    expect(out.map((o) => (o.status === 'fulfilled' ? o.value : 'E'))).toEqual([0, 1, 2, 3, 'E', 5, 6, 7, 8]);
  });
});

describe('Grundriss-Dienst: Rückfall ohne Umweltwerte', () => {
  it('erkennt Umweltwerte am Block und entfernt nur sie (Tags und Geometrie bleiben)', () => {
    const g = { centerline: [{ x: 0, y: 0 }, { x: 1, y: 0 }], width: 12, numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3, sideTags: { left: ['street'] }, sideNoise: { left: { levelDbA: 70 } }, sideSun: { left: { hours21Mar: 3 } }, hazards: { floodHQ100: true } };
    expect(hasEnvironmentValues(g)).toBe(true);
    const s = withoutEnvironmentValues(g);
    expect(hasEnvironmentValues(s)).toBe(false);
    expect(s).toEqual({ centerline: g.centerline, width: 12, numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3, sideTags: { left: ['street'] } });
    expect(g.sideNoise).toBeDefined();
  });
});

describe('Grundriss-Dienst: Block mit Umweltwerten ohne Plan → dieselbe Teilung ohne sie', () => {
  /** Ersatz-Generator: Eingaben mit Lärmwerten liefern keine Variante, ohne liefern sie eine */
  const calls: string[] = [];
  type G = { centerline: { x: number; y: number }[]; sideNoise?: unknown };
  const stub: FloorplanModule = {
    blocksOfBuilding: (b) => ((b as { detailing: { blocks: G[] } }).detailing.blocks ?? []).map((bl) => ({
      centerline: bl.centerline, width: 12, numberOfFloors: 4, firstFloorHeight: 3, floorHeight: 3, ...(bl.sideNoise ? { sideNoise: bl.sideNoise } : {}),
    })),
    blockToGenInputs: (g) => ({ ok: true, split: false, parts: [{ input: { env: hasEnvironmentValues(g) }, frame: {} }] }),
    combinePlans: (plans, c) => ({ ...plans[0]!, buildingId: c.buildingId, blockIndex: c.blockIndex, attribution: c.attribution }),
    createServerGenerator: () => ({
      generate: (input) => {
        const env = (input as { env: boolean }).env;
        calls.push(env ? 'mit' : 'ohne');
        const result = new Promise<{ variants: unknown[]; stats: { safetyBrakeHit?: boolean } }>((r) => setTimeout(() => r({ variants: env ? [] : [{ k: 'ohne' }], stats: {} }), 2));
        return { result, onProgress: () => () => {}, cancel: () => {} };
      },
      dispose: () => {},
    }),
    resultToDTO: (r, _f, c) => ({ schema: 'plotra-floorplan/1', buildingId: c.buildingId, blockIndex: c.blockIndex, notice_de: r.variants.length ? null : 'kein Grundriss', attribution: c.attribution, variants: (r.variants as { k: string }[]).map((v) => ({ key: v.k, aborted: false, conform: true })) }),
    placeDTO: <T,>(dto: T): T => structuredClone(dto),
    attributionText: () => null,
    generatorVersion: () => 'test-env-fallback-1',
    IDENTITY_FRAME: {},
  };

  it('erst mit Lärmwerten (kein Plan), dann ohne (Plan)', async () => {
    setFloorplanOverride(stub);
    const filesDir = fs.mkdtempSync(path.join(os.tmpdir(), 'plotra-env-fallback-'));
    const ctx = createContext({ dbPath: ':memory:', filesDir, contextDelayMs: 20, seedPassword: 'demo-password-123', cookieSecure: false, offlineLayers: true, anthropicApiKey: null, loginPer15Min: 1000, floorplanJobsPerHour: 1000 }, { seed: true });
    try {
      const app = createApp(ctx);
      const userId = (ctx.db.prepare('SELECT id FROM users WHERE email = ?').get(DEMO_EMAIL) as { id: string }).id;
      ctx.db.prepare("UPDATE users SET plan_type = 'PRO', credits_license = 500 WHERE id = ?").run(userId);
      const projectId = (ctx.db.prepare('SELECT project_id AS id FROM project_members WHERE user_id = ? LIMIT 1').get(userId) as { id: string }).id;
      const login = await request(app).post('/api/auth/login').send({ email: DEMO_EMAIL, password: 'demo-password-123' }).expect(200);
      const h = { Authorization: `Bearer ${login.body.accessToken as string}` };
      const building = { id: 'e1', type: 'building', footprint: { type: 'polyline', width: 12 }, detailing: { type: 'detailed', blocks: [{ centerline: [{ x: 0, y: 0 }, { x: 30, y: 0 }], sideNoise: { left: { levelDbA: 75, levelNightDbA: 65 } } }] } };
      const r = await request(app).post('/api/compute/floor-plans').set(h).send({ projectId, building }).expect(202);
      let job = r.body;
      for (let i = 0; i < 300 && ['queued', 'running'].includes(job.status); i++) {
        await new Promise((res2) => setTimeout(res2, 10));
        job = (await request(app).get(`/api/compute/floor-plans/${r.body.id}`).set(h).expect(200)).body;
      }
      expect(calls).toEqual(['mit', 'ohne']);
      expect(job.blocks[0].status).toBe('done');
      expect(job.blocks[0].plan.variants.map((v: { key: string }) => v.key)).toEqual(['ohne']);
    } finally {
      closeContext(ctx);
      setFloorplanOverride(undefined);
      fs.rmSync(filesDir, { recursive: true, force: true });
    }
  });
});
