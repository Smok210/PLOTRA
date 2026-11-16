// Schallschutz-Grundriss in der Teilung (Regel UMW-L12): Die Teilung der Engine liest die Lärmwerte je Blockseite. Eigene Angaben
// der App liegen am Gebäude (detailing.blocks[i].sideNoise), die Werte des Umweltdienstes kennt erst der Server. Bevor die Grundrisse
// gerechnet werden, prüft der Server deshalb je Block, ob die gespeicherte Teilung mit den jetzt bekannten Lärmwerten entstanden ist
// (Teilung.noise.sig). Wenn nicht, rechnet er den Baukörper mit der Engine neu (gleiche Abschnitte, Typologien und Varianten; nur die
// Teilung folgt dem Lärm) und gibt das Gebäude an die App zurück – 3D, Kennzahlen, Wohnungsmix und Grundrisse zeigen dieselbe
// Teilung. Die Werte des Umweltdienstes werden dabei nicht am Gebäude gespeichert (sie bleiben „berechnet“, nicht „manuell“).

import type { BlockEnvironment, SiteEnvironment } from './types.js';

type Rec = Record<string, unknown>;

/** Engine-Funktionen, die die Neuberechnung braucht (dynamisch geladen wie in routes/compute.ts) */
export interface NoiseTeilungEngine {
  regenerateBuilding?: (req: unknown) => unknown | Promise<unknown>;
  blockNoisePlan?: (sn: unknown) => { sig: string } | null;
  mergeSideNoise?: (own: unknown, service: unknown) => unknown;
}

/** Lärmwerte des Umweltdienstes je Block für die Engine (ohne Herleitung `detail`) */
export function serviceNoiseOf(env: { blocks: BlockEnvironment[] } | null | undefined): { blockIndex: number; sideNoise: Rec }[] {
  const out: { blockIndex: number; sideNoise: Rec }[] = [];
  for (const b of env?.blocks ?? []) {
    if (!b.sideNoise) continue;
    const sn: Rec = {};
    for (const [side, v] of Object.entries(b.sideNoise)) {
      if (!v) continue;
      const { detail: _d, ...rest } = v as Rec;
      void _d;
      sn[side] = rest;
    }
    if (Object.keys(sn).length) out.push({ blockIndex: b.blockIndex, sideNoise: sn });
  }
  return out;
}

/**
 * Blöcke, deren gespeicherte Teilung nicht zu den jetzt wirksamen Lärmwerten passt (Regel greift, aber Teilung.noise fehlt oder hat
 * andere Werte; oder Teilung.noise vorhanden, die Regel greift aber nicht mehr). Leer = nichts zu tun.
 */
export function staleNoiseBlocks(engine: NoiseTeilungEngine, building: Rec, env: SiteEnvironment | null): number[] {
  if (!engine.blockNoisePlan || !engine.mergeSideNoise) return [];
  const det = building['detailing'] as { type?: string; blocks?: Rec[] } | undefined;
  if (det?.type !== 'detailed' || !Array.isArray(det.blocks)) return [];
  const svc = serviceNoiseOf(env);
  const out: number[] = [];
  det.blocks.forEach((bl, i) => {
    const eff = engine.mergeSideNoise!(bl['sideNoise'], svc.find((s) => s.blockIndex === i)?.sideNoise);
    const plan = engine.blockNoisePlan!(eff);
    const t = bl['teilung'] as { noise?: { sig?: string } } | undefined;
    if (!t) return;
    if (plan ? t.noise?.sig !== plan.sig : !!t.noise) out.push(i);
  });
  return out;
}

/**
 * Ergebnis der Neuberechnung: das Gebäude mit der Teilung nach Lärm und die bewertete Laubengang-Alternative; `alternativeBuilding`
 * (nicht gewählte Laubengang-Fassung) geht nur in die Antwort an die App, die sie zum Übernehmen anbietet – nicht in den Auftrag
 */
export interface NoiseTeilungResult {
  building: Rec;
  blocks: number[];
  alternative?: { kind: string; selected: boolean; summary_de: string; base: unknown; alt: unknown; depthReducedM: number };
  alternativeBuilding?: Rec;
}

/**
 * Baukörper mit der Engine neu rechnen, damit die Teilung den Lärm kennt (gleiche Abschnitte, Typologien und Varianten). null, wenn
 * nichts zu tun ist, die Engine die Funktion nicht hat oder die Neuberechnung scheitert (dann bleibt die Teilung der App).
 */
export async function noiseTeilung(engine: NoiseTeilungEngine, building: Rec, env: SiteEnvironment | null, userProjectDefaults?: Rec): Promise<NoiseTeilungResult | null> {
  if (!engine.regenerateBuilding) return null;
  const props = building['properties'] as { isLocked?: boolean } | undefined;
  if (props?.isLocked) return null;
  // übernommener Grundriss (Block.floorplanKey): die Wohnungen folgen dem Grundriss, nicht der Teilung – nicht neu teilen
  const blocks = (building['detailing'] as { blocks?: Rec[] } | undefined)?.blocks;
  if (blocks?.some((bl) => bl['floorplanKey'])) return null;
  const stale = staleNoiseBlocks(engine, building, env);
  if (!stale.length) return null;
  const targets = building['targets'] as { targetUnitDistribution?: unknown } | undefined;
  let res: { plotraObjects?: Rec[]; success?: boolean; alternatives?: Rec[] };
  try {
    // die Engine kann im Rechenpool laufen (Ergebnis als Promise, apps/api/src/engine.ts)
    res = (await engine.regenerateBuilding({
      building,
      ...(userProjectDefaults ? { userProjectDefaults } : {}),
      options: targets?.targetUnitDistribution ? { targetUnitDistribution: targets.targetUnitDistribution } : {},
      environment: { blocks: serviceNoiseOf(env) },
      // Laubengang-Alternative bei sehr hohem Lärm (gewählt oder als Vorschlag für die App)
      noiseAlternative: true,
    })) as typeof res;
  } catch (err) {
    console.warn('[api] noise teilung failed', err instanceof Error ? err.message : err);
    return null;
  }
  const nb = res?.success ? res.plotraObjects?.find((o) => o['type'] === 'building') : undefined;
  if (!nb) return null;
  const out: NoiseTeilungResult = { building: { ...nb, id: building['id'] }, blocks: stale };
  const alt = res.alternatives?.[0];
  if (alt) {
    out.alternative = { kind: String(alt['kind']), selected: !!alt['selected'], summary_de: String(alt['summary_de'] ?? ''), base: alt['base'], alt: alt['alt'], depthReducedM: Number(alt['depthReducedM'] ?? 0) };
    const ab = alt['building'] as Rec | undefined;
    if (!alt['selected'] && ab && typeof ab === 'object') out.alternativeBuilding = { ...ab, id: building['id'] };
  }
  return out;
}
