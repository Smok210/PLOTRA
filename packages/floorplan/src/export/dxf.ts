/**
 * Own AutoCAD R12 ASCII DXF writer (module-contracts §4.11): HEADER ($ACADVER AC1009, $INSUNITS = 4 mm),
 * TABLES (LTYPE, LAYER with all DXF_LAYERS, STYLE), ENTITIES (LINE, POLYLINE/VERTEX/SEQEND, ARC, CIRCLE, TEXT).
 * Geometry comes exclusively from buildDrawModel(). Output is pure ASCII: non-ASCII characters are written as
 * \U+XXXX escapes (read by AutoCAD, BricsCAD, LibreCAD, QCAD); multi-line labels become one TEXT per line.
 */
import { DXF_LAYERS, type DrawModel, type DrawPrimitive, type DxfLayer, type ExportArtifact, type ExportOptions, type Variant } from '@/model';
import { buildDrawModel } from './drawModel';
import { exportFilename, type ExportContext } from './filename';
import { dataSourceLines, wrapComment, type ExportDataSource } from './meta';

/** AutoCAD colour index and line type per layer. */
const LAYER_DEF: Record<DxfLayer, { color: number; ltype: 'CONTINUOUS' | 'DASHED' }> = {
  [DXF_LAYERS.outline]: { color: 7, ltype: 'CONTINUOUS' },
  [DXF_LAYERS.wallOuter]: { color: 7, ltype: 'CONTINUOUS' },
  [DXF_LAYERS.wallParty]: { color: 1, ltype: 'CONTINUOUS' },
  [DXF_LAYERS.wallCore]: { color: 5, ltype: 'CONTINUOUS' },
  [DXF_LAYERS.wallInner]: { color: 8, ltype: 'CONTINUOUS' },
  [DXF_LAYERS.wallParapet]: { color: 8, ltype: 'CONTINUOUS' },
  [DXF_LAYERS.door]: { color: 3, ltype: 'CONTINUOUS' },
  [DXF_LAYERS.window]: { color: 4, ltype: 'CONTINUOUS' },
  [DXF_LAYERS.room]: { color: 9, ltype: 'CONTINUOUS' },
  [DXF_LAYERS.roomText]: { color: 7, ltype: 'CONTINUOUS' },
  [DXF_LAYERS.core]: { color: 6, ltype: 'CONTINUOUS' },
  [DXF_LAYERS.shaft]: { color: 8, ltype: 'CONTINUOUS' },
  [DXF_LAYERS.freisitz]: { color: 30, ltype: 'CONTINUOUS' },
  [DXF_LAYERS.furniture]: { color: 252, ltype: 'CONTINUOUS' },
  [DXF_LAYERS.axisGrid]: { color: 9, ltype: 'DASHED' },
  [DXF_LAYERS.graphAccess]: { color: 1, ltype: 'CONTINUOUS' },
  [DXF_LAYERS.graphAdjacency]: { color: 5, ltype: 'DASHED' },
  [DXF_LAYERS.residual]: { color: 1, ltype: 'DASHED' },
};

/** Number for group values: integers plain, otherwise ≤ 6 decimals without trailing zeros, never "-0". */
export function dxfNum(x: number): string {
  if (!Number.isFinite(x)) throw new RangeError(`DXF: nicht endliche Zahl ${x}`);
  if (Number.isInteger(x)) return x === 0 ? '0' : String(x);
  let s = x.toFixed(6).replace(/0+$/, '').replace(/\.$/, '');
  if (s === '-0') s = '0';
  return s;
}

/** ASCII-only text value: control characters removed, non-ASCII as \U+XXXX. */
export function dxfText(s: string): string {
  let out = '';
  for (const ch of s) {
    const cp = ch.codePointAt(0) as number;
    if (cp < 32) continue;
    if (cp < 127) out += ch;
    else out += `\\U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
  }
  return out;
}

class DxfWriter {
  private readonly lines: string[] = [];
  g(code: number, value: string | number): this {
    this.lines.push(String(code).padStart(3, ' '), typeof value === 'number' ? dxfNum(value) : value);
    return this;
  }
  toString(): string {
    return this.lines.join('\n') + '\n';
  }
}

function header(w: DxfWriter, dm: DrawModel): void {
  const b = dm.bbox;
  w.g(0, 'SECTION').g(2, 'HEADER');
  w.g(9, '$ACADVER').g(1, 'AC1009');
  w.g(9, '$DWGCODEPAGE').g(3, 'ANSI_1252');
  w.g(9, '$INSUNITS').g(70, 4);
  w.g(9, '$MEASUREMENT').g(70, 1);
  w.g(9, '$EXTMIN').g(10, b.x0).g(20, b.y0).g(30, 0);
  w.g(9, '$EXTMAX').g(10, b.x1).g(20, b.y1).g(30, 0);
  w.g(9, '$LIMMIN').g(10, b.x0).g(20, b.y0);
  w.g(9, '$LIMMAX').g(10, b.x1).g(20, b.y1);
  w.g(0, 'ENDSEC');
}

function tables(w: DxfWriter): void {
  w.g(0, 'SECTION').g(2, 'TABLES');
  // line types
  w.g(0, 'TABLE').g(2, 'LTYPE').g(70, 2);
  w.g(0, 'LTYPE').g(2, 'CONTINUOUS').g(70, 0).g(3, 'Solid line').g(72, 65).g(73, 0).g(40, 0);
  w.g(0, 'LTYPE').g(2, 'DASHED').g(70, 0).g(3, '__ __ __ __').g(72, 65).g(73, 2).g(40, 300).g(49, 200).g(49, -100);
  w.g(0, 'ENDTAB');
  // layers
  const layers = Object.values(DXF_LAYERS) as DxfLayer[];
  w.g(0, 'TABLE').g(2, 'LAYER').g(70, layers.length + 1);
  w.g(0, 'LAYER').g(2, '0').g(70, 0).g(62, 7).g(6, 'CONTINUOUS');
  for (const name of layers) {
    const d = LAYER_DEF[name];
    w.g(0, 'LAYER').g(2, name).g(70, 0).g(62, d.color).g(6, d.ltype);
  }
  w.g(0, 'ENDTAB');
  // text style
  w.g(0, 'TABLE').g(2, 'STYLE').g(70, 1);
  w.g(0, 'STYLE').g(2, 'STANDARD').g(70, 0).g(40, 0).g(41, 1).g(50, 0).g(71, 0).g(42, 250).g(3, 'txt').g(4, '');
  w.g(0, 'ENDTAB');
  w.g(0, 'ENDSEC');
}

function polyline(w: DxfWriter, layer: string, pts: DrawPrimitive['pts'], closed: boolean): void {
  w.g(0, 'POLYLINE').g(8, layer).g(66, 1).g(10, 0).g(20, 0).g(30, 0).g(70, closed ? 1 : 0);
  for (const p of pts) w.g(0, 'VERTEX').g(8, layer).g(10, p.x).g(20, p.y).g(30, 0);
  w.g(0, 'SEQEND').g(8, layer);
}

function entity(w: DxfWriter, p: DrawPrimitive): void {
  const layer = p.layer;
  switch (p.kind) {
    case 'line': {
      const [a, b] = p.pts;
      if (!a || !b) return;
      w.g(0, 'LINE').g(8, layer).g(10, a.x).g(20, a.y).g(30, 0).g(11, b.x).g(21, b.y).g(31, 0);
      return;
    }
    case 'polygon':
    case 'polyline':
      if (p.pts.length < 2) return;
      // RFC 025 § 2: wall fills are screen poché only – CAD gets the joined contour lines of the walls
      if (p.kind === 'polygon' && (p.style === 'wallOuter' || p.style === 'wallParty' || p.style === 'wallCore' || p.style === 'wallInner')) return;
      polyline(w, layer, p.pts, p.kind === 'polygon' || p.closed === true);
      return;
    case 'arc':
      if (!p.arc) return;
      w.g(0, 'ARC').g(8, layer).g(10, p.arc.center.x).g(20, p.arc.center.y).g(30, 0).g(40, p.arc.r).g(50, p.arc.startDeg).g(51, p.arc.endDeg);
      return;
    case 'circle': {
      const c = p.arc?.center ?? p.pts[0];
      if (!c) return;
      w.g(0, 'CIRCLE').g(8, layer).g(10, c.x).g(20, c.y).g(30, 0).g(40, p.arc?.r ?? 100);
      return;
    }
    case 'text': {
      const at = p.pts[0];
      if (!at || !p.text) return;
      const h = p.textHeight ?? 250;
      const lines = p.text.split('\n');
      const step = h * 1.5;
      lines.forEach((line, i) => {
        const y = Math.round(at.y + ((lines.length - 1) / 2 - i) * step);
        // 72 = 1 (centre), 73 = 2 (middle): alignment point 11/21 is used
        w.g(0, 'TEXT').g(8, layer).g(10, at.x).g(20, y).g(30, 0).g(40, h).g(1, dxfText(line)).g(72, 1).g(11, at.x).g(21, y).g(31, 0).g(73, 2);
      });
      return;
    }
  }
}

/** DXF text of a drawing model (exposed for tests and for the UI's "copy as DXF"). */
export function drawModelToDxf(dm: DrawModel): string {
  const w = new DxfWriter();
  header(w, dm);
  tables(w);
  w.g(0, 'SECTION').g(2, 'ENTITIES');
  for (const p of dm.primitives) entity(w, p);
  w.g(0, 'ENDSEC');
  w.g(0, 'EOF');
  return w.toString();
}

/** Leading 999 comment groups with the data-source attribution (AP-12); empty without sources. ASCII, ≤ 240 chars each. */
export function dxfComments(sources: readonly ExportDataSource[] | undefined): string {
  const w = new DxfWriter();
  for (const line of dataSourceLines(sources)) for (const part of wrapComment(dxfText(line))) w.g(999, part);
  return sources?.length ? w.toString() : '';
}

/** DXF R12 export of a variant (plan frame by default, mm). */
export function toDxf(v: Variant, o: ExportOptions & ExportContext): ExportArtifact {
  const dm = buildDrawModel(v, { frame: o.frame, includeFurniture: o.includeFurniture, includeGraphs: o.includeGraphs, includeAxisGrid: o.includeAxisGrid, labels: true });
  return { filename: exportFilename(v, 'dxf', o.isoDate ?? '', o.state), mime: 'image/vnd.dxf', data: dxfComments(o.dataSources) + drawModelToDxf(dm) };
}
