// Einstieg für den Planimport von Zeichnungen: Dateiendung → Leser. DWG wird nicht gelesen (die einzige Browser-Bibliothek,
// libredwg-web, steht unter GPL-3.0) – Hinweis auf DXF-Export.
import type { CadDrawing } from './drawing';
import { parseDxf } from './dxf';
import { parseKml, parseKmz } from './kml';

export const CAD_EXTENSIONS = ['dxf', 'kml', 'kmz', 'dwg'] as const;
export const cadExtension = (name: string) => name.split('.').pop()?.toLowerCase() ?? '';
export const isCadFile = (name: string) => (CAD_EXTENSIONS as readonly string[]).includes(cadExtension(name));
/** größte Datei, die gelesen wird (Bytes) */
export const MAX_CAD_FILE = 80 * 1024 * 1024;

/** DXF-Text: UTF-8, ältere Dateien (vor AutoCAD 2007) oft Windows-1252 */
function decodeDxf(buf: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    return new TextDecoder('windows-1252').decode(buf);
  }
}

export async function readCadFile(file: { name: string; arrayBuffer(): Promise<ArrayBuffer> }): Promise<CadDrawing> {
  const ext = cadExtension(file.name);
  if (ext === 'dwg') throw new Error('DWG files cannot be read in the browser yet. Please export the drawing as DXF.');
  const buf = new Uint8Array(await file.arrayBuffer());
  if (buf.length > MAX_CAD_FILE) throw new Error('The file is too large.');
  if (ext === 'dxf') return parseDxf(decodeDxf(buf));
  if (ext === 'kml') return parseKml(new TextDecoder().decode(buf));
  if (ext === 'kmz') return parseKmz(buf);
  throw new Error('Unsupported file type.');
}
