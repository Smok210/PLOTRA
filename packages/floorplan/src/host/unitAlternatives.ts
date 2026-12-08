/**
 * Grundrissbibliothek pro Wohnung (Nutzer 05.12.2026: „Pro Wohnung statt global“): die alternativen Raumanordnungen, die der
 * Generator für genau das Feld einer Wohnung findet – jede als fertige Geschossvariante, in der nur diese Wohnung getauscht ist.
 *
 * Ablauf: derselbe Lauf wie die Berechnung (deterministisch, gleiche Eingabe → gleiche Varianten und resultHash-Werte), dabei
 * meldet die Pipeline jede Geschossbelegung (CandidateCollector). Zur gewählten Variante (resultHash = DTO-Schlüssel) liefert das
 * Feld der Wohnung seine Ableitungen: die des Laufs, eine zweite Ableitung mit mehr Grundrissen je Feld, die generierten Grundrisse
 * der Standardbibliothek (Variantenfabrik, Zonenbaukasten) und die Zonen-Suche. Jede andere Anordnung
 * wird in die Belegung eingesetzt und wie im Lauf detailliert, geprüft und bewertet (eigene Schächte, Wände, Türen, Fenster, Note).
 * Anordnungen, die sich nicht detaillieren lassen, entfallen; je Raumanordnung (ohne Maße) bleibt nur die günstigste.
 */
import type { FloorAssembly, GenInput, Id, UnitDerivation } from '@/model';
import { generateSync, withResultHash, type CandidateFilter, type CollectedCandidate, type PipelineCaches } from '@/gen/pipeline';
import { toFloorFrame } from '@/gen/assemble';
import { arrangementSignature } from '@/gen/unit/arrangement';
import { variantToDTO, type FloorPlanUnitDTO, type FloorPlanVariantDTO } from './dto';
import type { BlockFrame } from './adapter';

export const UNIT_ALTERNATIVES_SCHEMA = 'plotra-unit-alternatives/1' as const;
/** höchstens so viele Alternativen je Wohnung (ohne die gewählte Anordnung) */
export const UNIT_ALTERNATIVES_MAX = 8;
/** Grundrisse je Feld in der zweiten Ableitung (statt budget.derivationsPerContext, normal 3) */
const DERIVE_MORE = 12;

export interface UnitAlternativeDTO {
  /** Kennung der Ableitung (stabil für dieselbe Eingabe) */
  id: string;
  /** Grundmuster der Bibliothek ('GENERIC:…' = Zonen-Suche) */
  patternId: string;
  /** Kosten der Ableitung (kleiner = besser; Vergleich nur innerhalb eines Felds) */
  cost: number;
  /** die Anordnung der gewählten Variante */
  current: boolean;
  /** die Wohnung in dieser Anordnung (Räume, Flächen, Freisitze) */
  unit: FloorPlanUnitDTO;
  /** ganze Geschossvariante mit dieser Anordnung (bei `current` nur mit `swaps` – ohne hat die App sie schon) */
  variant?: FloorPlanVariantDTO;
}

export interface UnitAlternativesResult {
  schema: typeof UNIT_ALTERNATIVES_SCHEMA;
  variantKey: string;
  unitIndex: number;
  /** gewählte Variante im Lauf gefunden */
  found: boolean;
  /** warum es keine Alternativen gibt (nur wenn `alternatives` außer der gewählten leer ist) */
  reason_de: string | null;
  alternatives: UnitAlternativeDTO[];
}

/** übernommene Raumanordnung einer Wohnung: Wohnung (1-basiert) und Kennung der Ableitung (UnitAlternativeDTO.id) */
export interface UnitSwap { unitIndex: number; id: string }

export interface UnitAlternativesOptions {
  /** DTO-Schlüssel der Variante (FloorPlanVariantDTO.key = resultHash) */
  variantKey: string;
  /** Wohnung in dieser Variante, 1-basiert (FloorPlanUnitDTO.index) */
  unitIndex: number;
  /**
   * schon übernommene Anordnungen derselben Variante (Wohnung 1-basiert, Kennung der Ableitung): sie gelten in der Ausgangsbelegung,
   * in der gewählten Anordnung (`current`, dann mit ganzer Variante) und in jeder Alternative
   */
  swaps?: readonly UnitSwap[];
  max?: number;
  /** Host-Filter wie beim Lauf (schiefe Ecke, skewAcceptor) – sonst wählt der Lauf andere Varianten */
  accept?: CandidateFilter;
  /** Blockrahmen der DTOs (Standard: Plan-Meter wie im Server-Cache) */
  frame?: BlockFrame;
  /** Memo der Ableitungen (Rechenprozess: über Aufrufe hinweg, gleiche Ergebnisse wie frisch gerechnet) */
  caches?: PipelineCaches;
}

const IDENTITY: BlockFrame = { origin: { x: 0, y: 0 }, ex: { x: 1, y: 0 }, ey: { x: 0, y: 1 }, shift: { x: 0, y: 0 } };

/**
 * Raumanordnung einer Ableitung ohne Maße (Raumarten, Fassadenseiten, Nachbarn) – gleiche Signatur = gleiche Anordnung. Eine nur
 * verschobene Trennwand ist keine eigene Alternative (Nutzer 05.12.2026).
 */
function layoutSignature(d: UnitDerivation): string {
  return arrangementSignature(d.rooms);
}

const byCost = (a: UnitDerivation, b: UnitDerivation): number => a.cost - b.cost || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/**
 * Alternativen der Wohnung `unitIndex` in der Variante `variantKey` für eine Generator-Eingabe (wie sie der Server rechnet, mit
 * den Optionen des öffentlichen Betriebs). Rechnet den Lauf neu (Sekunden bis Minuten je nach Teilstück) – auf dem Server in einem
 * eigenen Rechenprozess aufrufen.
 */
export function unitAlternativesOf(input: GenInput, init: Parameters<typeof generateSync>[1], o: UnitAlternativesOptions): UnitAlternativesResult {
  const frame = o.frame ?? IDENTITY;
  const max = Math.max(1, Math.min(20, Math.floor(o.max ?? UNIT_ALTERNATIVES_MAX)));
  const collected = new Map<Id, CollectedCandidate>();
  const r = generateSync(input, init, { collect: (id, c) => collected.set(id, c), ...(o.accept ? { accept: o.accept } : {}), ...(o.caches ? { caches: o.caches } : {}) });
  const empty = (reason_de: string, found = false): UnitAlternativesResult => ({ schema: UNIT_ALTERNATIVES_SCHEMA, variantKey: o.variantKey, unitIndex: o.unitIndex, found, reason_de, alternatives: [] });
  const v = r.variants.find((x) => x.resultHash === o.variantKey);
  if (!v) return empty('Die gewählte Variante ist nicht mehr aktuell – bitte die Grundrisse neu berechnen.');
  const c = collected.get(v.id);
  if (!c || !v.floor.units[o.unitIndex - 1]) return empty('Für diese Wohnung lassen sich keine Alternativen bilden.', true);
  const none = 'Für diese Wohnung lassen sich keine Alternativen bilden.';
  /** Feld einer Wohnung (Index in der Belegung, abgeleitetes Feld) und alle Anordnungen des Felds: die des Laufs, dann die zweite
   * Ableitung mit mehr Grundrissen (einmal je Feld) */
  const pools = new Map<Id, UnitDerivation[]>();
  const fieldOf = (unitIndex: number) => {
    const u = v.floor.units[unitIndex - 1];
    const at = u ? c.asm0.placed.findIndex((p) => p.slotId === u.slotId) : -1;
    const slot = u ? c.slots.find((d) => d.ctx.slotId === u.slotId) : undefined;
    if (!u || at < 0 || !slot) return null;
    let pool = pools.get(u.slotId);
    if (!pool) {
      // die Ableitungen des Laufs genügen, wenn eine weitere Quelle scheitert
      const tryGet = (f: () => UnitDerivation[]): UnitDerivation[] => {
        try {
          return f();
        } catch {
          return [];
        }
      };
      const more = tryGet(() => c.derive(slot.ctx, DERIVE_MORE).derivations);
      // Zonen-Suche: Anordnungen auch dort, wo die Muster genügen (eigene Kosten – erst nach den Mustern des Felds)
      const zones = tryGet(() => c.zones(slot.ctx, DERIVE_MORE));
      // generierte Grundrisse der Standardbibliothek (Variantenfabrik, Zonenbaukasten; Nutzer 05.12.2026) – die automatische
      // Planung nimmt sie nicht, hier stehen sie nach den Mustern des Felds und vor der Zonen-Suche zur Wahl
      const generated = tryGet(() => c.generated(slot.ctx, DERIVE_MORE));
      pool = [...[...slot.result.derivations, ...more].sort(byCost), ...generated.sort(byCost), ...zones.sort(byCost)];
      pools.set(u.slotId, pool);
    }
    return { at, slot, pool };
  };
  const swap = (placed: FloorAssembly['placed'], f: NonNullable<ReturnType<typeof fieldOf>>, d: UnitDerivation): FloorAssembly['placed'] =>
    placed.map((p, i) => (i === f.at ? { ...p, derivation: d, roomsLocal: toFloorFrame(d, f.slot.ctx) } : p));
  /** Geschossvariante einer Belegung wie im Lauf (null = nicht detaillierbar, harte Verstöße oder vom Host-Filter verworfen) */
  const variantOf = (placed: FloorAssembly['placed']): FloorPlanVariantDTO | null => {
    let alt: ReturnType<CollectedCandidate['finish']> = null;
    try {
      alt = c.finish({ ...c.asm0, placed });
    } catch {
      alt = null;
    }
    // wie im Lauf: ohne harte Verstöße (G = 1) und vom Host-Filter zugelassen (schiefe Ecke: regelsicher zurückdrehbar)
    if (!alt || alt.score.G < 1 || (o.accept && o.accept(alt) !== true)) return null;
    const full = withResultHash({ ...alt, rank: v.rank, flags: { ...v.flags, fallbackUnits: alt.flags?.fallbackUnits ?? v.flags.fallbackUnits, exploration: alt.flags?.exploration ?? false } });
    return variantToDTO(full, frame, r.precheck.hochhaus);
  };

  // schon übernommene Anordnungen anderer (oder dieser) Wohnungen derselben Variante einsetzen
  let placed0 = c.asm0.placed;
  for (const s of o.swaps ?? []) {
    const f = fieldOf(s.unitIndex);
    const d = f?.pool.find((x) => x.id === s.id);
    if (!f || !d) return empty('Eine übernommene Raumanordnung gibt es im Generator nicht mehr – bitte die Grundrisse neu berechnen.', true);
    placed0 = swap(placed0, f, d);
  }
  const f = fieldOf(o.unitIndex);
  if (!f) return empty(none, true);
  const cur = placed0[f.at]!.derivation;
  const baseDTO = o.swaps?.length ? variantOf(placed0) : variantToDTO(v, frame, r.precheck.hochhaus);
  if (!baseDTO) return empty('Die übernommenen Raumanordnungen lassen sich nicht mehr zusammen planen – bitte die Grundrisse neu berechnen.', true);
  const out: UnitAlternativeDTO[] = [{ id: cur.id, patternId: cur.patternId, cost: Math.round(cur.cost * 1000) / 1000, current: true, unit: baseDTO.units[o.unitIndex - 1]!, ...(o.swaps?.length ? { variant: baseDTO } : {}) }];

  // je Anordnung die günstigste; die gewählte nicht noch einmal
  const seen = new Set([layoutSignature(cur)]);
  for (const d of f.pool) {
    if (out.length > max) break;
    const sg = layoutSignature(d);
    if (seen.has(sg)) continue;
    seen.add(sg);
    const dto = variantOf(swap(placed0, f, d));
    const u = dto?.units[o.unitIndex - 1];
    if (!dto || !u) continue;
    out.push({ id: d.id, patternId: d.patternId, cost: Math.round(d.cost * 1000) / 1000, current: false, unit: u, variant: dto });
  }
  return {
    schema: UNIT_ALTERNATIVES_SCHEMA,
    variantKey: o.variantKey,
    unitIndex: o.unitIndex,
    found: true,
    reason_de: out.length > 1 ? null : 'Der Generator findet für das Feld dieser Wohnung keine weitere Raumanordnung.',
    alternatives: out,
  };
}
