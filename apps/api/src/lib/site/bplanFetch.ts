// Planunterlagen vom Amt holen (Dok. 75 §6 und §16): wo ein Dienst den Plan als PDF führt, lädt der Server ihn selbst.
// Je Dienst ein Anbieter (PLAN_PROVIDERS) mit Gebiet, Abfrage am Grundstück und den Rechnern, von denen geladen werden darf.
// Abgefragt wird nur die Koordinate des Grundstücks. Die Adresse des PDF kommt immer aus der Antwort des Dienstes,
// nie vom Browser, und nur von den beim Anbieter genannten Rechnern.
import { _utm } from '../canopyTrees.js';
import { toUtm33 } from '../lod2.js';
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
// Nicht angebunden bleiben Städte mit ausdrücklichem Vorbehalt (Stuttgart, Leipzig, Regensburg, Braunschweig, Bremen, Saarland)
// und solche, deren robots.txt den Dienst sperrt (Osnabrück, Wolfsburg).

const NO_LICENSE = 'ohne Lizenzangabe der Stadt';
const getText = async (fetch: Fetch, url: string, timeoutMs: number): Promise<string> => {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`plan service answered ${res.status}`);
  return res.text();
};
const older = (text: string): 'bplan' | 'older' => (/bau(flucht|linien)|fluchtlinien|stra(ß|ss)en.{0,12}plan/i.test(text) ? 'older' : 'bplan');

/**
 * Dresden: Der WFS nennt den Plan (Feld `schluessel`), die Detailseite des Themenstadtplans die Unterlagen. Die Adressen
 * tragen einen Schlüssel `k`, der sich nicht ableiten lässt – die Seite wird je Plan gelesen. Angeboten werden die Planblätter;
 * Begründung und Amtsblatt nicht. Nutzungsbedingungen des Themenstadtplans: gewerbliche Nutzung einzelner Inhalte nach Absprache
 * mit dem Geoservice der Stadt – der Nutzer hat am 22.11.2026 entschieden, trotzdem anzubinden.
 */
const DD_DETAIL = 'https://stadtplan.dresden.de/project/cm3/Detail/PLANEN_BAUEN/detail_planen.aspx';
const dresden: PlanProvider = {
  id: 'dd',
  bounds: [13.57, 50.97, 13.97, 51.18],
  hosts: ['stadtplan.dresden.de'],
  accepts: (u) => u.pathname === '/getimage/image.ashx' && /^\d{1,12}$/.test(u.searchParams.get('id') ?? '') && /^[0-9A-F]{16,64}$/.test(u.searchParams.get('k') ?? ''),
  async documentsAt(at, fetch, timeoutMs) {
    const [x, y] = toUtm33(at[0], at[1]);
    const xml = await getText(fetch, `https://kommisdd.dresden.de/net3/public/ogc.ashx?NodeId=489&Service=WFS&Request=GetFeature&Version=2.0.0&TypeNames=cls:L354&Count=20&BBOX=${(x - 1.5).toFixed(1)},${(y - 1.5).toFixed(1)},${(x + 1.5).toFixed(1)},${(y + 1.5).toFixed(1)},urn:ogc:def:crs:EPSG::25833`, timeoutMs);
    const plans: { key: string; plan: string; date?: string }[] = [];
    for (const m of xml.matchAll(/<cls:L354\b[\s\S]*?<\/cls:L354>/g)) {
      const field = (k: string) => unxml(new RegExp(`<cls:${k}>([^<]*)</cls:${k}>`).exec(m[0])?.[1] ?? '');
      const key = field('schluessel');
      if (!/^[\w.-]{1,20}$/.test(key) || !/in kraft/i.test(field('plan_stand'))) continue;
      plans.push({ key, plan: `${[field('name1'), field('name2')].filter(Boolean).join(' – ')} (${key})`, date: day(field('ab_dat')) });
    }
    const out: PlanDocument[] = [];
    // höchstens vier Pläne am Ort nachschlagen, nacheinander
    for (const p of plans.slice(0, 4)) {
      let page: string;
      try {
        page = await getText(fetch, `${DD_DETAIL}?id=${encodeURIComponent(p.key)}&CARDOMAP_TH_ID=6.1951&CARDOMAP_TH_ALIAS=SPA_BPLAN&CARDOMAP_L_ID=L1535`, timeoutMs);
      } catch {
        continue;
      }
      let sheets = 0;
      for (const a of page.matchAll(/<a\s+href=['"](https:\/\/stadtplan\.dresden\.de\/getimage\/image\.ashx\?id=\d+&(?:amp;)?k=[0-9A-F]+)['"][^>]*>\s*([^<]+?)\s*</g)) {
        const file = unxml(a[2]!);
        const sheet = /_Bl0*(\d+)\.pdf$/i.exec(file)?.[1];
        if (!sheet || ++sheets > 12) continue;
        out.push({ id: `dd:${p.key}:${sheet}`, name: `${p.plan.slice(0, 95)} – Blatt ${sheet}`, plan: p.plan, part: 'drawing', date: p.date, kind: 'bplan', source: 'Themenstadtplan Dresden', attribution: 'Landeshauptstadt Dresden', license: 'Nutzungsbedingungen des Themenstadtplans', url: unxml(a[1]!) });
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

/* ---------------- Seiten der Gemeinden mit Verweisen auf die Unterlagen ---------------- */

export interface PageLink {
  url: string;
  label: string;
  part: 'drawing' | 'text';
}
/** Begründung, Umweltbericht, Datenformate und Übersichten helfen beim Lesen der Festsetzungen nicht */
const LINK_SKIP = /begr(ü|ue|u)ndung|umweltbericht|zusammenfassende|xplan|gis-format|\bgml\b|shape|geltungsbereich|legende|amtsblatt|bekanntmachung|verfahren|abw(ä|ae)gung|gutachten|luftbild|auslegung|aufstellungsbeschluss|satzungsbeschluss/i;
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

export const PLAN_PROVIDERS: readonly PlanProvider[] = [hamburg, berlin, thueringen, chemnitz, kassel, freiburg, rostock, dresden, karlsruhe, nuernberg, goettingen, salzgitter, oldenburg, darmstadt, bremerhaven, falkensee, nrw, mv, rlp, diplan];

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
export const clearPlanCache = (): void => diplanSeen.clear();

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
