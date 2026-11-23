// Planunterlagen vom Amt holen (Dok. 75 §6 und §16): wo ein Dienst den Plan als PDF führt, lädt der Server ihn selbst.
// Je Dienst ein Anbieter (PLAN_PROVIDERS) mit Gebiet, Abfrage am Grundstück und den Rechnern, von denen geladen werden darf.
// Abgefragt wird nur die Koordinate des Grundstücks. Die Adresse des PDF kommt immer aus der Antwort des Dienstes,
// nie vom Browser, und nur von den beim Anbieter genannten Rechnern.
import { _utm } from '../canopyTrees.js';
import { toUtm33 } from '../lod2.js';
import type { DraftSearch } from './bplanSearch.js';
import type { LonLat } from './types.js';

export interface PlanDocument {
  /** Kennung der Unterlage, eindeutig je Grundstück, z. B. „Niendorf17“ oder „diplan:<Plan>:1“ */
  id: string;
  /** Name der Unterlage für Liste und Dateiname; fehlt er, gilt die Kennung */
  name?: string;
  /** Bezeichnung des Plans, wenn sie von der Kennung abweicht */
  plan?: string;
  /** Planzeichnung oder Textteil, wenn der Dienst das unterscheidet */
  part?: 'drawing' | 'text';
  /** Feststellungsdatum (TT.MM.JJJJ) */
  date?: string;
  /** Baustufen- und Durchführungspläne (alt, großflächig) nach hinten */
  kind: 'bplan' | 'older';
  source: string;
  attribution: string;
  license: string;
  url: string;
}

type Fetch = typeof globalThis.fetch;
/** [W, S, O, N] */
type Bounds = readonly [number, number, number, number];

export interface PlanProvider {
  id: string;
  bounds: Bounds;
  /** nur von diesen Rechnern wird ein Plan geladen */
  hosts: readonly (string | RegExp)[];
  /** Adressen ohne „.pdf“ am Ende, die dieser Anbieter trotzdem als Unterlage liefert (geprüft wird beim Laden der Dateianfang) */
  accepts?: (u: URL) => boolean;
  documentsAt(at: LonLat, fetch: Fetch, timeoutMs: number): Promise<PlanDocument[]>;
}

export const PLAN_MAX_BYTES = 50 * 1024 * 1024;

const within = (at: LonLat, b: Bounds): boolean => at[0] >= b[0] && at[0] <= b[2] && at[1] >= b[1] && at[1] <= b[3];
const day = (iso: string | null | undefined): string | undefined => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso ?? '');
  return m ? `${m[3]}.${m[2]}.${m[1]}` : undefined;
};
const stamp = (d?: string): number => (d ? Number(d.slice(6, 10) + d.slice(3, 5) + d.slice(0, 2)) : 0);
/** eigentliche Bebauungspläne zuerst, darin die jüngsten; je Plan die Zeichnung vor dem Text */
const ordered = (docs: PlanDocument[]): PlanDocument[] =>
  docs
    .map((d, i) => ({ d, i }))
    .sort((a, b) => (a.d.kind !== b.d.kind ? (a.d.kind === 'bplan' ? -1 : 1) : stamp(b.d.date) - stamp(a.d.date) || a.i - b.i))
    .map(({ d }) => d);

/* ---------------- Hamburg: WFS der festgestellten Pläne, Attribut `planrecht` ---------------- */

const HH_WFS = 'https://geodienste.hamburg.de/HH_WFS_Bebauungsplaene';
const HH_BOUNDS: Bounds = [9.7, 53.38, 10.35, 53.75];
export const inHamburg = (at: LonLat): boolean => within(at, HH_BOUNDS);

const hamburg: PlanProvider = {
  id: 'hh',
  bounds: HH_BOUNDS,
  hosts: ['www.daten-hamburg.de', 'daten-hamburg.de'],
  async documentsAt(at, fetch, timeoutMs) {
    // rund 2 m um den Punkt; CRS:84 = Länge, Breite
    const e = 0.00002;
    const url = `${HH_WFS}?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=app:hh_hh_festgestellt&COUNT=20&outputFormat=application/geo%2Bjson&BBOX=${at[0] - e},${at[1] - e},${at[0] + e},${at[1] + e},CRS:84`;
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`plan service answered ${res.status}`);
    const body = (await res.json()) as { features?: { properties?: Record<string, string | null> }[] };
    const out: PlanDocument[] = [];
    for (const f of body.features ?? []) {
      const p = f.properties ?? {};
      const id = (p.geltendes_planrecht ?? '').trim();
      const link = (p.planrecht ?? '').trim();
      if (!id) continue;
      // BS… = Baustufenplan, D… + Ziffern = Durchführungsplan, TB… = Teilbebauungsplan
      const older = /^(BS|TB)/.test(id) || /^D\d/.test(id);
      out.push({ id, date: day(p.feststellungsdatum), kind: older ? 'older' : 'bplan', source: 'Bebauungspläne Hamburg', attribution: 'Freie und Hansestadt Hamburg, Landesbetrieb Geoinformation und Vermessung', license: 'Datenlizenz Deutschland – Namensnennung 2.0', url: link });
    }
    return out;
  },
};

/* ---------------- Berlin: WFS der festgesetzten Pläne, Attribut `scan_www` ---------------- */
// Dok. 75 §16.5: 2.852 Pläne, Planzeichnung bei 99,7 %; die textlichen Festsetzungen stehen in Berlin auf der Zeichnung.
// Die Begründung (`grund_www`) wird nicht angeboten. www.berlin.de leitet teils um und drosselt bei vielen Abrufen.

const BE_WFS = 'https://gdi.berlin.de/services/wfs/bplan';
const BE_BOUNDS: Bounds = [13.08, 52.33, 13.77, 52.68];

const berlin: PlanProvider = {
  id: 'be',
  bounds: BE_BOUNDS,
  hosts: ['www.berlin.de', 'berlin.de', 'fbinter.stadt-berlin.de', 'mitte.gis-broker.de', 'tk.gis-broker.de'],
  async documentsAt(at, fetch, timeoutMs) {
    const e = 0.00002;
    const url = `${BE_WFS}?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=bplan:b_bp_fs&COUNT=20&outputFormat=application/json&BBOX=${at[0] - e},${at[1] - e},${at[0] + e},${at[1] + e},CRS:84`;
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`plan service answered ${res.status}`);
    const body = (await res.json()) as { features?: { properties?: Record<string, string | number | null> }[] };
    const out: PlanDocument[] = [];
    for (const f of body.features ?? []) {
      const p = f.properties ?? {};
      const text = (k: string) => (typeof p[k] === 'string' ? (p[k] as string).trim() : '');
      const plan = text('planname');
      // ganz ersetzte Pläne gelten am Ort nicht mehr
      if (!plan || !text('planid') || text('ersetztdurchvoll')) continue;
      out.push({ id: `be:${text('planid')}`, name: `Bebauungsplan ${plan}`, plan: `Bebauungsplan ${plan}`, part: 'drawing', date: day(text('festsg_am')), kind: 'bplan', source: 'Bebauungspläne Berlin', attribution: 'Geoportal Berlin / Bebauungspläne', license: 'Datenlizenz Deutschland – Zero – Version 2.0', url: text('scan_www').replace(/^http:\/\//, 'https://') });
    }
    return out;
  },
};

/* ---------------- Thüringen: WFS der Kommunen (GDI-Th), Attribut `Planunterlagen` ---------------- */
// Dok. 75 §16.5: 6.392 Einträge aus 435 Gemeinden, bei 92 % ein direktes PDF (meist die Planzeichnung). Erfurt und Gera
// verweisen auf eine Seite der Stadt – dort bleibt der Upload. Der Dienst antwortet nur in GML und nur auf UTM-Koordinaten.

const TH_WFS = 'https://www.geoproxy.geoportal-th.de/geoproxy/services/kommunal/komm_wfs';
const TH_BOUNDS: Bounds = [9.87, 50.2, 12.66, 51.65];
const unxml = (v: string): string => v.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&').trim();

const thueringen: PlanProvider = {
  id: 'th',
  bounds: TH_BOUNDS,
  hosts: ['www.geoproxy.geoportal-th.de'],
  async documentsAt(at, fetch, timeoutMs) {
    const [x, y] = _utm.utmForward(at[0], at[1], 32);
    const url = `${TH_WFS}?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=kommunal:komm_bp&COUNT=20&BBOX=${(x - 1.5).toFixed(1)},${(y - 1.5).toFixed(1)},${(x + 1.5).toFixed(1)},${(y + 1.5).toFixed(1)},urn:ogc:def:crs:EPSG::25832`;
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`plan service answered ${res.status}`);
    const xml = await res.text();
    const out: PlanDocument[] = [];
    for (const m of xml.matchAll(/<kommunal:komm_bp\b[^>]*gml:id="([^"]+)"[^>]*>([\s\S]*?)<\/kommunal:komm_bp>/g)) {
      const field = (k: string) => unxml(new RegExp(`<kommunal:${k}>([^<]*)</kommunal:${k}>`).exec(m[2]!)?.[1] ?? '');
      const name = field('Name').replace(/\s+/g, ' ');
      const no = /(\d+)$/.exec(m[1]!)?.[1];
      // nur Bebauungspläne in Kraft (der Dienst führt auch örtliche Bauvorschriften und Pläne im Verfahren)
      if (!name || !no || !/bebauungsplan/i.test(field('Planart_Beschreibung')) || !/in\s?kraft|rechtskr/i.test(field('Rechtsstand_Beschreibung'))) continue;
      const plan = [field('Gemeinde'), name].filter(Boolean).join(' – ');
      out.push({ id: `th:${no}`, name: plan.slice(0, 110), plan, date: day(field('Datum_Rechtskraft')), kind: 'bplan', source: 'Bebauungspläne Thüringen', attribution: `© GDI-Th${field('Verantwortliche_Stelle') ? `, ${field('Verantwortliche_Stelle')}` : ''}`, license: 'CC BY 4.0', url: field('Planunterlagen') });
    }
    return out;
  },
};

/* ---------------- Städte mit eigenem Dienst und offener Lizenz (Dok. 75 §16.6) ---------------- */

const DL_BY = 'Datenlizenz Deutschland – Namensnennung 2.0';
type Props = Record<string, unknown>;
const str = (p: Props, k: string): string => (typeof p[k] === 'string' ? (p[k] as string).trim() : typeof p[k] === 'number' ? String(p[k]) : '');
const getJson = async (fetch: Fetch, url: string, timeoutMs: number): Promise<{ features?: { properties?: Props; attributes?: Props }[] }> => {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`plan service answered ${res.status}`);
  return (await res.json()) as { features?: { properties?: Props; attributes?: Props }[] };
};
/** ArcGIS: Flächen am Punkt (Länge, Breite) */
const arcgisAt = async (fetch: Fetch, layer: string, at: LonLat, timeoutMs: number): Promise<Props[]> =>
  ((await getJson(fetch, `${layer}/query?geometry=${at[0]},${at[1]}&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=*&returnGeometry=false&f=json`, timeoutMs)).features ?? []).map((f) => f.attributes ?? {});
const dayOfMs = (ms: unknown): string | undefined => (typeof ms === 'number' && Number.isFinite(ms) ? day(new Date(ms).toISOString()) : undefined);
const dotted = (v: string): string | undefined => (/^\d{2}\.\d{2}\.\d{4}$/.test(v) ? v : undefined);

/** Chemnitz: STATUS D = rechtskräftig (Bedeutung der Buchstaben nicht amtlich belegt; nur D hat Rechtskraft-Datum und Planzeichnung) */
const chemnitz: PlanProvider = {
  id: 'c',
  bounds: [12.77, 50.74, 13.06, 50.92],
  hosts: ['www-11.stadt-chemnitz.de'],
  async documentsAt(at, fetch, timeoutMs) {
    const rows = await arcgisAt(fetch, 'https://services6.arcgis.com/jiszdsDupTUO3fSM/arcgis/rest/services/Bebauungsplaene/FeatureServer/0', at, timeoutMs);
    return rows
      .filter((p) => str(p, 'STATUS') === 'D' && str(p, 'VNR') && !str(p, 'AUFHEBUNG'))
      .map((p) => {
        const plan = `${str(p, 'VNR')} ${str(p, 'TITEL_VERFAHREN').replace(/"/g, '')}`.trim();
        return { id: `c:${str(p, 'VNR')}`, name: plan.slice(0, 110), plan, part: 'drawing' as const, date: dotted(str(p, 'RECHTSKRAFT')), kind: 'bplan' as const, source: 'Bebauungspläne Chemnitz', attribution: 'Stadt Chemnitz', license: DL_BY, url: str(p, 'PLANZEICHNUNG') };
      });
  },
};

/** Kassel: Geltungsbereiche rechtsverbindlicher Pläne mit Plan-PDF */
const kassel: PlanProvider = {
  id: 'ks',
  bounds: [9.35, 51.26, 9.58, 51.37],
  hosts: ['geoportal.kassel.de'],
  async documentsAt(at, fetch, timeoutMs) {
    const rows = await arcgisAt(fetch, 'https://geoportal.kassel.de/arcgis/rest/services/Service_Daten/B_Plan/MapServer/3', at, timeoutMs);
    return rows
      .filter((p) => str(p, 'Nummer'))
      .map((p) => {
        const plan = `${str(p, 'Name_Inter') || str(p, 'Nummer')} ${str(p, 'Name')}`.trim();
        return { id: `ks:${str(p, 'Nummer')}`, name: plan.slice(0, 110), plan, part: 'drawing' as const, date: dayOfMs(p.Datum), kind: 'bplan' as const, source: 'Bebauungspläne Kassel', attribution: 'Stadt Kassel, Vermessung und Geoinformation', license: DL_BY, url: str(p, 'PDF_KS') };
      });
  },
};

/** Freiburg: Ausfertigung (Planzeichnung) und Textteil je Plan in Kraft. Der Dienst erwartet im Rechteck Breite vor Länge. */
const freiburg: PlanProvider = {
  id: 'fr',
  bounds: [7.66, 47.9, 7.93, 48.07],
  hosts: ['geoportal.freiburg.de'],
  async documentsAt(at, fetch, timeoutMs) {
    const e = 0.00002;
    const url = `https://geoportal.freiburg.de/wfs/stpla_bplan/wfs_mapfile/geltungsbereiche?service=WFS&version=1.1.0&request=GetFeature&typeName=geltungsbereiche&BBOX=${at[1] - e},${at[0] - e},${at[1] + e},${at[0] + e},urn:ogc:def:crs:EPSG::4326&outputFormat=${encodeURIComponent('application/json; subtype=geojson; charset=utf-8')}`;
    const out: PlanDocument[] = [];
    for (const f of (await getJson(fetch, url, timeoutMs)).features ?? []) {
      const p = f.properties ?? {};
      const no = str(p, 'plannr') || str(p, 'nummer');
      if (!no || (str(p, 'status_enm') && !/in kraft/i.test(str(p, 'status_enm')))) continue;
      const plan = `${no} ${str(p, 'planbez').replace(/"/g, '')}`.trim();
      // Baufluchten- und Straßenpläne setzen kein Maß der Nutzung fest: nach hinten
      const kind = /^bau(flucht|linien)|stra(ß|ss)en.*plan/i.test(str(p, 'planbez')) ? ('older' as const) : ('bplan' as const);
      const base = { plan, date: dotted(str(p, 'datum')), kind, source: 'Bebauungspläne Freiburg', attribution: 'Datengrundlage: Stadt Freiburg, www.freiburg.de', license: DL_BY };
      out.push({ ...base, id: `fr:${no}:plan`, name: `${plan.slice(0, 95)} – Planteil`, part: 'drawing', url: str(p, 'ausfertigung_laden') });
      if (str(p, 'text_laden')) out.push({ ...base, id: `fr:${no}:text`, name: `${plan.slice(0, 95)} – Text`, part: 'text', url: str(p, 'text_laden') });
    }
    return out;
  },
};

/** Rostock: rechtskräftige Pläne; `downloads` nennt mehrere PDF des Landesportals, die Begründung wird nicht angeboten */
const rostock: PlanProvider = {
  id: 'hro',
  bounds: [11.99, 54.05, 12.3, 54.25],
  hosts: ['bauleitplaene-mv.de', 'www.bauleitplaene-mv.de'],
  async documentsAt(at, fetch, timeoutMs) {
    const url = `https://geo.sv.rostock.de/geodienste/bplaene/wfs?service=WFS&version=2.0.0&request=GetFeature&typeNames=bplaene:hro.bplaene.bplaene_rechtskraft_geltungsbereiche&outputFormat=${encodeURIComponent('application/geo+json')}&bbox=${at[0]},${at[1]},${at[0]},${at[1]},urn:ogc:def:crs:OGC:1.3:CRS84`;
    const out: PlanDocument[] = [];
    for (const f of (await getJson(fetch, url, timeoutMs)).features ?? []) {
      const p = f.properties ?? {};
      const no = str(p, 'nummer');
      if (!no) continue;
      const plan = `${no} ${str(p, 'bezeichnung')}`.trim();
      const links = str(p, 'downloads').split(';').map((l) => l.trim()).filter((l) => l && !/-begr-|begruendung/i.test(l));
      links.forEach((link, i) => out.push({ id: `hro:${no}:${i}`, name: `${plan.slice(0, 100)}${links.length > 1 ? ` (${i + 1})` : ''}`, plan, part: 'drawing', date: day(str(p, 'inkrafttretensdatum')), kind: 'bplan', source: 'Bebauungspläne Rostock', attribution: 'Hanse- und Universitätsstadt Rostock', license: 'CC0 1.0 (Geodaten)', url: link }));
    }
    return out;
  },
};

/* ---------------- Städte ohne Lizenzangabe am Dienst (Dok. 75 §16.6/§16.8, Entscheidung des Nutzers vom 22.11.2026) ---------------- */
// Angebunden auf Entscheidung des Nutzers, obwohl die Dienste keine Lizenz nennen. Als Lizenz steht deshalb „ohne Angabe“.
// Städte mit ausdrücklichem Vorbehalt stehen weiter unten („mit Vorbehalt“, Entscheidung vom 23.11.2026).
// Nicht angebunden bleiben Dienste, deren robots.txt den Abruf sperrt (Osnabrück, Wolfsburg).

const NO_LICENSE = 'ohne Lizenzangabe der Stadt';
const getText = async (fetch: Fetch, url: string, timeoutMs: number): Promise<string> => {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`plan service answered ${res.status}`);
  return res.text();
};
const older = (text: string): 'bplan' | 'older' => (/bau(flucht|linien)|fluchtlinien|stra(ß|ss)en.{0,12}plan/i.test(text) ? 'older' : 'bplan');

/**
 * Dresden: Der WFS nennt den Plan (Feld `schluessel`), die Detailseite des Themenstadtplans die Unterlagen. Die Adressen
 * tragen einen Schlüssel `k`, der sich nicht ableiten lässt – die Seite wird je Plan gelesen. Angeboten werden Planblätter und
 * Satzungstext; Begründung und Amtsblatt nicht. Zwei Ebenen: Bebauungspläne sowie Vorhaben- und Erschließungs- und
 * vorhabenbezogene Pläne (VE-/VB-Pläne, 125 in Kraft, alle mit Unterlagen). Pläne im Verfahren werden mit abgefragt; am
 * 23.11.2026 hatte keiner der 170 eine Unterlage auf der Seite – sie erscheinen, sobald die Stadt welche einstellt.
 * Nutzungsbedingungen des Themenstadtplans: gewerbliche Nutzung einzelner Inhalte nach Absprache mit dem Geoservice der
 * Stadt – der Nutzer hat am 22.11.2026 entschieden, trotzdem anzubinden.
 */
/* Dresden, Pläne im Verfahren (Dok. 75 §20): Der Themenstadtplan führt dazu keine Unterlagen. Zwei Wege:
 * 1. Laufende Beteiligungen stehen im Beteiligungsportal Sachsen. Die Verfahrensseite nennt die Gegenstände (Rechtsplan,
 *    textliche Festsetzungen, Begründung); die PDF-Adresse je Gegenstand kommt erst über den Formularabruf der Seite
 *    (derselbe Lesezugriff wie beim Klick in der Anwendung, mit der Sitzung der eben geladenen Seite).
 * 2. Abgeschlossene Beteiligungen liegen offen unter dresden.de/media/pdf/stadtplanung/offenlagen/, ohne Verzeichnis.
 *    Dafür sucht Claude im Web (setPlanDraftSearch); angenommen werden nur Dateien dieses Ordners mit der Plannummer im Namen.
 */
const SN_PORTAL = 'https://buergerbeteiligung.sachsen.de';
const DD_OFFENLAGEN = '/media/pdf/stadtplanung/offenlagen/';
const DRAFT_SKIP = /begr(ü|ue|u)nd|umweltbericht|gutachten|pr(ä|ae)si|amtsblatt|bekanntmachung|vorlage|erkl(ä|ae)rung|\bgop\b|gr(ü|ue)nordnung|artenschutz|schall|l(ä|ae)rm|verkehr|baugrund|protokoll|niederschrift|abw(ä|ae)gung/i;
const DRAFT_PLAN = /rechtsplan|planzeichnung|planteil|zeichnung|festsetz|textteil|vorhabenplan|vorhaben-?\s?und-?\s?erschl|[_-]plan[_.-]|blatt/i;
const DRAFT_KEEP_MS = 6 * 3600_000;
type Draft = { url: string; label: string; ref: string };
const ddDrafts = new Map<string, { at: number; docs: Draft[] }>();
let ddTopics: { at: number; list: Promise<{ title: string; href: string }[]> } | undefined;
let draftSearch: DraftSearch | null = null;
/** Websuche für Entwürfe ohne Verzeichnis einhängen (oder mit null abschalten) */
export const setPlanDraftSearch = (fn: DraftSearch | null): void => {
  draftSearch = fn;
};
/** Plannummer als Muster: „129.3“ auch als „129_3“, „85z“ auch als „85 z“ oder „85-z“ */
const noPattern = (key: string): string => key.replace(/[.]/g, '[ ._-]?').replace(/(\d)([a-z])/gi, '$1[ _-]?$2');

async function ddPortalDrafts(fetch: Fetch, key: string, timeoutMs: number): Promise<Draft[]> {
  if (!ddTopics || Date.now() - ddTopics.at > DRAFT_KEEP_MS) {
    const list = getText(fetch, `${SN_PORTAL}/portal/dresden/beteiligung/themen`, timeoutMs).then((html) => {
      const raw = /markerData\s*=\s*(\[[\s\S]*?\]);/.exec(html)?.[1];
      const rows = raw ? (JSON.parse(raw) as { kategorie?: unknown; href?: unknown }[]) : [];
      return rows.flatMap((r) => (typeof r.kategorie === 'string' && typeof r.href === 'string' && /^\/portal\/dresden\/beteiligung\/themen\/\d+$/.test(r.href) ? [{ title: unxml(r.kategorie), href: r.href }] : []));
    });
    list.catch(() => (ddTopics = undefined));
    ddTopics = { at: Date.now(), list };
  }
  const titled = new RegExp(`^(?:vorhabenbezogener\\s+)?bebauungsplan\\s+(?:nr\\.?\\s*)?${noPattern(key)}(?![\\w.])`, 'i');
  const topic = (await ddTopics.list).find((t) => titled.test(t.title));
  if (!topic) return [];
  const res = await fetch(SN_PORTAL + topic.href, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`plan service answered ${res.status}`);
  const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  const page = await res.text();
  const state = /name="jakarta\.faces\.ViewState"[^>]*value="([^"]*)"/.exec(page)?.[1];
  if (!state) return [];
  const items = [...page.matchAll(/<a id="(gegenstaende:repeat:\d+:gegenstand)"[^>]*>([\s\S]*?)<\/a>/g)].map((m) => ({ id: m[1]!, label: unxml(m[2]!.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ') })).filter((i) => i.label && !DRAFT_SKIP.test(i.label));
  const out: Draft[] = [];
  for (const item of items.slice(0, 4)) {
    const body = new URLSearchParams({ 'jakarta.faces.partial.ajax': 'true', 'jakarta.faces.source': item.id, 'jakarta.faces.partial.execute': '@all', 'jakarta.faces.partial.render': 'gegenstandUndInfoUpdate contentPanelGroup', [item.id]: item.id, tabForm: 'tabForm', 'jakarta.faces.ViewState': unxml(state) });
    const part = await fetch(SN_PORTAL + topic.href, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded; charset=UTF-8', 'faces-request': 'partial/ajax', 'x-requested-with': 'XMLHttpRequest', cookie }, body: body.toString(), signal: AbortSignal.timeout(timeoutMs) });
    if (!part.ok) continue;
    const files = new Set([...(await part.text()).matchAll(/\/portal\/download\/resources\/beteiligung\/\d+\/gegenstand\/(\d+)\/datei\/[^"'<>\s]+?\.pdf/gi)].map((m) => `${m[1]} ${unxml(m[0])}`));
    [...files].slice(0, 3).forEach((f, i) => out.push({ url: SN_PORTAL + f.slice(f.indexOf(' ') + 1), label: `${item.label}${files.size > 1 ? ` (${i + 1})` : ''}`, ref: `e${f.slice(0, f.indexOf(' '))}${i ? `-${i}` : ''}` }));
  }
  return out;
}

/** Namensteile, unter denen Dresden neben der Begründung die Planzeichnung und die Festsetzungen ablegt (beobachtet, nicht amtlich) */
const DD_SIBLINGS = ['Planzeichnung', 'Planzeichnung-neu', 'Rechtsplan', 'Rechtsplan-neu', 'Rechtsplan_Blatt-1', 'Rechtsplan_Blatt-2', 'Textliche-Festsetzungen', 'Textliche_Festsetzungen'];
/** Gibt es die Datei als PDF? (nur die ersten Bytes) */
const isPdfAt = async (fetch: Fetch, url: string, timeoutMs: number): Promise<boolean> => {
  try {
    const res = await fetch(url, { headers: { range: 'bytes=0-7' }, signal: AbortSignal.timeout(timeoutMs) });
    return res.ok && Buffer.from(await res.arrayBuffer()).subarray(0, 5).toString('latin1') === '%PDF-';
  } catch {
    return false;
  }
};

async function ddSearchDrafts(fetch: Fetch, key: string, name: string, kind: string, timeoutMs: number): Promise<Draft[]> {
  if (!draftSearch) return [];
  const hits = await draftSearch({ number: key, name, kind, domains: ['dresden.de'], folder: `dresden.de${DD_OFFENLAGEN}` }, AbortSignal.timeout(timeoutMs));
  const numbered = new RegExp(`(^|[^0-9])${noPattern(key)}([^0-9]|$)`, 'i');
  const plans: Draft[] = [];
  const reasons: Draft[] = [];
  const seen = new Set<string>();
  for (const h of hits) {
    let u: URL;
    try {
      u = new URL(h.url);
    } catch {
      continue;
    }
    const file = decodeURIComponent(u.pathname.slice(u.pathname.lastIndexOf('/') + 1));
    if (!/^(www\.)?dresden\.de$/.test(u.hostname) || !u.pathname.startsWith(DD_OFFENLAGEN) || !/\.pdf$/i.test(file) || !numbered.test(file) || seen.has(file)) continue;
    seen.add(file);
    const draft = { url: `https://www.dresden.de${u.pathname}`, label: file.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim().slice(0, 60) };
    // Stellungnahmen und Gutachten tragen ebenfalls die Plannummer: nur Dateien, die sich als Plan oder Festsetzungen ausweisen
    if (DRAFT_PLAN.test(file) && !DRAFT_SKIP.test(file)) plans.push({ ...draft, ref: `w${plans.length}` });
    else if (/begr(ü|ue|u)nd/i.test(file) && !/anlage|gutachten/i.test(file)) reasons.push({ ...draft, label: `Begründung (${draft.label})`.slice(0, 70), ref: 'wb' });
  }
  // Große Planzeichnungen findet die Suche nicht immer; dann hilft die Begründung des Entwurfs beim Lesen der geplanten Werte
  if (plans.length) return plans.slice(0, 4);
  const reason = reasons.sort((x, y) => Number(/entwurf/i.test(y.label)) - Number(/entwurf/i.test(x.label)))[0];
  if (!reason) return [];
  // Die Planzeichnung liegt meist neben der Begründung, mit demselben Namensanfang: bekannte Endungen durchprobieren
  const stem = /^(.*?)Begr(?:ue|%C3%BC|u)ndung[^/]*\.pdf$/i.exec(reason.url)?.[1];
  if (stem) {
    const found = (await Promise.all(DD_SIBLINGS.map(async (n) => ((await isPdfAt(fetch, `${stem}${n}.pdf`, Math.min(timeoutMs, 10_000))) ? n : null)))).filter((n): n is string => !!n);
    found.slice(0, 3).forEach((n, i) => plans.push({ url: `${stem}${n}.pdf`, label: n.replace(/[_-]+/g, ' '), ref: `w${i}` }));
  }
  return [...plans, reason];
}

/** Entwürfe eines Plans im Verfahren: erst das Beteiligungsportal, sonst die Websuche; das Ergebnis wird sechs Stunden gehalten */
async function ddDraftDocs(fetch: Fetch, key: string, name: string, kind: string, timeoutMs: number): Promise<Draft[]> {
  const hit = ddDrafts.get(key);
  if (hit && Date.now() - hit.at < DRAFT_KEEP_MS) return hit.docs;
  let docs: Draft[] = [];
  let failed = false;
  try {
    docs = await ddPortalDrafts(fetch, key, timeoutMs);
  } catch {
    failed = true;
  }
  if (!docs.length) {
    try {
      // die Suche braucht länger als ein Dienstabruf
      docs = await ddSearchDrafts(fetch, key, name, kind, Math.max(timeoutMs, 45_000));
    } catch (err) {
      failed = true;
      console.warn(`[bplan-search] Plan ${key}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  // ein Ausfall wird nicht gemerkt, ein leeres Ergebnis schon (sonst sucht jeder Aufruf erneut)
  if (docs.length || !failed) ddDrafts.set(key, { at: Date.now(), docs });
  return docs;
}

const DD_DETAIL = 'https://stadtplan.dresden.de/project/cm3/Detail/PLANEN_BAUEN/detail_planen.aspx';
const DD_WFS = 'https://kommisdd.dresden.de/net3/public/ogc.ashx?NodeId=486&Service=WFS&Request=GetFeature&Version=2.0.0';
/** WFS-Ebene und zugehörige Ebene des Themenstadtplans */
const DD_LAYERS = [
  { type: 'L354', layer: 'L1535' },
  { type: 'L575', layer: 'L1544' },
] as const;
const dresden: PlanProvider = {
  id: 'dd',
  bounds: [13.57, 50.97, 13.97, 51.18],
  hosts: ['stadtplan.dresden.de', 'buergerbeteiligung.sachsen.de', 'www.dresden.de'],
  accepts: (u) => u.pathname === '/getimage/image.ashx' && /^\d{1,12}$/.test(u.searchParams.get('id') ?? '') && /^[0-9A-F]{16,64}$/.test(u.searchParams.get('k') ?? ''),
  async documentsAt(at, fetch, timeoutMs) {
    const [x, y] = toUtm33(at[0], at[1]);
    const box = `${(x - 1.5).toFixed(1)},${(y - 1.5).toFixed(1)},${(x + 1.5).toFixed(1)},${(y + 1.5).toFixed(1)},urn:ogc:def:crs:EPSG::25833`;
    const answers = await Promise.allSettled(DD_LAYERS.map((l) => getText(fetch, `${DD_WFS}&TypeNames=cls:${l.type}&Count=20&BBOX=${box}`, timeoutMs)));
    if (answers.every((a) => a.status === 'rejected')) throw (answers[0] as PromiseRejectedResult).reason;
    const plans: { key: string; layer: string; plan: string; date?: string; inForce: boolean; title: string; kind: string }[] = [];
    answers.forEach((a, i) => {
      if (a.status !== 'fulfilled') return;
      const l = DD_LAYERS[i]!;
      for (const m of a.value.matchAll(new RegExp(`<cls:${l.type}\\b[\\s\\S]*?</cls:${l.type}>`, 'g'))) {
        const field = (k: string) => unxml(new RegExp(`<cls:${k}>([^<]*)</cls:${k}>`).exec(m[0])?.[1] ?? '');
        const key = field('schluessel');
        if (!/^[\w.-]{1,20}$/.test(key)) continue;
        const stand = field('plan_stand');
        const inForce = /^in kraft/i.test(stand);
        const art = field('verf_art');
        const tag = `${art && !/^bebauungsplan$/i.test(art) ? `${art} ` : ''}${key}${inForce ? '' : `, im Verfahren: ${stand.slice(0, 60)}`}`;
        plans.push({ key, layer: l.layer, plan: `${[field('name1'), field('name2')].filter(Boolean).join(' – ')} (${tag})`, date: inForce ? day(field('ab_dat')) : undefined, inForce, title: [field('name1'), field('name2')].filter(Boolean).join(' – '), kind: /^v[be]-plan$/i.test(art) ? 'vorhabenbezogenen Bebauungsplan' : 'Bebauungsplan' });
      }
    });
    const out: PlanDocument[] = [];
    // höchstens vier Pläne am Ort nachschlagen, nacheinander; Pläne in Kraft zuerst
    for (const p of plans.filter((q) => q.inForce).concat(plans.filter((q) => !q.inForce)).slice(0, 4)) {
      let page: string;
      try {
        page = await getText(fetch, `${DD_DETAIL}?id=${encodeURIComponent(p.key)}&CARDOMAP_TH_ID=6.1951&CARDOMAP_TH_ALIAS=SPA_BPLAN&CARDOMAP_L_ID=${p.layer}`, timeoutMs);
      } catch {
        continue;
      }
      const base = { plan: p.plan, date: p.date, kind: 'bplan' as const, source: 'Themenstadtplan Dresden', attribution: 'Landeshauptstadt Dresden', license: 'Nutzungsbedingungen des Themenstadtplans' };
      const label = p.plan.slice(0, 95);
      const taken = new Set<string>();
      for (const a of page.matchAll(/<a\s+href=['"](https:\/\/stadtplan\.dresden\.de\/getimage\/image\.ashx\?id=(\d+)&(?:amp;)?k=[0-9A-F]+)['"][^>]*>\s*([^<]+?)\s*</g)) {
        const file = unxml(a[3]!);
        if (taken.size >= 12 || !/\.pdf$/i.test(file) || /begr|amtsbl|erkl/i.test(file)) continue;
        const url = unxml(a[1]!);
        const sheet = /_Bl\s*0*(\d+)\s*([^.]*)\.pdf$/i.exec(file);
        let id: string;
        let name: string;
        let part: 'drawing' | 'text' = 'drawing';
        if (sheet) {
          const extra = sheet[2]!.replace(/[_()]+/g, ' ').trim();
          if (/text/i.test(extra)) part = 'text';
          id = `dd:${p.key}:${sheet[1]}`;
          name = `${label} – Blatt ${sheet[1]}${/[a-zäöü]{3}/i.test(extra) ? ` ${extra.slice(0, 30)}` : ''}`;
        } else if (/_(satzung|textl)/i.test(file)) {
          part = 'text';
          id = `dd:${p.key}:text`;
          name = `${label} – Satzungstext`;
        } else if (/^[\w.]+_\d+\.pdf$/i.test(file)) {
          id = `dd:${p.key}:plan`;
          name = `${label} – Plan`;
        } else continue;
        // zwei Dateien zum selben Blatt (z. B. Bl1 und Bl1_Schnitte) bleiben unterscheidbar
        if (taken.has(id)) id = `${id}-${a[2]}`;
        taken.add(id);
        out.push({ ...base, id, name, part, url });
      }
      // Plan im Verfahren ohne Unterlage im Themenstadtplan: Entwurf aus dem Beteiligungsportal oder aus der Websuche
      if (!p.inForce && !taken.size) {
        const drafts = await ddDraftDocs(fetch, p.key, p.title, p.kind, timeoutMs);
        for (const d of drafts) out.push({ ...base, id: `dd:${p.key}:${d.ref}`, name: `${p.title.slice(0, 70)} (${p.key}) – Entwurf: ${d.label}`.slice(0, 150), part: /textlich|textteil|begr(ü|ue|u)nd/i.test(d.label) && !/zeichn/i.test(d.label) ? 'text' : 'drawing', source: d.ref.startsWith('w') ? 'dresden.de, Offenlagen (über Websuche gefunden)' : 'Beteiligungsportal Sachsen', license: 'Entwurf aus der öffentlichen Auslegung, ohne Lizenzangabe', url: d.url });
      }
    }
    return out;
  },
};

/** Karlsruhe: Archivplan (Planzeichnung) und schriftlicher Teil; der Dienst nennt nur Dateinamen */
const KA_FILES = 'https://geoportal.karlsruhe.de/pdf/bplan/';
const karlsruhe: PlanProvider = {
  id: 'ka',
  bounds: [8.27, 48.94, 8.55, 49.1],
  hosts: ['geoportal.karlsruhe.de'],
  async documentsAt(at, fetch, timeoutMs) {
    const rows = await arcgisAt(fetch, 'https://geoportal.karlsruhe.de/ags04/rest/services/Hosted/Bebauungsplan/FeatureServer/0', at, timeoutMs);
    const out: PlanDocument[] = [];
    for (const p of rows) {
      const no = str(p, 'plan_nr');
      const file = (k: string) => (/^[\w.-]+\.pdf$/i.test(str(p, k)) ? KA_FILES + str(p, k) : '');
      if (!no || (str(p, 'bplan_stat') && !/g(ü|ue)ltig/i.test(str(p, 'bplan_stat')))) continue;
      const plan = `Nr. ${no} ${str(p, 'name')}`.trim();
      const base = { plan, date: dayOfMs(p.rechtskraft), kind: older(str(p, 'bemerkung')), source: 'Bebauungspläne Karlsruhe', attribution: 'Stadt Karlsruhe', license: NO_LICENSE };
      out.push({ ...base, id: `ka:${no}:plan`, name: `${plan.slice(0, 95)} – Planteil`, part: 'drawing', url: file('pdf_archiv') });
      if (file('pdf_schrift')) out.push({ ...base, id: `ka:${no}:text`, name: `${plan.slice(0, 95)} – Text`, part: 'text', url: file('pdf_schrift') });
    }
    return out;
  },
};

/** Nürnberg: Plan-Scan und Textteil der Pläne in Kraft (der Textteil ist bei Plänen ohne Text ein Platzhalterblatt) */
const nuernberg: PlanProvider = {
  id: 'n',
  bounds: [10.98, 49.33, 11.29, 49.55],
  hosts: ['geoportal.nuernberg.de'],
  async documentsAt(at, fetch, timeoutMs) {
    const rows = await arcgisAt(fetch, 'https://geoportal.nuernberg.de/server/rest/services/Fachdaten/BISS_MP_F_V/MapServer/1', at, timeoutMs);
    const out: PlanDocument[] = [];
    for (const p of rows) {
      const no = str(p, 'NR');
      if (!no) continue;
      const plan = `Nr. ${no} ${str(p, 'GEBIET')}`.trim();
      const base = { plan, date: dayOfMs(p.IN_KRAFT), kind: older(str(p, 'BEZ_ART')), source: 'Bebauungspläne Nürnberg', attribution: '© Stadt Nürnberg', license: NO_LICENSE };
      out.push({ ...base, id: `n:${no}:plan`, name: `${plan.slice(0, 95)} – Planteil`, part: 'drawing', url: str(p, 'SCANURL') });
      if (str(p, 'TEXTURL')) out.push({ ...base, id: `n:${no}:text`, name: `${plan.slice(0, 95)} – Text`, part: 'text', url: str(p, 'TEXTURL') });
    }
    return out;
  },
};

/** Göttingen: Planurkunde der rechtskräftigen Bebauungspläne (sonstige Satzungen fallen weg) */
const goettingen: PlanProvider = {
  id: 'goe',
  bounds: [9.8, 51.47, 10.06, 51.6],
  hosts: ['geoportal.goettingen.de'],
  async documentsAt(at, fetch, timeoutMs) {
    const rows = await arcgisAt(fetch, 'https://geoportal.goettingen.de/arcgis/rest/services/Inspire/Inspire_Internet/MapServer/0', at, timeoutMs);
    const out: PlanDocument[] = [];
    for (const p of rows) {
      const no = str(p, 'PLANFASSID');
      if (!no || str(p, 'ART') !== 'B-Plan' || !/rechtskr/i.test(str(p, 'STAND'))) continue;
      const plan = (str(p, 'officialTitle') || str(p, 'Bezeichnung')).replace(/"/g, '');
      const base = { plan, date: dotted(str(p, 'INKRAFT')), kind: 'bplan' as const, source: 'Bebauungspläne Göttingen', attribution: 'Stadt Göttingen', license: NO_LICENSE };
      out.push({ ...base, id: `goe:${no}:plan`, name: `${plan.slice(0, 95)} – Planteil`, part: 'drawing', url: str(p, 'planDocument') });
      if (str(p, 'Festsetzungen')) out.push({ ...base, id: `goe:${no}:text`, name: `${plan.slice(0, 95)} – Text`, part: 'text', url: str(p, 'Festsetzungen') });
    }
    return out;
  },
};

/** Salzgitter: Plan-PDF je Bebauungsplan */
const salzgitter: PlanProvider = {
  id: 'sz',
  bounds: [10.2, 52.0, 10.5, 52.22],
  hosts: ['bplan.salzgitter.de'],
  async documentsAt(at, fetch, timeoutMs) {
    const rows = await arcgisAt(fetch, 'https://services7.arcgis.com/trmg2NhJbLzZxYMC/arcgis/rest/services/BPlan_Bereiche/FeatureServer/0', at, timeoutMs);
    return rows
      .filter((p) => str(p, 'Kurzbezeichnung'))
      .map((p) => {
        const plan = `${str(p, 'Kurzbezeichnung')} ${str(p, 'Bezeichnung_des_Bebauungsplanes')}`.trim();
        return { id: `sz:${str(p, 'OBJECTID')}`, name: plan.slice(0, 110), plan, part: 'drawing' as const, date: dayOfMs(p.Rechtskraft), kind: 'bplan' as const, source: 'Bebauungspläne Salzgitter', attribution: 'Stadt Salzgitter', license: NO_LICENSE, url: str(p, 'Pfad_Plan') };
      });
  },
};

/** Oldenburg: die Planzeichnung hängt als Anhang am Objekt des Dienstes (zweiter Abruf je Plan) */
const OL_LAYER = 'https://gis4ol.oldenburg.de/portal/sharing/servers/b0a09ae4c16f48e09d380fb5208427b3/rest/services/FD400/FD400_Bebauungsplanauskunft/MapServer/12';
const oldenburg: PlanProvider = {
  id: 'ol',
  bounds: [8.1, 53.07, 8.33, 53.21],
  hosts: ['gis4ol.oldenburg.de'],
  accepts: (u) => /\/FD400_Bebauungsplanauskunft\/MapServer\/12\/\d+\/attachments\/\d+$/.test(u.pathname) && !u.search,
  async documentsAt(at, fetch, timeoutMs) {
    const rows = await arcgisAt(fetch, OL_LAYER, at, timeoutMs);
    const out: PlanDocument[] = [];
    for (const p of rows.slice(0, 4)) {
      const oid = str(p, 'OBJECTID');
      if (!/^\d+$/.test(oid) || !str(p, 'Planverfahren')) continue;
      let files: { id?: number; name?: string; contentType?: string }[];
      try {
        files = ((await (await fetch(`${OL_LAYER}/${oid}/attachments?f=json`, { signal: AbortSignal.timeout(timeoutMs) })).json()) as { attachmentInfos?: typeof files }).attachmentInfos ?? [];
      } catch {
        continue;
      }
      const plan = `${str(p, 'Planverfahren')} ${str(p, 'Name')}`.trim();
      for (const f of files) {
        if (typeof f.id !== 'number' || f.contentType !== 'application/pdf' || !/planzeichnung/i.test(f.name ?? '')) continue;
        out.push({ id: `ol:${oid}:${f.id}`, name: plan.slice(0, 110), plan, part: 'drawing', date: dayOfMs(p.rechtsverbindlich), kind: 'bplan', source: 'Bebauungspläne Oldenburg', attribution: 'Stadt Oldenburg', license: NO_LICENSE, url: `${OL_LAYER}/${oid}/attachments/${f.id}` });
      }
    }
    return out;
  },
};

/** Darmstadt: ein PDF je rechtskräftigem Plan (Länge vor Breite im Filter) */
const darmstadt: PlanProvider = {
  id: 'da',
  bounds: [8.55, 49.79, 8.75, 49.96],
  hosts: ['stadtatlas.darmstadt.de'],
  async documentsAt(at, fetch, timeoutMs) {
    const url = `https://geowebdienste.darmstadt.de/geoserver/DA-Planen/ows?service=WFS&version=2.0.0&request=GetFeature&typeNames=DA-Planen:v_bebauungsplaene_25832_poly&outputFormat=application/json&propertyName=bpl_name,bekanntgemacht,rechtskraeftig,pdf&cql_filter=${encodeURIComponent(`INTERSECTS(geom,SRID=4326;POINT(${at[0]} ${at[1]}))`)}`;
    const out: PlanDocument[] = [];
    for (const f of (await getJson(fetch, url, timeoutMs)).features ?? []) {
      const p = f.properties ?? {};
      const no = str(p, 'bpl_name');
      if (!no || /nein/i.test(str(p, 'rechtskraeftig'))) continue;
      out.push({ id: `da:${no}`, name: `Bebauungsplan ${no}`, plan: `Bebauungsplan ${no}`, part: 'drawing', date: day(str(p, 'bekanntgemacht')), kind: 'bplan', source: 'Bebauungspläne Darmstadt', attribution: 'Wissenschaftsstadt Darmstadt', license: NO_LICENSE, url: str(p, 'pdf') });
    }
    return out;
  },
};

/** Bremerhaven: Kartenabfrage (der WFS ist leer); ohne Rechteck liefert der Dienst beliebige Pläne, deshalb wird die Lage nachgeprüft */
const bremerhaven: PlanProvider = {
  id: 'bhv',
  bounds: [8.48, 53.46, 8.67, 53.61],
  hosts: ['geoportal.bremerhaven.de'],
  async documentsAt(at, fetch, timeoutMs) {
    const e = 0.0001;
    const xml = await getText(fetch, `https://geoportal.bremerhaven.de/frei/ows/pg/projects/basisinformationen?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetFeatureInfo&LAYERS=Bebauungsplan&QUERY_LAYERS=Bebauungsplan&CRS=EPSG:4326&BBOX=${at[1] - e},${at[0] - e * 1.7},${at[1] + e},${at[0] + e * 1.7}&WIDTH=101&HEIGHT=101&I=50&J=50&INFO_FORMAT=text/xml&FEATURE_COUNT=10&STYLES=`, timeoutMs);
    const out: PlanDocument[] = [];
    for (const m of xml.matchAll(/<Feature\b[\s\S]*?<\/Feature>/g)) {
      const field = (k: string) => {
        const v = unxml(new RegExp(`<Attribute name="${k}" value="([^"]*)"`).exec(m[0])?.[1] ?? '');
        return v === 'NULL' ? '' : v;
      };
      const box = /<BoundingBox[^>]*maxx="([\d.]+)"[^>]*minx="([\d.]+)"[^>]*maxy="([\d.]+)"[^>]*miny="([\d.]+)"/.exec(m[0]);
      const no = field('Plannummer');
      if (!no || !box || at[0] > Number(box[1]) || at[0] < Number(box[2]) || at[1] > Number(box[3]) || at[1] < Number(box[4])) continue;
      const when = /^(\d{1,2})\/(\d{1,2})\/(\d{2})\b/.exec(field('Inkraftsetzung'));
      const plan = `Nr. ${no} ${field('Titel')}`.trim();
      out.push({ id: `bhv:${no}`, name: plan.slice(0, 110), plan, part: 'drawing', date: when ? `${when[2]!.padStart(2, '0')}.${when[1]!.padStart(2, '0')}.${Number(when[3]) > 40 ? 19 : 20}${when[3]}` : undefined, kind: 'bplan', source: 'Bebauungspläne Bremerhaven', attribution: 'Stadt Bremerhaven', license: NO_LICENSE, url: field('Link zum Plan') });
    }
    return out;
  },
};

/** Falkensee: Übersichtsdienst der Stadt (nur UTM 33), Plandokument je Bebauungsplan in Kraft */
const falkensee: PlanProvider = {
  id: 'fks',
  bounds: [12.99, 52.52, 13.17, 52.62],
  hosts: ['www.geoportal-falkensee.de'],
  async documentsAt(at, fetch, timeoutMs) {
    const [x, y] = toUtm33(at[0], at[1]);
    const xml = await getText(fetch, `https://www.geoportal-falkensee.de/isk/falk_xp_uebersicht?SERVICE=WFS&VERSION=1.1.0&REQUEST=GetFeature&TYPENAME=ms:xp_uebersicht&BBOX=${(x - 1).toFixed(1)},${(y - 1).toFixed(1)},${(x + 1).toFixed(1)},${(y + 1).toFixed(1)},EPSG:25833`, timeoutMs);
    const out: PlanDocument[] = [];
    for (const m of xml.matchAll(/<ms:xp_uebersicht\b[\s\S]*?<\/ms:xp_uebersicht>/g)) {
      const field = (k: string) => unxml(new RegExp(`<ms:${k}>([^<]*)</ms:${k}>`).exec(m[0])?.[1] ?? '');
      const no = field('Nummer');
      if (!no || !/BPlan/i.test(field('Planart')) || !/inkraft/i.test(field('Rechtsstand'))) continue;
      const plan = field('Name') || `Bebauungsplan ${no}`;
      out.push({ id: `fks:${no}`, name: plan.slice(0, 110), plan, part: 'drawing', date: dotted(field('Inkrafttreten')), kind: 'bplan', source: 'Bebauungspläne Falkensee', attribution: 'Stadt Falkensee', license: 'entgeltfrei, ohne Lizenzangabe', url: field('Plandokument') });
    }
    return out;
  },
};

/* ---------------- Städte und Länder mit ausdrücklichem Vorbehalt (Dok. 75 §19, Entscheidung des Nutzers vom 23.11.2026) ---------------- */
// Die Nutzungsbedingungen dieser Portale schließen gewerbliche Nutzung oder das Kopieren aus oder binden sie an eine Absprache.
// Der Bebauungsplan selbst ist als Satzung ein amtliches Werk (§ 5 Abs. 1 UrhG) und öffentlich bekannt zu machen (§ 10a BauGB);
// geholt wird nur das einzelne Plan-PDF auf Klick des Nutzers, keine Karten und kein Bestand. Der Nutzer hat entschieden,
// anzubinden und die Stellen zu unterrichten; widerspricht eine, wird ihr Anbieter entfernt. Die Lizenzzeile nennt den Vorbehalt.

const RESERVED = 'Vorbehalt der Stadt für gewerbliche Nutzung – Plan als amtliches Werk (§ 5 UrhG)';
const THEMATIC = /vergn(ü|ue)gung|stellplatz|werbeanlagen|erhaltungssatzung|gestaltungssatzung/i;

/** Stuttgart: an einem Punkt liegen oft viele Pläne übereinander (auch stadtweite Satzungen); jüngste zuerst, höchstens zehn */
const stuttgart: PlanProvider = {
  id: 's',
  bounds: [9.03, 48.69, 9.32, 48.87],
  hosts: ['geodienste.komm.one'],
  async documentsAt(at, fetch, timeoutMs) {
    // im Filter Länge vor Breite
    const body = await getJson(fetch, `https://geoserver.stuttgart.de/geoserver/ows?service=WFS&version=2.0.0&request=GetFeature&typeNames=GEOLINE_FLEX:A61_BPLAN_EPSG25832&count=40&outputFormat=application/json&propertyName=BPLAN_ID,NAME,JAHR,AUSFERTIGUNG_URL,TEXT_URL&cql_filter=${encodeURIComponent(`INTERSECTS(geom,SRID=4326;POINT(${at[0]} ${at[1]}))`)}`, timeoutMs);
    const rows = (body.features ?? []).map((f) => f.properties ?? {}).filter((p) => /^[\w.-]{1,40}$/.test(str(p, 'BPLAN_ID')));
    rows.sort((a, b) => Number(str(b, 'JAHR')) - Number(str(a, 'JAHR')));
    const out: PlanDocument[] = [];
    for (const p of rows.slice(0, 10)) {
      const no = str(p, 'BPLAN_ID');
      const plan = `${no.replace('_', '/')} ${str(p, 'NAME')}`.trim();
      // stadtweite Satzungen (Vergnügungsstätten, Stellplätze) setzen kein Maß der Nutzung fest: nach hinten
      const base = { plan, kind: THEMATIC.test(plan) ? ('older' as const) : ('bplan' as const), source: 'Bebauungspläne Stuttgart', attribution: 'Landeshauptstadt Stuttgart, Stadtmessungsamt', license: RESERVED };
      if (str(p, 'AUSFERTIGUNG_URL')) out.push({ ...base, id: `s:${no}:plan`, name: `${plan.slice(0, 95)} – Planteil`, part: 'drawing', url: str(p, 'AUSFERTIGUNG_URL') });
      if (str(p, 'TEXT_URL')) out.push({ ...base, id: `s:${no}:text`, name: `${plan.slice(0, 95)} – Text`, part: 'text', url: str(p, 'TEXT_URL') });
    }
    return out;
  },
};

/** Leipzig: rechtskräftige Pläne; der Dienst nennt nur den Dateinamen (das Muster BP_<Nr>.pdf stimmt nicht durchgehend) */
const L_FILES = 'https://geodaten.leipzig.de/public/projekte/bebauungsplaene/pdf/';
const leipzig: PlanProvider = {
  id: 'l',
  bounds: [12.23, 51.23, 12.55, 51.45],
  hosts: ['geodaten.leipzig.de'],
  async documentsAt(at, fetch, timeoutMs) {
    const rows = await arcgisAt(fetch, 'https://geo.leipzig.de/ags2/rest/services/Anwendungsfaelle/bebauungsplaene_extern/MapServer/1', at, timeoutMs);
    return rows
      .filter((p) => str(p, 'bplan_nr') && /^[\w.() -]+\.pdf$/i.test(str(p, 'link_pdf')))
      .map((p) => {
        const plan = `${str(p, 'bplan_nr')} ${str(p, 'bez_bplan')}${str(p, 'zusatz') ? ` (${str(p, 'zusatz')})` : ''}`.trim();
        return { id: `l:${str(p, 'bplan_nr')}:${str(p, 'objectid')}`, name: plan.slice(0, 110), plan, part: 'drawing' as const, date: dayOfMs(p.dat_erf), kind: 'bplan' as const, source: 'Bebauungspläne Leipzig', attribution: 'Stadt Leipzig, Stadtplanungsamt', license: RESERVED, url: L_FILES + encodeURIComponent(str(p, 'link_pdf')) };
      });
  },
};

/** Braunschweig: gültige Pläne; der Dienst nennt den Pfad im Ordner der Bebauungsplanauskunft (nicht amtlich beschrieben) */
const BS_FILES = 'https://geoportal.braunschweig.de/GIS_Docs/BPlankataster/';
const braunschweig: PlanProvider = {
  id: 'bs',
  bounds: [10.41, 52.18, 10.66, 52.37],
  hosts: ['geoportal.braunschweig.de'],
  async documentsAt(at, fetch, timeoutMs) {
    const rows = await arcgisAt(fetch, 'https://geoportal.braunschweig.de/arcgis/rest/services/BPlanKat_Net_WMS/MapServer/0', at, timeoutMs);
    const file = (v: string): string | undefined => (/^[\w-]+(\/[\w.-]+)*\.pdf$/i.test(v) && !v.includes('..') ? BS_FILES + v : undefined);
    const out: PlanDocument[] = [];
    for (const p of rows) {
      const no = str(p, 'BPLAN_NAME');
      if (!/^[\w .-]{1,40}$/.test(no)) continue;
      const base = { plan: `Bebauungsplan ${no}`, kind: 'bplan' as const, source: 'Bebauungspläne Braunschweig', attribution: 'Stadt Braunschweig', license: RESERVED };
      const plan = file(str(p, 'DOKUMENT9'));
      const project = file(str(p, 'DOKUMENT10'));
      if (plan) out.push({ ...base, id: `bs:${no}:plan`, name: `Bebauungsplan ${no} – Rechtsplan`, part: 'drawing', url: plan });
      if (project) out.push({ ...base, id: `bs:${no}:ve`, name: `Bebauungsplan ${no} – Vorhaben- und Erschließungsplan`, part: 'drawing', url: project });
    }
    return out;
  },
};

/** Regensburg: Kartenabfrage als HTML; Dateiliste und Ordner stehen im Skript der Antwort */
const R_FILES = 'https://mapservice.regensburg.de/daten/bebauungsplaene/';
const regensburg: PlanProvider = {
  id: 'r',
  bounds: [12.0, 48.96, 12.2, 49.08],
  hosts: ['mapservice.regensburg.de'],
  async documentsAt(at, fetch, timeoutMs) {
    const e = 0.0002;
    const html = await getText(fetch, `https://mapservice.regensburg.de/cgi-bin/mapserv?map=/data/ows/maps/bebauungsplaene.map&service=WMS&version=1.1.1&request=GetFeatureInfo&layers=bebauungsplaene_inkraftgetreten&query_layers=bebauungsplaene_inkraftgetreten&styles=&srs=EPSG:4326&bbox=${at[0] - e},${at[1] - e},${at[0] + e},${at[1] + e}&width=101&height=101&x=50&y=50&info_format=text/html&feature_count=10&format=image/png`, timeoutMs);
    const out: PlanDocument[] = [];
    for (const block of html.split(/<h1>\s*Bebauungsplan\s*<\/h1>/i).slice(1)) {
      const files = /let\s+plaene\s*=\s*"([^"]*)"/.exec(block)?.[1] ?? '';
      const folder = /let\s+filePath\s*=\s*"([^"]*)"\s*\+\s*"([^"]*)"/.exec(block);
      const cell = (k: string) => unxml((new RegExp(`<th>${k}:?</th>\\s*<td[^>]*>\\s*([^<]*?)\\s*</td>`).exec(block)?.[1] ?? '').replace(/&auml;/g, 'ä').replace(/&ouml;/g, 'ö').replace(/&uuml;/g, 'ü').replace(/&szlig;/g, 'ß'));
      const no = cell('Nummer');
      if (!no || !folder || folder[1] !== R_FILES || !/^[\w .()/-]+\/$/.test(folder[2]!) || folder[2]!.includes('..')) continue;
      const plan = `Nr. ${no} ${cell('Planname')}`.trim();
      const base = { plan, date: dotted(cell('Inkraftgetreten am')), kind: 'bplan' as const, source: 'Bebauungspläne Regensburg', attribution: 'Stadt Regensburg', license: RESERVED };
      const at2 = (f: string) => R_FILES + folder[2]!.split('/').map(encodeURIComponent).join('/') + encodeURIComponent(f);
      const pdfs = files.split(';').map((f) => f.trim()).filter((f) => /\.pdf$/i.test(f) && !f.includes('/') && !LINK_SKIP.test(f));
      const drawing = pdfs.filter((f) => /plan/i.test(f.replace(/^\S+\s*-\s*/, ''))).slice(0, 3);
      const text = pdfs.find((f) => /satzung|text/i.test(f));
      drawing.forEach((f, i) => out.push({ ...base, id: `r:${no}:plan${i || ''}`, name: `${plan.slice(0, 95)} – Planteil${drawing.length > 1 ? ` (${i + 1})` : ''}`, part: 'drawing', url: at2(f) }));
      if (text) out.push({ ...base, id: `r:${no}:text`, name: `${plan.slice(0, 95)} – Satzung`, part: 'text', url: at2(text) });
    }
    return out;
  },
};

/**
 * Bremen (Stadt): XPlanungsplattform wie Schleswig-Holstein, drei Dienste je XPlan-Fassung. Planzeichnung = Typ 1030; fehlt sie,
 * gilt das feste Muster des Bauleitplan-Portals (bp_<fünfstellige Nummer>.pdf). Impressum des Bauressorts: CC BY-NC-ND.
 */
const HB_BASE = 'https://hb.xplanboxcloud.dataport.de/xplan-wfs/services/';
const bremen: PlanProvider = {
  id: 'hb',
  bounds: [8.48, 53.01, 8.99, 53.23],
  hosts: ['hb.xplanboxcloud.dataport.de', 'www.bauleitplan.bremen.de', 'bauleitplan.bremen.de'],
  async documentsAt(at, fetch, timeoutMs) {
    const e = 0.00002;
    const answers = await Promise.allSettled(['wfs52', 'wfs50', 'wfs60'].map((v) => getText(fetch, `${HB_BASE}${v}?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=BP_Plan&COUNT=20&BBOX=${at[1] - e},${at[0] - e},${at[1] + e},${at[0] + e},urn:ogc:def:crs:EPSG::4326`, timeoutMs)));
    if (answers.every((a) => a.status === 'rejected')) throw (answers[0] as PromiseRejectedResult).reason;
    const out: PlanDocument[] = [];
    for (const a of answers) {
      if (a.status !== 'fulfilled') continue;
      for (const m of a.value.matchAll(/<(?:\w+:)?BP_Plan\b[^>]*gml:id="([^"]+)"[\s\S]*?<\/(?:\w+:)?BP_Plan>/g)) {
        const field = (k: string, from = m[0]) => unxml(new RegExp(`<(?:\\w+:)?${k}>([^<]*)</(?:\\w+:)?${k}>`).exec(from)?.[1] ?? '');
        const name = field('name').replace(/\s+/g, ' ');
        const stand = field('rechtsstand');
        if (!name || (stand && stand !== '4000') || out.some((d) => d.plan === name)) continue;
        const refs = [...m[0].matchAll(/<(?:\w+:)?XP_SpezExterneReferenz\b[\s\S]*?<\/(?:\w+:)?XP_SpezExterneReferenz>/g)].map((r) => ({ url: field('referenzURL', r[0]), typ: field('typ', r[0]) }));
        const no = /[?&]BP_NR=(\d{1,5})\b/.exec(refs.find((r) => r.typ === '9999')?.url ?? '')?.[1];
        const url = refs.find((r) => r.typ === '1030')?.url ?? (no ? `https://www.bauleitplan.bremen.de/bplan/bp_${no.padStart(5, '0')}.pdf` : '');
        out.push({ id: `hb:${m[1]!.replace(/[^\w-]/g, '').slice(-60)}`, name: name.slice(0, 110), plan: name, part: 'drawing', date: day(field('inkrafttretensDatum')), kind: 'bplan', source: 'Bebauungspläne Bremen', attribution: 'Freie Hansestadt Bremen, Die Senatorin für Bau, Mobilität und Stadtentwicklung', license: 'CC BY-NC-ND laut Impressum – Plan als amtliches Werk (§ 5 UrhG)', url });
      }
    }
    return out;
  },
};

/**
 * Saarland: landesweite Kartenabfrage (kein WFS, nur UTM 32, Antwort als Text in Latin-1); 40 von 52 Gemeinden, Saarbrücken fehlt.
 * Dienst: „Sämtliche Rechte an diesem Dienst liegen bei den einzelnen Gemeinden.“ Der Dienst braucht rund 3 s je Abfrage.
 */
const saarland: PlanProvider = {
  id: 'sl',
  bounds: [6.35, 49.11, 7.41, 49.64],
  hosts: ['geoportal.saarland.de'],
  async documentsAt(at, fetch, timeoutMs) {
    const [x, y] = _utm.utmForward(at[0], at[1], 32);
    const res = await fetch(`https://geoportal.saarland.de/geofachdaten/mapserv?map=/data/mapfiles/geofachdaten/Internet/bplan/gesamt/gesamt_raster.map&SERVICE=WMS&VERSION=1.1.1&REQUEST=GetFeatureInfo&LAYERS=Umringe_Saarland&QUERY_LAYERS=Umringe_Saarland&SRS=EPSG:25832&BBOX=${(x - 5).toFixed(1)},${(y - 5).toFixed(1)},${(x + 5).toFixed(1)},${(y + 5).toFixed(1)}&WIDTH=101&HEIGHT=101&X=50&Y=50&INFO_FORMAT=text/plain&FEATURE_COUNT=10&STYLES=`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`plan service answered ${res.status}`);
    const text = new TextDecoder('latin1').decode(await res.arrayBuffer());
    const out: PlanDocument[] = [];
    for (const block of text.split(/^\s*Feature\s+\d+:/m).slice(1)) {
      const field = (k: string) => (new RegExp(`^\\s*${k} = '([^'\\n]*)'`, 'm').exec(block)?.[1] ?? '').trim();
      const name = field('name') || field('title');
      const key = (field('nummer') || `${field('gkz')}-${field('gid')}`).replace(/[^\w-]/g, '').slice(0, 60);
      // 4000 = in Kraft; der Flächennutzungsplan des Regionalverbands ist kein Bebauungsplan
      if (!name || !key || !/bplan/i.test(field('typ')) || (field('rechtsst') && field('rechtsst') !== '4000')) continue;
      const plan = [field('stadt') || field('gemeinde'), name].filter(Boolean).join(' – ');
      const base = { plan, date: day(field('dat_ink')), kind: 'bplan' as const, source: 'Bebauungspläne Saarland', attribution: `GDI-Saarland${field('stadt') ? `, ${field('stadt')}` : ''}`, license: 'Rechte bei der Gemeinde – Plan als amtliches Werk (§ 5 UrhG)' };
      const https = (v: string) => v.replace(/^http:\/\//, 'https://');
      if (field('plan_pdf')) out.push({ ...base, id: `sl:${key}:plan`, name: `${plan.slice(0, 95)} – Planteil`, part: 'drawing', url: https(field('plan_pdf')) });
      if (field('textte_pdf')) out.push({ ...base, id: `sl:${key}:text`, name: `${plan.slice(0, 95)} – Text`, part: 'text', url: https(field('textte_pdf')) });
    }
    return out;
  },
};

/* ---------------- Seiten der Gemeinden mit Verweisen auf die Unterlagen ---------------- */

export interface PageLink {
  url: string;
  label: string;
  part: 'drawing' | 'text';
}
/** Begründung, Umweltbericht, Datenformate und Übersichten helfen beim Lesen der Festsetzungen nicht */
const LINK_SKIP = /begr(ü|ue|u)ndung|umweltbericht|zusammenfassende|xplan|gis-format|\bgml\b|shape|geltungsbereich|legende|amtsblatt|bekanntmachung|verfahren|abw(ä|ae)gung|gutachten|luftbild|auslegung|aufstellungsbeschluss|satzungsbeschluss|entwurf/i;
const LINK_TEXT = /textlich|festsetzung|textteil|satzungstext|\btext\b/i;
/** Verweise einer Seite, die `keep` annimmt; Art aus dem Linktext (oder dem Dateinamen) */
export function pageLinks(html: string, base: string, keep: (u: URL) => boolean): PageLink[] {
  const out: PageLink[] = [];
  const seen = new Set<string>();
  for (const m of html.matchAll(/<a\b[^>]*?href\s*=\s*(['"])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi)) {
    let u: URL;
    try {
      u = new URL(unxml(m[2]!), base);
    } catch {
      continue;
    }
    const label = unxml(m[3]!.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
    const name = `${label} ${decodeURIComponent(u.pathname.split('/').pop() ?? '')}`;
    if (!keep(u) || seen.has(u.href) || LINK_SKIP.test(name)) continue;
    seen.add(u.href);
    out.push({ url: u.href, label, part: LINK_TEXT.test(name) ? 'text' : 'drawing' });
  }
  // Zeichnung vor Text, je höchstens drei
  const pick = (part: PageLink['part']) => out.filter((l) => l.part === part).slice(0, 3);
  return [...pick('drawing'), ...pick('text')];
}
/** Seite lesen (höchstens 2 MB Text); null, wenn sie nicht antwortet */
const readPage = async (fetch: Fetch, url: string, timeoutMs: number): Promise<string | null> => {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    return res.ok ? (await res.text()).slice(0, 2_000_000) : null;
  } catch {
    return null;
  }
};
const isPdfPath = (u: URL): boolean => /\.pdf$/i.test(u.pathname);
/** O-SP (Dienstleister vieler Gemeinden): Unterlagen unter /download/<gemeinde>/<nummer> */
const ospDownload = (u: URL): boolean => (u.hostname === 'www.o-sp.de' || u.hostname === 'ssl.o-sp.de') && /^\/download\/[\w-]+\/\d+$/.test(u.pathname) && !u.search;

/* ---------------- Städte, deren Dienst auf eine Seite oder einen Dateinamen verweist ---------------- */

/** Unterlagen von einer Seite der Stadt: ArcGIS-Ebene mit Verweis auf die Seite, dort PDF-Verweise */
const viaCityPage = (o: { id: string; bounds: Bounds; layer: string; host: string; linkField: string; planOf: (p: Props) => string; dateOf?: (p: Props) => string | undefined; source: string; attribution: string }): PlanProvider => ({
  id: o.id,
  bounds: o.bounds,
  hosts: [o.host],
  async documentsAt(at, fetch, timeoutMs) {
    const rows = await arcgisAt(fetch, o.layer, at, timeoutMs);
    const out: PlanDocument[] = [];
    let n = 0;
    for (const p of rows.slice(0, 3)) {
      const plan = o.planOf(p).replace(/\s+/g, ' ').trim();
      let link: URL;
      try {
        link = new URL(str(p, o.linkField));
      } catch {
        continue;
      }
      if (!plan || link.protocol !== 'https:' || link.hostname !== o.host) continue;
      const html = await readPage(fetch, link.href, timeoutMs);
      if (!html) continue;
      const k = n++;
      pageLinks(html, link.href, (u) => isPdfPath(u) && u.hostname === o.host).forEach((l, i) =>
        out.push({ id: `${o.id}:${k}:${i}:${plan.slice(0, 40).replace(/[^\w.-]+/g, '_')}`, name: `${plan.slice(0, 80)} – ${(l.label || (l.part === 'text' ? 'Text' : 'Planteil')).slice(0, 40)}`, plan, part: l.part, date: o.dateOf?.(p), kind: 'bplan', source: o.source, attribution: o.attribution, license: NO_LICENSE, url: l.url }),
      );
    }
    return out;
  },
});

const potsdam = viaCityPage({
  id: 'p',
  bounds: [12.88, 52.34, 13.17, 52.52],
  layer: 'https://services-eu1.arcgis.com/J2gm83t5cQNxVGkH/arcgis/rest/services/Rechtsgueltige_Bebauungsplaene_Potsdam/FeatureServer/0',
  host: 'www.potsdam.de',
  linkField: 'InfoLink',
  planOf: (p) => (/inkraft/i.test(str(p, 'RST_TXT').replace(/\s+/g, '')) ? `Bebauungsplan ${str(p, 'name1') || str(p, 'nummer')}` : ''),
  dateOf: (p) => dayOfMs(p.inkraftstretensDatum),
  source: 'Bebauungspläne Potsdam',
  attribution: '© Landeshauptstadt Potsdam',
});

const dessau = viaCityPage({
  id: 'de',
  bounds: [12.05, 51.72, 12.4, 51.96],
  layer: 'https://geoportal.dessau-rosslau.de/arcgis/rest/services/Geoportal/Geoportal_Staedtebau/MapServer/4',
  host: 'verwaltung.dessau-rosslau.de',
  linkField: 'LINKWEBSEITE',
  planOf: (p) => `${str(p, 'NUM')} ${str(p, 'TITEL')}`,
  source: 'Bebauungspläne Dessau-Roßlau',
  attribution: 'Stadt Dessau-Roßlau',
});

/** Augsburg: Der Dienst nennt nur den Dateinamen der Planzeichnung; der Ordner ist aus der Kartenanwendung abgeleitet, nicht amtlich beschrieben */
const augsburg: PlanProvider = {
  id: 'a',
  bounds: [10.76, 48.25, 10.97, 48.46],
  hosts: ['geodaten.augsburg.de'],
  async documentsAt(at, fetch, timeoutMs) {
    const e = 0.01;
    const url = `https://geodaten.augsburg.de/server/rest/services/Geoportal_Projekte/Planen_Bauen/MapServer/identify?geometry=${at[0]},${at[1]}&geometryType=esriGeometryPoint&sr=4326&layers=all:77&tolerance=1&mapExtent=${at[0] - e},${at[1] - e},${at[0] + e},${at[1] + e}&imageDisplay=800,800,96&returnGeometry=false&f=json`;
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`plan service answered ${res.status}`);
    const rows = ((await res.json()) as { results?: { attributes?: Props }[] }).results ?? [];
    const out: PlanDocument[] = [];
    for (const r of rows) {
      const p = r.attributes ?? {};
      const file = /^([\w-]+)_PZ\.\w+$/.exec(str(p, 'Pfad der Planzeichnung'))?.[1];
      if (!file || (str(p, 'Rechtsstatus') && !/rechtskr|in kraft/i.test(str(p, 'Rechtsstatus')))) continue;
      const plan = `Nr. ${str(p, 'Plannummer') || file} ${str(p, 'PLAN_NAME')}`.trim();
      out.push({ id: `a:${file}`, name: plan.slice(0, 110), plan, part: 'drawing', kind: 'bplan', source: 'Bebauungspläne Augsburg', attribution: 'Stadt Augsburg', license: NO_LICENSE, url: `https://geodaten.augsburg.de/STPLA/PLR/Text/${file}_PZ.pdf` });
    }
    return out;
  },
};

/** erster Ring aller Flächen eines GML-Objekts (Koordinaten wie geliefert) */
const gmlRings = (xml: string): Ring[] =>
  [...xml.matchAll(/<gml:(?:exterior|outerBoundaryIs)>[\s\S]*?<gml:(?:posList|coordinates)[^>]*>([^<]+)</g)].map((m) => {
    const n = m[1]!.trim().split(/[\s,]+/).map(Number);
    const ring: Ring = [];
    for (let i = 0; i + 1 < n.length; i += 2) ring.push([n[i]!, n[i + 1]!]);
    return ring;
  });

/** Trier: Geltungsbereich (UTM 32) → Ordner des Plans → Liste der Unterlagen; die Rechteckabfrage arbeitet grob, die Lage wird nachgerechnet */
const trier: PlanProvider = {
  id: 'tr',
  bounds: [6.55, 49.68, 6.75, 49.86],
  hosts: ['geoportal.trier.de'],
  async documentsAt(at, fetch, timeoutMs) {
    const [x, y] = _utm.utmForward(at[0], at[1], 32);
    const xml = await getText(fetch, `https://geoportal.trier.de/trier/mod_ogc/wfs_getmap.php?mapfile=b_plan_poly&SERVICE=WFS&VERSION=1.1.0&REQUEST=GetFeature&TYPENAME=ms:b_plan_poly&BBOX=${Math.round(x - 150)},${Math.round(y - 150)},${Math.round(x + 150)},${Math.round(y + 150)}`, timeoutMs);
    const out: PlanDocument[] = [];
    let pages = 0;
    for (const m of xml.matchAll(/<ms:b_plan_poly\b[\s\S]*?<\/ms:b_plan_poly>/g)) {
      const field = (k: string) => unxml(new RegExp(`<ms:${k}>([^<]*)</ms:${k}>`).exec(m[0])?.[1] ?? '');
      const dir = field('ordner_bez');
      if (!/^[\w.-]{1,60}$/.test(dir) || (field('rechtsst') && field('rechtsst') !== '4000') || !gmlRings(m[0]).some((r) => inRing([x, y], r)) || pages >= 3) continue;
      pages++;
      const html = await readPage(fetch, `https://geoportal.trier.de/trier/mod_plan/plan_docs.php?dir1=${encodeURIComponent(dir)}`, timeoutMs);
      if (!html) continue;
      const plan = (field('name') || field('bezeichnung') || field('titel') || dir.replace(/_/g, ' ')).replace(/\s+/g, ' ');
      pageLinks(html, 'https://geoportal.trier.de/trier/mod_plan/plan_docs.php', (u) => u.hostname === 'geoportal.trier.de' && /\.(plan|text|textteil|satzung)\.pdf$/i.test(u.pathname)).forEach((l, i) =>
        out.push({ id: `tr:${dir}:${i}`, name: `${plan.slice(0, 95)} – ${l.part === 'text' ? 'Text' : 'Planteil'}`, plan, part: l.part, date: day(field('dat_ink')), kind: 'bplan', source: 'Bebauungspläne Trier', attribution: 'Stadt Trier', license: NO_LICENSE, url: l.url }),
      );
    }
    return out;
  },
};

/** Hildesheim: INSPIRE-Dienst; jeder Plan verweist auf Dokumentobjekte, die die Adresse der Datei nennen (Datenlizenz Deutschland BY 2.0) */
const HI_WFS = 'https://services.gdi.stadt-hildesheim.de/ows/services/org.2.75925358-79cc-4fa7-81de-bc9f0adcda9f_wfs';
const hildesheim: PlanProvider = {
  id: 'hi',
  bounds: [9.85, 52.09, 10.05, 52.2],
  hosts: ['services.gdi.stadt-hildesheim.de'],
  async documentsAt(at, fetch, timeoutMs) {
    const e = 0.00002;
    const xml = await getText(fetch, `${HI_WFS}?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=plu:SpatialPlan&COUNT=10&BBOX=${at[1] - e},${at[0] - e},${at[1] + e},${at[0] + e},urn:ogc:def:crs:EPSG::4326`, timeoutMs);
    const out: PlanDocument[] = [];
    let lookups = 0;
    for (const m of xml.matchAll(/<plu:SpatialPlan\b[^>]*gml:id="([^"]+)"[\s\S]*?<\/plu:SpatialPlan>/g)) {
      const plan = unxml(/<plu:officialTitle>([^<]*)</.exec(m[0])?.[1] ?? '').replace(/\s+/g, ' ');
      const ids = [...m[0].matchAll(/<plu:officialDocument\b[^>]*xlink:href="[^"]*?ID=(OfficialDocumentation_[\w-]+)/g)].map((d) => d[1]!);
      if (!plan) continue;
      const files: { url: string; name: string }[] = [];
      for (const id of ids.slice(0, 6)) {
        if (lookups++ >= 12) break;
        const doc = await readPage(fetch, `${HI_WFS}?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&STOREDQUERY_ID=${encodeURIComponent('urn:ogc:def:query:OGC-WFS::GetFeatureById')}&ID=${id}`, timeoutMs);
        const url = doc ? unxml(/<base2:link>([^<]+)</.exec(doc)?.[1] ?? '') : '';
        if (url) files.push({ url, name: decodeURIComponent(url.split('/').pop() ?? '') });
      }
      // die schwarz-weiße Planfassung zuerst, dann die farbige; Begründung und Übersicht nicht
      const rank = (n: string) => (/_BPlan_sw/i.test(n) ? 0 : /_BPlan/i.test(n) ? 1 : /_Textplan/i.test(n) ? 2 : 9);
      files
        .filter((f) => rank(f.name) < 9)
        .sort((a, b) => rank(a.name) - rank(b.name))
        .slice(0, 3)
        .forEach((f, i) => out.push({ id: `hi:${m[1]!.replace(/[^\w-]/g, '').slice(-50)}:${i}`, name: `${plan.slice(0, 80)} – ${rank(f.name) === 2 ? 'Text' : /farbig/i.test(f.name) ? 'Planteil farbig' : 'Planteil'}`, plan, part: rank(f.name) === 2 ? 'text' : 'drawing', kind: 'bplan', source: 'Bebauungspläne Hildesheim', attribution: 'Stadt Hildesheim', license: DL_BY, url: f.url }));
    }
    return out;
  },
};

/* ---------------- Nordrhein-Westfalen: Landesdatensatz der Kommunen (OGC-API), Feld `officialDocument` ---------------- */
// Dok. 75 §16.7: 66.782 Pläne aus 284 Gemeinden, Verweis bei 99,8 %. Angeboten wird, was direkt auf ein PDF bei der Gemeinde
// zeigt (rund 27 %, u. a. Köln, Hagen, Mülheim, Kreis Borken), dazu Essen, StädteRegion Aachen und KRZN (PDF ohne „.pdf“ am Ende)
// sowie die Seiten von O-SP (45 % der Pläne), Dortmund und Münster, aus denen die Verweise gelesen werden. Duisburg, Gelsenkirchen
// und kleinere Gemeinden mit eigenen Seiten fehlen. Rechner laut Auszählung des Datensatzes vom 22.11.2026.

const NW_API = 'https://ogc-api.nrw.de/inspire-lu-bplan/v1/collections/spatialplan/items';
// prettier-ignore
const NW_HOSTS = [
  'bplan.kartenportal.org', 'gdi.minden-luebbecke.de', 'gemeinde-lippetal.de', 'geo.castrop-rauxel.de', 'geo.stadt-muenster.de', 'geodata.gelsenkirchen.de', 'geodaten.herne.de',
  'geodaten.muelheim-ruhr.de', 'geoinfo.badoeynhausen.de', 'geoportal.bergischgladbach.de', 'geoportal.detmold.de', 'geoportal.dorsten.de', 'geoportal.kreis-herford.de',
  'geoportal.kreislippe.de', 'geoportal.moenchengladbach.de', 'geoportal.monheim.de', 'geoportal.stadt-koeln.de', 'geoportal.troisdorf.de', 'geoportal.wesel.de', 'geoportal2.duisburg.de',
  'geoweb1.digistadtdo.de', 'gis.bottrop.de', 'gis.hochsauerlandkreis.de', 'gis.kreis-soest.de', 'gis02.soest.de', 'maps.kreis-borken.de', 'rathaus.bad-sassendorf.de', 'rbk5.rbkdv.de',
  'rio.obk.de', 'service.luebbecke.de', 'stadtplan.hagen.de', 'verwaltung.stadt-hagen.net', 'warstein-maps.de', 'webgis.kommunale.it', 'www.borchen.de', 'www.burscheid.de', 'www.dahlem.de',
  'www.ennepetal.de', 'www.espelkamp.de', 'www.gemeinde-ense.de', 'www.gummersbach.de', 'www.haan.de', 'www.hemer.de', 'www.herten.de', 'www.kuerten.de', 'www.lage.de',
  'www.leichlingen.de', 'www.lippetal.de', 'www.luebbecke.de', 'www.marsberg.de', 'www.menden.de', 'www.meschede.de', 'www.much.de', 'www.odenthal.de', 'www.oerlinghausen.de',
  'www.olfen.de', 'www.overath.de', 'www.petershagen.de', 'www.portawestfalica.de', 'www.preussischoldendorf.de', 'www.roesrath.de', 'www.ruethen.de', 'www.schieder-schwalenberg.de',
  'www.schwelm.de', 'www.schwerte.de', 'www.selm.de', 'www.soest.de', 'www.stemwede.de', 'www.welver.de', 'www.wenden.de', 'www.werdohl.de', 'www.wermelskirchen.de', 'xplanung.aachen.de',
] as const;

/** Seiten, hinter denen die Unterlagen als Verweise stehen (O-SP, Dortmund, Münster) */
const NW_PAGES = ['www.o-sp.de', 'ssl.o-sp.de', 'geoweb1.digistadtdo.de', 'geo.stadt-muenster.de'];
/** direkte Unterlagen ohne „.pdf“ am Ende: Essen, StädteRegion Aachen, KRZN (Niederrhein) */
const nwDirect = (u: URL): boolean =>
  (u.hostname === 'wapps.essen.de' && u.pathname === '/BauleitplanungExt/BauverfahrensplaeneDownload' && /\.pdf$/i.test(u.searchParams.get('dateiname') ?? '')) ||
  (u.hostname === 'geoportal.staedteregion-aachen.de' && u.pathname === '/BPlan' && /^[\w-]{1,60}$/.test(u.searchParams.get('bplan') ?? '')) ||
  (u.hostname === 'xplanservices.krzn.de' && /\/getAttachment$/.test(u.pathname) && /\.pdf$/i.test(u.searchParams.get('filename') ?? ''));

const nrw: PlanProvider = {
  id: 'nw',
  bounds: [5.86, 50.32, 9.46, 52.53],
  hosts: [...NW_HOSTS, 'www.o-sp.de', 'ssl.o-sp.de', 'wapps.essen.de', 'geoportal.staedteregion-aachen.de', 'xplanservices.krzn.de'],
  accepts: (u) => ospDownload(u) || nwDirect(u),
  async documentsAt(at, fetch, timeoutMs) {
    const e = 0.00002;
    // nur Bebauungspläne (1000) in Kraft (4000)
    const rows = (await getJson(fetch, `${NW_API}?f=json&bbox=${at[0] - e},${at[1] - e},${at[0] + e},${at[1] + e}&limit=20&skipGeometry=true&planTypeName.code=1000&processStepGeneral.code=4000`, timeoutMs)).features ?? [];
    const out: PlanDocument[] = [];
    const urls = new Set<string>();
    let pages = 0;
    for (const f of rows) {
      const p = f.properties ?? {};
      const no = str(p, 'nr');
      const gkz = str(p, 'gkz');
      if (!no || !gkz || Number(p['planTypeName.code']) !== 1000 || Number(p['processStepGeneral.code']) !== 4000) continue;
      const town = str(p, 'kommune');
      const plan = [town, `${no.replace(/^_+|_+$/g, '')} ${str(p, 'officialTitle')}`.trim()].filter(Boolean).join(' – ');
      const base = { plan, date: day(str(p, 'validFrom')), kind: 'bplan' as const, source: 'Bebauungspläne Nordrhein-Westfalen', attribution: town ? `${town}, Bauleitplanung NRW` : 'Kommunen in NRW, Bauleitplanung NRW', license: DL_BY };
      const id = `nw:${gkz}:${no}`.slice(0, 180);
      let link: URL;
      try {
        link = new URL(str(p, 'officialDocument'));
      } catch {
        continue;
      }
      if (isPdfPath(link) || nwDirect(link)) {
        // derselbe Verweis steht oft an mehreren Teilflächen eines Plans
        if (!urls.has(link.href) && urls.add(link.href)) out.push({ ...base, id, name: plan.slice(0, 110), part: 'drawing', url: link.href });
        continue;
      }
      // Seite der Gemeinde oder ihres Dienstleisters: höchstens drei je Grundstück lesen
      if (link.protocol !== 'https:' || !NW_PAGES.includes(link.hostname) || pages >= 3) continue;
      pages++;
      const html = await readPage(fetch, link.href, timeoutMs);
      if (!html) continue;
      pageLinks(html, link.href, (u) => ospDownload(u) || (isPdfPath(u) && NW_PAGES.includes(u.hostname))).forEach((l, i) => {
        if (urls.has(l.url)) return;
        urls.add(l.url);
        out.push({ ...base, id: `${id}:${i}`, name: `${plan.slice(0, 80)} – ${(l.label || (l.part === 'text' ? 'Text' : 'Planteil')).slice(0, 40)}`, part: l.part, url: l.url });
      });
    }
    return out;
  },
};

/** Düsseldorf: im Landesdatensatz fast nicht enthalten; eigener Dienst beim Dienstleister O-SP (1.502 Pläne), Unterlagen auf der Planseite */
const duesseldorf: PlanProvider = {
  id: 'd',
  bounds: [6.68, 51.12, 6.94, 51.36],
  hosts: ['www.o-sp.de'],
  accepts: ospDownload,
  async documentsAt(at, fetch, timeoutMs) {
    const e = 0.00002;
    // Rechteck hier Breite vor Länge
    const rows = (await getJson(fetch, `https://geodata.o-sp.de/service/duesseldorf.cgi?SERVICE=WFS&VERSION=1.1.0&REQUEST=GetFeature&TYPENAME=bebauungsplaene&BBOX=${at[1] - e},${at[0] - e},${at[1] + e},${at[0] + e},urn:ogc:def:crs:EPSG::4326&OUTPUTFORMAT=${encodeURIComponent('application/json; subtype=geojson')}`, timeoutMs)).features ?? [];
    const out: PlanDocument[] = [];
    let pages = 0;
    for (const f of rows) {
      const p = f.properties ?? {};
      let link: URL;
      try {
        link = new URL(str(p, 'url'));
      } catch {
        continue;
      }
      const pid = link.searchParams.get('pid') ?? '';
      const plan = (str(p, 'name') || str(p, 'bezeichnung') || str(p, 'titel') || `Bebauungsplan ${pid}`).replace(/\s+/g, ' ');
      // nur Pläne in Kraft, nicht aufgehobene
      if (!/^\d{1,10}$/.test(pid) || link.hostname !== 'www.o-sp.de' || link.protocol !== 'https:' || !str(p, 'rechtskraft_datum') || str(p, 'aufhebung_datum') || pages >= 3) continue;
      pages++;
      const html = await readPage(fetch, link.href, timeoutMs);
      if (!html) continue;
      pageLinks(html, link.href, ospDownload).forEach((l, i) =>
        out.push({ id: `d:${pid}:${i}`, name: `${plan.slice(0, 80)} – ${(l.label || 'Planteil').slice(0, 40)}`, plan, part: l.part, date: day(str(p, 'rechtskraft_datum')), kind: 'bplan', source: 'Bebauungspläne Düsseldorf', attribution: 'Landeshauptstadt Düsseldorf', license: NO_LICENSE, url: l.url }),
      );
    }
    return out;
  },
};

/* ---------------- Mecklenburg-Vorpommern: Landesdienst → Seite im Bau- und Planungsportal → PDF ---------------- */
// Dok. 75 §16.5: 11.100 Einträge aus 691 Gemeinden; `link` zeigt auf die Detailseite, dort stehen die Unterlagen als Verweise.

const mv: PlanProvider = {
  id: 'mv',
  bounds: [10.59, 53.11, 14.42, 54.69],
  hosts: ['bauleitplaene-mv.de', 'www.bauleitplaene-mv.de'],
  async documentsAt(at, fetch, timeoutMs) {
    const [x, y] = toUtm33(at[0], at[1]);
    const xml = await getText(fetch, `https://www.geodaten-mv.de/dienste/bauleitplan_wfs?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=sm:B_Plan_wfs&COUNT=20&BBOX=${(x - 1.5).toFixed(1)},${(y - 1.5).toFixed(1)},${(x + 1.5).toFixed(1)},${(y + 1.5).toFixed(1)},urn:ogc:def:crs:EPSG::25833`, timeoutMs);
    const out: PlanDocument[] = [];
    let pages = 0;
    for (const m of xml.matchAll(/<sm:B_Plan_wfs\b[\s\S]*?<\/sm:B_Plan_wfs>/g)) {
      const field = (k: string) => unxml(new RegExp(`<sm:${k}>([^<]*)</sm:${k}>`).exec(m[0])?.[1] ?? '');
      const gid = field('gmlid');
      const plan = field('anzeigename').replace(/\s+/g, ' ');
      let link: URL;
      try {
        link = new URL(field('link'));
      } catch {
        continue;
      }
      // nur Bebauungspläne in Kraft (der Dienst führt auch Satzungen nach § 34/35 BauGB und Verfahrensstände)
      if (!/^[\w-]{1,60}$/.test(gid) || !plan || !/in kraft/i.test(field('rechtsstand_text')) || !/b-?plan/i.test(field('planart_text')) || link.hostname !== 'www.bauportal-mv.de' || link.protocol !== 'https:' || pages >= 3) continue;
      pages++;
      const html = await readPage(fetch, link.href, timeoutMs);
      if (!html) continue;
      pageLinks(html, link.href, (u) => isPdfPath(u) && /(^|\.)bauleitplaene-mv\.de$/.test(u.hostname)).forEach((l, i) =>
        out.push({ id: `mv:${gid}:${i}`, name: `${plan.slice(0, 80)} – ${(l.label.replace(/\s*\(PDF\)\s*$/i, '') || 'Planteil').slice(0, 40)}`, plan, part: l.part, date: day(field('inkrafttretensdatum')), kind: 'bplan', source: 'Bau- und Planungsportal M-V', attribution: 'Land Mecklenburg-Vorpommern, Bauportal MV', license: DL_BY, url: l.url }),
      );
    }
    return out;
  },
};

/* ---------------- Rheinland-Pfalz: Landesdienst der Gemeindepläne → Metadaten → PDF ---------------- */
// Dok. 75 §16.7: 14.950 Pläne, vor allem ländlicher Raum; 82 % liegen beim Landesdienst komserv4gdi, dort nennen die
// Metadaten das Plan-PDF. Gemeinden mit eigenem System (rund 17 %) und die Großstädte fehlen.

const RLP_HOST = 'komserv4gdi.service24.rlp.de';
const rlp: PlanProvider = {
  id: 'rp',
  bounds: [6.1, 48.96, 8.52, 50.95],
  hosts: [RLP_HOST],
  async documentsAt(at, fetch, timeoutMs) {
    const e = 0.00002;
    // Rechteck hier Länge vor Breite
    const rows = (await getJson(fetch, `https://www.geoportal.rlp.de/cgi-bin/mapserv?map=/data/mapbender/tools/wms_extent/metadata_bplan.map&SERVICE=WFS&VERSION=1.1.0&REQUEST=GetFeature&TYPENAME=bplan_polygon&BBOX=${at[0] - e},${at[1] - e},${at[0] + e},${at[1] + e}&OUTPUTFORMAT=${encodeURIComponent('application/json; subtype=geojson')}`, timeoutMs)).features ?? [];
    const out: PlanDocument[] = [];
    // Änderungen stehen hinter dem Ursprungsplan: die jüngsten Kennungen zuerst, höchstens vier Metadatensätze lesen
    const plans = rows
      .map((f) => f.properties ?? {})
      .map((p) => ({ p, key: /\[(BPlan\.[\w.]+)\]/.exec(str(p, 'abstract'))?.[1] ?? '' }))
      .filter(({ p, key }) => key && str(p, 'link').startsWith(`https://${RLP_HOST}/php/mod_dataISOMetadata.php?id=`))
      .sort((a, b) => b.key.localeCompare(a.key, 'de', { numeric: true }))
      .slice(0, 4);
    for (const { p, key } of plans) {
      const meta = await readPage(fetch, str(p, 'link'), timeoutMs);
      const link = meta ? unxml(/<gmd:URL>\s*(https:\/\/[^<\s]+\.pdf)\s*<\/gmd:URL>/i.exec(meta)?.[1] ?? '') : '';
      if (!link) continue;
      const plan = str(p, 'title').replace(/\s+/g, ' ');
      out.push({ id: `rp:${key}`, name: `${plan.slice(0, 100)}`, plan, part: 'drawing', kind: 'bplan', source: 'Bebauungspläne Rheinland-Pfalz', attribution: 'Kommunen in Rheinland-Pfalz, GDI-RP', license: DL_BY, url: link });
    }
    return out;
  },
};

/* ---------------- Hessen: Dienste „Kommunale Boden- und Raumplanung“ der Kreise und Städte in Südhessen ---------------- */
// Dok. 75 §16.7: kein Landesdienst; Dienste mit gleichem Schema und Dokumentverweis (rund 6.000 Pläne). Sechs Gemeinden des
// Landkreises Darmstadt-Dieburg tragen am Plan den Hinweis „nur für nicht kommerzielle Zwecke“ – angebunden auf Entscheidung
// des Nutzers vom 23.11.2026, der Hinweis steht in der Lizenzzeile. Nicht dabei: Maintal und Hochheim (ohne Unterlagen),
// Bad Nauheim (Verweise ohne Rechnernamen). Frankfurt, Wiesbaden, Offenbach sowie Mittel- und Nordhessen haben keinen solchen Dienst.

const HE_BASE = 'https://www.gdi-inspireumsetzer.de/ows/services/';
const HE_SERVICES: readonly { name: string; id: string; bounds: Bounds; slow?: boolean }[] = [
  { name: 'Landkreis Limburg-Weilburg', id: 'org.48.9eb0070a-2cbc-4fc5-a162-9b435248face', bounds: [7.97, 50.27, 8.42, 50.6] },
  { name: 'Rheingau-Taunus-Kreis', id: 'org.45.bd7db733-0b0c-4eea-8e18-f68bc6e2ec43', bounds: [7.77, 49.97, 8.37, 50.3] },
  { name: 'Hochtaunuskreis', id: 'org.11.b749c494-5ea4-4edb-9551-3f34fe245119', bounds: [8.27, 50.15, 8.72, 50.42] },
  { name: 'Odenwaldkreis', id: 'org.5.6996260f-4741-4b30-be09-cf8e11d0f8f9', bounds: [8.8, 49.48, 9.15, 49.84] },
  { name: 'Kreis Bergstraße', id: 'org.20.aab6a228-f01d-475b-b58d-a091bb6c3265', bounds: [8.35, 49.39, 8.95, 49.8] },
  { name: 'Kreis Groß-Gerau', id: 'org.4.15109c6b-ec98-4ab8-818a-418aa659eebc', bounds: [8.25, 49.75, 8.6, 50.06] },
  { name: 'Wetteraukreis', id: 'org.60.0056de89-e0b1-4d18-9c7d-22709e87f279', bounds: [8.55, 50.2, 9.2, 50.52] },
  { name: 'Hofheim am Taunus', id: 'org.43.16121bc2-1ce5-4185-8738-2b4b7a881f67', bounds: [8.38, 50.04, 8.5, 50.13] },
  { name: 'Rüsselsheim am Main', id: 'org.31.d0dea01a-0f0a-47de-8c76-633e568564fc', bounds: [8.33, 49.95, 8.47, 50.03] },
  { name: 'Dietzenbach', id: 'org.49.5e820b4f-d7bf-4654-98ca-b40b834cb9f1', bounds: [8.74, 49.98, 8.83, 50.04] },
  { name: 'Hanau', id: 'org.59.5e174c7e-0b46-44d5-b47e-f7ff16e325fb', bounds: [8.85, 50.07, 9.02, 50.17] },
  { name: 'Eppertshausen', id: 'org.28.d74b2234-287c-4838-8a52-4700639eed46', bounds: [8.8, 49.91, 8.9, 49.98], slow: true },
  { name: 'Roßdorf', id: 'org.29.997ef096-b9eb-496e-ae16-e3667d1da787', bounds: [8.7, 49.82, 8.84, 49.9], slow: true },
  { name: 'Ober-Ramstadt', id: 'org.39.b1617d49-b70e-4c49-8852-f990a1de3ffe', bounds: [8.68, 49.77, 8.84, 49.87], slow: true },
  { name: 'Modautal', id: 'org.44.32254d78-57f0-4479-b317-2854edd3db57', bounds: [8.65, 49.69, 8.81, 49.81], slow: true },
  { name: 'Otzberg', id: 'org.57.19f6936c-0db1-4a8b-bf6b-eaa5ef33a2d2', bounds: [8.85, 49.78, 8.99, 49.87], slow: true },
  { name: 'Münster (Hessen)', id: 'org.56.858e0b74-e7b9-4b22-819e-aeeca1370b3d', bounds: [8.8, 49.88, 8.92, 49.96], slow: true },
];

// Die sechs Dienste im Landkreis Darmstadt-Dieburg antworten auf jede Abfrage erst nach rund 26 s (gemessen 23.11.2026, auch
// ohne Lagefilter). Sie werden deshalb je Gemeinde einmal ganz geladen (höchstens 150 Pläne) und einen Tag gehalten; läuft das
// Laden noch, fällt der Dienst für diese Abfrage aus und steht beim nächsten Klick bereit.
type HeFeature = { properties?: Props };
const HE_KEEP_MS = 24 * 3600_000;
const heSlow = new Map<string, { at: number; rows: Promise<HeFeature[]> }>();
const heUrl = (id: string, rest: string): string => `${HE_BASE}${id}_wfs?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=ft1:Planung&NAMESPACES=${encodeURIComponent('xmlns(ft1,http://www.esdi-humboldt.eu/hale/gpkg)')}&OUTPUTFORMAT=${encodeURIComponent('application/geo+json')}${rest}`;
function heSlowRows(fetch: Fetch, id: string, timeoutMs: number): Promise<HeFeature[]> {
  let hit = heSlow.get(id);
  if (!hit || Date.now() - hit.at > HE_KEEP_MS) {
    const rows = getJson(fetch, heUrl(id, '&COUNT=1000'), 90_000).then((b) => b.features ?? []);
    rows.catch(() => heSlow.delete(id));
    hit = { at: Date.now(), rows };
    heSlow.set(id, hit);
  }
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('plan service still loading')), timeoutMs);
    timer.unref();
  });
  return Promise.race([hit.rows, late]).finally(() => clearTimeout(timer));
}

const hessen: PlanProvider = {
  id: 'he',
  bounds: [7.77, 49.39, 9.2, 50.6],
  hosts: ['gis.wetterau.de', 'prozesse.landkreis-limburg-weilburg.de', 'filetransfer.hochtaunuskreis.de', 'buergergis.kreis-bergstrasse.de', 'www.rheingau-taunus.de', 'kreis-gross-gerau.wheregroup.com', 'www.hofheim.de', 'www.hanau.de', 'bplan.geoventis.de', 'www.ruesselsheim.de', 'buergergis.odenwaldkreis.de', 'gmsck13.kc-systemhaus.de'],
  async documentsAt(at, fetch, timeoutMs) {
    const here = HE_SERVICES.filter((s) => within(at, s.bounds));
    if (!here.length) return [];
    const e = 0.00002;
    // Rechteck hier Breite vor Länge
    const answers = await Promise.allSettled(
      here.map(async (s) => ({ s, rows: s.slow ? await heSlowRows(fetch, s.id, timeoutMs) : ((await getJson(fetch, heUrl(s.id, `&COUNT=60&BBOX=${at[1] - e},${at[0] - e},${at[1] + e},${at[0] + e},urn:ogc:def:crs:EPSG::4326`), timeoutMs)).features ?? []) })),
    );
    if (answers.every((a) => a.status === 'rejected')) throw (answers[0] as PromiseRejectedResult).reason;
    const out: PlanDocument[] = [];
    for (const a of answers) {
      if (a.status !== 'fulfilled') continue;
      a.value.rows.forEach((f, i) => {
        const p = f.properties ?? {};
        const g = f as { id?: unknown; geometry?: { type?: string; coordinates?: unknown } };
        // der Dienst filtert nach dem umschließenden Rechteck (Pläne mit entfernten Teilflächen treffen überall): Lage nachrechnen
        if (!inGeometry(at, g.geometry)) return;
        const name = str(p, 'NAME').replace(/\s+/g, ' ');
        if (!name || !/ebauungsplan/i.test(str(p, 'TYP'))) return;
        // der Nutzungshinweis je Plan (Landkreis Darmstadt-Dieburg) wird in der Lizenzzeile ausgewiesen
        const reserved = /nicht\s+kommerziell/i.test(str(p, 'NUTZUNGSR'));
        const link = (k: string) => (/kein_Hyperlink/i.test(str(p, k)) ? '' : str(p, k));
        const plan = [str(p, 'GEMEINDE'), name].filter(Boolean).join(' – ');
        const base = { plan, date: day(str(p, 'RECHTSKR')) ?? dotted(str(p, 'RECHTSKR')), kind: 'bplan' as const, source: `Bebauungspläne ${a.value.s.name}`, attribution: a.value.s.name, license: reserved ? 'Hinweis des Landkreises: ohne Vereinbarung nur nicht kommerziell – Plan als amtliches Werk (§ 5 UrhG)' : DL_BY };
        const id = `he:${a.value.s.id.split('.')[1]}:${typeof g.id === 'string' && /^[\w.-]{1,60}$/.test(g.id) ? g.id : str(p, 'LOKAL_ID') || `${name.slice(0, 60)}-${i}`}`;
        const drawing = link('PLANZEICHN') || link('PLAN_GES');
        if (drawing) out.push({ ...base, id: `${id}:plan`, name: `${plan.slice(0, 95)} – Planteil`, part: 'drawing', url: drawing });
        if (link('PLANTEXT') && link('PLANTEXT') !== drawing) out.push({ ...base, id: `${id}:text`, name: `${plan.slice(0, 95)} – Text`, part: 'text', url: link('PLANTEXT') });
      });
    }
    return out;
  },
};

/* ---------------- Schleswig-Holstein: XPlanungsplattform (Dataport), je XPlan-Fassung ein WFS ---------------- */
// Dok. 75 §16.5: 786 Pläne aus rund 110 Gemeinden (über die Hälfte Flensburg; Kiel und Lübeck fehlen), verteilt auf die
// Dienste wfs52, wfs54 und wfs60. Die Unterlage steht in externeReferenz/referenzURL; Typ 1060 = Satzung, 1030 = Rechtsplan.

const SH_BASE = 'https://sh.xplanboxcloud.dataport.de/xplan-wfs/services/';
const sh: PlanProvider = {
  id: 'sh',
  bounds: [7.87, 53.36, 11.32, 55.06],
  hosts: ['sh.xplanboxcloud.dataport.de'],
  async documentsAt(at, fetch, timeoutMs) {
    if (inHamburg(at)) return []; // das Rechteck des Landes schließt Hamburg ein
    const e = 0.00002;
    const answers = await Promise.allSettled(['wfs52', 'wfs54', 'wfs60'].map((v) => getText(fetch, `${SH_BASE}${v}?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=BP_Plan&COUNT=10&BBOX=${at[1] - e},${at[0] - e},${at[1] + e},${at[0] + e},urn:ogc:def:crs:EPSG::4326`, timeoutMs)));
    if (answers.every((a) => a.status === 'rejected')) throw (answers[0] as PromiseRejectedResult).reason;
    const out: PlanDocument[] = [];
    for (const a of answers) {
      if (a.status !== 'fulfilled') continue;
      for (const m of a.value.matchAll(/<(?:\w+:)?BP_Plan\b[^>]*gml:id="([^"]+)"[\s\S]*?<\/(?:\w+:)?BP_Plan>/g)) {
        const field = (k: string, from = m[0]) => unxml(new RegExp(`<(?:\\w+:)?${k}>([^<]*)</(?:\\w+:)?${k}>`).exec(from)?.[1] ?? '');
        const name = field('name').replace(/\s+/g, ' ');
        const gid = m[1]!.replace(/[^\w-]/g, '').slice(-60);
        if (!name || !gid) continue;
        const plan = field('nummer') && !name.includes(field('nummer')) ? `${name} (${field('nummer')})` : name;
        if (out.some((d) => d.plan === plan)) continue; // derselbe Plan steht teils in zwei Fassungen
        const refs = [...m[0].matchAll(/<(?:\w+:)?XP_SpezExterneReferenz\b[\s\S]*?<\/(?:\w+:)?XP_SpezExterneReferenz>/g)].map((r) => ({ url: field('referenzURL', r[0]), typ: field('typ', r[0]) }));
        // Rechtsplan vor Satzung; in Schleswig-Holstein ist die „Satzung“ meist die Planzeichnung
        const pick = refs.filter((r) => r.typ === '1030').concat(refs.filter((r) => r.typ === '1060')).slice(0, 2);
        pick.forEach((r, i) => out.push({ id: `sh:${gid}:${i}`, name: `${plan.slice(0, 100)}${pick.length > 1 ? ` (${i + 1})` : ''}`, plan, part: 'drawing', date: day(field('inkrafttretensDatum')), kind: 'bplan', source: 'XPlanungsplattform Schleswig-Holstein', attribution: 'Kommunen in Schleswig-Holstein, XPlanungsplattform', license: 'ohne Lizenzangabe des Dienstes', url: r.url }));
      }
    }
    return out;
  },
};

/* ---------------- DiPlan-Portal (Bund/Länder): offene Schnittstelle, Unterlagen je Gemeinde ---------------- */
// Stand 22.11.2026 (Dok. 75 §16.1): PDF mit Planteil und Satzungstext führt praktisch nur München (rund 1.700 Pläne);
// die übrigen bayerischen Gemeinden liefern den Umriss, selten ein XPlanung-Archiv. Abgefragt wird deshalb nur in Bayern.

const DIPLAN = 'https://portal.diplanung.de/backend/api/plans/';
const DIPLAN_BOUNDS: Bounds = [8.97, 47.27, 13.84, 50.57];
/** Suchfenster um das Grundstück in Grad: die Liste wählt nach dem Mittelpunkt des Plans, nicht nach seiner Fläche (geprüft 22.11.2026) */
const DIPLAN_WINDOW = 0.02;
/** so viele Pläne werden höchstens einzeln nachgeschlagen – die mit dem nächsten Mittelpunkt zuerst */
const DIPLAN_MAX_PLANS = 12;
/** so viele Fehlversuche nach dem ersten Treffer */
const DIPLAN_AFTER_HIT = 4;
/** einmal nachgeschlagene Pläne (Geltungsbereich und Unterlagen ändern sich selten) */
const DIPLAN_KEEP_MS = 6 * 3600_000;
const diplanSeen = new Map<string, { at: number; plan: DiplanPlan }>();

type Ring = number[][];
const inRing = (pt: LonLat, ring: Ring): boolean => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i] as [number, number];
    const [xj, yj] = ring[j] as [number, number];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
/** Punkt im Geltungsbereich (GeoJSON Polygon oder MultiPolygon, Löcher ausgenommen) */
export function inGeometry(pt: LonLat, g: { type?: string; coordinates?: unknown } | null | undefined): boolean {
  if (!g || !Array.isArray(g.coordinates)) return false;
  const polys = (g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : []) as Ring[][];
  return polys.some((rings) => Array.isArray(rings) && rings.length > 0 && inRing(pt, rings[0]!) && !rings.slice(1).some((h) => inRing(pt, h)));
}

interface DiplanPlan {
  id: string;
  title?: string | null;
  procedurePeriod?: { endDate?: string | null } | null;
  maintainerNames?: (string | null)[] | null;
  spatial?: { type?: string; coordinates?: unknown } | null;
  documents?: { url?: string | null; title?: string | null; pluDocType?: string | null; format?: string | null }[] | null;
}

/** Planteil und Satzungstext; Verfahrensvermerke, Begründung und Archive helfen beim Lesen der Festsetzungen nicht */
const diplanPart = (d: { title?: string | null; pluDocType?: string | null }): PlanDocument['part'] | null => {
  const t = (d.title ?? '').toLowerCase();
  if (/verfahrensvermerk|begr(ü|ue)ndung|umweltbericht|zusammenfassende/.test(t)) return null;
  if (d.pluDocType === 'planDrawing' || /planteil|planzeichnung/.test(t)) return 'drawing';
  if (/satzung|textteil|festsetzung/.test(t)) return 'text';
  return null;
};

const diplan: PlanProvider = {
  id: 'diplan',
  bounds: DIPLAN_BOUNDS,
  hosts: [/^[a-z]{2}\.cockpit\.diplanung\.de$/],
  async documentsAt(at, fetch, timeoutMs) {
    // die vier Zahlen als wiederholter Parameter (W, S, O, N)
    const e = DIPLAN_WINDOW;
    const k = Math.cos((at[1] * Math.PI) / 180);
    const bbox = [at[0] - e / k, at[1] - e, at[0] + e / k, at[1] + e].map((v) => `&filter[bbox]=${v.toFixed(5)}`).join('');
    const res = await fetch(`${DIPLAN}?filter[planType]=developmentPlan&filter[planState]=fixed&page[size]=300${bbox}`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) throw new Error(`plan service answered ${res.status}`);
    const list = (await res.json()) as { data?: { id?: string; attributes?: { centroid?: number[] | null } }[] };
    const dist = (c?: number[] | null): number => (c && c.length >= 2 ? Math.hypot((c[0]! - at[0]) * k, c[1]! - at[1]) : Infinity);
    const ids = (list.data ?? [])
      .filter((x): x is { id: string; attributes?: { centroid?: number[] | null } } => typeof x.id === 'string' && /^[\w-]{1,80}$/.test(x.id))
      .map((x) => ({ id: x.id, d: dist(x.attributes?.centroid) }))
      .sort((a, b) => a.d - b.d)
      .slice(0, DIPLAN_MAX_PLANS)
      .map((x) => x.id);
    const lookup = async (id: string): Promise<DiplanPlan | null> => {
      const kept = diplanSeen.get(id);
      if (kept && Date.now() - kept.at < DIPLAN_KEEP_MS) return kept.plan;
      try {
        const r = await fetch(DIPLAN + id, { signal: AbortSignal.timeout(timeoutMs) });
        const plan = r.ok ? (((await r.json()) as { data?: { attributes?: DiplanPlan } }).data?.attributes ?? null) : null;
        if (plan) {
          if (diplanSeen.size > 2000) diplanSeen.clear();
          diplanSeen.set(id, { at: Date.now(), plan });
        }
        return plan;
      } catch {
        return null;
      }
    };
    // nacheinander, die nächsten zuerst: gleichzeitige Anfragen bremst der Dienst stark (8 auf einmal: 7 s, nacheinander je 0,25 s).
    // Nach dem ersten Treffer noch einige weiter, weil sich Pläne überlagern.
    const plans: DiplanPlan[] = [];
    let after = 0;
    for (const id of ids) {
      const p = await lookup(id);
      const hit = !!p && inGeometry(at, p.spatial);
      if (hit) plans.push(p);
      if (plans.length && !hit && ++after >= DIPLAN_AFTER_HIT) break;
    }
    const out: PlanDocument[] = [];
    for (const p of plans) {
      const plan = (p.title ?? '').replace(/\s+/g, ' ').trim();
      if (!plan) continue;
      const owner = (p.maintainerNames ?? []).map((m) => (m ?? '').replace(/\s*\(\d+\)\s*$/, '').trim()).filter(Boolean)[0];
      const docs = (p.documents ?? [])
        .map((d, i) => ({ d, i, part: (d.format ?? '').toUpperCase() === 'PDF' ? diplanPart(d) : null }))
        .filter((x): x is typeof x & { part: 'drawing' | 'text' } => !!x.part)
        .sort((a, b) => (a.part === b.part ? a.i - b.i : a.part === 'drawing' ? -1 : 1));
      for (const { d, i, part } of docs) {
        out.push({ id: `diplan:${p.id}:${i}`, name: `${plan.slice(0, 90)} – ${part === 'drawing' ? 'Planteil' : 'Text'}`, plan, part, date: day(p.procedurePeriod?.endDate), kind: 'bplan', source: 'DiPlanPortal', attribution: owner ?? 'Gemeinde laut DiPlanPortal', license: 'Satzung der Gemeinde; ohne Lizenzangabe im Portal', url: (d.url ?? '').trim() });
      }
    }
    return out;
  },
};

export const PLAN_PROVIDERS: readonly PlanProvider[] = [hamburg, berlin, thueringen, chemnitz, kassel, freiburg, rostock, dresden, karlsruhe, nuernberg, goettingen, salzgitter, oldenburg, darmstadt, bremerhaven, falkensee, stuttgart, leipzig, braunschweig, regensburg, bremen, saarland, potsdam, dessau, augsburg, trier, hildesheim, nrw, duesseldorf, mv, rlp, hessen, sh, diplan];

const hostOk = (host: string, hosts: PlanProvider['hosts']): boolean => hosts.some((h) => (typeof h === 'string' ? h === host : h.test(host)));

/** https, PDF, Rechner eines Anbieters (oder genau der genannten Anbieter) */
export function allowedPlanUrl(link: string, providers: readonly PlanProvider[] = PLAN_PROVIDERS): boolean {
  try {
    const u = new URL(link);
    return u.protocol === 'https:' && !u.username && !u.port && providers.some((p) => hostOk(u.hostname, p.hosts) && (/\.pdf$/i.test(u.pathname) || !!p.accepts?.(u)));
  } catch {
    return false;
  }
}

/** Tests: Zwischenspeicher der nachgeschlagenen Pläne leeren */
export const clearPlanCache = (): void => {
  diplanSeen.clear();
  heSlow.clear();
  ddDrafts.clear();
  ddTopics = undefined;
};

/** Unterlagen am Punkt aus allen Diensten des Gebiets; leer außerhalb der abgedeckten Gebiete. Fällt ein Dienst aus, zählen die übrigen. */
export async function planDocumentsAt(at: LonLat, fetch: Fetch = globalThis.fetch, timeoutMs = 12_000, providers: readonly PlanProvider[] = PLAN_PROVIDERS): Promise<PlanDocument[]> {
  const here = providers.filter((p) => within(at, p.bounds));
  if (!here.length) return [];
  const answers = await Promise.allSettled(here.map(async (p) => (await p.documentsAt(at, fetch, timeoutMs)).filter((d) => d.id && d.id.length <= 200 && allowedPlanUrl(d.url, [p]))));
  if (answers.every((a) => a.status === 'rejected')) throw (answers[0] as PromiseRejectedResult).reason;
  const seen = new Set<string>();
  // dieselbe Unterlage aus zwei Diensten (z. B. Rostock und Land) zählt einmal
  const docs = answers.flatMap((a) => (a.status === 'fulfilled' ? a.value : [])).filter((d) => !seen.has(d.id) && !seen.has(d.url) && !!seen.add(d.id) && !!seen.add(d.url));
  return ordered(docs);
}

/** PDF laden: nur erlaubte Rechner (auch nach einer Umleitung), Größenbegrenzung, Prüfung der ersten Bytes */
export async function downloadPlan(link: string, fetch: Fetch = globalThis.fetch, timeoutMs = 60_000): Promise<Buffer> {
  let url = link;
  let res: Response | undefined;
  // höchstens zwei Umleitungen, jede Zieladresse wird wie die erste geprüft (www.berlin.de leitet um)
  for (let hop = 0; hop < 3; hop++) {
    if (!allowedPlanUrl(url)) throw new Error('plan address not allowed');
    res = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    const next = res.status >= 300 && res.status < 400 ? res.headers.get('location') : null;
    if (!next) break;
    url = new URL(next, url).toString();
    res = undefined;
  }
  if (!res) throw new Error('too many redirects');
  if (!res.ok) throw new Error(`plan download answered ${res.status}`);
  const len = Number(res.headers.get('content-length') ?? 0);
  if (len > PLAN_MAX_BYTES) throw new Error('plan file too large');
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > PLAN_MAX_BYTES) throw new Error('plan file too large');
  if (buf.subarray(0, 5).toString('latin1') !== '%PDF-') throw new Error('not a PDF');
  return buf;
}
