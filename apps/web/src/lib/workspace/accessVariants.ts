// Erschließungsvariante des Büros (API /access-variants, Assistent design_access_variant)
export interface AccessVariantCase {
  depthM: number;
  lengthM: number;
  units: string[];
  fieldsWithPlan: string;
  cores: number;
  /** Spänner: Wohnungen je Kern, Wohnungen ohne Kernanschluss */
  unitsPerCore?: number[];
  unitsWithoutCore?: number;
  failing: string[];
}
export interface AccessVariantSketch {
  lengthM: number;
  widthM: number;
  fields: { type: string; ok: boolean; rects: { x: number; y: number }[][] }[];
  cores: { x: number; y: number }[][];
  access: { x: number; y: number }[][];
}
export interface AccessVariant {
  id: string;
  label: string;
  status: 'draft' | 'active' | 'off';
  spec: { kind: 'SP' | 'LG' | 'MG'; unitsPerSection: number; unitTypes: string[]; depthM: [number, number]; lengthM: [number, number]; priority?: number } | null;
  casesOk: number;
  cases: AccessVariantCase[];
  sketch: AccessVariantSketch | null;
  /** Probe mit dem Grundrissgenerator (mittlerer Testabschnitt) */
  probe?: { run: boolean; section?: string; fields?: number; unitsPlanned?: number; entrances?: number; ok?: boolean; reason?: string } | null;
  projectId: string | null;
  updatedAt: string;
}

/** Art der Erschließung als Text-Schlüssel (englischer Quelltext, übersetzt beim Anzeigen) */
export const ACCESS_KIND_LABEL: Record<string, string> = { SP: 'Stairwell access (Spänner)', LG: 'Gallery access (Laubengang)', MG: 'Central corridor (Mittelgang)' };
