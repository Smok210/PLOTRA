// Server-Prüfung bearbeiteter Grundrisse (Dok. 52 E3): Vertrag mit der Route POST …/plan-edits/…/check und reine Hilfen für die
// Anzeige (Gruppen, Auswahl des Bauteils). Eigene Regeln (Hausregeln, Mindestmaße) laufen nur auf dem Server (Dok. 52 §4.4 Nr. 3).

import type { FpModel, FpUnitType, PtM } from './floorPlanDto';
import { isMovableWall } from './planWall';

export interface PlanFinding {
  code: string;
  rule: string;
  /** law = Landesrecht; norm = Norm/Fachliteratur (Bewegungsflächen, Dok. 58); design = Hausregel (Generator-Prüfregeln) */
  category: 'law' | 'norm' | 'design';
  severity: 'error' | 'warning';
  message_de: string;
  /** Bauteile und Räume des Modells, erstes = Hauptbauteil */
  ids: string[];
  unit?: number;
  at?: PtM;
  ref?: string;
  /** durch die Bearbeitung entstanden (gibt es in der Ausgangsfassung nicht); fehlt ohne gespeicherte Ausgangsfassung */
  fromEdit?: boolean;
}

export interface PlanCheckResult {
  findings: PlanFinding[];
  metrics: {
    units: { index: number; unitType: FpUnitType; woflvM2: number; deltaM2: number | null }[];
    wohnflaecheM2: number;
    wohnungen: number;
    mix: Partial<Record<FpUnitType, number>>;
    effizienz: number | null;
  };
  base: { wohnflaecheM2: number; wohnungen: number; findings: number } | null;
  deltaWohnflaecheM2: number | null;
  /**
   * Dok. 57 E4: woraus geprüft wurde – 'server' = Nachrechnung aus Ausgangsfassung + Operationen (maßgeblich), 'client' = mitgeschickte
   * Variante (ohne gespeicherte Bearbeitung bzw. ohne Bauteilmodell); `mismatches` = Abweichungen der mitgeschickten Variante
   */
  recalculated?: { source: 'server' | 'client'; skipped?: number; ms?: number; mismatches?: number; diffs?: string[] };
}

/** Stand der Prüfung eines Abschnitts */
export interface PlanCheckState {
  status: 'pending' | 'done' | 'error';
  /** Bearbeitungsstand, auf den sich das Ergebnis bezieht (Fassung + Operationen) */
  sig: string;
  result: PlanCheckResult | null;
}

/** Befund, der in der Bearbeitung zählt: durch sie entstanden oder (ohne Vergleich) unbekannter Herkunft */
export const isEditFinding = (f: PlanFinding): boolean => f.fromEdit !== false;

export interface FindingGroup {
  category: 'law' | 'norm' | 'design';
  severity: 'error' | 'warning';
  items: PlanFinding[];
}

/** Gruppen in fester Reihenfolge: Gesetz, Norm, Hausregel; Fehler vor Warnung; leere Gruppen entfallen */
export function groupFindings(fs: readonly PlanFinding[]): FindingGroup[] {
  const out: FindingGroup[] = [];
  for (const category of ['law', 'norm', 'design'] as const) {
    for (const severity of ['error', 'warning'] as const) {
      const items = fs.filter((f) => f.category === category && f.severity === severity);
      if (items.length) out.push({ category, severity, items });
    }
  }
  return out;
}

export type SelectKind = 'furniture' | 'door' | 'room' | 'wall';

/** Bauteil eines Befunds, das sich im Editor wählen lässt (Tür, Möbel, Raum, verschiebbare Innenwand), in der Reihenfolge der Ids */
export function selectableOf(parts: readonly FpModel[] | null, ids: readonly string[]): { kind: SelectKind; id: string } | null {
  if (!parts) return null;
  for (const id of ids) {
    for (const p of parts) {
      if (p.doors.some((d) => d.id === id)) return { kind: 'door', id };
      if (p.furniture.some((f) => f.id === id)) return { kind: 'furniture', id };
      if (p.rooms.some((r) => r.id === id)) return { kind: 'room', id };
      const w = p.walls.find((x) => x.id === id);
      if (w && isMovableWall(w)) return { kind: 'wall', id };
    }
  }
  return null;
}

/** kurzer Signaturwert einer Operationsliste (FNV-1a über die Serialisierung) */
export function opsSignature(ops: unknown): string {
  const s = JSON.stringify(ops);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}
