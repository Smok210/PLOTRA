// Geltungsbereiche von Bebauungsplänen aus Stadt- und Landesdiensten (Dok. 60 A.13, 20.11.2026) – über Berlin und Hamburg
// (Kartenkatalog) hinaus. Abgefragt wird per WMS GetFeatureInfo am Schwerpunkt und an vier Stellen nahe dem Grundstücksrand:
// ein Plan, der nur einen Teil des Grundstücks erfasst, soll nicht fehlen. Der Stand (in Kraft / im Verfahren) kommt aus den
// Attributen des Plans, nicht aus dem Ebenennamen – die Dienste führen beides oft in einer Ebene.
//
// Geprüft und bewusst nicht angebunden: Stadt Leipzig (Nutzungsbedingungen schließen gewerbliche Nutzung aus – Leipzig kommt über
// RAPIS), Bayern (CC BY-ND, Platzhalterflächen ganzer Städte), Sachsen-Anhalt (Lizenz nicht bestätigt, generalisiert),
// Rheinland-Pfalz (ohne Attribute und Lizenz). Niedersachsen, Hessen, Saarland, Baden-Württemberg: kein landesweiter Dienst.
import { getFeatureInfoAny, type InfoFeature, type InfoFormat } from './featureInfo.js';
import type { LonLat, PlanningHit, SiteDeps } from './types.js';

export type BplanStatus = 'in-force' | 'in-progress';

interface BplanRead {
  label: string;
  status: BplanStatus;
  /** Art des Plans bzw. Verfahrens (z. B. „§ 30 Abs. 1 BauGB“, „Qualifizierter B-Plan“) */
  kind?: string;
  /** Stand im Wortlaut des Dienstes */
  stage?: string;
  date?: string;
  link?: string;
}

export interface BplanSource {
  id: string;
  name: string;
  attribution: string;
  license: string;
  /** [W, S, O, N] */
  bounds: [number, number, number, number];
  base: string;
  layers: string[];
  formats: InfoFormat[];
  /** complete: der Dienst führt alle Pläne des Gebiets – kein Treffer heißt „kein Bebauungsplan“; partial: kein Treffer ist keine Aussage */
  coverage: 'complete' | 'partial';
  read(p: Record<string, string>): BplanRead | null;
}

const DL_BY = 'Datenlizenz Deutschland – Namensnennung 2.0';
const val = (v: string | undefined) => (v && v.trim() && !/^null$/i.test(v.trim()) ? v.trim() : '');
/** „11.06.2020 00:00:00“ / „1998-04-08 00:00:00“ → Datum ohne Uhrzeit */
const day = (v: string | undefined) => val(v).replace(/[ T]\d{2}:\d{2}(:\d{2})?.*$/, '').replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$3.$2.$1');
/** XPlanung-Codes lesbar: „InkraftGetreten“ → „in Kraft getreten“, „BPlan“ → „Bebauungsplan“ */
const XPLAN_TEXT: Record<string, string> = { InkraftGetreten: 'in Kraft getreten', Inkraftgetreten: 'in Kraft getreten', BPlan: 'Bebauungsplan', VorhabenbezogenerBPlan: 'Vorhabenbezogener Bebauungsplan', EinfacherBPlan: 'Einfacher Bebauungsplan', QualifizierterBPlan: 'Qualifizierter Bebauungsplan' };
const plain = (v: string) => XPLAN_TEXT[v] ?? v;
const join = (...parts: (string | undefined)[]) => parts.map(val).filter(Boolean).join(' – ');
const inForce = (s: string) => /in\s?kraft|rechtskr|rechtswirksam|festgestell|satzung$/i.test(s) && !/außer vollzug/i.test(s);

/** Stadt Dresden (cardo): beide Dienste mit denselben Attributen; `plan_stand` trennt in Kraft / Verfahrensschritte */
const dresden = (id: string, name: string, node: number, layer: string): BplanSource => ({
  id,
  name,
  attribution: 'Landeshauptstadt Dresden',
  license: DL_BY,
  bounds: [13.57, 50.97, 13.97, 51.18],
  base: `https://kommisdd.dresden.de/net3/public/ogc.ashx?NodeId=${node}`,
  layers: [layer],
  formats: ['application/geo+json'],
  coverage: 'complete',
  read: (p) => {
    const label = join(p.name1, p.name2);
    if (!label) return null;
    const stage = val(p.plan_stand);
    return { label: val(p.verf_nr) ? `${label} (${val(p.verf_nr)})` : label, status: inForce(stage) ? 'in-force' : 'in-progress', kind: val(p.verfahrensartdetail) || val(p.verf_art), stage, date: day(p.ab_dat) || day(p.beschl_dat) };
  },
});

/** XPlanungsplattform (deegree/xPlanBox): Bremen und Schleswig-Holstein */
const xplan = (id: string, name: string, attribution: string, license: string, bounds: BplanSource['bounds'], base: string, fallback: BplanStatus): BplanSource => ({
  id,
  name,
  attribution,
  license,
  bounds,
  base,
  layers: ['bp_plan'],
  formats: ['application/geo+json'],
  coverage: 'partial',
  read: (p) => {
    const label = val(p.name) || val(p.xpPlanName);
    if (!label) return null;
    const stage = val(p.rechtsstandWert) || val(p.xpRechtsstand);
    return { label: val(p.nummer) && !label.includes(val(p.nummer)) ? `${label} (${val(p.nummer)})` : label, status: stage ? (inForce(stage) ? 'in-force' : 'in-progress') : fallback, kind: plain(val(p.planArtWert)), stage: plain(stage), date: day(p.inkrafttretensDatum) };
  },
});

export const BPLAN_SOURCES: readonly BplanSource[] = [
  dresden('dd-bplan', 'Bebauungspläne Dresden', 489, 'L354'),
  dresden('dd-vbplan', 'Vorhabenbezogene Bebauungspläne Dresden', 759, 'L575'),
  {
    // Raumordnungskataster: hinkt nach, die Ebenentrennung „in Kraft / Planung“ ist unzuverlässig – Stand aus STATUS und Bekanntmachung
    id: 'sn-rapis-bplan',
    name: 'Bebauungspläne Sachsen (RAPIS)',
    attribution: 'RAPIS Sachsen, Landesdirektion Sachsen',
    license: DL_BY,
    bounds: [11.87, 50.17, 15.04, 51.69],
    base: 'https://rapis.ipm-gis.de/arcgis/services/WMS_BPLAN/MapServer/WMSServer',
    layers: ['3', '1'],
    formats: ['text/xml'],
    coverage: 'partial',
    read: (p) => {
      const label = val(p.NAME);
      if (!label) return null;
      const stage = val(p.STATUS);
      return { label, status: inForce(stage) || val(p.DAT_BEKANN) ? 'in-force' : 'in-progress', kind: val(p.RECHTSGRL), stage, date: val(p.DAT_BEKANN) || val(p.DAT_SATZ) };
    },
  },
  {
    id: 'bb-bplan',
    name: 'Bebauungspläne Brandenburg (PLIS)',
    attribution: 'GL Berlin-Brandenburg',
    license: DL_BY,
    bounds: [11.26, 51.36, 14.77, 53.56],
    base: 'https://plis-bb.de/plisproject/inspire/index.php/geoserver/bebauungsplaene_wms/ows',
    layers: ['bebauungsplaene_wms:bp_rechtswirksam_flaechen'],
    formats: ['application/json'],
    coverage: 'partial',
    read: (p) => (val(p.bp_bez) ? { label: join(p.gemname, p.bp_bez), status: 'in-force', kind: val(p.bp_t_part), stage: val(p.bp_t_ent_g), date: val(p.bp_dat_bek) } : null),
  },
  {
    id: 'mv-bplan',
    name: 'Bebauungspläne Mecklenburg-Vorpommern',
    attribution: 'Land Mecklenburg-Vorpommern, Bauportal MV',
    license: DL_BY,
    bounds: [10.59, 53.11, 14.42, 54.69],
    base: 'https://www.geodaten-mv.de/dienste/bauleitplan_wms',
    layers: ['B_Plan'],
    formats: ['text/plain'],
    coverage: 'partial',
    read: (p) => {
      const label = val(p.anzeigename).replace(/\s+/g, ' ');
      if (!label) return null;
      const stage = val(p.rechtsstand_text);
      return { label, status: inForce(stage) ? 'in-force' : 'in-progress', kind: val(p.planart_text), stage, date: day(p.inkrafttretensdatum), link: val(p.link) };
    },
  },
  {
    id: 'nw-bplan',
    name: 'Bebauungspläne Nordrhein-Westfalen',
    attribution: 'Kommunen in NRW, Bauleitplanung NRW',
    license: 'ohne Bedingungen (laut Dienst)',
    bounds: [5.86, 50.32, 9.46, 52.53],
    base: 'https://www.wms.nrw.de/wms/wms_nw_inspire-bauleitplanung',
    layers: ['LU.SpatialPlan.Bebauungsplaene'],
    formats: ['text/xml'],
    coverage: 'partial',
    read: (p) => {
      const label = join(p.Kommune, [val(p.Nummer).replace(/^_+|_+$/g, ''), val(p.OffiziellerName)].filter(Boolean).join(' '));
      if (!label) return null;
      const stage = val(p.Rechtsstand);
      return { label, status: !stage || inForce(stage) ? 'in-force' : 'in-progress', kind: val(p.Plantyp), stage, date: val(p.DatumdesInkrafttretens), link: val(p.Dokument) };
    },
  },
  xplan('hb-bplan', 'Bebauungspläne Bremen', 'Stadtgemeinde Bremen, Die Senatorin für Bau, Mobilität und Stadtentwicklung', 'CC BY 4.0', [8.48, 53.01, 8.99, 53.23], 'https://hb.xplanungsplattform.de/xplan-wms/services/wms', 'in-force'),
  xplan('hb-bplan-pre', 'Bebauungspläne Bremen (in Aufstellung)', 'Stadtgemeinde Bremen, Die Senatorin für Bau, Mobilität und Stadtentwicklung', 'CC BY 4.0', [8.48, 53.01, 8.99, 53.23], 'https://hb.xplanungsplattform.de/xplan-wms/services/wmspre', 'in-progress'),
  xplan('sh-bplan', 'Bebauungspläne Schleswig-Holstein (XPlanung)', 'Kommunen in Schleswig-Holstein, XPlanungsplattform', 'je Kommune (z. B. dl-de/by-2-0)', [7.87, 53.36, 11.32, 55.06], 'https://sh.xplanungsplattform.de/xplan-wms/services/wms', 'in-force'),
  {
    id: 'th-bplan',
    name: 'Bebauungspläne Thüringen',
    attribution: '© GDI-Th',
    license: 'CC BY 4.0',
    bounds: [9.87, 50.2, 12.66, 51.65],
    base: 'https://www.geoproxy.geoportal-th.de/geoproxy/services/kommunal/komm_wms',
    layers: ['komm_bp'],
    formats: ['text/xml'],
    coverage: 'partial',
    read: (p) => {
      const label = join(p.Gemeinde, val(p.Name).replace(/\s+/g, ' '));
      if (!val(p.Name)) return null;
      const stage = val(p.Rechtsstand_Beschreibung);
      return { label, status: !stage || inForce(stage) ? 'in-force' : 'in-progress', kind: val(p.Planart_Beschreibung), stage: plain(stage), date: day(p.Datum_Rechtskraft), link: val(p.Planunterlagen) };
    },
  },
];

export function bplanSourcesAt(at: LonLat): BplanSource[] {
  return BPLAN_SOURCES.filter((s) => at[0] >= s.bounds[0] && at[0] <= s.bounds[2] && at[1] >= s.bounds[1] && at[1] <= s.bounds[3]);
}

/** Messstellen: Schwerpunkt, dazu vier Stellen gleichmäßig über den Rand verteilt, je ein Fünftel zum Schwerpunkt hin eingerückt */
export function bplanProbes(at: LonLat, plot?: LonLat[]): LonLat[] {
  const out: LonLat[] = [at];
  if (!plot || plot.length < 3) return out;
  const n = Math.min(4, plot.length);
  for (let i = 0; i < n; i++) {
    const q = plot[Math.floor((i * plot.length) / n)]!;
    out.push([q[0] + (at[0] - q[0]) * 0.2, q[1] + (at[1] - q[1]) * 0.2]);
  }
  return out;
}

export interface BplanResult {
  hits: PlanningHit[];
  checked: { layerId: string; layerName: string; ok: boolean }[];
  /** Abdeckung der beantworteten Dienste: none = kein Dienst für den Ort (oder keiner erreichbar) */
  coverage: 'complete' | 'partial' | 'none';
  sources: { id: string; attribution: string; license: string }[];
}

const STATUS_TEXT: Record<BplanStatus, string> = { 'in-force': 'in Kraft', 'in-progress': 'im Verfahren' };

function hitOf(s: BplanSource, r: BplanRead, share: PlanningHit['share']): PlanningHit {
  const details = [
    { key: 'Stand', value: r.stage || STATUS_TEXT[r.status] },
    ...(r.kind ? [{ key: 'Art', value: r.kind }] : []),
    ...(r.date ? [{ key: r.status === 'in-force' ? 'in Kraft seit' : 'Datum', value: r.date }] : []),
  ];
  return { layerId: s.id, layerName: s.name, group: 'planning', label: r.label, details, status: r.status, share, ...(r.link && /^https?:\/\//.test(r.link) ? { link: r.link } : {}) };
}

/** alle Dienste am Ort abfragen; ein Plan zählt einmal */
export async function bplansAt(deps: SiteDeps, at: LonLat, plot?: LonLat[]): Promise<BplanResult> {
  const sources = bplanSourcesAt(at);
  const probes = bplanProbes(at, plot);
  const answers = await Promise.all(
    sources.map(async (s) => {
      const per = await Promise.all(probes.map((p) => getFeatureInfoAny(deps, { base: s.base, layers: s.layers, at: p, halfM: 3 }, s.formats)));
      return { s, per };
    }),
  );
  const hits: PlanningHit[] = [];
  const seen = new Set<string>();
  const key = (label: string) => label.toLowerCase().replace(/[^a-z0-9äöüß]+/g, '');
  // antwortet ein vollständiger Dienst (Stadt), gilt nur er: der Landesdienst führt dieselben Pläne unter anderem Namen und hinkt nach
  const complete = answers.some(({ s, per }) => s.coverage === 'complete' && per.some((x) => x !== null));
  for (const { s, per } of answers) {
    if (complete && s.coverage !== 'complete') continue;
    // der Schwerpunkt entscheidet über „ganz“; Treffer nur am Rand sind Teilflächen
    const found = new Map<string, { r: BplanRead; centre: boolean }>();
    per.forEach((fs: InfoFeature[] | null, i) => {
      for (const f of fs ?? []) {
        const r = s.read(f.properties);
        if (!r) continue;
        const cur = found.get(r.label);
        if (cur) cur.centre ||= i === 0;
        else found.set(r.label, { r, centre: i === 0 });
      }
    });
    for (const { r, centre } of found.values()) {
      if (seen.has(key(r.label))) continue;
      seen.add(key(r.label));
      hits.push(hitOf(s, r, centre ? 'site' : 'part'));
    }
  }
  const ok = answers.filter(({ per }) => per.some((x) => x !== null));
  return {
    hits: hits.slice(0, 6),
    checked: answers.map(({ s, per }) => ({ layerId: s.id, layerName: s.name, ok: per.some((x) => x !== null) })),
    coverage: ok.some(({ s }) => s.coverage === 'complete') ? 'complete' : ok.length ? 'partial' : 'none',
    sources: ok.map(({ s }) => ({ id: s.id, attribution: s.attribution, license: s.license })),
  };
}
