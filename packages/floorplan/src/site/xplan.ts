/**
 * XPlanung-Leser für Bebauungspläne (RFC 026, Baurecht aus Daten). Liest XPlanGML 5.x und 6.0 ohne fremde Pakete:
 * eigener kleiner XML-Tokenizer (Zustandsautomat), Namensräume werden nur als Präfix behandelt – ausgewertet wird
 * der lokale Name (`xplan:GRZ`, `xp:GRZ` und `GRZ` sind gleich). Geometrien bleiben in Projektkoordinaten (UTM-Meter);
 * `xplanToLaw` rechnet für ein Baugrundstück in das lokale Raster (UTM − origin) um und liefert ein Teil-Baurecht.
 * Rein (L2.5): kein DOM, keine Zufallszahlen, keine Uhrzeit.
 *
 * Schlüssellisten geprüft am 07.11.2026 gegen die amtlichen Schemas der XLeitstelle (GDI-DE-Repository):
 * https://repository.gdi-de.org/schemas/de.xleitstelle.xplanung/5.4/XPlanGML_Basisschema.xsd und …/XPlanGML_BPlan.xsd,
 * dazu dieselben Dateien unter …/6.0/. Ergebnis:
 * - XP_ArtHoehenbezug (5.4 = 6.0): 1000 absolutNHN, 1100 absolutNN, 1200 absolutDHHN, 2000 relativGelaendeoberkante,
 *   2500 relativGehwegOberkante, 3000 relativBezugshoehe, 3500 relativStrasse; 4000 relativEFH nur in 6.0.
 * - XP_ArtHoehenbezugspunkt (5.4 = 6.0): 1000 TH, 2000 FH, 3000 OK, 3500 LH, 4000 SH, 4500 EFH, 5000 HBA, 5500 UK,
 *   6000 GBH, 6500 WH, 6600 GOK. Übernommen als Obergrenze: TH/WH → Traufe, FH → First, OK/HBA/GBH → Gebäudehöhe;
 *   LH, SH, EFH, UK, GOK sind keine Gebäudeobergrenzen und werden mit Hinweis übergangen.
 * - BP_Bauweise (5.4 = 6.0): 1000 offen, 2000 geschlossen, 3000 abweichend.
 * - XP_AllgArtDerBaulNutzung (5.4 = 6.0): 1000 W, 2000 M, 3000 G, 4000 S, 9999 sonstige Baufläche (nicht abgebildet).
 * - XP_BesondereArtDerBaulNutzung (5.4 = 6.0): 1000 WS, 1100 WR, 1200 WA, 1300 WB, 1400 MD, 1450 MDW, 1500 MI, 1550 MU,
 *   1600 MK, 1700 GE, 1800 GI, 2000 SO Erholung, 2100 SO sonstiges, 3000 Wochenendhausgebiet, 4000 Sondergebiet,
 *   9999 sonstiges Gebiet (nicht abgebildet).
 * - BP_Rechtsstand: 5.4 2000 Entwurf; 6.0 2000 ImVerfahren, neu 2250 Entwurfsbeschluss, 45000 TeilweiseAufgehoben,
 *   45001 TeilweiseAusserKraft; 4000 InkraftGetreten (5.4) bzw. InKraftGetreten (6.0).
 */
import type { BuildingMode, CrsId, LandUse, PlanningLaw, SiteModel, Sourced, ValueSource, XY } from '@/model';
import { project, unproject } from './crs';
import { absArea, ccw, intersect, sumArea, union } from './metric';

/** Punkt in Projektkoordinaten (Rechtswert, Hochwert in Metern). */
export type XPlanPoint = [number, number];
export type XPlanRing = XPlanPoint[];

export interface XPlanArea {
  /** gml:id der Teilfläche */
  id?: string;
  /** Art der baulichen Nutzung (BauNVO-Gebiet) */
  use?: LandUse;
  /** Art nur aus allgArtDerBaulNutzung abgeleitet (W/M/G/S) – dann ist `use` eine Annahme */
  useFromGeneral?: boolean;
  grz?: number;
  gfz?: number;
  /** Grundfläche absolut (m²) */
  gr?: number;
  /** Geschossfläche absolut (m²) */
  gf?: number;
  /** Vollgeschosse höchstens */
  zMax?: number;
  /** Vollgeschosse zwingend */
  zZwingend?: number;
  bauweise?: BuildingMode;
  /** Höhen über dem Bezug (nur relative Angaben mit Bezugspunkt) */
  traufeMaxM?: number;
  firstMaxM?: number;
  hoeheMaxM?: number;
  /** Bezug der übernommenen Höhen, z. B. „Geländeoberkante“ */
  hoehenbezug_de?: string;
  ring: XPlanRing;
}

export interface XPlanPlan {
  name: string;
  /** Plannummer (xplan:nummer), falls angegeben */
  nummer?: string;
  rechtsstand?: string;
  /** ISO-Datum */
  inkrafttreten?: string;
  crs: CrsId;
  /** XPlanung-Version aus dem Namensraum, z. B. „5.4“, „6.0“ */
  version?: string;
}

export interface XPlanResult {
  plan: XPlanPlan;
  areas: XPlanArea[];
  /** Überbaubare Grundstücksflächen (Baufenster) */
  buildable: XPlanRing[];
  /** Baugrenzen (Linien; geschlossene Linien bleiben geschlossen mit Endpunkt = Anfangspunkt) */
  baugrenzen: XPlanRing[];
  baulinien: XPlanRing[];
  geltungsbereich?: XPlanRing;
  /** Straßenverkehrsflächen (optional ausgewertet) */
  strassen: XPlanRing[];
  /** Gemeinbedarfsflächen (optional ausgewertet) */
  gemeinbedarf: XPlanRing[];
  warnings_de: string[];
}

// ---------------------------------------------------------------------------------------------------------------
// XML: Tokenizer und Baum

interface XNode {
  /** lokaler Name ohne Präfix */
  local: string;
  /** Präfix (leer ohne) */
  prefix: string;
  /** Attribute nach lokalem Namen (gml:id → id, xlink:href → href); Namensraum-Deklarationen in `ns` */
  attrs: Record<string, string>;
  ns: Record<string, string>;
  children: XNode[];
  text: string;
  parent: XNode | null;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function decode(s: string): string {
  if (s.indexOf('&') < 0) return s;
  return s.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-zA-Z]+);/g, (m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : m;
    }
    return ENTITIES[e] ?? m;
  });
}

function splitName(q: string): { prefix: string; local: string } {
  const i = q.indexOf(':');
  return i < 0 ? { prefix: '', local: q } : { prefix: q.slice(0, i), local: q.slice(i + 1) };
}

/** Kleiner XML-Parser (Zustandsautomat). Überspringt Prolog, DOCTYPE, Kommentare, Verarbeitungsanweisungen; CDATA wird Text. */
function parseXml(src: string, warnings: string[]): XNode {
  const root: XNode = { local: '#root', prefix: '', attrs: {}, ns: {}, children: [], text: '', parent: null };
  let cur = root;
  let i = 0;
  const n = src.length;
  while (i < n) {
    const lt = src.indexOf('<', i);
    if (lt < 0) {
      cur.text += decode(src.slice(i));
      break;
    }
    if (lt > i) cur.text += decode(src.slice(i, lt));
    if (src.startsWith('<!--', lt)) {
      const e = src.indexOf('-->', lt + 4);
      i = e < 0 ? n : e + 3;
      continue;
    }
    if (src.startsWith('<![CDATA[', lt)) {
      const e = src.indexOf(']]>', lt + 9);
      cur.text += src.slice(lt + 9, e < 0 ? n : e);
      i = e < 0 ? n : e + 3;
      continue;
    }
    if (src.startsWith('<?', lt)) {
      const e = src.indexOf('?>', lt + 2);
      i = e < 0 ? n : e + 2;
      continue;
    }
    if (src.startsWith('<!', lt)) {
      // DOCTYPE u. ä.: bis zum passenden '>' (eingebettete [ ... ] berücksichtigen)
      let depth = 0, j = lt + 2;
      for (; j < n; j++) {
        const c = src[j];
        if (c === '[') depth++;
        else if (c === ']') depth--;
        else if (c === '>' && depth <= 0) break;
      }
      i = j + 1;
      continue;
    }
    if (src[lt + 1] === '/') {
      const e = src.indexOf('>', lt + 2);
      const q = src.slice(lt + 2, e < 0 ? n : e).trim();
      const { local } = splitName(q);
      // bis zum passenden offenen Element schließen (tolerant gegen fehlerhafte Verschachtelung)
      let k: XNode | null = cur;
      while (k && k !== root && k.local !== local) k = k.parent;
      if (k && k !== root) cur = k.parent ?? root;
      else warnings.push(`XML: schließendes Element </${q}> ohne öffnendes – übersprungen.`);
      i = e < 0 ? n : e + 1;
      continue;
    }
    // öffnendes Element: Name und Attribute bis '>' (Anführungszeichen beachten)
    let j = lt + 1;
    let quote = '';
    for (; j < n; j++) {
      const c = src[j];
      if (quote) {
        if (c === quote) quote = '';
      } else if (c === '"' || c === "'") quote = c;
      else if (c === '>') break;
    }
    let body = src.slice(lt + 1, j);
    const selfClosing = body.endsWith('/');
    if (selfClosing) body = body.slice(0, -1);
    const m = /^\s*([^\s/>]+)/.exec(body);
    const qname = m?.[1] ?? '';
    const { prefix, local } = splitName(qname);
    const node: XNode = { local, prefix, attrs: {}, ns: {}, children: [], text: '', parent: cur };
    const re = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
    const rest = body.slice(m ? m.index + m[0].length : 0);
    for (let a = re.exec(rest); a; a = re.exec(rest)) {
      const key = a[1] ?? '';
      const val = decode(a[3] ?? a[4] ?? '');
      if (key === 'xmlns') node.ns[''] = val;
      else if (key.startsWith('xmlns:')) node.ns[key.slice(6)] = val;
      else node.attrs[splitName(key).local] = val;
    }
    cur.children.push(node);
    if (!selfClosing) cur = node;
    i = j + 1;
  }
  if (cur !== root) warnings.push('XML: Datei endet vor dem Schließen aller Elemente.');
  return root;
}

const kids = (n: XNode, local: string): XNode[] => n.children.filter((c) => c.local === local);
const kid = (n: XNode, local: string): XNode | undefined => n.children.find((c) => c.local === local);
function descendants(n: XNode, pred: (c: XNode) => boolean, out: XNode[] = []): XNode[] {
  for (const c of n.children) {
    if (pred(c)) out.push(c);
    descendants(c, pred, out);
  }
  return out;
}
/** Gesamter Text eines Knotens (inkl. Kinder), getrimmt. */
function textOf(n: XNode | undefined): string {
  if (!n) return '';
  let s = n.text;
  for (const c of n.children) s += ' ' + textOf(c);
  return s.trim();
}
function attrUp(n: XNode | null, key: string): string | undefined {
  for (let k = n; k; k = k.parent) if (k.attrs[key] !== undefined) return k.attrs[key];
  return undefined;
}
function nsUp(n: XNode | null, prefix: string): string | undefined {
  for (let k = n; k; k = k.parent) if (k.ns[prefix] !== undefined) return k.ns[prefix];
  return undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// Koordinatensysteme und Geometrie

/** EPSG-Code aus srsName („EPSG:25833“, „urn:ogc:def:crs:EPSG::25833“, „http://www.opengis.net/def/crs/EPSG/0/25833“). */
export function crsFromSrsName(srs: string | undefined): CrsId | null {
  if (!srs) return null;
  const m = /(\d{4,5})\s*$/.exec(srs.trim());
  const code = m?.[1];
  if (code === '25832' || code === '25833' || code === '4326') return `EPSG:${code}`;
  return null;
}

function reprojectRing(r: XPlanRing, from: CrsId, to: CrsId): XPlanRing {
  if (from === to) return r;
  return r.map(([x, y]) => {
    const ll = unproject(x, y, from);
    const p = project(ll.lon, ll.lat, to);
    return [p.x, p.y];
  });
}

interface GeomCtx {
  planCrs: CrsId;
  warnings: string[];
  where: string;
  /** Warnungen nur einmal je Art und Objekt */
  warned: Set<string>;
}
function warnOnce(ctx: GeomCtx, key: string, msg: string): void {
  if (ctx.warned.has(key)) return;
  ctx.warned.add(key);
  ctx.warnings.push(msg);
}

function numbers(s: string): number[] {
  const out: number[] = [];
  for (const t of s.split(/[\s,]+/)) {
    if (!t) continue;
    const v = Number(t);
    if (Number.isFinite(v)) out.push(v);
  }
  return out;
}

/** Koordinaten eines Teilbaums in Dokumentreihenfolge (posList, pos, coordinates). */
function coordsOf(n: XNode, ctx: GeomCtx): XPlanPoint[] {
  const pts: XPlanPoint[] = [];
  const visit = (c: XNode): void => {
    if (c.local === 'Arc' || c.local === 'ArcString' || c.local === 'Circle' || c.local === 'ArcByCenterPoint' || c.local === 'CircleByCenterPoint') {
      warnOnce(ctx, `arc|${ctx.where}`, `${ctx.where}: Kreisbogen als Sehnenzug über die Stützpunkte gelesen.`);
    }
    if (c.local === 'posList' || c.local === 'pos') {
      const dimAttr = c.attrs.srsDimension ?? attrUp(c.parent, 'srsDimension');
      const dim = dimAttr ? Math.max(2, parseInt(dimAttr, 10) || 2) : 2;
      const v = numbers(c.text);
      for (let k = 0; k + 1 < v.length; k += dim) pts.push([v[k] as number, v[k + 1] as number]);
      return;
    }
    if (c.local === 'coordinates') {
      // GML 2: „x,y x,y“
      for (const tup of c.text.trim().split(/\s+/)) {
        const v = tup.split(',').map(Number);
        if (v.length >= 2 && Number.isFinite(v[0]) && Number.isFinite(v[1])) pts.push([v[0] as number, v[1] as number]);
      }
      return;
    }
    for (const k of c.children) visit(k);
  };
  visit(n);
  // aufeinanderfolgende Doppelpunkte entfernen (Kurvensegmente teilen ihre Endpunkte)
  const out: XPlanPoint[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.abs(q[0] - p[0]) > 1e-6 || Math.abs(q[1] - p[1]) > 1e-6) out.push(p);
  }
  return out;
}

function geomCrs(n: XNode, ctx: GeomCtx): CrsId {
  const srs = attrUp(n, 'srsName');
  const c = crsFromSrsName(srs);
  if (srs && !c) warnOnce(ctx, `crs|${srs}`, `Koordinatensystem „${srs}“ nicht unterstützt – Koordinaten als ${ctx.planCrs} gelesen.`);
  return c ?? ctx.planCrs;
}

function closedRing(pts: XPlanPoint[]): XPlanRing {
  const a = pts[0], b = pts[pts.length - 1];
  if (pts.length > 1 && a && b && Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6) return pts.slice(0, -1);
  return pts;
}

/** Außenringe aller Flächen unter `n` (Polygon, PolygonPatch, MultiSurface, CompositeSurface, Surface), ohne Schlusspunkt. */
function polygonsOf(n: XNode, ctx: GeomCtx): XPlanRing[] {
  const out: XPlanRing[] = [];
  const visit = (c: XNode): void => {
    if (c.local === 'Polygon' || c.local === 'PolygonPatch') {
      const ext = kid(c, 'exterior') ?? kid(c, 'outerBoundaryIs');
      if (!ext) return;
      const ring = closedRing(coordsOf(ext, ctx));
      if (kids(c, 'interior').length || kids(c, 'innerBoundaryIs').length) {
        warnOnce(ctx, `hole|${ctx.where}`, `${ctx.where}: Aussparungen (innere Ringe) nicht übernommen.`);
      }
      if (ring.length >= 3) out.push(reprojectRing(ring, geomCrs(c, ctx), ctx.planCrs));
      return;
    }
    for (const k of c.children) visit(k);
  };
  visit(n);
  return out;
}

/** Linien unter `n` (LineString, Curve, MultiCurve, MultiLineString). */
function linesOf(n: XNode, ctx: GeomCtx): XPlanRing[] {
  const out: XPlanRing[] = [];
  const visit = (c: XNode): void => {
    if (c.local === 'LineString' || c.local === 'Curve' || c.local === 'LinearRing' || c.local === 'Ring') {
      const pts = coordsOf(c, ctx);
      if (pts.length >= 2) out.push(reprojectRing(pts, geomCrs(c, ctx), ctx.planCrs));
      return;
    }
    for (const k of c.children) visit(k);
  };
  visit(n);
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Schlüssellisten (XPlanung 5.x/6.0)

const BESONDERE: Record<string, LandUse> = {
  '1000': 'WS', '1100': 'WR', '1200': 'WA', '1300': 'WB', '1400': 'MD', '1450': 'MD', '1500': 'MI', '1550': 'MU',
  '1600': 'MK', '1700': 'GE', '1800': 'GE', '2000': 'SO', '2100': 'SO', '3000': 'SO', '4000': 'SO',
  kleinsiedlungsgebiet: 'WS', reineswohngebiet: 'WR', allgwohngebiet: 'WA', allgemeineswohngebiet: 'WA', besondereswohngebiet: 'WB',
  dorfgebiet: 'MD', doerflicheswohngebiet: 'MD', mischgebiet: 'MI', urbanesgebiet: 'MU', kerngebiet: 'MK', gewerbegebiet: 'GE',
  industriegebiet: 'GE', sondergebieterholung: 'SO', sondergebietsonst: 'SO', wochenendhausgebiet: 'SO', sondergebiet: 'SO',
  ws: 'WS', wr: 'WR', wa: 'WA', wb: 'WB', md: 'MD', mdw: 'MD', mi: 'MI', mu: 'MU', mk: 'MK', ge: 'GE', gi: 'GE', so: 'SO',
};
/** Nicht genau abbildbare Gebiete (Hinweis) */
const BESONDERE_APPROX: Record<string, string> = {
  '1450': 'Dörfliches Wohngebiet (MDW) als MD', doerflicheswohngebiet: 'Dörfliches Wohngebiet (MDW) als MD', mdw: 'MDW als MD',
  '1800': 'Industriegebiet (GI) als GE', industriegebiet: 'Industriegebiet (GI) als GE', gi: 'GI als GE',
};
/** allgArtDerBaulNutzung: W/M/G/S → Annahme des Gebiets */
const ALLGEMEIN: Record<string, { use: LandUse; label: string }> = {
  '1000': { use: 'WA', label: 'Wohnbaufläche (W)' }, wohnbauflaeche: { use: 'WA', label: 'Wohnbaufläche (W)' }, w: { use: 'WA', label: 'Wohnbaufläche (W)' },
  '2000': { use: 'MI', label: 'Gemischte Baufläche (M)' }, gemischtebauflaeche: { use: 'MI', label: 'Gemischte Baufläche (M)' }, m: { use: 'MI', label: 'Gemischte Baufläche (M)' },
  '3000': { use: 'GE', label: 'Gewerbliche Baufläche (G)' }, gewerblichebauflaeche: { use: 'GE', label: 'Gewerbliche Baufläche (G)' }, g: { use: 'GE', label: 'Gewerbliche Baufläche (G)' },
  '4000': { use: 'SO', label: 'Sonderbaufläche (S)' }, sonderbauflaeche: { use: 'SO', label: 'Sonderbaufläche (S)' }, s: { use: 'SO', label: 'Sonderbaufläche (S)' },
};
const BAUWEISE: Record<string, BuildingMode> = {
  '1000': 'offen', '2000': 'geschlossen', '3000': 'abweichend',
  offenebauweise: 'offen', geschlossenebauweise: 'geschlossen', abweichendebauweise: 'abweichend', offen: 'offen', geschlossen: 'geschlossen', abweichend: 'abweichend',
};
const RECHTSSTAND: Record<string, string> = {
  '1000': 'Aufstellungsbeschluss', '2000': 'Entwurf (6.0: im Verfahren)', '2100': 'Frühzeitige Behördenbeteiligung', '2200': 'Frühzeitige Öffentlichkeitsbeteiligung',
  '2250': 'Entwurfsbeschluss', '2300': 'Behördenbeteiligung', '2400': 'Öffentliche Auslegung', '3000': 'Satzung', '4000': 'In Kraft getreten',
  '4500': 'Teilweise untergegangen', '45000': 'Teilweise aufgehoben', '45001': 'Teilweise außer Kraft',
  '5000': 'Untergegangen', '50000': 'Aufgehoben', '50001': 'Außer Kraft',
};
/** XP_ArtHoehenbezug: absolut (1000–1200) oder relativ (ab 2000; 4000 relativEFH erst ab XPlanung 6.0) */
const HOEHENBEZUG: Record<string, { relativ: boolean; label: string }> = {
  '1000': { relativ: false, label: 'absolut NHN' }, '1100': { relativ: false, label: 'absolut NN' }, '1200': { relativ: false, label: 'absolut DHHN' },
  '2000': { relativ: true, label: 'Geländeoberkante' }, '2500': { relativ: true, label: 'Gehwegoberkante' }, '3000': { relativ: true, label: 'Bezugshöhe' },
  '3500': { relativ: true, label: 'Straße' }, '4000': { relativ: true, label: 'Erdgeschoss-Fußbodenhöhe' },
  absolutnhn: { relativ: false, label: 'absolut NHN' }, absolutnn: { relativ: false, label: 'absolut NN' }, absolutdhhn: { relativ: false, label: 'absolut DHHN' },
  relativgelaendeoberkante: { relativ: true, label: 'Geländeoberkante' }, relativgehwegoberkante: { relativ: true, label: 'Gehwegoberkante' },
  relativbezugshoehe: { relativ: true, label: 'Bezugshöhe' }, relativstrasse: { relativ: true, label: 'Straße' }, relativefh: { relativ: true, label: 'Erdgeschoss-Fußbodenhöhe' },
};
/**
 * XP_ArtHoehenbezugspunkt → Traufe, First oder Gebäudehöhe. 1000 TH, 6500 WH (Wandhöhe, als Traufe), 2000 FH,
 * 3000 OK, 5000 HBA (Höhe baulicher Anlagen), 6000 GBH. Nicht übernommen (keine Obergrenze des Baukörpers):
 * 3500 LH (lichte Höhe), 4000 SH (Sockelhöhe), 4500 EFH, 5500 UK, 6600 GOK – siehe BEZUGSPUNKT_SONST.
 */
type HKind = 'traufe' | 'first' | 'hoehe';
const BEZUGSPUNKT: Record<string, HKind> = {
  '1000': 'traufe', '2000': 'first', '3000': 'hoehe', '5000': 'hoehe', '6000': 'hoehe', '6500': 'traufe',
  th: 'traufe', traufhoehe: 'traufe', wh: 'traufe', wandhoehe: 'traufe',
  fh: 'first', firsthoehe: 'first',
  ok: 'hoehe', oberkante: 'hoehe', gh: 'hoehe', gbh: 'hoehe', gebaeudehoehe: 'hoehe', hba: 'hoehe', hoehebaulicheranlagen: 'hoehe',
};
/** Bekannte Bezugspunkte ohne Bedeutung als Höhenobergrenze (Hinweistext) */
const BEZUGSPUNKT_SONST: Record<string, string> = {
  '3500': 'lichte Höhe (LH)', '4000': 'Sockelhöhe (SH)', '4500': 'Erdgeschoss-Fußbodenhöhe (EFH)', '5500': 'Unterkante (UK)', '6600': 'Geländeoberkante (GOK)',
  lh: 'lichte Höhe (LH)', sh: 'Sockelhöhe (SH)', efh: 'Erdgeschoss-Fußbodenhöhe (EFH)', uk: 'Unterkante (UK)', gok: 'Geländeoberkante (GOK)',
};

const key = (s: string): string => s.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
function num(s: string): number | undefined {
  const t = s.trim().replace(',', '.');
  if (!t) return undefined;
  const v = Number(t);
  return Number.isFinite(v) ? v : undefined;
}
const fmt = (v: number): string => v.toLocaleString('de-DE', { maximumFractionDigits: 2 });

// ---------------------------------------------------------------------------------------------------------------
// Auswertung

/** Erster Wert unter den Kandidatennamen (lokale Namen direkter Kinder). */
function numChild(f: XNode, ...names: string[]): number | undefined {
  for (const nm of names) {
    const c = kid(f, nm);
    if (c) {
      const v = num(textOf(c));
      if (v !== undefined) return v;
    }
  }
  return undefined;
}

function readHeights(f: XNode, area: XPlanArea, label: string, warnings: string[]): void {
  const hs = kids(f, 'hoehenangabe').flatMap((h) => (kid(h, 'XP_Hoehenangabe') ? kids(h, 'XP_Hoehenangabe') : [h]));
  for (const h of hs) {
    const bezugRaw = textOf(kid(h, 'hoehenbezug'));
    const punktRaw = textOf(kid(h, 'bezugspunkt'));
    const v = numChild(h, 'hMax', 'h', 'hZwingend');
    if (v === undefined) {
      warnings.push(`${label}: Höhenangabe ohne Wert (h/hMax) – übersprungen.`);
      continue;
    }
    const bezug = bezugRaw ? (HOEHENBEZUG[bezugRaw.trim()] ?? HOEHENBEZUG[key(bezugRaw)]) : undefined;
    const punkt = punktRaw ? (BEZUGSPUNKT[punktRaw.trim()] ?? BEZUGSPUNKT[key(punktRaw)]) : undefined;
    if (bezug && !bezug.relativ) {
      warnings.push(`${label}: Höhe ${fmt(v)} m ist ${bezug.label} – ohne Geländehöhe nicht übernommen.`);
      continue;
    }
    const sonst = punktRaw ? (BEZUGSPUNKT_SONST[punktRaw.trim()] ?? BEZUGSPUNKT_SONST[key(punktRaw)]) : undefined;
    if (!punkt && sonst) {
      warnings.push(`${label}: Höhe ${fmt(v)} m für Bezugspunkt ${sonst} – keine Gebäudeobergrenze, nicht übernommen.`);
      continue;
    }
    if (!punkt) {
      warnings.push(`${label}: Höhe ${fmt(v)} m ohne ${punktRaw ? `bekannten Bezugspunkt („${punktRaw}“)` : 'Bezugspunkt'} – nicht übernommen.`);
      continue;
    }
    if (!bezug) warnings.push(`${label}: Höhe ${fmt(v)} m ohne Höhenbezug – als relativ zur Geländeoberkante angenommen.`);
    else if (bezug.label !== 'Geländeoberkante') warnings.push(`${label}: Höhe ${fmt(v)} m bezieht sich auf ${bezug.label}, nicht auf das Gelände.`);
    area.hoehenbezug_de = bezug?.label ?? 'Geländeoberkante (angenommen)';
    if (punkt === 'traufe') area.traufeMaxM = Math.min(area.traufeMaxM ?? Infinity, v);
    else if (punkt === 'first') area.firstMaxM = Math.min(area.firstMaxM ?? Infinity, v);
    else area.hoeheMaxM = Math.min(area.hoeheMaxM ?? Infinity, v);
  }
}

function readArea(f: XNode, ctx: GeomCtx): XPlanArea[] {
  const id = f.attrs.id;
  const label = `Baugebietsteilfläche${id ? ` ${id}` : ''}`;
  const warnings = ctx.warnings;
  const proto: Omit<XPlanArea, 'ring'> = {};
  if (id) proto.id = id;
  const bes = textOf(kid(f, 'besondereArtDerBaulNutzung'));
  const allg = textOf(kid(f, 'allgArtDerBaulNutzung'));
  if (bes) {
    const u = BESONDERE[bes] ?? BESONDERE[key(bes)];
    if (u) {
      proto.use = u;
      const approx = BESONDERE_APPROX[bes] ?? BESONDERE_APPROX[key(bes)];
      if (approx) warnings.push(`${label}: ${approx} übernommen.`);
    } else warnings.push(`${label}: besondere Art der baulichen Nutzung „${bes}“ unbekannt.`);
  }
  if (!proto.use && allg) {
    const a = ALLGEMEIN[allg] ?? ALLGEMEIN[key(allg)];
    if (a) {
      proto.use = a.use;
      proto.useFromGeneral = true;
      warnings.push(`${label}: nur allgemeine Art ${a.label} festgesetzt – Gebiet ${a.use} angenommen.`);
    } else warnings.push(`${label}: allgemeine Art der baulichen Nutzung „${allg}“ unbekannt.`);
  }
  if (!proto.use && !bes && !allg) warnings.push(`${label}: keine Art der baulichen Nutzung festgesetzt.`);
  const grz = numChild(f, 'GRZ', 'GRZmax');
  const gfz = numChild(f, 'GFZ', 'GFZmax');
  const gr = numChild(f, 'GR', 'GRmax');
  const gf = numChild(f, 'GF', 'GFmax');
  const z = numChild(f, 'Z', 'Zmax');
  const zz = numChild(f, 'Zzwingend');
  if (grz !== undefined) proto.grz = grz;
  if (gfz !== undefined) proto.gfz = gfz;
  if (gr !== undefined) proto.gr = gr;
  if (gf !== undefined) proto.gf = gf;
  if (z !== undefined) proto.zMax = z;
  if (zz !== undefined) proto.zZwingend = zz;
  if (grz === undefined && gr === undefined) warnings.push(`${label}: weder GRZ noch GR festgesetzt.`);
  if (gfz === undefined && gf === undefined) warnings.push(`${label}: weder GFZ noch GF festgesetzt.`);
  if (z === undefined && zz === undefined) warnings.push(`${label}: keine Zahl der Vollgeschosse festgesetzt.`);
  const bw = textOf(kid(f, 'bauweise'));
  if (bw) {
    const m = BAUWEISE[bw] ?? BAUWEISE[key(bw)];
    if (m) proto.bauweise = m;
    else warnings.push(`${label}: Bauweise „${bw}“ unbekannt.`);
  }
  const tmp: XPlanArea = { ...proto, ring: [] };
  readHeights(f, tmp, label, warnings);
  const pos = kid(f, 'position');
  const rings = pos ? polygonsOf(pos, { ...ctx, where: label }) : [];
  if (!rings.length) {
    warnings.push(`${label}: keine Flächengeometrie – übersprungen.`);
    return [];
  }
  return rings.map((ring) => ({ ...tmp, ring }));
}

const VERSION_RE = /xplangml\/(\d+)\/(\d+)/;

/** Liest eine XPlanGML-Datei (XPlanung 5.x, 6.0) und gibt die Festsetzungen in Projektkoordinaten zurück. */
export function parseXPlan(xml: string): XPlanResult {
  const warnings: string[] = [];
  const root = parseXml(xml, warnings);

  // Version aus dem Namensraum eines BP_-Objekts oder der Wurzel
  let version: string | undefined;
  const all = descendants(root, () => true);
  for (const nd of all) {
    const uri = nsUp(nd, nd.prefix);
    const m = uri ? VERSION_RE.exec(uri) : null;
    if (m) {
      version = `${m[1]}.${m[2]}`;
      break;
    }
  }
  if (!version) warnings.push('Kein XPlanung-Namensraum gefunden – Datei trotzdem nach Elementnamen gelesen.');
  else if (version !== '6.0' && !version.startsWith('5.')) warnings.push(`XPlanung ${version} nicht geprüft (unterstützt 5.x und 6.0).`);

  // Koordinatensystem: erstes srsName im Dokument (meist gml:boundedBy/gml:Envelope)
  let planCrs: CrsId | null = null;
  for (const nd of all) {
    if (nd.attrs.srsName) {
      planCrs = crsFromSrsName(nd.attrs.srsName);
      if (planCrs) break;
    }
  }
  if (!planCrs) {
    warnings.push('Kein unterstütztes Koordinatensystem (EPSG:25832/25833) angegeben – EPSG:25833 angenommen.');
    planCrs = 'EPSG:25833';
  } else if (planCrs === 'EPSG:4326') {
    warnings.push('Plan in geografischen Koordinaten (EPSG:4326) – erwartet UTM (EPSG:25832/25833).');
  }
  const ctx: GeomCtx = { planCrs, warnings, where: '', warned: new Set() };

  const plans = all.filter((nd) => nd.local === 'BP_Plan');
  const planNode = plans[0];
  if (!planNode) warnings.push('Kein BP_Plan in der Datei.');
  if (plans.length > 1) warnings.push(`${plans.length} BP_Plan-Objekte – nur das erste ausgewertet.`);
  const plan: XPlanPlan = { name: textOf(planNode && kid(planNode, 'name')) || 'ohne Namen', crs: planCrs };
  if (version) plan.version = version;
  let geltungsbereich: XPlanRing | undefined;
  if (planNode) {
    const nr = textOf(kid(planNode, 'nummer'));
    if (nr) plan.nummer = nr;
    if (!textOf(kid(planNode, 'name'))) warnings.push('BP_Plan ohne Namen.');
    const rs = textOf(kid(planNode, 'rechtsstand'));
    if (rs) plan.rechtsstand = RECHTSSTAND[rs] ?? rs;
    else warnings.push('Rechtsstand des Plans nicht angegeben.');
    if (rs && rs !== '4000' && key(rs) !== 'inkraftgetreten') warnings.push(`Plan nicht in Kraft (Rechtsstand: ${plan.rechtsstand}).`);
    const ik = textOf(kid(planNode, 'inkrafttretensDatum'));
    if (ik) plan.inkrafttreten = ik;
    const gb = kid(planNode, 'raeumlicherGeltungsbereich');
    const gbr = gb ? polygonsOf(gb, { ...ctx, where: 'Geltungsbereich' }) : [];
    if (gbr.length) {
      geltungsbereich = gbr.reduce((a, b) => (ringAreaPts(b) > ringAreaPts(a) ? b : a));
      if (gbr.length > 1) warnings.push(`Geltungsbereich aus ${gbr.length} Teilflächen – nur die größte übernommen.`);
    } else warnings.push('Geltungsbereich fehlt.');
  }

  const feats = (local: string): XNode[] => all.filter((nd) => nd.local === local);
  const areas = feats('BP_BaugebietsTeilFlaeche').flatMap((f) => readArea(f, ctx));
  if (!areas.length) warnings.push('Keine Baugebietsteilfläche (BP_BaugebietsTeilFlaeche) gefunden.');
  const geomOf = (f: XNode, where: string, fn: typeof polygonsOf): XPlanRing[] => {
    const pos = kid(f, 'position');
    const r = pos ? fn(pos, { ...ctx, where }) : [];
    if (!r.length) warnings.push(`${where}${f.attrs.id ? ` ${f.attrs.id}` : ''}: keine Geometrie.`);
    return r;
  };
  const buildable = feats('BP_UeberbaubareGrundstuecksFlaeche').flatMap((f) => geomOf(f, 'Überbaubare Grundstücksfläche', polygonsOf));
  const baugrenzen = feats('BP_BauGrenze').flatMap((f) => geomOf(f, 'Baugrenze', linesOf));
  const baulinien = feats('BP_BauLinie').flatMap((f) => geomOf(f, 'Baulinie', linesOf));
  const strassen = feats('BP_StrassenVerkehrsFlaeche').flatMap((f) => geomOf(f, 'Straßenverkehrsfläche', polygonsOf));
  const gemeinbedarf = feats('BP_GemeinbedarfsFlaeche').flatMap((f) => geomOf(f, 'Gemeinbedarfsfläche', polygonsOf));
  if (!buildable.length && !baugrenzen.length && !baulinien.length) warnings.push('Keine Baugrenzen, Baulinien oder überbaubaren Flächen festgesetzt.');

  const res: XPlanResult = { plan, areas, buildable, baugrenzen, baulinien, strassen, gemeinbedarf, warnings_de: warnings };
  if (geltungsbereich) res.geltungsbereich = geltungsbereich;
  return res;
}

function ringAreaPts(r: XPlanRing): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i] as XPlanPoint, b = r[(i + 1) % r.length] as XPlanPoint;
    s += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(s / 2);
}

// ---------------------------------------------------------------------------------------------------------------
// Übernahme in das Baurecht eines Grundstücks

/** Ring aus Projektkoordinaten (Plan-KBS) in lokale Meter des Grundstücks. */
function toLocal(r: XPlanRing, from: CrsId, site: Pick<SiteModel, 'origin' | 'crs'>): XY[] {
  return reprojectRing(r, from, site.crs).map(([x, y]) => ({ x: x - site.origin.x, y: y - site.origin.y }));
}
const isClosed = (r: XPlanRing): boolean => {
  const a = r[0], b = r[r.length - 1];
  return r.length >= 4 && !!a && !!b && Math.abs(a[0] - b[0]) < 1e-3 && Math.abs(a[1] - b[1]) < 1e-3;
};

/**
 * Teil-Baurecht für das Baugrundstück aus einem gelesenen B-Plan: maßgeblich ist die Baugebietsteilfläche mit der
 * größten Überdeckung des Grundstücks. GR/GF absolut werden über die Grundstücksfläche in GRZ/GFZ umgerechnet.
 * Hinweise (Auswahl, fehlende Werte) stehen in `notes_de`.
 */
export function xplanToLaw(x: XPlanResult, site: Pick<SiteModel, 'origin' | 'boundary' | 'crs'>): Partial<PlanningLaw> {
  const name = x.plan.name;
  const src = (fest: string): ValueSource => ({ origin: 'daten', label_de: `B-Plan ${name} (XPlanung), ${fest}` });
  const S = <T>(value: T, fest: string): Sourced<T> => ({ value, source: src(fest) });
  const notes: string[] = [];
  const law: Partial<PlanningLaw> = { basis: S('bplan', 'Geltungsbereich'), planName: S(name, 'Planname') };

  const boundary = ccw(site.boundary);
  const siteArea = absArea(boundary);
  if (site.crs === 'EPSG:4326' || x.plan.crs === 'EPSG:4326') notes.push('B-Plan: Koordinatensystem nicht metrisch – Lage nicht prüfbar.');
  if (x.plan.crs !== site.crs) notes.push(`B-Plan: Koordinaten von ${x.plan.crs} nach ${site.crs} umgerechnet.`);

  if (x.geltungsbereich) {
    const gb = ccw(toLocal(x.geltungsbereich, x.plan.crs, site));
    const inside = sumArea(intersect(boundary, gb));
    if (siteArea > 0 && inside < 0.5 * siteArea) notes.push(`B-Plan: Grundstück liegt nur zu ${Math.round((100 * inside) / siteArea)} % im Geltungsbereich.`);
  }

  // maßgebliche Teilfläche
  const scored = x.areas
    .map((a, i) => ({ a, i, ov: sumArea(intersect(boundary, ccw(toLocal(a.ring, x.plan.crs, site)))) }))
    .filter((s) => s.ov > 1e-3)
    .sort((p, q) => q.ov - p.ov || p.i - q.i);
  const best = scored[0];
  if (!best) {
    notes.push('B-Plan: keine Baugebietsteilfläche überdeckt das Grundstück – Maß der Nutzung nicht übernommen.');
    law.notes_de = notes;
    return law;
  }
  const a = best.a;
  const tf = `Teilfläche${a.id ? ` ${a.id}` : ''}`;
  if (scored.length > 1) {
    const others = scored.slice(1).map((s) => `${s.a.id ?? `Nr. ${s.i + 1}`} (${fmt(s.ov)} m²${s.a.use ? `, ${s.a.use}` : ''})`).join(', ');
    notes.push(`B-Plan: Grundstück liegt in mehreren Teilflächen; maßgeblich ${a.id ?? `Nr. ${best.i + 1}`} (${fmt(best.ov)} m²), außerdem ${others}.`);
  }

  if (a.use) {
    law.landUse = a.useFromGeneral
      ? { value: a.use, source: { origin: 'annahme', label_de: `ANNAHME: B-Plan ${name} (XPlanung), ${tf}: nur allgemeine Art festgesetzt, ${a.use}` } }
      : S(a.use, `${tf}: Art der baulichen Nutzung ${a.use}`);
  } else notes.push(`B-Plan ${tf}: keine Art der baulichen Nutzung.`);

  if (a.grz !== undefined) law.grz = S(a.grz, `${tf}: GRZ ${fmt(a.grz)}`);
  else if (a.gr !== undefined && siteArea > 0) {
    const v = Math.round((a.gr / siteArea) * 1000) / 1000;
    law.grz = S(v, `${tf}: GR ${fmt(a.gr)} m², umgerechnet über Grundstücksfläche ${fmt(siteArea)} m²`);
  } else notes.push(`B-Plan ${tf}: weder GRZ noch GR.`);

  if (a.gfz !== undefined) law.gfz = S(a.gfz, `${tf}: GFZ ${fmt(a.gfz)}`);
  else if (a.gf !== undefined && siteArea > 0) {
    const v = Math.round((a.gf / siteArea) * 1000) / 1000;
    law.gfz = S(v, `${tf}: GF ${fmt(a.gf)} m², umgerechnet über Grundstücksfläche ${fmt(siteArea)} m²`);
  } else notes.push(`B-Plan ${tf}: weder GFZ noch GF.`);

  if (a.zMax !== undefined) law.storeysMax = S(a.zMax, `${tf}: Z ${a.zMax} Vollgeschosse höchstens`);
  else if (a.zZwingend !== undefined) law.storeysMax = S(a.zZwingend, `${tf}: Z ${a.zZwingend} Vollgeschosse zwingend`);
  else notes.push(`B-Plan ${tf}: keine Zahl der Vollgeschosse.`);
  if (a.zZwingend !== undefined) law.storeysMandatory = S(a.zZwingend, `${tf}: Z ${a.zZwingend} Vollgeschosse zwingend`);

  const hb = a.hoehenbezug_de ? ` über ${a.hoehenbezug_de}` : '';
  if (a.traufeMaxM !== undefined) law.eavesMaxM = S(a.traufeMaxM, `${tf}: Traufhöhe höchstens ${fmt(a.traufeMaxM)} m${hb}`);
  if (a.firstMaxM !== undefined) law.ridgeMaxM = S(a.firstMaxM, `${tf}: Firsthöhe höchstens ${fmt(a.firstMaxM)} m${hb}`);
  if (a.hoeheMaxM !== undefined) law.heightMaxM = S(a.hoeheMaxM, `${tf}: Gebäudehöhe höchstens ${fmt(a.hoeheMaxM)} m${hb}`);

  if (a.bauweise) law.buildingMode = S(a.bauweise, `${tf}: Bauweise ${a.bauweise}`);

  // Baufenster ∩ Grundstück; geschlossene Baugrenzen/Baulinien gelten ebenfalls als Baufenster
  const windows = [...x.buildable, ...x.baugrenzen.filter(isClosed).map((r) => r.slice(0, -1)), ...x.baulinien.filter(isClosed).map((r) => r.slice(0, -1))];
  if (windows.length) {
    const parts = windows.flatMap((w) => intersect(boundary, ccw(toLocal(w, x.plan.crs, site))));
    const merged = parts.length > 1 ? union(parts) : parts;
    const clean = merged.filter((r) => absArea(r) > 0.01).map((r) => ccw(r));
    if (clean.length) {
      law.buildableArea = S(clean, `überbaubare Grundstücksfläche (${fmt(sumArea(clean))} m² auf dem Grundstück)`);
    } else notes.push('B-Plan: kein Baufenster auf dem Grundstück.');
  } else if (x.baugrenzen.length || x.baulinien.length) {
    notes.push('B-Plan: Baugrenzen/Baulinien nur als offene Linien – Baufenster nicht gebildet.');
  }

  if (notes.length) law.notes_de = notes;
  return law;
}
