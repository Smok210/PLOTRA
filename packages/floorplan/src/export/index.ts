/** Barrel of src/export (A7, module-contracts §4.11). */
import type { ExportArtifact, ExportFormat, ExportOptions, Variant } from '@/model';
import { toCsvFindings, toCsvRooms, toCsvUnits } from './csv';
import { toDxf } from './dxf';
import type { ExportContext } from './filename';
import { toJson } from './json';
import { toPng } from './png';
import { toSvg } from './svg';

export { type DrawOptions, buildDrawModel, roomLabel, unitLabel, ROOM_TEXT_HEIGHT, UNIT_TEXT_HEIGHT } from './drawModel';
export { furnishObjects, normDoors, withNormDoors, type FurnObject, type FurnType, type FurnSide } from './furnish';
export { toDxf, drawModelToDxf, dxfComments, dxfNum, dxfText } from './dxf';
export { toCsvRooms, toCsvUnits, toCsvFindings, CSV_HEADERS, csvNumber } from './csv';
export { toSvg, toSvgString, escapeXml, type SvgOptions } from './svg';
export { toPng, pngSize, PNG_MAX_SIDE } from './png';
export { toJson } from './json';
export { exportFilename, exportFilenameMulti, inferState, type ExportContext } from './filename';
export { dataSourceLines, wrapComment, type ExportDataSource } from './meta';

/** Default export options (plan frame, no furniture/graphs/grid, ';' and decimal comma). */
export function defaultExportOptions(format: ExportFormat): ExportOptions {
  return { format, frame: 'plan', includeFurniture: false, includeGraphs: false, includeAxisGrid: false, pxPerM: 50, csvDelimiter: ';', decimalComma: true };
}

/**
 * One entry point for the UI's export menu. `all` is used by 'csv-units' (all variants of the result);
 * the date is passed in by the caller (never read here).
 */
export async function exportVariant(v: Variant, o: ExportOptions & ExportContext, all: readonly Variant[] = [v]): Promise<ExportArtifact> {
  switch (o.format) {
    case 'dxf':
      return toDxf(v, o);
    case 'csv-rooms':
      return toCsvRooms(v, o);
    case 'csv-units':
      return toCsvUnits(all, o);
    case 'csv-findings':
      return toCsvFindings(v, o);
    case 'svg':
      return toSvg(v, o);
    case 'png':
      return toPng(v, o);
    case 'json':
      return toJson(v, o);
  }
}
export { massingPrisms, massingToGeoJson, massingToCityJson, massingToGlb, massingToIfc, massingToDxf, ifcGuid, SITE_DXF_LAYERS, type Prism, type PlanUnitsIn } from './massing';
