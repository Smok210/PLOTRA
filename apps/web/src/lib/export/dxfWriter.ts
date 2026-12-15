// DXF R2000 (AC1015) für die Grundrisse (Nutzer 15.12.2026: „Alle Wände ohne Füllung. Keine Türen oder Fenster … Mache Vorschläge wie
// eine saubere DXF Datei aufgebaut ist“). R12 kennt keine Schraffur; R2000 liest jedes CAD-Programm (Vectorworks, AutoCAD, BricsCAD,
// ArchiCAD, Rhino, LibreCAD). Geschrieben werden LWPOLYLINE, LINE, ARC, CIRCLE, TEXT, HATCH (Vollfüllung, Polylinienränder) und Blöcke
// mit Attributen (INSERT/ATTRIB). Einheit Millimeter ($INSUNITS 4). Jeder Satz trägt Kennung (5) und Besitzer (330), die Tabellen sind
// vollständig (VPORT, LTYPE, LAYER, STYLE, VIEW, UCS, APPID, DIMSTYLE, BLOCK_RECORD), OBJECTS mit Stammverzeichnis und ACAD_GROUP.
// Text ist reines ASCII: andere Zeichen als \U+XXXX.

export interface Pt { x: number; y: number }

export interface DxfLayerDef {
  name: string;
  /** AutoCAD-Farbnummer */
  color: number;
  /** Linienstärke in 1/100 mm (25 = 0,25 mm); fehlt = Vorgabe */
  weight?: number;
  /** false = nicht drucken (Hilfsflächen) */
  plot?: boolean;
  dashed?: boolean;
}

export type DxfEnt =
  | { t: 'poly'; layer: string; pts: readonly Pt[]; closed: boolean }
  | { t: 'line'; layer: string; a: Pt; b: Pt }
  | { t: 'arc'; layer: string; c: Pt; r: number; start: number; end: number }
  | { t: 'circle'; layer: string; c: Pt; r: number }
  | { t: 'text'; layer: string; at: Pt; h: number; text: string; rot?: number; center?: boolean }
  /** Vollfüllung; Ringe: erster außen, weitere Löcher bzw. weitere Flächen (gerade-ungerade) */
  | { t: 'hatch'; layer: string; rings: readonly (readonly Pt[])[] }
  | { t: 'insert'; layer: string; block: string; at: Pt; rot?: number; sx?: number; sy?: number; attrs?: Record<string, string> };

export interface DxfAttDef { tag: string; prompt: string; at: Pt; h: number; layer: string; invisible?: boolean }
export interface DxfBlock { name: string; ents: DxfEnt[]; attdefs?: DxfAttDef[] }

const num = (v: number): string => {
  if (!Number.isFinite(v)) throw new RangeError(`DXF: keine endliche Zahl ${v}`);
  const r = Math.round(v * 1000) / 1000;
  return r === 0 ? '0' : String(r);
};

/** ASCII-Text: Steuerzeichen entfallen, alles außerhalb ASCII als \U+XXXX */
export const asciiText = (s: string): string => {
  let out = '';
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (cp < 32) continue;
    out += cp < 127 ? ch : `\\U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
  }
  return out;
};

/** Ebenen- und Blocknamen: Buchstaben, Ziffern, _ und - */
export const dxfName = (s: string): string =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .toUpperCase()
    .slice(0, 255) || 'X';

export function writeDxf2000(o: { layers: readonly DxfLayerDef[]; blocks?: readonly DxfBlock[]; ents: readonly DxfEnt[] }): string {
  const out: string[] = [];
  const g = (code: number, value: string | number) => out.push(String(code).padStart(3, ' '), typeof value === 'number' ? num(value) : value);
  let next = 0x20;
  const handle = () => (next++).toString(16).toUpperCase();

  // Ausdehnung (für Kopf und Ansichtsfenster)
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const grow = (p: Pt, r = 0) => { x0 = Math.min(x0, p.x - r); y0 = Math.min(y0, p.y - r); x1 = Math.max(x1, p.x + r); y1 = Math.max(y1, p.y + r); };
  for (const e of o.ents) {
    if (e.t === 'poly') e.pts.forEach((p) => grow(p));
    else if (e.t === 'line') { grow(e.a); grow(e.b); }
    else if (e.t === 'arc' || e.t === 'circle') grow(e.c, e.r);
    else if (e.t === 'hatch') e.rings.forEach((r) => r.forEach((p) => grow(p)));
    else grow(e.at);
  }
  if (!Number.isFinite(x0)) x0 = y0 = x1 = y1 = 0;

  const blocks = o.blocks ?? [];
  // Kennungen der Tabellen und festen Sätze vorab, damit Verweise stimmen
  const H = {
    vport: handle(), ltype: handle(), layer: handle(), style: handle(), view: handle(), ucs: handle(), appid: handle(), dimstyle: handle(), brec: handle(),
    dict: handle(), group: handle(),
    ms: handle(), ps: handle(), msBlock: handle(), msEnd: handle(), psBlock: handle(), psEnd: handle()
  };
  const blockH = blocks.map(() => ({ rec: handle(), begin: handle(), end: handle() }));
  const layers = [{ name: '0', color: 7 } as DxfLayerDef, ...o.layers.filter((l) => l.name !== '0')];
  const usesDashed = layers.some((l) => l.dashed);

  // ---- HEADER ----
  const headerAt = out.length;
  g(0, 'SECTION'); g(2, 'HEADER');
  g(9, '$ACADVER'); g(1, 'AC1015');
  g(9, '$DWGCODEPAGE'); g(3, 'ANSI_1252');
  g(9, '$INSBASE'); g(10, 0); g(20, 0); g(30, 0);
  g(9, '$EXTMIN'); g(10, x0); g(20, y0); g(30, 0);
  g(9, '$EXTMAX'); g(10, x1); g(20, y1); g(30, 0);
  g(9, '$LIMMIN'); g(10, x0); g(20, y0);
  g(9, '$LIMMAX'); g(10, x1); g(20, y1);
  g(9, '$LTSCALE'); g(40, 1);
  g(9, '$INSUNITS'); g(70, 4);
  g(9, '$MEASUREMENT'); g(70, 1);
  g(9, '$LUNITS'); g(70, 2);
  g(9, '$LUPREC'); g(70, 0);
  g(9, '$HANDSEED'); g(5, 'HANDSEED');
  g(0, 'ENDSEC');
  // ---- CLASSES ----
  g(0, 'SECTION'); g(2, 'CLASSES'); g(0, 'ENDSEC');

  // ---- TABLES ----
  g(0, 'SECTION'); g(2, 'TABLES');
  const table = (name: string, h: string, count: number, dim = false) => {
    g(0, 'TABLE'); g(2, name); g(5, h); g(330, 0); g(100, 'AcDbSymbolTable'); g(70, count);
    if (dim) g(100, 'AcDbDimStyleTable');
  };
  const rec = (type: string, owner: string, sub: string, name: string, dimHandle = false) => {
    g(0, type); g(dimHandle ? 105 : 5, handle()); g(330, owner); g(100, 'AcDbSymbolTableRecord'); g(100, sub); g(2, name); g(70, 0);
  };
  // Ansichtsfenster auf die Ausdehnung
  table('VPORT', H.vport, 1);
  rec('VPORT', H.vport, 'AcDbViewportTableRecord', '*ACTIVE');
  const w = Math.max(x1 - x0, 1), h = Math.max(y1 - y0, 1);
  g(10, 0); g(20, 0); g(11, 1); g(21, 1); g(12, (x0 + x1) / 2); g(22, (y0 + y1) / 2); g(13, 0); g(23, 0); g(14, 10); g(24, 10); g(15, 10); g(25, 10);
  g(16, 0); g(26, 0); g(36, 1); g(17, 0); g(27, 0); g(37, 0); g(40, Math.max(h, w / 1.6) * 1.1); g(41, 1.6); g(42, 50); g(43, 0); g(44, 0); g(50, 0); g(51, 0);
  g(71, 0); g(72, 100); g(73, 1); g(74, 3); g(75, 0); g(76, 0); g(77, 0); g(78, 0);
  g(0, 'ENDTAB');
  // Linienarten
  table('LTYPE', H.ltype, usesDashed ? 4 : 3);
  for (const n of ['ByBlock', 'ByLayer', 'Continuous']) { rec('LTYPE', H.ltype, 'AcDbLinetypeTableRecord', n); g(3, n === 'Continuous' ? 'Solid line' : ''); g(72, 65); g(73, 0); g(40, 0); }
  if (usesDashed) { rec('LTYPE', H.ltype, 'AcDbLinetypeTableRecord', 'DASHED'); g(3, '__ __ __'); g(72, 65); g(73, 2); g(40, 300); g(49, 200); g(74, 0); g(49, -100); g(74, 0); }
  g(0, 'ENDTAB');
  // Ebenen
  table('LAYER', H.layer, layers.length);
  for (const l of layers) {
    rec('LAYER', H.layer, 'AcDbLayerTableRecord', l.name);
    g(62, l.color); g(6, l.dashed ? 'DASHED' : 'Continuous');
    if (l.plot === false) g(290, 0);
    g(370, l.weight ?? -3);
  }
  g(0, 'ENDTAB');
  // Schrift
  table('STYLE', H.style, 1);
  rec('STYLE', H.style, 'AcDbTextStyleTableRecord', 'Standard');
  g(40, 0); g(41, 1); g(50, 0); g(71, 0); g(42, 250); g(3, 'arial.ttf'); g(4, '');
  g(0, 'ENDTAB');
  table('VIEW', H.view, 0); g(0, 'ENDTAB');
  table('UCS', H.ucs, 0); g(0, 'ENDTAB');
  table('APPID', H.appid, 1);
  rec('APPID', H.appid, 'AcDbRegAppTableRecord', 'ACAD');
  g(0, 'ENDTAB');
  table('DIMSTYLE', H.dimstyle, 1, true);
  rec('DIMSTYLE', H.dimstyle, 'AcDbDimStyleTableRecord', 'Standard', true);
  g(0, 'ENDTAB');
  // Blockverzeichnis
  table('BLOCK_RECORD', H.brec, 2 + blocks.length);
  const brec = (hh: string, name: string) => { g(0, 'BLOCK_RECORD'); g(5, hh); g(330, H.brec); g(100, 'AcDbSymbolTableRecord'); g(100, 'AcDbBlockTableRecord'); g(2, name); g(340, 0); };
  brec(H.ms, '*Model_Space');
  brec(H.ps, '*Paper_Space');
  blocks.forEach((b, i) => brec(blockH[i]!.rec, b.name));
  g(0, 'ENDTAB');
  g(0, 'ENDSEC');

  // ---- Sätze ----
  const head = (type: string, owner: string, layer: string, sub: string, paper = false) => {
    const hh = handle();
    g(0, type); g(5, hh); g(330, owner); g(100, 'AcDbEntity');
    if (paper) g(67, 1);
    g(8, layer); g(100, sub);
    return hh;
  };
  const textBody = (at: Pt, hgt: number, text: string, rot: number, center: boolean) => {
    g(10, at.x); g(20, at.y); g(30, 0); g(40, hgt); g(1, asciiText(text));
    if (rot) g(50, rot);
    g(7, 'Standard');
    if (center) { g(72, 1); g(11, at.x); g(21, at.y); g(31, 0); }
  };
  const entity = (e: DxfEnt, owner: string) => {
    switch (e.t) {
      case 'poly': {
        if (e.pts.length < 2) return;
        head('LWPOLYLINE', owner, e.layer, 'AcDbPolyline');
        g(90, e.pts.length); g(70, e.closed ? 1 : 0); g(43, 0);
        for (const p of e.pts) { g(10, p.x); g(20, p.y); }
        return;
      }
      case 'line':
        head('LINE', owner, e.layer, 'AcDbLine');
        g(10, e.a.x); g(20, e.a.y); g(30, 0); g(11, e.b.x); g(21, e.b.y); g(31, 0);
        return;
      case 'arc':
        head('ARC', owner, e.layer, 'AcDbCircle');
        g(10, e.c.x); g(20, e.c.y); g(30, 0); g(40, e.r); g(100, 'AcDbArc'); g(50, e.start); g(51, e.end);
        return;
      case 'circle':
        head('CIRCLE', owner, e.layer, 'AcDbCircle');
        g(10, e.c.x); g(20, e.c.y); g(30, 0); g(40, e.r);
        return;
      case 'text':
        head('TEXT', owner, e.layer, 'AcDbText');
        textBody(e.at, e.h, e.text, e.rot ?? 0, !!e.center);
        g(100, 'AcDbText');
        if (e.center) g(73, 2);
        return;
      case 'hatch': {
        const rings = e.rings.filter((r) => r.length >= 3);
        if (!rings.length) return;
        head('HATCH', owner, e.layer, 'AcDbHatch');
        g(10, 0); g(20, 0); g(30, 0); g(210, 0); g(220, 0); g(230, 1);
        g(2, 'SOLID'); g(70, 1); g(71, 0); g(91, rings.length);
        rings.forEach((r, i) => {
          g(92, i === 0 ? 3 : 2); g(72, 0); g(73, 1); g(93, r.length);
          for (const p of r) { g(10, p.x); g(20, p.y); }
          g(97, 0);
        });
        g(75, 0); g(76, 1); g(98, 0);
        return;
      }
      case 'insert': {
        const attrs = Object.entries(e.attrs ?? {});
        const def = blocks.find((b) => b.name === e.block);
        const hh = head('INSERT', owner, e.layer, 'AcDbBlockReference');
        if (attrs.length) g(66, 1);
        g(2, e.block); g(10, e.at.x); g(20, e.at.y); g(30, 0);
        g(41, e.sx ?? 1); g(42, e.sy ?? 1); g(43, 1);
        if (e.rot) g(50, e.rot);
        if (!attrs.length) return;
        const rot = ((e.rot ?? 0) * Math.PI) / 180, cs = Math.cos(rot), sn = Math.sin(rot);
        for (const [tag, value] of attrs) {
          const ad = def?.attdefs?.find((a) => a.tag === tag);
          const lx = (ad?.at.x ?? 0) * (e.sx ?? 1), ly = (ad?.at.y ?? 0) * (e.sy ?? 1);
          const at = { x: e.at.x + lx * cs - ly * sn, y: e.at.y + lx * sn + ly * cs };
          head('ATTRIB', hh, ad?.layer ?? e.layer, 'AcDbText');
          textBody(at, ad?.h ?? 250, value, e.rot ?? 0, true);
          g(100, 'AcDbAttribute'); g(2, tag); g(70, ad?.invisible ? 1 : 0); g(74, 2);
        }
        const se = handle();
        g(0, 'SEQEND'); g(5, se); g(330, hh); g(100, 'AcDbEntity'); g(8, e.layer);
        return;
      }
    }
  };

  // ---- BLOCKS ----
  g(0, 'SECTION'); g(2, 'BLOCKS');
  const blockFrame = (rec: string, begin: string, end: string, name: string, flags: number, ents: () => void, paper = false) => {
    g(0, 'BLOCK'); g(5, begin); g(330, rec); g(100, 'AcDbEntity'); if (paper) g(67, 1); g(8, '0'); g(100, 'AcDbBlockBegin');
    g(2, name); g(70, flags); g(10, 0); g(20, 0); g(30, 0); g(3, name); g(1, '');
    ents();
    g(0, 'ENDBLK'); g(5, end); g(330, rec); g(100, 'AcDbEntity'); if (paper) g(67, 1); g(8, '0'); g(100, 'AcDbBlockEnd');
  };
  blockFrame(H.ms, H.msBlock, H.msEnd, '*Model_Space', 0, () => {});
  blockFrame(H.ps, H.psBlock, H.psEnd, '*Paper_Space', 0, () => {}, true);
  blocks.forEach((b, i) => {
    const bh = blockH[i]!;
    blockFrame(bh.rec, bh.begin, bh.end, b.name, b.attdefs?.length ? 2 : 0, () => {
      for (const e of b.ents) entity(e, bh.rec);
      for (const a of b.attdefs ?? []) {
        head('ATTDEF', bh.rec, a.layer, 'AcDbText');
        textBody(a.at, a.h, '', 0, true);
        g(100, 'AcDbAttributeDefinition'); g(3, asciiText(a.prompt)); g(2, a.tag); g(70, a.invisible ? 1 : 0); g(74, 2);
      }
    });
  });
  g(0, 'ENDSEC');

  // ---- ENTITIES ----
  g(0, 'SECTION'); g(2, 'ENTITIES');
  for (const e of o.ents) entity(e, H.ms);
  g(0, 'ENDSEC');

  // ---- OBJECTS ----
  g(0, 'SECTION'); g(2, 'OBJECTS');
  g(0, 'DICTIONARY'); g(5, H.dict); g(330, 0); g(100, 'AcDbDictionary'); g(281, 1); g(3, 'ACAD_GROUP'); g(350, H.group);
  g(0, 'DICTIONARY'); g(5, H.group); g(330, H.dict); g(100, 'AcDbDictionary'); g(281, 1);
  g(0, 'ENDSEC');
  g(0, 'EOF');

  // $HANDSEED: nächste freie Kennung
  const seedAt = out.indexOf('HANDSEED', headerAt);
  out[seedAt] = handle();
  let s = '';
  for (let i = 0; i < out.length; i += 2) s += `${out[i]}\r\n${out[i + 1]}\r\n`;
  return s;
}
