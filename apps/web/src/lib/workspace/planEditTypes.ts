// Bearbeitungen eines Grundrisses (Dok. 52, Etappe E0): Vertrag zwischen Web und API (nur Typen).
// Server: apps/api/src/lib/planEdits.ts (Prüfung) und apps/api/src/routes/planEdits.ts (Routen).

/** eine Bearbeitungsoperation; der Server prüft Form und Größe, nicht die Geometrie */
export type PlanOp =
  | { op: 'furniture.move'; id: string; t: number; offset: number; rotation: number; refWallId?: string | null }
  | { op: 'furniture.remove'; id: string }
  | { op: 'door.move'; id: string; t: number }
  | { op: 'door.flip'; id: string; hinge?: 'a' | 'b'; swingInto?: string | null }
  | { op: 'room.rename'; id: string; label?: string; type?: string }
  /** Innenwand (mit ihrer Kette) senkrecht verschieben: Versatz in m längs der linken Normalen a→b (Dok. 52 E2a) */
  | { op: 'wall.move'; id: string; delta: number };

export interface PlanEdit {
  schema: 'plotra-plan-edit/1';
  buildingId: string;
  blockIndex: number;
  /** Schlüssel der bearbeiteten Variante (FpVariant.key) */
  variantKey: string;
  /** Generatorstand der Ausgangsfassung (generatorVersion des Grundrissdienstes), null wenn unbekannt */
  generatorVersion: string | null;
  /** SHA-256 (hex) der eingefrorenen Ausgangsfassung, vom Server berechnet */
  baseHash: string;
  ops: PlanOp[];
  /** fortlaufende Fassung, vom Server bei jedem Speichern erhöht (für Konflikterkennung) */
  revision: number;
  createdAt: string;
  updatedAt: string;
  /** Nutzer-Id */
  updatedBy: string;
}
