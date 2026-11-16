// Standortgefahren (Dok. 49, Paket U3) mit aufgezeichneten Antworten der Dienste (test/fixtures/environment/hazards) –
// nie Live-Dienste in Tests. Je Dienst: Treffer, kein Treffer, Ausfall; dazu Werte je Block und Rückfall auf die übrigen Dienste.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  blockProbes, distanceToRings, gfiUrl, hazardsForSite, parseBfgLikelihoods, parseEsriLayersWithHits, parseRadonArea, parseRadonPotential, parseRainDepthM, toLonLat,
} from '../src/lib/environment/hazards.js';
import { applyEnvironment, buildingFacades, buildingFootprints, clearEnvironmentCache, computeEnvironment } from '../src/lib/environment/index.js';
import type { EnvDeps, EnvQuery } from '../src/lib/environment/types.js';
import { toLocal, type LonLat } from '../src/lib/geo.js';

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures/environment/hazards');
const fx = (name: string) => fs.readFileSync(path.join(DIR, name), 'utf8');

/** Antwort je Dienst: Fixture-Name, 'fail' (HTTP 503), 'throw' (Netzfehler) oder Funktion der Abfrage-URL */
type Answer = string | 'fail' | 'throw' | ((url: URL) => string);
interface Script { bfg?: Answer; snL1?: Answer; snL0?: Answer; by?: Answer; rain?: Answer; radonPot?: Answer; radonArea?: Answer; seveso?: Answer }

const QUIET: Required<Script> = {
  bfg: 'bfg-empty.xml', snL1: 'sn-ueg-l1-empty.json', snL0: 'sn-ueg-l0-empty.json', by: 'by-empty.xml', rain: 'rain-nodata.json',
  radonPot: 'radon-potential.json', radonArea: 'radon-area-empty.json', seveso: 'seveso-empty.json',
};

function fakeDeps(script: Script, calls: string[] = []): EnvDeps {
  const s = { ...QUIET, ...script };
  return {
    timeoutMs: 1000,
    fetch: async (raw) => {
      calls.push(raw);
      const u = new URL(raw);
      const host = u.hostname;
      const layer = u.searchParams.get('LAYERS') ?? '';
      const key: keyof Script = host.includes('bafg') ? 'bfg'
        : u.pathname.includes('ueg_uegef') ? (u.pathname.includes('/1/') ? 'snL1' : 'snL0')
        : host.includes('lfu.bayern') ? 'by'
        : host.includes('geodatenzentrum') ? 'rain'
        : layer.includes('radonpotential') ? 'radonPot'
        : layer.includes('radonvorsorge') ? 'radonArea'
        : u.pathname.includes('betriebsbereiche') ? (u.pathname.includes('/1/') ? 'seveso' : 'seveso-other' as keyof Script)
        : 'bfg';
      const a: Answer = (s as Record<string, Answer>)[key] ?? 'seveso-empty.json';
      if (a === 'throw') throw new Error('ECONNRESET');
      if (a === 'fail') return { ok: false, status: 503, text: async () => 'Service Unavailable' };
      const name = typeof a === 'function' ? a(u) : a;
      return { ok: true, status: 200, text: async () => fx(name) };
    },
  };
}

/** zwei Blöcke nebeneinander (West bei x −40, Ost bei x +40) am Standort Leipziger 1 (Dresden, Sachsen) */
const REF_DD: LonLat = [13.7358048, 51.0638099];
const building = () => ({
  id: 'b1',
  footprint: { type: 'polyline', width: 12 },
  transformation: { position: { x: 0, y: 0 }, rotation: 0 },
  detailing: {
    type: 'detailed',
    blocks: [
      { centerline: [{ x: -55, y: 0 }, { x: -25, y: 0 }], numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3 },
      { centerline: [{ x: 25, y: 0 }, { x: 55, y: 0 }], numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3 },
    ],
  },
});
const query = (ref: LonLat = REF_DD): EnvQuery => {
  const b = building();
  return { ref, facades: buildingFacades(b), footprints: buildingFootprints(b), context: [], own: [] };
};
/** Abfrage westlich des Bezugspunkts (Block 1)? WMS: Mitte des BBOX; ArcGIS: erster Ring */
const isWest = (u: URL): boolean => {
  const bbox = u.searchParams.get('BBOX');
  if (bbox) return Number(bbox.split(',')[1]) < REF_DD[0];
  const g = JSON.parse(u.searchParams.get('geometry') ?? '{}') as { rings?: number[][][] };
  return (g.rings?.[0]?.[0]?.[0] ?? 0) < REF_DD[0];
};

describe('Standortgefahren: Antworten lesen', () => {
  it('BfG: Eintrittswahrscheinlichkeiten; Bayern: Ebenen mit Treffer; Starkregen in m; Radon', () => {
    expect(parseBfgLikelihoods(fx('bfg-medium.xml'))).toEqual(['low/extrem', 'medium']);
    expect(parseBfgLikelihoods(fx('bfg-empty.xml'))).toEqual([]);
    expect([...parseEsriLayersWithHits(fx('by-hit.xml'))].sort()).toEqual(['festsetzung', 'hwgf_hq100', 'hwgf_hqextrem']);
    expect(parseEsriLayersWithHits(fx('by-empty.xml')).size).toBe(0);
    expect(parseRainDepthM(JSON.parse(fx('rain-deep.json')))).toBe(0.86);
    expect(parseRainDepthM(JSON.parse(fx('rain-nodata.json')))).toBeNull();
    expect(parseRadonPotential(JSON.parse(fx('radon-potential.json')))).toBe(68.7);
    expect(parseRadonArea(JSON.parse(fx('radon-area-hit.json')))).toBe('Schlettau (Stadt)');
    expect(parseRadonArea(JSON.parse(fx('radon-area-empty.json')))).toBeNull();
  });

  it('Geometrie: Rückprojektion, Stützpunkte je Block (Mittelpunkt + Ecken), Abstand zur Grundfläche', () => {
    const p = toLonLat({ x: 100, y: -50 }, REF_DD);
    const back = toLocal(p, REF_DD);
    expect(back.x).toBeCloseTo(100, 1);
    expect(back.y).toBeCloseTo(-50, 1);
    const probes = blockProbes(query());
    expect(probes.map((b) => b.blockIndex)).toEqual([0, 1]);
    expect(probes[0]!.points).toHaveLength(5);
    expect(distanceToRings({ x: -40, y: 0 }, probes[0]!.rings)).toBe(0);
    expect(distanceToRings({ x: -40, y: 16 }, probes[0]!.rings)).toBeCloseTo(10, 6);
    // WMS 1.3.0 mit EPSG:4326: BBOX in Achsfolge lat,lon
    const u = new URL(gfiUrl('https://x.test/wms', 'L', [13.7, 51.0], 'text/xml'));
    expect(u.searchParams.get('BBOX')!.split(',').map(Number)[0]).toBeCloseTo(50.9998, 4);
  });
});

describe('Standortgefahren: Dienste mit Fixtures', () => {
  it('Treffer Sachsen: festgesetztes ÜG (LfULG) + BfG HQ100 + Starkregen + Radon + Störfall, mit Quellen', async () => {
    const r = await hazardsForSite(query(), fakeDeps({ bfg: 'bfg-medium.xml', snL1: 'sn-ueg-l1-hit.json', snL0: 'sn-ueg-l0-hit.json', rain: 'rain-deep.json', seveso: 'seveso-hit.json' }));
    const v = r.value!;
    expect(v.floodHQ100).toBe(true);
    expect(v.floodHQextrem).toBe(true);
    expect(v.floodDesignated).toBe(true);
    expect(v.heavyRainDepthM).toBe(0.86);
    expect(v.radon).toEqual({ potential: 68.7, precautionArea: false });
    // Tanklager Dresden liegt ca. 2,6 km westlich; Abstand zur nächsten Grundfläche (Block 1 im Westen)
    expect(v.seveso!.distanceM).toBeGreaterThan(2000);
    expect(v.seveso!.distanceM).toBeLessThan(2700);
    expect(r.sources.map((s) => s.id).sort()).toEqual(['hazards-bfg', 'hazards-radon', 'hazards-sn-stoerfall', 'hazards-sn-ueg', 'hazards-starkregen']);
    expect(r.sources.every((s) => s.ok)).toBe(true);
    expect(v.sources_de!.every((s) => s.includes('orientierend, ersetzt kein Gutachten') && s.length <= 300)).toBe(true);
    expect(v.sources_de!.some((s) => s.includes('dl-de/by-2-0') && s.includes('LfULG'))).toBe(true);
    expect(v.sources_de!.some((s) => /Datenstand \d\d\.\d\d\.\d{4}/.test(s))).toBe(true);
    expect(r.notes_de!.join(' ')).toMatch(/festgesetzten Überschwemmungsgebiet/);
  });

  it('kein Treffer: Hochwasser „nein“ (Dienste haben geantwortet), keine Starkregentiefe, kein Störfallbetrieb im Umkreis', async () => {
    const r = await hazardsForSite(query(), fakeDeps({}));
    const v = r.value!;
    expect(v.floodHQ100).toBe(false);
    expect(v.floodHQextrem).toBe(false);
    expect(v.floodDesignated).toBeUndefined();
    expect(v.heavyRainDepthM).toBeUndefined();
    expect(v.seveso).toBeUndefined();
    expect(v.blocks).toEqual([0, 1].map((blockIndex) => ({ blockIndex, floodHQ100: false, floodHQextrem: false })));
    expect(r.notes_de!.join(' ')).toMatch(/kein Nachweis der Hochwasserfreiheit/);
    expect(r.notes_de!.join(' ')).toMatch(/kein Betriebsbereich/);
  });

  it('Werte je Block: HQ100 nur am westlichen Baukörper', async () => {
    const r = await hazardsForSite(query(), fakeDeps({
      bfg: (u) => (isWest(u) ? 'bfg-medium.xml' : 'bfg-empty.xml'),
      snL1: (u) => (isWest(u) ? 'sn-ueg-l1-hit.json' : 'sn-ueg-l1-empty.json'),
      rain: (u) => (isWest(u) ? 'rain-hit.json' : 'rain-nodata.json'),
    }));
    expect(r.value!.blocks).toEqual([
      { blockIndex: 0, floodHQ100: true, floodHQextrem: true, floodDesignated: true, heavyRainDepthM: 0.01 },
      { blockIndex: 1, floodHQ100: false, floodHQextrem: false },
    ]);
    expect(r.notes_de![0]).toMatch(/Block 1 im festgesetzten Überschwemmungsgebiet/);
  });

  it('Bayern: Festsetzung (LfU) zählt als festgesetzt; Sachsen-Dienste entfallen', async () => {
    const calls: string[] = [];
    const r = await hazardsForSite(query([12.105, 49.023]), fakeDeps({ by: 'by-hit.xml' }, calls));
    expect(r.value!.floodHQ100).toBe(true);
    expect(r.value!.floodDesignated).toBe(true);
    expect(r.value!.floodHQextrem).toBe(true);
    expect(calls.some((c) => c.includes('luis.sachsen.de'))).toBe(false);
    expect(r.sources.find((s) => s.id === 'hazards-by-ueg')!.attribution).toMatch(/CC BY 4\.0/);
  });

  it('Radonvorsorgegebiet', async () => {
    const r = await hazardsForSite(query(), fakeDeps({ radonArea: 'radon-area-hit.json' }));
    expect(r.value!.radon).toEqual({ potential: 68.7, precautionArea: true });
  });

  it('Ausfall eines Dienstes: Grund in den Quellen, eine Wiederholung, danach keine weiteren Abfragen; übrige Dienste zählen', async () => {
    const calls: string[] = [];
    const r = await hazardsForSite(query(), fakeDeps({ bfg: 'fail', snL1: 'sn-ueg-l1-hit.json', rain: 'throw' }, calls));
    const bfg = r.sources.find((s) => s.id === 'hazards-bfg')!;
    expect(bfg.ok).toBe(false);
    expect(bfg.reason_de).toBe('HTTP 503');
    expect(r.sources.find((s) => s.id === 'hazards-starkregen')!.reason_de).toBe('ECONNRESET');
    // je Dienst nur wenige Abfragen (gleichzeitig gestartete plus eine Wiederholung), nicht alle 10 Stützpunkte doppelt
    expect(calls.filter((c) => c.includes('bafg')).length).toBeLessThan(20);
    expect(r.value!.floodHQ100).toBe(true);
    expect(r.value!.floodDesignated).toBe(true);
    expect(r.value!.heavyRainDepthM).toBeUndefined();
    expect(r.value!.sources_de!.some((s) => s.startsWith('BfG'))).toBe(false);
  });

  it('WMS-Ausnahme gilt als Ausfall; ohne Antwort eines Hochwasserdienstes bleibt Hochwasser unbekannt', async () => {
    const r = await hazardsForSite(query(), fakeDeps({ bfg: 'bfg-exception.xml', snL1: 'fail', snL0: 'fail' }));
    expect(r.sources.find((s) => s.id === 'hazards-bfg')!.reason_de).toMatch(/^WMS-Fehler/);
    expect(r.value!.floodHQ100).toBeUndefined();
    expect(r.value!.floodHQextrem).toBeUndefined();
    expect(r.value!.radon).toBeDefined();
  });

  it('über computeEnvironment und applyEnvironment bis in die Gebäudedaten (environment.hazards mit blocks)', async () => {
    clearEnvironmentCache();
    const env = await computeEnvironment(query(), fakeDeps({ snL1: (u) => (isWest(u) ? 'sn-ueg-l1-hit.json' : 'sn-ueg-l1-empty.json') }));
    expect(env.hazards?.floodHQ100).toBe(true);
    const out = applyEnvironment(building(), env) as { environment?: { hazards?: { blocks?: unknown[]; floodDesignated?: boolean } } };
    expect(out.environment?.hazards?.floodDesignated).toBe(true);
    expect(out.environment?.hazards?.blocks).toHaveLength(2);
    clearEnvironmentCache();
  });
});
