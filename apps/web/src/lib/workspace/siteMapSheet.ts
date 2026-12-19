// Standort-Tool (Dok. 59): Planblatt A3 quer (420 × 297 mm) einer Ansicht des 2D-Analyseplans – als eigenständige SVG-Datei
// (Herunterladen) und als Seite im Bericht (ReportSheets, Druck/PDF). Reine Funktionen, keine Svelte-Abhängigkeit:
//   – Maßstab: 1:5 000, wenn der Inhalt der Ansicht in den Planrahmen passt, sonst 1:10 000 (Schichten: isometrisch, ohne Maßstab);
//   – der Plan selbst kommt als fertig gezeichnetes SVG (LocationMap im Ruhemodus, Stile eingetragen) in Plan-Pixeln; ein
//     Plan-Pixel ist auf dem Blatt PX_MM Millimeter, Linien und Schrift haben dadurch auf Papier feste Größen;
//   – Blattkopf wie die Berichtsseiten (Nummer, Titel, Projekt, „Standort-Tool · Variante“), rechte Spalte mit Frage der
//     Ansicht, Legende, Kennzahlen, Quellen, Nordpfeil und Maßstabsleiste, Fußzeile mit Datum und Seite.
// Farben kommen als fertige Werte (Palette, beim Export aus den CSS-Variablen aufgelöst), damit die Datei für sich steht.
import { WORTMARKE } from '../../../../../packages/marke/wortmarke';
import { formatNumber } from '../util/math';
import type { PoiGroup } from './siteAnalysis.svelte';
import type { MapView } from './siteMap.svelte';
import type { Flat, SiteMap, Sketch, TravelMode } from './siteMapTypes';

import { PAL } from '../palette.gen';
/** Wortmarke: mm je Schrifteinheit (Versalhöhe 810 → 3,04 mm) */
const WM_MM = 3.04 / 810;
export const SHEET_W = 420;
export const SHEET_H = 297;
/** ein Plan-Pixel auf dem Blatt (mm): 12 px Planschrift ≈ 3,6 mm ≈ 10 pt */
export const PX_MM = 0.3;
export const SHEET_SCALES = [5000, 10000] as const;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Aufteilung des Blatts (mm) */
export const SHEET_LAYOUT = {
  margin: { l: 14, r: 14, t: 12, b: 10 },
  headRule: 28,
  footRule: 284.5,
  /** Planrahmen: 288 × 246 mm = 960 × 820 Plan-Pixel */
  frame: { x: 14, y: 34, w: 288, h: 246 } as Rect,
  side: { x: 312, y: 34, w: 94, h: 246 } as Rect
};

/* ------------------------------------------------------------------ */
/* Maßstab und Ausschnitt                                              */
/* ------------------------------------------------------------------ */

/** Millimeter auf dem Blatt je Meter im Gelände */
export const mmPerMetre = (denom: number) => 1000 / denom;

/** kleinster Maßstab aus SHEET_SCALES, bei dem der Rahmen (m) mit Rand `pad` (Anteil je Seite) in den Planrahmen passt */
export function chooseScale(box: Rect | null, frame: Rect = SHEET_LAYOUT.frame, pad = 0.05): number {
  if (!box) return SHEET_SCALES[SHEET_SCALES.length - 1];
  for (const d of SHEET_SCALES) {
    const f = mmPerMetre(d);
    if (box.w * (1 + 2 * pad) * f <= frame.w && box.h * (1 + 2 * pad) * f <= frame.h) return d;
  }
  return SHEET_SCALES[SHEET_SCALES.length - 1];
}

function bbox(flats: Flat[]): Rect | null {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const f of flats)
    for (let i = 0; i + 1 < f.length; i += 2) {
      x0 = Math.min(x0, f[i]);
      x1 = Math.max(x1, f[i]);
      y0 = Math.min(y0, f[i + 1]);
      y1 = Math.max(y1, f[i + 1]);
    }
  return x0 === Infinity ? null : { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
function grow(b: Rect, min: number): Rect {
  const w = Math.max(b.w, min);
  const h = Math.max(b.h, min);
  return { x: b.x + b.w / 2 - w / 2, y: b.y + b.h / 2 - h / 2, w, h };
}

/** Rahmen der Luftlinien-Ringe (größter Ring 1000 m um den Schwerpunkt, mit Platz für die Beschriftung) */
const RINGS_BOX: Rect = { x: -1050, y: -1050, w: 2100, h: 2100 };
function union(a: Rect, b: Rect): Rect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

/** Inhalt einer Ansicht (Planmeter), nach dem sich Maßstab und Mitte des Blatts richten; null = Schichten (ohne Maßstab).
 *  `rings`: Luftlinien-Ringe in der Erreichbarkeit – der 1-km-Ring soll ganz aufs Blatt */
export function contentBox(map: SiteMap, view: MapView, mode: TravelMode, groups: PoiGroup[], pois = map.pois, rings = false): Rect | null {
  if (view === 'layers') return null;
  const plot = map.base.plot;
  if (view === 'routes') {
    const byId = new Map(pois.map((p) => [p.id, p]));
    const routes = map.reach[mode].routes.filter((r) => {
      const p = byId.get(r.poiId);
      return !p || groups.includes(p.group);
    });
    const b = bbox([plot, ...routes.map((r) => r.pts)]);
    return b ? grow(b, 600) : null;
  }
  const reach = view === 'network' ? map.reach.walk : map.reach[mode];
  const iso = [...reach.isochrones].sort((a, b) => b.minutes - a.minutes)[0];
  const b = bbox([plot, ...(iso?.rings ?? [])]);
  const box = b ? grow(b, 600) : { x: -800, y: -800, w: 1600, h: 1600 };
  return rings && view === 'reach' ? union(box, RINGS_BOX) : box;
}

export interface SheetPlanView {
  /** Maßstabszahl (5000 / 10000) oder null (isometrisch) */
  scale: number | null;
  /** Größe des Plans in Plan-Pixeln (= Planrahmen / PX_MM) */
  wPx: number;
  hPx: number;
  /** fester Ausschnitt für LocationMap (k px/m, Mitte in Planmetern); fehlt bei den Schichten (dort passt der Plan sich ein) */
  fixed?: { k: number; cx: number; cy: number };
}
/** Ausschnitt des Plans für das Blatt */
export function sheetPlanView(map: SiteMap, view: MapView, mode: TravelMode, groups: PoiGroup[], rings = false): SheetPlanView {
  const f = SHEET_LAYOUT.frame;
  const wPx = Math.round(f.w / PX_MM);
  const hPx = Math.round(f.h / PX_MM);
  const box = contentBox(map, view, mode, groups, map.pois, rings);
  if (!box) return { scale: null, wPx, hPx };
  const scale = chooseScale(box);
  return { scale, wPx, hPx, fixed: { k: mmPerMetre(scale) / PX_MM, cx: box.x + box.w / 2, cy: box.y + box.h / 2 } };
}

/** Maßstabsleiste: runde Länge (m), deren Strecke auf dem Blatt zwischen 30 und 60 mm liegt */
export function scaleBar(denom: number, minMm = 30, maxMm = 60): { metres: number; mm: number; parts: number } {
  const f = mmPerMetre(denom);
  const nice = [10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000];
  let best = nice[0];
  for (const m of nice) {
    if (m * f > maxMm) break;
    best = m;
    if (m * f >= minMm) break;
  }
  const mm = best * f;
  return { metres: best, mm, parts: best % 4 === 0 || best === 250 || best === 2500 ? 4 : 5 };
}

/* ------------------------------------------------------------------ */
/* Legende                                                             */
/* ------------------------------------------------------------------ */

export type LegendSym =
  | 'plot'
  | 'iso'
  | 'route'
  | 'air'
  | 'pin'
  | 'axis'
  | 'node'
  | 'tram'
  | 'bus'
  | 'stop'
  | 'corridor'
  | 'barrier'
  | 'bridge'
  | 'ring'
  | 'dot'
  | 'swatch'
  | 'conn'
  | 'contour'
  | 'raster'
  | 'hatch'
  | 'sketch-arrow'
  | 'sketch-line'
  | 'sketch-area'
  | 'sketch-text';
export interface LegendItem {
  sym: LegendSym;
  label: string;
  /** Farbe (fertiger Wert); sonst aus der Palette je Zeichen */
  color?: string;
  /** Wege: schmale Einfassung unter dem Strich (Weg zum Grün), fertiger Farbwert */
  casing?: string;
}

export interface Palette {
  paper: string;
  ground: string;
  ink: string;
  ink2: string;
  ink3: string;
  accent: string;
  accentSoft: string;
  line: string;
  bldg: string;
  bldgLine: string;
  green: string;
  /** Einfassung des Wegs zum Grün (--m-green-case) */
  greenCase: string;
  groups: Record<PoiGroup, string>;
}
/** Werte der Tokens (ui.css / tokens.css) – Ersatz, wenn beim Export nichts aufgelöst werden kann (Tests, Server) */
export const DEFAULT_PALETTE: Palette = {
  paper: PAL.white,
  ground: PAL.mapGreen25,
  ink: PAL.graphite100,
  ink2: PAL.graphite75,
  ink3: PAL.graphite50,
  accent: PAL.graphite100,
  accentSoft: PAL.frost50,
  line: PAL.fog50,
  bldg: PAL.white,
  bldgLine: PAL.fog75,
  green: PAL.graphite75,
  greenCase: PAL.graphite100,
  groups: { education: PAL.graphite50, supply: PAL.graphite100, mobility: PAL.graphite100, leisure: PAL.fog100, green: PAL.graphite75 }
};

/* ------------------------------------------------------------------ */
/* Text und Zahlen                                                     */
/* ------------------------------------------------------------------ */

export function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
/** grobe Textbreite (mm) für Geist bei Schriftgröße f (mm) */
export function textWidthMm(s: string, f: number, mono = false): number {
  return s.length * f * (mono ? 0.6 : 0.52);
}
/** Einheiten, die nie von ihrer Zahl getrennt werden („4,8 km/h“, „+2,1 % p. a.“, „480 m“, „6 min“) */
const UNIT_AFTER_NUMBER = /(\d)[ \t]+(?=(?:km\/h|km\/u|km|m²|m|min|ha|%|‰|×)(?![\p{L}\d]))/gu;
/** geschütztes Leerzeichen zwischen Zahl und Einheit sowie in „p. a.“ */
export function keepUnits(s: string): string {
  return s.replace(UNIT_AFTER_NUMBER, '$1\u00a0').replace(/\bp\. a\./g, 'p.\u00a0a.').replace(/(%|‰)[ \t]+(?=p\.\u00a0a\.)/g, '$1\u00a0');
}
/** Zeilenumbruch nach geschätzter Breite; bricht nur an gewöhnlichen Leerzeichen (nicht an U+00A0, nicht zwischen Zahl und Einheit) */
export function wrap(s: string, maxMm: number, f: number, maxLines = 6): string[] {
  const words = keepUnits(s).split(/[ \t\r\n]+/).filter(Boolean);
  const out: string[] = [];
  let line = '';
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (line && textWidthMm(next, f) > maxMm) {
      out.push(line);
      line = w;
    } else line = next;
  }
  if (line) out.push(line);
  if (out.length > maxLines) {
    const cut = out.slice(0, maxLines);
    cut[maxLines - 1] = cut[maxLines - 1].replace(/\s*\S*$/, '') + ' …';
    return cut;
  }
  return out;
}
/** Dateinamensteil: Kleinbuchstaben, Bindestriche; deutsche Umlaute als ae/oe/ue, ß als ss, sonstige Akzente ohne Zeichen */
export function sheetSlug(s: string, max = 48): string {
  return s
    .replace(/Ä/g, 'Ae')
    .replace(/Ö/g, 'Oe')
    .replace(/Ü/g, 'Ue')
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/, '');
}
/** „1:5 000“ mit schmalem Tausenderabstand (wie in Plänen üblich, sprachunabhängig) */
export function formatSheetScale(denom: number): string {
  return `1:${String(denom).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')}`;
}

/** Werte wie `color(srgb 0.1 0.2 0.3)` (berechnete color-mix-Farben) in rgb() umschreiben – für Programme ohne CSS Color 4 */
export function normalizeColors(svg: string): string {
  return svg.replace(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)/g, (_m, r, g, b, a) => {
    const c = [r, g, b].map((v: string) => Math.round(Math.min(1, Math.max(0, Number(v))) * 255));
    return a !== undefined && Number(a) < 1 ? `rgba(${c.join(',')},${Number(a)})` : `rgb(${c.join(',')})`;
  });
}

/** alle ids eines SVG-Ausschnitts mit Präfix versehen (mehrere Pläne auf einer Berichtsseite / in einem Dokument) */
export function prefixIds(svg: string, prefix: string): string {
  const ids = new Set<string>();
  svg.replace(/\sid="([^"]+)"/g, (_m, id) => {
    ids.add(id);
    return '';
  });
  if (!ids.size) return svg;
  return svg
    .replace(/\sid="([^"]+)"/g, (_m, id) => ` id="${prefix}${id}"`)
    .replace(/url\(#([^)\s"']+)\)/g, (m, id) => (ids.has(id) ? `url(#${prefix}${id})` : m))
    .replace(/url\(&quot;#([^&]+)&quot;\)/g, (m, id) => (ids.has(id) ? `url(&quot;#${prefix}${id}&quot;)` : m))
    .replace(/(\s(?:xlink:)?href)="#([^"]+)"/g, (m, a, id) => (ids.has(id) ? `${a}="#${prefix}${id}"` : m));
}

/** Inhalt eines <svg …>…</svg> ohne das äußere Element; dazu Breite/Höhe/viewBox des Originals */
export function unwrapSvg(svg: string): { inner: string; viewBox: string } {
  const open = /<svg\b[^>]*>/.exec(svg);
  if (!open) return { inner: svg, viewBox: '' };
  const tag = open[0];
  const vb = /viewBox="([^"]+)"/.exec(tag)?.[1] ?? '';
  const w = /\swidth="([\d.]+)/.exec(tag)?.[1];
  const h = /\sheight="([\d.]+)/.exec(tag)?.[1];
  const end = svg.lastIndexOf('</svg>');
  return { inner: svg.slice(open.index + tag.length, end < 0 ? undefined : end), viewBox: vb || (w && h ? `0 0 ${w} ${h}` : '') };
}

/* ------------------------------------------------------------------ */
/* Blatt                                                               */
/* ------------------------------------------------------------------ */

export interface SheetInput {
  /** fertiger Plan (<svg> in Plan-Pixeln, Stile eingetragen); leer = Platzhalter */
  planSvg: string;
  plan: SheetPlanView;
  /** Ansichtsname (Blatttitel) und Frage der Ansicht */
  title: string;
  caption: string;
  project: string;
  /** zweite Zeile rechts im Kopf (z. B. „Standortanalyse · Variante 1“); Standard `texts.analysis`. Die Marke
   *  („Standort-Tool“) steht nur im Fuß. */
  subtitle?: string;
  date: string;
  /** Seitenangabe „3 / 7“ (Bericht) */
  page?: string;
  /** Nummer links im Kopf (Bericht) */
  number?: string;
  legend: LegendItem[];
  facts: { label: string; value: string }[];
  sources: string[];
  /** feste Texte (übersetzt vom Aufrufer) */
  texts: { legend: string; facts: string; sources: string; scale: string; noScale: string; brand: string; analysis: string };
  palette?: Palette;
  /** Präfix für die ids des Plans */
  idPrefix?: string;
}

const SANS = "'Geist','Geist Variable',Arial,Helvetica,sans-serif";
const MONO = "'Geist Variable',Geist,Helvetica,Arial,sans-serif"; // Werte: seit 27.11.2026 Geist statt Geist Mono

function legendSymbol(it: LegendItem, x: number, y: number, P: Palette): string {
  const c = it.color ?? P.ink;
  const mid = y;
  const x2 = x + 12;
  switch (it.sym) {
    case 'plot':
      return `<path d="M${x + 1} ${mid - 2.6}L${x + 10.5} ${mid - 3.2}L${x + 11} ${mid + 2.6}L${x + 1.6} ${mid + 3}Z" fill="${P.accent}"/>`;
    case 'iso':
      return `<path d="M${x} ${mid}H${x2}" stroke="${P.ink}" stroke-width="0.45" stroke-dasharray="2 1.4" fill="none"/>`;
    case 'route':
      // Halo, ggf. Einfassung (Weg zum Grün, wie route-k im Plan), darüber der Strich in der Themenfarbe
      return (
        `<path d="M${x} ${mid}H${x2}" stroke="${P.paper}" stroke-width="${it.casing ? 2.2 : 1.9}" stroke-linecap="round"/>` +
        (it.casing ? `<path d="M${x} ${mid}H${x2}" stroke="${it.casing}" stroke-width="1.55" stroke-linecap="round" data-casing="1"/>` : '') +
        `<path d="M${x} ${mid}H${x2}" stroke="${c}" stroke-width="0.95" stroke-linecap="round"/>`
      );
    case 'air':
      return `<path d="M${x} ${mid}H${x2}" stroke="${c}" stroke-width="0.35" stroke-dasharray="0.6 1.2" fill="none"/>`;
    case 'pin':
      // wie im Plan: heller Kopf, Rahmen in der Themenfarbe (Pins.svelte .pin-b)
      return `<g transform="translate(${x + 6} ${mid + 3.4}) scale(0.19)"><path d="M-10-30h20q2 0 2 2v18q0 2-2 2h-6l-4 8-4-8h-6q-2 0-2-2v-18q0-2 2-2z" fill="${P.paper}" stroke="${c}" stroke-width="3.2" stroke-linejoin="round"/></g>`;
    case 'axis':
      return `<path d="M${x} ${mid}H${x2 - 2.6}" stroke="${P.accent}" stroke-width="1.5" stroke-linecap="round"/><path d="M${x2 - 3} ${mid - 1.8}L${x2} ${mid}L${x2 - 3} ${mid + 1.8}Z" fill="${P.accent}"/>`;
    case 'node':
      return `<circle cx="${x + 6}" cy="${mid}" r="2.1" fill="${P.paper}" stroke="${P.accent}" stroke-width="0.75"/>`;
    case 'tram':
      return `<path d="M${x} ${mid}H${x2}" stroke="${P.groups.mobility}" stroke-width="0.95" stroke-dasharray="3.6 1.5"/>`;
    case 'bus':
      return `<path d="M${x} ${mid}H${x2}" stroke="${P.ink2}" stroke-width="0.5" stroke-dasharray="1.5 1.2"/>`;
    case 'stop':
      return `<circle cx="${x + 6}" cy="${mid}" r="0.9" fill="${P.groups.mobility}" stroke="${P.paper}" stroke-width="0.3"/>`;
    case 'corridor':
      return `<path d="M${x} ${mid}H${x2 - 2.4}" stroke="${P.groups.green}" stroke-width="1.2" stroke-dasharray="0.05 2.7" stroke-linecap="round"/><path d="M${x2 - 2.6} ${mid - 1.5}L${x2} ${mid}L${x2 - 2.6} ${mid + 1.5}Z" fill="${P.groups.green}"/>`;
    case 'barrier':
      return `<path d="M${x} ${mid}H${x2}" stroke="${P.ink3}" stroke-width="3" stroke-dasharray="0.45 1.05" opacity="0.45"/>`;
    case 'bridge':
      return `<path d="M${x + 3.5} ${mid - 1.8}q2.5 1.2 5 0M${x + 3.5} ${mid + 1.8}q2.5 -1.2 5 0" stroke="${P.ink}" stroke-width="0.5" fill="none" stroke-linecap="round"/>`;
    case 'ring':
      return `<circle cx="${x + 6}" cy="${mid}" r="2.6" fill="none" stroke="${P.ink2}" stroke-width="0.3" stroke-dasharray="0.9 1.2"/>`;
    case 'dot':
      return `<circle cx="${x + 6}" cy="${mid}" r="1.3" fill="${c}" stroke="${P.paper}" stroke-width="0.45"/>`;
    case 'swatch':
      return `<rect x="${x + 1}" y="${mid - 2.2}" width="10" height="4.4" rx="0.6" fill="${c}" stroke="${P.bldgLine}" stroke-width="0.2"/>`;
    case 'conn':
      return `<path d="M${x} ${mid}H${x2}" stroke="${P.accent}" stroke-width="0.3" stroke-dasharray="0.9 0.9"/>`;
    case 'contour':
      return `<path d="M${x} ${mid + 1.2}q3 -3 6 -1.2t6 -1.2" stroke="${P.ink3}" stroke-width="0.3" fill="none"/>`;
    case 'raster':
      return `<rect x="${x + 1}" y="${mid - 2.2}" width="10" height="4.4" fill="${P.ink}" fill-opacity="0.32"/>`;
    case 'hatch':
      return `<rect x="${x + 1}" y="${mid - 2.2}" width="10" height="4.4" fill="none" stroke="${P.line}" stroke-width="0.2"/><path d="M${x + 1.5} ${mid + 2.2}l4.4 -4.4M${x + 4.5} ${mid + 2.2}l4.4 -4.4M${x + 7.5} ${mid + 2.2}l3.5 -3.5" stroke="${P.accent}" stroke-width="0.25" opacity="0.6"/>`;
    case 'sketch-arrow':
      return `<path d="M${x} ${mid}H${x2 - 2.4}" stroke="${c}" stroke-width="0.8" stroke-linecap="round"/><path d="M${x2 - 2.8} ${mid - 1.5}L${x2} ${mid}L${x2 - 2.8} ${mid + 1.5}Z" fill="${c}"/>`;
    case 'sketch-line':
      return `<path d="M${x} ${mid}H${x2}" stroke="${c}" stroke-width="0.8" stroke-linecap="round"/>`;
    case 'sketch-area':
      return `<rect x="${x + 1}" y="${mid - 2.2}" width="10" height="4.4" fill="${c}" fill-opacity="0.12" stroke="${c}" stroke-width="0.55"/>`;
    case 'sketch-text':
      return `<text x="${x + 6}" y="${mid + 1.3}" text-anchor="middle" font-family="${SANS}" font-size="3.8" font-weight="600" fill="${c}">Aa</text>`;
  }
}

/** Planblatt als SVG-Text (420 × 297 mm, viewBox in mm) */
export function buildSheetSvg(o: SheetInput): string {
  const P = o.palette ?? DEFAULT_PALETTE;
  const Ly = SHEET_LAYOUT;
  const F = Ly.frame;
  const S = Ly.side;
  const out: string[] = [];
  const text = (x: number, y: number, s: string, size: number, opts: { weight?: number; fill?: string; anchor?: string; mono?: boolean; spacing?: number } = {}) =>
    `<text x="${x.toFixed(2)}" y="${y.toFixed(2)}" font-family="${opts.mono ? MONO : SANS}" font-size="${size}"${opts.weight ? ` font-weight="${opts.weight}"` : ''} fill="${opts.fill ?? P.ink}"${opts.anchor ? ` text-anchor="${opts.anchor}"` : ''}${opts.spacing ? ` letter-spacing="${opts.spacing}"` : ''}>${esc(s)}</text>`;

  out.push(
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${SHEET_W}mm" height="${SHEET_H}mm" viewBox="0 0 ${SHEET_W} ${SHEET_H}" data-sheet="site-map" data-scale="${o.plan.scale ?? ''}">`
  );
  out.push(`<title>${esc(`${o.title} – ${o.project}`)}</title>`);
  out.push(`<rect width="${SHEET_W}" height="${SHEET_H}" fill="${P.paper}"/>`);

  /* ---- Kopf ---- */
  let tx = Ly.margin.l;
  if (o.number) {
    out.push(text(tx, 23, o.number, 4.5, { weight: 600, fill: P.accent, mono: true, spacing: 0.2 }));
    tx += 11;
  }
  out.push(text(tx, 23.4, o.title, 9, { weight: 600, spacing: -0.15 }));
  out.push(text(SHEET_W - Ly.margin.r, 18.4, o.project, 4.2, { weight: 600, anchor: 'end' }));
  out.push(text(SHEET_W - Ly.margin.r, 23.6, o.subtitle ?? o.texts.analysis, 3.6, { fill: P.ink2, anchor: 'end' }));
  out.push(`<path d="M${Ly.margin.l} ${Ly.headRule}H${SHEET_W - Ly.margin.r}" stroke="${P.ink}" stroke-width="0.6"/>`);

  /* ---- Planrahmen ---- */
  out.push(`<rect x="${F.x}" y="${F.y}" width="${F.w}" height="${F.h}" fill="${P.ground}"/>`);
  if (o.planSvg) {
    const { inner, viewBox } = unwrapSvg(normalizeColors(o.planSvg));
    const body = o.idPrefix ? prefixIds(inner, o.idPrefix) : inner;
    out.push(
      `<svg x="${F.x}" y="${F.y}" width="${F.w}" height="${F.h}" viewBox="${viewBox || `0 0 ${o.plan.wPx} ${o.plan.hPx}`}" preserveAspectRatio="xMidYMid slice" overflow="hidden">${body}</svg>`
    );
  }
  out.push(`<rect x="${F.x}" y="${F.y}" width="${F.w}" height="${F.h}" fill="none" stroke="${P.ink}" stroke-width="0.35" data-frame="plan"/>`);

  /* ---- rechte Spalte ---- */
  let y = S.y + 3.6;
  if (o.caption) {
    for (const line of wrap(o.caption, S.w, 3.6, 5)) {
      out.push(text(S.x, y, line, 3.6, { fill: P.ink2 }));
      y += 4.8;
    }
    y += 4;
  }
  if (o.legend.length) {
    out.push(text(S.x, y, o.texts.legend, 3.9, { weight: 600 }));
    y += 3;
    out.push(`<g data-legend="${o.legend.length}">`);
    for (const it of o.legend) {
      y += 6;
      out.push(legendSymbol(it, S.x, y - 1.2, P));
      for (const [i, line] of wrap(it.label, S.w - 16, 3.4, 2).entries()) {
        if (i) y += 4.2;
        out.push(text(S.x + 16, y, line, 3.4, { fill: P.ink }));
      }
    }
    out.push(`</g>`);
    y += 7;
  }

  /* Unterkante der Spalte: Nordpfeil, Maßstab, Quellen – von unten nach oben gesetzt */
  const bottom = S.y + S.h;
  const srcLines = o.sources.flatMap((s) => wrap(s, S.w, 2.9, 3));
  const srcTop = bottom - 22 - srcLines.length * 3.9 - 5;

  if (o.facts.length) {
    out.push(text(S.x, y, o.texts.facts, 3.9, { weight: 600 }));
    y += 2;
    for (const f of o.facts) {
      if (y + 6.2 > srcTop - 2) break;
      y += 6.2;
      out.push(`<path d="M${S.x} ${y + 1.8}H${S.x + S.w}" stroke="${P.line}" stroke-width="0.25"/>`);
      const valW = textWidthMm(f.value, 3.4, true);
      const label = wrap(f.label, Math.max(20, S.w - valW - 4), 3.4, 1)[0] ?? '';
      out.push(text(S.x, y, label, 3.4, { fill: P.ink2 }));
      out.push(text(S.x + S.w, y, f.value, 3.4, { anchor: 'end', mono: true, weight: 500 }));
    }
  }

  let sy = srcTop;
  if (srcLines.length) {
    if (o.texts.sources) out.push(text(S.x, sy, o.texts.sources, 3.3, { weight: 600 }));
    for (const line of srcLines) {
      sy += 3.9;
      out.push(text(S.x, sy, line, 2.9, { fill: P.ink2 }));
    }
  }

  // Nordpfeil (nicht bei der isometrischen Darstellung)
  if (o.plan.scale) out.push(
    `<g transform="translate(${S.x + S.w - 5} ${bottom - 12})" data-north="1"><path d="M0 -6 3 3 0 1 -3 3z" fill="${P.ink}"/><text x="0" y="8" text-anchor="middle" font-family="${SANS}" font-size="3.2" font-weight="600" fill="${P.ink}">N</text></g>`
  );
  // Maßstab
  if (o.plan.scale) {
    const sb = scaleBar(o.plan.scale);
    const bx = S.x;
    const by = bottom - 9;
    const seg = sb.mm / sb.parts;
    const blocks: string[] = [];
    for (let i = 0; i < sb.parts; i++) blocks.push(`<rect x="${(bx + i * seg).toFixed(2)}" y="${by - 1.4}" width="${seg.toFixed(2)}" height="1.4" fill="${i % 2 ? P.paper : P.ink}" stroke="${P.ink}" stroke-width="0.2"/>`);
    out.push(`<g data-scalebar="${sb.metres}" data-scalebar-mm="${sb.mm.toFixed(2)}">${blocks.join('')}`);
    out.push(text(bx, by - 2.8, '0', 2.9, { mono: true, fill: P.ink2 }));
    out.push(text(bx + sb.mm, by - 2.8, sb.metres >= 1000 ? `${sb.metres / 1000} km` : `${sb.metres} m`, 2.9, { mono: true, fill: P.ink2, anchor: 'middle' }));
    out.push(`</g>`);
    out.push(text(bx, bottom, `${o.texts.scale} ${formatSheetScale(o.plan.scale)} (A3)`, 3.3, { mono: true, weight: 500 }));
  } else {
    out.push(text(S.x, bottom, o.texts.noScale, 3.3, { fill: P.ink2 }));
  }

  /* ---- Fuß ---- */
  out.push(`<path d="M${Ly.margin.l} ${Ly.footRule}H${SHEET_W - Ly.margin.r}" stroke="${P.line}" stroke-width="0.3"/>`);
  // Wortmarke „Plotra.“ als Kontur (packages/marke), Versalhöhe 3,04 mm wie zuvor die Schrift 4,5 mm
  out.push(`<path data-marke="Plotra" fill="${P.ink}" transform="translate(${Ly.margin.l} ${(290.3 - WORTMARKE.versal * WM_MM).toFixed(2)}) scale(${WM_MM})" d="${WORTMARKE.d}"/>`);
  out.push(text(Ly.margin.l + 22, 290.3, o.texts.brand, 3.4, { fill: P.ink2 }));
  out.push(text(SHEET_W - Ly.margin.r - (o.page ? 22 : 0), 290.3, o.date, 3.4, { fill: P.ink2, anchor: 'end' }));
  if (o.page) out.push(text(SHEET_W - Ly.margin.r, 290.3, o.page, 3.4, { weight: 600, anchor: 'end', mono: true }));

  out.push('</svg>');
  return out.join('');
}

/* ------------------------------------------------------------------ */
/* Inhalte je Ansicht                                                   */
/* ------------------------------------------------------------------ */

/**
 * Skizzen-Legende: ein Eintrag „Eigene Skizze“ mit Muster in Tinte – unabhängig vom Ton der Skizzen (die Töne unterscheiden
 * nur eigene Aussagen, keine Kategorien; drei gleichlautende Zeilen in Violett/Grün läsen sich wie Themen). Zeichen: die Art,
 * wenn alle Skizzen dieselbe haben, sonst eine Linie.
 */
export function sketchLegend(sketches: Sketch[], P: Palette, label: string): LegendItem[] {
  if (!sketches.length) return [];
  const kinds = new Set(sketches.map((s) => s.kind));
  const kind = kinds.size === 1 ? sketches[0].kind : 'line';
  return [{ sym: `sketch-${kind}` as LegendSym, label, color: P.ink }];
}
