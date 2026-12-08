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
 * Ohne Antwort des Umweltdienstes (`env` null: Ausfall oder Zeitbudget überschritten) sind dessen Werte unbekannt, nicht „keine“: eine
 * Teilung mit Teilung.noise bleibt dann stehen (sonst kippte die Teilung bei wackligem Dienst hin und her, Prüfung 16.11.2026), neu
 * geteilt werden nur Blöcke, deren eigene Angaben (Block.sideNoise) die Regel auslösen und deren Teilung den Lärm noch nicht kennt.
 */
export function staleNoiseBlocks(engine: NoiseTeilungEngine, building: Rec, env: SiteEnvironment | null): number[] {
  if (!engine.blockNoisePlan || !engine.mergeSideNoise) return [];
  const det = building['detailing'] as { type?: string; blocks?: Rec[] } | undefined;
  if (det?.type !== 'detailed' || !Array.isArray(det.blocks)) return [];
  const svc = serviceNoiseOf(env);
  const out: number[] = [];
  det.blocks.forEach((bl, i) => {
    const t = bl['teilung'] as { noise?: { sig?: string }; user?: unknown } | undefined;
    // Teilung mit Vorgabe des Nutzers (Grundriss-Editor, Dok. 52 E5): nie nach Lärm neu teilen (die Engine behielte sie ohnehin)
    if (!t || t.user) return;
    if (!env) {
      if (!t.noise && engine.blockNoisePlan!(engine.mergeSideNoise!(bl['sideNoise'], undefined))) out.push(i);
      return;
    }
    const eff = engine.mergeSideNoise!(bl['sideNoise'], svc.find((s) => s.blockIndex === i)?.sideNoise);
    const plan = engine.blockNoisePlan!(eff);
    if (plan ? t.noise?.sig !== plan.sig : !!t.noise) out.push(i);
  });
  return out;
}

/** Seiten tauschen bei umgekehrtem Lauf (links/rechts, Anfang/Ende) */
function swapSides<T>(m: Partial<Record<string, T>> | undefined, reversed: boolean): Partial<Record<string, T>> | undefined {
  if (!m || !reversed) return m;
  const sw: Record<string, string> = { left: 'right', right: 'left', start: 'end', end: 'start' };
  return Object.fromEntries(Object.entries(m).map(([k, v]) => [sw[k] ?? k, v]));
}

/**
 * Umweltwerte auf die Blöcke eines Gebäudes mit anderen Abschnitten (gewählte Laubengang-Fassung, Regel UMW-L12): je neuem Block die
 * Werte des Blocks, aus dem die Engine seine Lärmwerte genommen hat (NoiseAlternative.sourceBlocks), bei umgekehrtem Lauf mit
 * getauschten Seiten; Blöcke ohne Quelle bekommen keine Werte. Gefahren je Block ebenso; Werte für das ganze Grundstück bleiben.
 */
export function remapEnvironment(env: SiteEnvironment | null, sources: readonly ({ i: number; reversed: boolean } | null)[]): SiteEnvironment | null {
  if (!env) return null;
  const blocks: BlockEnvironment[] = [];
  sources.forEach((src, k) => {
    if (!src) return;
    const be = env.blocks.find((b) => b.blockIndex === src.i);
    if (!be) return;
    const sideNoise = swapSides(be.sideNoise, src.reversed) as BlockEnvironment['sideNoise'];
    const sideSun = swapSides(be.sideSun, src.reversed) as BlockEnvironment['sideSun'];
    blocks.push({ blockIndex: k, ...(sideNoise ? { sideNoise } : {}), ...(sideSun ? { sideSun } : {}) });
  });
  const out: SiteEnvironment = { ...env, blocks };
  if (env.hazards?.blocks) {
    const hb = env.hazards.blocks;
    out.hazards = {
      ...env.hazards,
      blocks: sources.flatMap((src, k) => {
        const h = src ? hb.find((b) => b.blockIndex === src.i) : undefined;
        return h ? [{ ...h, blockIndex: k }] : [];
      }),
    };
  }
  return out;
}

/**
 * Ergebnis der Neuberechnung: das Gebäude mit der Teilung nach Lärm und die bewertete Laubengang-Alternative; `alternativeBuilding`
 * (nicht gewählte Laubengang-Fassung) geht nur in die Antwort an die App, die sie zum Übernehmen anbietet – nicht in den Auftrag
 */
export interface NoiseTeilungResult {
  building: Rec;
  blocks: number[];
  /**
   * Umweltwerte zum zurückgegebenen Gebäude: dieselben wie übergeben, außer die Engine hat die Laubengang-Fassung gewählt – deren
   * Abschnitte sind andere, die Werte werden dann auf ihre Blöcke umgelegt (remapEnvironment). Für applyEnvironment des Auftrags.
   */
  env: SiteEnvironment | null;
  alternative?: { kind: string; selected: boolean; summary_de: string; base: unknown; alt: unknown; depthReducedM: number };
  alternativeBuilding?: Rec;
}

/**
 * Baukörper mit der Engine neu rechnen, damit die Teilung den Lärm kennt (gleiche Abschnitte, Typologien und Varianten). null, wenn
 * nichts zu tun ist, die Engine die Funktion nicht hat oder die Neuberechnung scheitert (dann bleibt die Teilung der App).
 * `opts.alternative` false: ohne Laubengang-Alternative (Auftrag für einen einzelnen Block – seine Nummer gilt nur für die Abschnitte
 * des übergebenen Gebäudes, und die Bewertung kostet eine zweite volle Neuberechnung: Leipziger 1 kalt 5,7–6,8 s statt 0,6–0,8 s).
 * Die Neuberechnung läuft nur, solange die Teilung nicht zu den Lärmwerten passt (staleNoiseBlocks): die App übernimmt das Gebäude aus
 * der Antwort, der nächste Auftrag findet die passende Teilung und rechnet nicht neu.
 */
export async function noiseTeilung(engine: NoiseTeilungEngine, building: Rec, env: SiteEnvironment | null, userProjectDefaults?: Rec, opts: { alternative?: boolean } = {}): Promise<NoiseTeilungResult | null> {
  if (!engine.regenerateBuilding) return null;
  const props = building['properties'] as { isLocked?: boolean } | undefined;
  if (props?.isLocked) return null;
  // Eckkern mit Laubengängen (Umriss `eckkern`, Nutzer 29.11.2026): die Erschließung ist gewählt; der Generator plant den Winkel selbst
  // mit den Lärmwerten je Fassade – keine Neuteilung nach Lärm (die Laubengang-Fassung teilte den Winkel in übliche Abschnitte)
  if ((building['footprint'] as { eckkern?: boolean } | undefined)?.eckkern) return null;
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
      // Laubengang-Alternative bei sehr hohem Lärm (gewählt oder als Vorschlag für die App); nicht für Aufträge eines einzelnen Blocks
      ...(opts.alternative === false ? {} : { noiseAlternative: true }),
    })) as typeof res;
  } catch (err) {
    console.warn('[api] noise teilung failed', err instanceof Error ? err.message : err);
    return null;
  }
  const nb = res?.success ? res.plotraObjects?.find((o) => o['type'] === 'building') : undefined;
  if (!nb) return null;
  const out: NoiseTeilungResult = { building: { ...nb, id: building['id'] }, blocks: stale, env };
  const alt = res.alternatives?.[0];
  if (alt) {
    out.alternative = { kind: String(alt['kind']), selected: !!alt['selected'], summary_de: String(alt['summary_de'] ?? ''), base: alt['base'], alt: alt['alt'], depthReducedM: Number(alt['depthReducedM'] ?? 0) };
    const ab = alt['building'] as Rec | undefined;
    // zum Übernehmen nur, wenn die Fassung den Wohnungsmix hält (NoiseAlternative.adoptable; Nutzervorgabe ±10 %)
    if (!alt['selected'] && alt['adoptable'] !== false && ab && typeof ab === 'object') out.alternativeBuilding = { ...ab, id: building['id'] };
    if (alt['selected']) {
      // gewählte Laubengang-Fassung (andere Abschnitte): Umweltwerte auf ihre Blöcke umlegen, alle Blöcke sind neu geteilt; ohne
      // Zuordnung (ältere Engine) keine Umweltwerte – nie Werte am falschen Block
      const src = alt['sourceBlocks'] as ({ i: number; reversed: boolean } | null)[] | undefined;
      const n = (nb['detailing'] as { blocks?: unknown[] } | undefined)?.blocks?.length ?? 0;
      out.env = Array.isArray(src) && src.length === n ? remapEnvironment(env, src) : null;
      out.blocks = Array.from({ length: n }, (_, i) => i);
    }
  }
  return out;
}
