// Generator-Voreinstellungen je Arbeitsmodus (Dok. 61 §5.3, Stufe 3) und gespeicherte Generator-Ziele je Variante.
//
// Voreinstellung gilt nur für eine NEUE Generierung (Zone ohne gespeicherte Ziele) – gespeicherte Ziele einer Zone bleiben
// unverändert, egal in welchem Modus das Projekt später steht.
//   Entwicklung („yield“): höchste Ausnutzung im zulässigen Rahmen – Abstandsflächen an, unter der Hochhausgrenze, viel Fläche
//                          je Geschoss, kein Hochpunkt; drei Mix-Vorschläge (kompakt / ausgewogen / Familie), Vorauswahl nach
//                          dem Eignungsprofil des Projekts
//   Entwurf („typology“):  wie bisher (DEFAULT_GENERATION_INPUTS), Typologie frei wählbar
//   Städtebau („density“): Dichteszenarien niedrig / mittel / hoch (GFZ, Geschosse, Überbauung), Vorgabe mittel; Ergebnis sind
//                          Baukörper als Volumen – detaillierte Grundrisse werden nicht gerechnet (sie entstehen ohnehin nur auf
//                          Anforderung im Schritt Grundrisse, der im Städtebau ausgeblendet ist)
//
// Gespeicherte Ziele (Stufe 3): bisher nur im Browser (localStorage `buildableAreasInputs`), jetzt an der Variante auf dem Server
// (`evaluation.generatorTargets`, Spalte evaluations.generator_targets). Der alte Browserwert wird einmal übernommen (Migration);
// danach schreibt die App beide (der Browserwert bleibt für Teile, die ihn noch lesen).
import { DEFAULT_GENERATION_INPUTS } from '../far';
import type { GenerateOnParcelInputs, UnitDistributionEntry } from '../types';
import { deepClone } from '../util/math';
import { modePreset, type GeneratorPresetId } from './presets';

/** gespeicherte Ziele einer Zone (Server) */
export interface StoredZoneTargets {
  inputs: Partial<GenerateOnParcelInputs>;
  /** gewählter Vorschlag bzw. Szenario (z. B. 'mix:family', 'density:high') */
  preset?: string;
  updatedAt?: string;
}
/** `evaluation.generatorTargets` */
export interface GeneratorTargets {
  zones: Record<string, StoredZoneTargets>;
  /** Hauptnutzung der Variante (Dok. 121 §5); fehlt = Wohnen */
  use?: string;
}
/** Eintrag im alten Browserspeicher `buildableAreasInputs` */
export interface LegacyZoneInputs {
  parcelId: string;
  evaluationId?: string;
  inputs?: Partial<GenerateOnParcelInputs>;
}

/* ---------------- Vorschläge ---------------- */

export type MixProposalId = 'compact' | 'balanced' | 'family';
const mix = (s: number, b1: number, b2: number, b3: number, b4: number): UnitDistributionEntry[] => [
  { name: 'Studio', percentage: s },
  { name: '1-bed', percentage: b1 },
  { name: '2-bed', percentage: b2 },
  { name: '3-bed', percentage: b3 },
  { name: '4-bed', percentage: b4 }
];
/** drei Mix-Vorschläge der Entwicklung (Dok. 37: Mix je Profil) */
export const MIX_PROPOSALS: Record<MixProposalId, UnitDistributionEntry[]> = {
  compact: mix(15, 45, 30, 10, 0),
  balanced: mix(0, 40, 40, 20, 0),
  family: mix(0, 20, 35, 30, 15)
};
export const MIX_PROPOSAL_IDS: readonly MixProposalId[] = ['compact', 'balanced', 'family'];

/** Vorauswahl aus dem Eignungsprofil des Projekts (Familie → Familienmix, kompakt/Senioren → kompakt, sonst ausgewogen) */
export function mixProposalForProfile(profile: string | null | undefined): MixProposalId {
  if (profile === 'family') return 'family';
  if (profile === 'compact' || profile === 'senior') return 'compact';
  return 'balanced';
}

export type DensityId = 'low' | 'medium' | 'high';
export const DENSITY_IDS: readonly DensityId[] = ['low', 'medium', 'high'];
/** Dichteszenarien des Städtebaus: GFZ, Geschosse im Mittel, Überbauung */
export const DENSITY_SCENARIOS: Record<DensityId, { far: number; floorsMin: number; floorsMax: number; coverage: number }> = {
  low: { far: 0.8, floorsMin: 2, floorsMax: 3, coverage: 0.35 },
  medium: { far: 1.4, floorsMin: 3, floorsMax: 5, coverage: 0.45 },
  high: { far: 2.2, floorsMin: 4, floorsMax: 7, coverage: 0.55 }
};

export function applyMixProposal(inputs: GenerateOnParcelInputs, id: MixProposalId): GenerateOnParcelInputs {
  return { ...inputs, targetUnitDistribution: { targetDistribution: MIX_PROPOSALS[id].map((e) => ({ ...e })) } };
}
export function applyDensity(inputs: GenerateOnParcelInputs, id: DensityId): GenerateOnParcelInputs {
  const d = DENSITY_SCENARIOS[id];
  return { ...inputs, targetFloorAreaRatio: d.far, averageNumberOfFloorsMin: d.floorsMin, averageNumberOfFloorsMax: d.floorsMax, coverage: d.coverage };
}
/** Vorschlag, dem die Eingaben gerade entsprechen (für die Markierung der Chips) */
export function matchingMixProposal(inputs: Pick<GenerateOnParcelInputs, 'targetUnitDistribution'>): MixProposalId | null {
  const cur = inputs.targetUnitDistribution?.targetDistribution ?? [];
  const pct = (n: string) => Math.round(cur.find((e) => e.name === n)?.percentage ?? 0);
  return MIX_PROPOSAL_IDS.find((id) => MIX_PROPOSALS[id].every((e) => pct(e.name) === e.percentage)) ?? null;
}
export function matchingDensity(inputs: Pick<GenerateOnParcelInputs, 'targetFloorAreaRatio' | 'averageNumberOfFloorsMin' | 'averageNumberOfFloorsMax'>): DensityId | null {
  return (
    DENSITY_IDS.find((id) => {
      const d = DENSITY_SCENARIOS[id];
      return Math.abs(inputs.targetFloorAreaRatio - d.far) < 0.005 && inputs.averageNumberOfFloorsMin === d.floorsMin && inputs.averageNumberOfFloorsMax === d.floorsMax;
    }) ?? null
  );
}

/* ---------------- Voreinstellung je Modus ---------------- */

/** Eingaben einer neuen Generierung je Voreinstellung */
export function presetInputs(preset: GeneratorPresetId, opts: { profile?: string | null } = {}): GenerateOnParcelInputs {
  const base = deepClone(DEFAULT_GENERATION_INPUTS);
  if (preset === 'yield') {
    return applyMixProposal(
      {
        ...base,
        volumePriority: 'targets',
        targetFloorAreaRatio: 3,
        averageNumberOfFloorsMin: 4,
        averageNumberOfFloorsMax: 7,
        coverage: 0.65,
        heightAccent: 0,
        stayBelowHighRise: true,
        setbackRules: { ...base.setbackRules!, enabled: true }
      },
      mixProposalForProfile(opts.profile)
    );
  }
  if (preset === 'density') return applyDensity({ ...base, heightAccent: 0.1, setbackRules: { ...base.setbackRules!, enabled: true } }, 'medium');
  return base;
}

/** Voreinstellung des Modus (Name des ersten Vorschlags für die Markierung) */
export function generatorDefaults(mode: unknown, opts: { profile?: string | null } = {}): { inputs: GenerateOnParcelInputs; preset: GeneratorPresetId } {
  const preset = modePreset(mode).generator;
  return { inputs: presetInputs(preset, opts), preset };
}

/* ---------------- gespeicherte Ziele ---------------- */

export type RestoreSource = 'server' | 'legacy' | 'mode';

/** Eingaben einer Zone: Server → alter Browserwert (Migration) → Voreinstellung des Modus (neue Generierung) */
export function restoreGeneratorInputs(
  zoneId: string,
  opts: { server?: GeneratorTargets | null; legacy?: LegacyZoneInputs[]; mode?: unknown; profile?: string | null }
): { inputs: GenerateOnParcelInputs; source: RestoreSource } {
  const stored = opts.server?.zones?.[zoneId]?.inputs;
  const legacy = stored ? undefined : opts.legacy?.find((e) => e?.parcelId === zoneId)?.inputs;
  const saved = stored ?? legacy;
  if (!saved) return { inputs: generatorDefaults(opts.mode, { profile: opts.profile }).inputs, source: 'mode' };
  // gespeicherte Werte auf den heutigen Grundwerten (neue Felder ergänzt); nie die Modus-Voreinstellung unterlegen
  const r = { ...deepClone(DEFAULT_GENERATION_INPUTS), ...deepClone(saved) } as GenerateOnParcelInputs;
  r.setbackRules = { ...DEFAULT_GENERATION_INPUTS.setbackRules!, ...(r.setbackRules ?? {}) };
  return { inputs: r, source: stored ? 'server' : 'legacy' };
}

/**
 * Migration: Einträge des alten Browserspeichers, die zu dieser Variante gehören (gleiche Variante, oder ohne Variantenangabe
 * eine Zone der Variante) und auf dem Server noch fehlen.
 */
export function legacyToMigrate(server: GeneratorTargets | null | undefined, legacy: LegacyZoneInputs[], evaluationId: string, zoneIds: string[]): Record<string, StoredZoneTargets> {
  const out: Record<string, StoredZoneTargets> = {};
  const zones = new Set(zoneIds);
  for (const e of legacy) {
    if (!e?.parcelId || !e.inputs || !zones.has(e.parcelId) || out[e.parcelId] || server?.zones?.[e.parcelId]) continue;
    if (e.evaluationId && e.evaluationId !== evaluationId) continue;
    out[e.parcelId] = { inputs: e.inputs };
  }
  return out;
}

/**
 * Ziele je Zone in der Form, die `siteTargets` (report.ts) liest. Der Server gilt; der alte Browserwert nur, solange der Server
 * für diese Variante noch gar keine Ziele hat (vor der Migration bzw. ohne Verbindung) – und nur Einträge dieser Variante bzw.
 * ohne Variantenangabe.
 */
export function savedZoneInputs(server: GeneratorTargets | null | undefined, legacy: LegacyZoneInputs[], evaluationId?: string): { parcelId: string; inputs?: Partial<GenerateOnParcelInputs> }[] {
  const out: { parcelId: string; inputs?: Partial<GenerateOnParcelInputs> }[] = Object.entries(server?.zones ?? {}).map(([parcelId, z]) => ({ parcelId, inputs: z.inputs }));
  if (out.length) return out;
  const have = new Set<string>();
  for (const e of legacy) {
    if (!e?.parcelId || have.has(e.parcelId)) continue;
    if (evaluationId && e.evaluationId && e.evaluationId !== evaluationId) continue;
    have.add(e.parcelId);
    out.push({ parcelId: e.parcelId, inputs: e.inputs });
  }
  return out;
}

/** Server-Antwort prüfen (fehlend/kaputt → null) */
export function parseGeneratorTargets(v: unknown): GeneratorTargets | null {
  if (!v || typeof v !== 'object') return null;
  const zones = (v as { zones?: unknown }).zones;
  const use = (v as { use?: unknown }).use;
  const u = typeof use === 'string' && use ? { use } : {};
  if (!zones || typeof zones !== 'object' || Array.isArray(zones)) return u.use ? { zones: {}, ...u } : null;
  const out: GeneratorTargets = { zones: {}, ...u };
  for (const [k, z] of Object.entries(zones as Record<string, unknown>)) {
    const inputs = (z as { inputs?: unknown } | null)?.inputs;
    if (inputs && typeof inputs === 'object' && !Array.isArray(inputs)) out.zones[k] = z as StoredZoneTargets;
  }
  return out;
}
