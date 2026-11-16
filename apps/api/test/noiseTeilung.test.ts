/**
 * Teilung nach Lärm vor der Grundrissberechnung (Regel UMW-L12, lib/environment/teilung.ts) mit der echten Engine (@plotra/engine,
 * gebaut): Ein Blockrand ohne Lärmwerte in der Teilung wird mit den Werten des Umweltdienstes neu geteilt (gleiche Abschnitte und
 * Varianten), die Werte bleiben „berechnet“ (nicht am Gebäude), und eine schon passende Teilung wird nicht noch einmal gerechnet.
 */
import { describe, expect, it } from 'vitest';
import { serviceNoiseOf, staleNoiseBlocks, noiseTeilung, type NoiseTeilungEngine } from '../src/lib/environment/teilung.js';
import type { SiteEnvironment } from '../src/lib/environment/index.js';

type Rec = Record<string, unknown>;
type Pt = { x: number; y: number };

const DIST = { targetDistribution: [{ name: 'Studio', percentage: 0 }, { name: '1-bed', percentage: 40 }, { name: '2-bed', percentage: 40 }, { name: '3-bed', percentage: 20 }] };

async function engine(): Promise<NoiseTeilungEngine & { createDetailedBuilding: (r: unknown) => { plotraObjects: Rec[] } }> {
  return (await import('@plotra/engine')) as never;
}

async function ring(): Promise<Rec> {
  const e = await engine();
  const points = [{ x: 0, y: 0 }, { x: 66, y: 0 }, { x: 66, y: 52 }, { x: 0, y: 52 }, { x: 0, y: 0 }];
  return e.createDetailedBuilding({
    footprint: { type: 'polyline', points, width: 13, alignment: 'center' },
    transformation: { position: { x: 0, y: 0 }, rotation: 0 },
    buildingSpecification: { targetUnitDistribution: DIST, startIsGable: false, endIsGable: false, numberOfFloors: 5, firstFloorHeight: 4, floorHeight: 3, isClosed: true },
    seed: 3,
  }).plotraObjects[0]!;
}

const blocksOf = (b: Rec) => (b['detailing'] as { blocks: Rec[] }).blocks;

/** Straße außen (Lnight 66 dB), Hof 20 dB leiser – wie die Lärmkarte von Leipziger 1 */
function envOf(b: Rec): SiteEnvironment {
  const blocks = blocksOf(b);
  const pts = blocks.flatMap((bl) => bl['centerline'] as Pt[]);
  const c = { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
  return {
    revision: 1,
    sources: [],
    notes_de: [],
    blocks: blocks.map((bl, i) => {
      const [a, q] = bl['centerline'] as Pt[];
      const m = { x: (a!.x + q!.x) / 2, y: (a!.y + q!.y) / 2 };
      const outer = (q!.x - a!.x) * (c.y - m.y) - (q!.y - a!.y) * (c.x - m.x) > 0 ? 'right' : 'left';
      const inner = outer === 'left' ? 'right' : 'left';
      return { blockIndex: i, sideNoise: { [outer]: { levelNightDbA: 66, levelDbA: 76, source_de: 'Lärmkarte (Test)', detail: { x: 1 } }, [inner]: { levelNightDbA: 46, levelDbA: 56, source_de: 'Lärmkarte (Test)' } } };
    }),
  } as SiteEnvironment;
}

describe('Teilung nach Lärm vor den Grundrissen (UMW-L12)', () => {
  it('Werte des Umweltdienstes ohne Herleitung an die Engine', () => {
    const s = serviceNoiseOf({ blocks: [{ blockIndex: 2, sideNoise: { left: { levelNightDbA: 60, detail: { a: 1 } } } }, { blockIndex: 3 }] } as never);
    expect(s).toEqual([{ blockIndex: 2, sideNoise: { left: { levelNightDbA: 60 } } }]);
  });

  it('teilt neu, gibt das Gebäude zurück, speichert die Werte nicht – danach nichts mehr zu tun', async () => {
    const e = await engine();
    const b = await ring();
    const env = envOf(b);
    expect(staleNoiseBlocks(e, b, null)).toEqual([]);
    const stale = staleNoiseBlocks(e, b, env);
    expect(stale.length).toBe(blocksOf(b).length);
    const r = await noiseTeilung(e, b, env);
    expect(r).not.toBeNull();
    expect(r!.building['id']).toBe(b['id']);
    const nb = blocksOf(r!.building);
    expect(nb.length).toBe(blocksOf(b).length);
    // gleiche Abschnitte und Varianten, Teilung mit Lärm
    nb.forEach((bl, i) => {
      expect(bl['centerline']).toEqual(blocksOf(b)[i]!['centerline']);
      expect(bl['variantId']).toBe(blocksOf(b)[i]!['variantId']);
      expect((bl['teilung'] as { noise?: { rule: string } }).noise?.rule).toBe('UMW-L12');
      expect(bl['sideNoise']).toBeUndefined();
    });
    // sehr hoher Lärm (Lnight 66): Laubengang geprüft (13 m Tiefe → Vorschlag, nicht übernommen)
    expect(r!.alternative?.kind).toBe('laubengang');
    expect(r!.alternative?.selected).toBe(false);
    // nicht gewählt: ihr Gebäude geht an die App (Übernehmen in der Karte), mit der Kennung des Gebäudes
    expect(r!.alternativeBuilding?.['id']).toBe(b['id']);
    expect(blocksOf(r!.alternativeBuilding!).some((bl) => String(bl['typologyId']).includes('aubengang') || (bl['teilung'] as { access?: string } | undefined)?.access === 'laubengang')).toBe(true);
    // die Teilung passt jetzt zu den Werten
    expect(staleNoiseBlocks(e, r!.building, env)).toEqual([]);
    expect(await noiseTeilung(e, r!.building, env)).toBeNull();
  });

  it('gesperrtes Gebäude bleibt unverändert', async () => {
    const e = await engine();
    const b = await ring();
    const locked = { ...b, properties: { isLocked: true, isVisible: true } };
    expect(await noiseTeilung(e, locked, envOf(b))).toBeNull();
  });

  it('übernommener Grundriss (floorplanKey) wird nicht neu geteilt', async () => {
    const e = await engine();
    const b = await ring();
    const det = b['detailing'] as { blocks: Rec[] };
    const adopted = { ...b, detailing: { ...det, blocks: det.blocks.map((bl, i) => (i === 0 ? { ...bl, floorplanKey: 'v1' } : bl)) } };
    expect(await noiseTeilung(e, adopted, envOf(b))).toBeNull();
  });
});
