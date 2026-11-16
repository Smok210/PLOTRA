/**
 * Teilung nach Lärm vor der Grundrissberechnung (Regel UMW-L12, lib/environment/teilung.ts) mit der echten Engine (@plotra/engine,
 * gebaut): Ein Blockrand ohne Lärmwerte in der Teilung wird mit den Werten des Umweltdienstes neu geteilt (gleiche Abschnitte und
 * Varianten), die Werte bleiben „berechnet“ (nicht am Gebäude), und eine schon passende Teilung wird nicht noch einmal gerechnet.
 */
import { describe, expect, it } from 'vitest';
import { remapEnvironment, serviceNoiseOf, staleNoiseBlocks, noiseTeilung, type NoiseTeilungEngine } from '../src/lib/environment/teilung.js';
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
    // nicht gewählt: ihr Gebäude geht nur an die App (Übernehmen in der Karte), wenn die Fassung den Wohnungsmix hält – dieser Ring
    // verlässt ihn mit der Laubengang-Fassung (1–3 Zi), dann nur die Bewertung
    const mixOk = (r!.alternative!.alt as { mixDeviationPp: number }).mixDeviationPp <= Math.max(10, (r!.alternative!.base as { mixDeviationPp: number }).mixDeviationPp);
    if (mixOk) {
      expect(r!.alternativeBuilding?.['id']).toBe(b['id']);
      expect(blocksOf(r!.alternativeBuilding!).some((bl) => (bl['teilung'] as { access?: string; alt?: { access?: string } } | undefined)?.alt?.access === 'laubengang' || (bl['teilung'] as { access?: string } | undefined)?.access === 'laubengang')).toBe(true);
    } else {
      expect(r!.alternativeBuilding).toBeUndefined();
      expect(r!.alternative!.summary_de).toContain('Nicht zum Übernehmen angeboten');
    }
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

  it('Umweltdienst ohne Antwort: Teilung mit Lärm bleibt stehen, eigene Angaben teilen neu', async () => {
    const e = await engine();
    const b = await ring();
    const env = envOf(b);
    const r = (await noiseTeilung(e, b, env))!;
    // Dienst ausgefallen (env null): die mit Dienstwerten geteilten Blöcke gelten nicht als veraltet (kein Hin und Her)
    expect(staleNoiseBlocks(e, r.building, null)).toEqual([]);
    expect(await noiseTeilung(e, r.building, null)).toBeNull();
    // eigene Angabe am Block, Teilung ohne Lärm: auch ohne Dienst neu teilen
    const det = b['detailing'] as { blocks: Rec[] };
    const own = { ...b, detailing: { ...det, blocks: det.blocks.map((bl, i) => (i === 0 ? { ...bl, sideNoise: env.blocks[0]!.sideNoise } : bl)) } };
    expect(staleNoiseBlocks(e, own, null)).toEqual([0]);
  });

  it('gewählte Laubengang-Fassung mit anderen Abschnitten: Umweltwerte nach den neuen Blöcken', async () => {
    const env: SiteEnvironment = {
      revision: 1,
      sources: [],
      notes_de: [],
      blocks: [
        { blockIndex: 0, sideNoise: { left: { levelNightDbA: 66 } as never, right: { levelNightDbA: 46 } as never }, sideSun: { left: { hours: 1 } as never } },
        { blockIndex: 1, sideNoise: { left: { levelNightDbA: 64 } as never, start: { levelNightDbA: 50 } as never } },
      ],
      hazards: { blocks: [{ blockIndex: 1, heavyRainDepthM: 0.2 }] } as never,
    };
    // drei neue Blöcke: 0 ← alter Block 1 (umgekehrter Lauf), 1 ohne Quelle, 2 ← alter Block 0
    const src = [{ i: 1, reversed: true }, null, { i: 0, reversed: false }];
    const m = remapEnvironment(env, src)!;
    expect(m.blocks).toEqual([
      { blockIndex: 0, sideNoise: { right: { levelNightDbA: 64 }, end: { levelNightDbA: 50 } } },
      { blockIndex: 2, sideNoise: env.blocks[0]!.sideNoise, sideSun: env.blocks[0]!.sideSun },
    ]);
    expect(m.hazards?.blocks).toEqual([{ blockIndex: 0, heavyRainDepthM: 0.2 }]);
    expect(remapEnvironment(null, src)).toBeNull();

    // Engine wählt die Fassung (selected): der Auftrag bekommt die umgelegten Werte und alle Blöcke gelten als neu geteilt
    const old = { id: 'b1', detailing: { type: 'detailed', blocks: [{ teilung: { fields: [] } }, { teilung: { fields: [] } }] } };
    const newB = { type: 'building', detailing: { type: 'detailed', blocks: [{}, {}, {}] } };
    const fake: NoiseTeilungEngine = {
      blockNoisePlan: (sn) => (sn ? { sig: JSON.stringify(sn) } : null),
      mergeSideNoise: (a, b2) => a ?? b2,
      regenerateBuilding: () => ({ success: true, plotraObjects: [newB], alternatives: [{ kind: 'laubengang', selected: true, summary_de: 'x', base: {}, alt: {}, depthReducedM: 0, sourceBlocks: src, building: newB }] }),
    };
    const r = (await noiseTeilung(fake, old, env))!;
    expect(r.building['id']).toBe('b1');
    expect(r.blocks).toEqual([0, 1, 2]);
    expect(r.env?.blocks.map((b) => b.blockIndex)).toEqual([0, 2]);
    expect(r.alternativeBuilding).toBeUndefined();
    // ohne Zuordnung (andere Blockzahl) keine Umweltwerte statt Werten am falschen Block
    const fake2: NoiseTeilungEngine = { ...fake, regenerateBuilding: () => ({ success: true, plotraObjects: [newB], alternatives: [{ kind: 'laubengang', selected: true, sourceBlocks: [src[0]], building: newB }] }) };
    expect((await noiseTeilung(fake2, old, env))!.env).toBeNull();
  });

  it('Auftrag für einen einzelnen Block: Neuberechnung ohne Laubengang-Alternative', async () => {
    const seen: unknown[] = [];
    const nb = { type: 'building', detailing: { type: 'detailed', blocks: [{}] } };
    const fake: NoiseTeilungEngine = {
      blockNoisePlan: (sn) => (sn ? { sig: JSON.stringify(sn) } : null),
      mergeSideNoise: (a, b2) => a ?? b2,
      regenerateBuilding: (req) => {
        seen.push((req as { noiseAlternative?: boolean }).noiseAlternative);
        return { success: true, plotraObjects: [nb] };
      },
    };
    const old = { id: 'b2', detailing: { type: 'detailed', blocks: [{ teilung: { fields: [] } }] } };
    const env = { revision: 1, sources: [], notes_de: [], blocks: [{ blockIndex: 0, sideNoise: { left: { levelNightDbA: 66 } } }] } as never;
    await noiseTeilung(fake, old, env, undefined, { alternative: false });
    await noiseTeilung(fake, old, env);
    expect(seen).toEqual([undefined, true]);
  });
});
