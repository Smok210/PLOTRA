// Bearbeitungen eines Grundrisses (Dok. 52, Etappe E0): Vertrag zwischen Web und API (nur Typen).
// Server: apps/api/src/lib/planEdits.ts (Prüfung) und apps/api/src/routes/planEdits.ts (Routen).

/** eine Bearbeitungsoperation; der Server prüft Form und Größe, nicht die Geometrie */
export type PlanOp =
  | { op: 'furniture.move'; id: string; t: number; offset: number; rotation: number; refWallId?: string | null }
  | { op: 'furniture.remove'; id: string }
  | { op: 'door.move'; id: string; t: number }
  | { op: 'door.flip'; id: string; hinge?: 'a' | 'b'; swingInto?: string | null }
  | { op: 'room.rename'; id: string; label?: string; type?: string }
  /** Innen- oder (E2c) Wohnungstrennwand mit ihrer Kette senkrecht verschieben: Versatz in m längs der linken Normalen a→b (Dok. 52 E2a) */
  | { op: 'wall.move'; id: string; delta: number }
  /** Innenwand zwischen zwei Räumen derselben Wohnung löschen; die Räume werden einer (E2b) */
  | { op: 'wall.remove'; id: string }
  /**
   * Raum mit einer neuen Innenwand teilen (E2b): Kennung der neuen Wand (daraus `<id>.r` neuer Raum, `<id>.d` Tür), Punkt auf der
   * Achse und Richtung in Grad im Modellrahmen; Typ und Name des neuen Raums (Standard ZIMMER bzw. ABSTELL unter 4 m²), optional mit Tür
   */
  | { op: 'wall.add'; id: string; roomId: string; p: [number, number]; angle: number; type?: string; label?: string; door?: boolean }
  /** Innentür in eine Innenwand setzen: Lage t (m ab a), Rohbaumaß (Standard 0,885 m nach DIN 18100) */
  | { op: 'door.add'; id: string; wallId: string; t: number; width?: number }
  | { op: 'door.remove'; id: string }
  /** Möbel aus dem Katalog hinzufügen: Art, Länge w und Tiefe d (m), Lage wie furniture.move */
  | { op: 'furniture.add'; id: string; type: string; w: number; d: number; t: number; offset: number; rotation: number; refWallId: string | null }
  /** Möbel tauschen (andere Art bzw. Größe aus dem Katalog), mit neuer Lage; eine Gruppe (Stühle am Tisch) entfällt */
  | { op: 'furniture.swap'; id: string; type: string; w: number; d: number; t: number; offset: number; rotation: number; refWallId?: string | null };

export type PlanOpName = PlanOp['op'];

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
