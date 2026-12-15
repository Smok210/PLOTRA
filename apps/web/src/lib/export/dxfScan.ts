// Liest die Sätze einer DXF-Datei grob (Typ, Ebene, Gruppen) – für Tests und Prüfungen der Grundriss-DXF (dxfPlan.ts).

export interface DxfRecord { type: string; section: string; layer: string | null; codes: [number, string][] }

export function scanDxf(dxf: string): DxfRecord[] {
  const lines = dxf.split(/\r?\n/);
  const out: DxfRecord[] = [];
  let section = '';
  let cur: DxfRecord | null = null;
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number(lines[i]!.trim());
    const value = lines[i + 1]!.trim();
    if (code === 0) {
      cur = { type: value, section, layer: null, codes: [] };
      out.push(cur);
      continue;
    }
    if (cur?.type === 'SECTION' && code === 2) section = value;
    if (!cur) continue;
    cur.codes.push([code, value]);
    if (code === 8 && cur.layer === null) cur.layer = value;
  }
  return out;
}

/** Sätze eines Typs auf einer Ebene im Modellbereich (ENTITIES) */
export const entitiesOn = (recs: readonly DxfRecord[], type: string, layer: string): DxfRecord[] =>
  recs.filter((r) => r.section === 'ENTITIES' && r.type === type && r.layer === layer);

/** Wert eines Attributs (ATTRIB mit Kennzeichen `tag`) aller Einfügungen */
export const attribValues = (recs: readonly DxfRecord[], tag: string): string[] =>
  recs.filter((r) => r.type === 'ATTRIB' && r.codes.some(([c, v]) => c === 2 && v === tag)).map((r) => r.codes.find(([c]) => c === 1)?.[1] ?? '');
