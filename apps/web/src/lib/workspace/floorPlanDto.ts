// Ergebnisformat der Grundriss-Aufträge (Server: @plotra/floorplan, Schema plotra-floorplan/1).
// Koordinaten in gebäudelokalen Metern – derselbe Rahmen wie meshDatas. Der Generator selbst läuft nur auf dem Server.

export interface PtM { x: number; y: number }
export type FpUnitType = '1Zi' | '2Zi' | '3Zi' | '4Zi' | '5Zi';
export type FpWallKind = 'outer' | 'gallery' | 'parapet' | 'party' | 'core' | 'inner' | 'shaft';

export interface FpRoom { type: string; label: string; areaM2: number; polygon: PtM[] }
export interface FpUnit {
  index: number;
  unitType: FpUnitType;
  woflvM2: number;
  persons: number;
  polygon: PtM[];
  rooms: FpRoom[];
  freisitze: { kind: 'loggia' | 'balcony'; polygon: PtM[]; areaM2: number }[];
}
export interface FpOpening { a: PtM; b: PtM }
export interface FpDoor extends FpOpening { kind: 'entrance' | 'interior' | 'freisitz'; swing: 'in' | 'out' | 'sliding'; hinge: 'a' | 'b' }
export interface FpWindow extends FpOpening { sillM: number; heightM: number; frenchDoor: boolean }
export interface FpFinding { severity: 'hard' | 'warning'; category: string; title: string; message: string; refs: string[] }

export type FpDrawStyle = 'wallOuter' | 'wallParty' | 'wallCore' | 'wallInner' | 'window' | 'door' | 'doorSwing' | 'core' | 'furniture';
/** Zeichnung aus dem Zeichenmodell des Generators (Wände mit Aussparungen, Türaufschläge, Treppe, Aufzug, Möbel) */
export interface FpDraw { s: FpDrawStyle; k: 'poly' | 'line'; p: PtM[] }

export interface FpVariant {
  key: string;
  rank: number;
  aborted: boolean;
  outline: PtM[];
  units: FpUnit[];
  walls: { a: PtM; b: PtM; thicknessM: number; kind: FpWallKind }[];
  doors: FpDoor[];
  windows: FpWindow[];
  cores: { stair: PtM[]; landing: PtM[]; lift?: PtM[] }[];
  shafts: PtM[][];
  circulation: { kind: 'GALLERY' | 'CORRIDOR' | 'LANDING'; polygon: PtM[] }[];
  /** ab DTO-Revision 3; ältere Ergebnisse ohne */
  drawing?: FpDraw[];
  metrics: { bgfM2: number; wohnflaecheM2: number; effizienz: number; wohnungen: number; mix: Partial<Record<FpUnitType, number>> };
  grade: 'A' | 'B' | 'C';
  findings: FpFinding[];
  conform: boolean;
}

export interface FpPlan {
  schema: string;
  buildingId: string;
  blockIndex: number;
  variants: FpVariant[];
  notice_de: string | null;
  attribution: string | null;
}

export type FpBlockStatus = 'pending' | 'running' | 'done' | 'cached' | 'unsupported' | 'failed' | 'cancelled';
export type FpJobStatus = 'queued' | 'running' | 'done' | 'failed' | 'cancelled';

/** Fortschritt: Arbeitspakete, bewertete Kandidaten, gefundene Varianten, Laufzeit; previewRev = neue Zwischenstände */
export interface FpProgress {
  blockIndex: number;
  phase?: string;
  jobsDone: number;
  jobsTotal: number;
  checked?: number;
  found?: number;
  elapsedMs?: number;
  previewRev?: number;
}

export interface FpJob {
  id: string;
  status: FpJobStatus;
  buildingId: string;
  createdAt: string;
  finishedAt: string | null;
  cost: number;
  progress: FpProgress | null;
  position: number;
  error: string | null;
  /** `preview`: vorläufige beste Auswahl, solange der Block rechnet */
  blocks: { blockIndex: number; status: FpBlockStatus; reason: string | null; split?: boolean; plan: FpPlan | null; preview?: FpPlan | null; /** Grundriss aus der Ersatzteilung dieser Stufe (Teilung.alt) */ teilungAlt?: number }[];
  /** Blöcke, deren Ersatzteilung der Server in das Gebäude übernommen hat (Antwort mit `building`) */
  teilungAdopted?: number[];
  /** Regel UMW-L12: Blöcke, deren Teilung der Server mit den Lärmwerten neu abgeleitet hat, und die bewertete Laubengang-Alternative */
  noiseTeilung?: { blocks: number[]; alternative: { kind: string; selected: boolean; summary_de: string; depthReducedM: number } | null } | null;
}

/** Zimmerzahl des Generators → Wohnungstyp der Engine (Farben, Legende) */
export const ZI_TO_UNIT: Record<FpUnitType, string> = { '1Zi': 'Studio', '2Zi': '1-bed', '3Zi': '2-bed', '4Zi': '3-bed', '5Zi': '4-bed' };
