// Bodenrichtwerte am Grundstück (Dok. 56 §1b und §4.1): aktueller Wert mit Art der Nutzung, Entwicklungszustand, WGFZ, Beitragsrecht
// und – wo der Dienst ältere Jahrgänge anbietet – die Zeitreihe. Abfrage per GetFeatureInfo, geprüft 18.11.2026:
// - Sachsen: BORIS boris_<Jahr> (2018–2026), Layer brw_bauland_<Jahr> und brw_massnahme_<Jahr>, text/plain. Viele
//   Gutachterausschüsse (z. B. Dresden) beschließen nur alle zwei Jahre – Jahre ohne Wert fehlen in der Reihe.
// - Berlin: brw<Jahr> (2018–2026), application/json.
// - NRW: BORIS-NRW wms_nw_brw (nur aktueller Stand), text/xml.
import { datasetYear, YEAR_SOURCES } from '../datasetYears.js';
import { getFeatureInfo, type InfoFeature } from './featureInfo.js';
import type { LandValue, LandValues, LonLat, SiteDeps, SiteSource } from './types.js';

type Region = 'SN' | 'BE' | 'NW';

const SOURCES: Record<Region, SiteSource> = {
  SN: { id: 'boris-sn', name: 'BORIS Sachsen', attribution: '© Gutachterausschüsse Sachsen, GeoSN', license: 'Datenlizenz Deutschland – Namensnennung 2.0', url: 'https://www.boris.sachsen.de' },
  BE: { id: 'boris-be', name: 'Bodenrichtwerte Berlin', attribution: 'Geoportal Berlin / Bodenrichtwerte', license: 'Datenlizenz Deutschland – Zero 2.0', url: 'https://fbinter.stadt-berlin.de' },
  NW: { id: 'boris-nw', name: 'BORIS-NRW', attribution: 'Gutachterausschüsse NRW, BORIS-NRW', license: 'Datenlizenz Deutschland – Zero 2.0', url: 'https://www.boris.nrw.de' },
};

/** grobe Rechtecke wie im Kartenkatalog (das Rechteck ist nur ein Vorfilter, der Dienst entscheidet) */
const BOUNDS: Record<Region, [number, number, number, number]> = {
  SN: [11.87, 50.17, 15.04, 51.69],
  BE: [13.08, 52.33, 13.77, 52.68],
  NW: [5.86, 50.32, 9.46, 52.53],
};

export function landValueRegions(at: LonLat): Region[] {
  return (Object.keys(BOUNDS) as Region[]).filter((r) => {
    const b = BOUNDS[r];
    return at[0] >= b[0] && at[0] <= b[2] && at[1] >= b[1] && at[1] <= b[3];
  });
}

const clean = (v: string | undefined) => {
  const s = (v ?? '').trim();
  return s && s !== 'Null' && s !== '-' ? s : undefined;
};
const euro = (v: string | undefined) => {
  const s = clean(v);
  if (!s) return undefined;
  const n = Number(s.replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : undefined;
};
const isoToDe = (s: string | undefined) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s ?? '');
  return m ? `${m[3]}.${m[2]}.${m[1]}` : s;
};

/** Sachsen (MapServer text/plain): ein Merkmal aus brw_bauland bzw. brw_massnahme */
export function landValueFromSn(f: InfoFeature, year: number): LandValue | null {
  const p = f.properties;
  const value = euro(p.BODENRICHTWERT_TEXT);
  if (!value) return null;
  const use = [clean(p.NUTZUNG_TEXT), clean(p.ERGAENZENDENUTZUNG_TEXT)].filter(Boolean).join(', ');
  const red = /massnahme/.test(f.layer) ? clean(p.VERFAHRENSZUSTAND_TEXT) ?? 'städtebauliches Maßnahmegebiet' : clean(p.VERFAHRENSZUSTAND_TEXT);
  return {
    value,
    year,
    stand: clean(p.STICHTAG_TXT) ?? `01.01.${year}`,
    ...(use ? { use } : {}),
    ...(clean(p.ENTWICKLUNGSZUSTAND_TEXT) ? { development: clean(p.ENTWICKLUNGSZUSTAND_TEXT) } : {}),
    ...(clean(p.WRGESCHOSSFLAECHENZAHL_TEXT) ? { wgfz: clean(p.WRGESCHOSSFLAECHENZAHL_TEXT) } : {}),
    ...(clean(p.BRZ_TEXT) ? { contribution: clean(p.BRZ_TEXT) } : {}),
    ...(red ? { redevelopment: red } : {}),
    ...(clean(p.BODENRICHTWERTNUMMER) ? { zone: clean(p.BODENRICHTWERTNUMMER) } : {}),
    ...(clean(p.GA_POST_NAME) ? { committee: clean(p.GA_POST_NAME) } : {}),
    ...(clean(p.UMRECHNUNGSTABELLEN) ? { link: `https://${clean(p.UMRECHNUNGSTABELLEN)!.replace(/^https?:\/\//, '')}` } : {}),
  };
}

/** Berlin (GeoServer JSON) */
export function landValueFromBe(f: InfoFeature, year: number): LandValue | null {
  const p = f.properties;
  const value = euro(p['Bodenrichtwert (in EURO/m²)']);
  if (!value) return null;
  return {
    value,
    year,
    stand: clean(p.Stichtag) ?? `01.01.${year}`,
    ...(clean(p['Art der Nutzung']) ? { use: clean(p['Art der Nutzung']) } : {}),
    ...(clean(p['Wertrelevante Geschossfläche']) ? { wgfz: clean(p['Wertrelevante Geschossfläche']) } : {}),
    ...(clean(p['Beitragsrechtlicher Zustand']) ? { contribution: clean(p['Beitragsrechtlicher Zustand']) } : {}),
    ...(clean(p['Sanierungs- oder Entwicklungszusatz']) ? { redevelopment: clean(p['Sanierungs- oder Entwicklungszusatz']) } : {}),
    ...(clean(p.Bodenrichtwertnummer) ? { zone: clean(p.Bodenrichtwertnummer) } : {}),
    committee: 'Gutachterausschuss für Grundstückswerte in Berlin',
    ...(clean(p['GFZ-Umrechnungskoeffizienten']) ? { link: clean(p['GFZ-Umrechnungskoeffizienten']) } : {}),
  };
}

const NW_USE: Record<string, string> = { W: 'Wohnbaufläche', MI: 'gemischte Baufläche', M: 'gemischte Baufläche', MK: 'Kerngebiet', G: 'gewerbliche Baufläche', GE: 'Gewerbegebiet', S: 'Sonderbaufläche', WA: 'allgemeines Wohngebiet', WR: 'reines Wohngebiet' };

/** NRW (ArcGIS-WMS text/xml) */
export function landValueFromNw(f: InfoFeature): LandValue | null {
  const p = f.properties;
  const value = euro(p.BRW);
  if (!value) return null;
  const stand = isoToDe(clean(p.STAG)) ?? '';
  const year = Number(/(\d{4})/.exec(clean(p.STAG) ?? '')?.[1] ?? new Date().getFullYear());
  const nuta = clean(p.NUTA);
  return {
    value,
    year,
    stand,
    ...(nuta ? { use: NW_USE[nuta] ? `${nuta} – ${NW_USE[nuta]}` : nuta } : {}),
    ...(clean(p.ENTW) === 'B' ? { development: 'Baureifes Land' } : {}),
    ...(clean(p.GFZ) ? { wgfz: clean(p.GFZ) } : {}),
    ...(clean(p.BEIT) === '1' ? { contribution: 'beitragsfrei' } : clean(p.BEIT) === '3' ? { contribution: 'beitragspflichtig' } : {}),
    ...(clean(p.BRWZNR) ? { zone: clean(p.BRWZNR) } : {}),
    ...(clean(p.GABE) ? { committee: clean(p.GABE) } : {}),
    ...(clean(p.UDOK_URL) ? { link: clean(p.UDOK_URL) } : {}),
  };
}

async function snYear(deps: SiteDeps, at: LonLat, year: number): Promise<LandValue | null | undefined> {
  const base = `https://www.landesvermessung.sachsen.de/fp/httpproxy/svcdep/wms/boris_${year}`;
  const res = await getFeatureInfo(deps, { base, layers: [`brw_bauland_${year}`, `brw_massnahme_${year}`], at, format: 'text/plain', featureCount: 3 });
  if (!res) return undefined; // Dienst nicht erreichbar
  for (const f of res) {
    const v = landValueFromSn(f, year);
    if (v) return v;
  }
  return null;
}

async function beYear(deps: SiteDeps, at: LonLat, year: number): Promise<LandValue | null | undefined> {
  const res = await getFeatureInfo(deps, { base: `https://gdi.berlin.de/services/wms/brw${year}`, layers: [`brw${year}`], at, format: 'application/json', featureCount: 3 });
  if (!res) return undefined;
  for (const f of res) {
    const v = landValueFromBe(f, year);
    if (v) return v;
  }
  return null;
}

async function nwCurrent(deps: SiteDeps, at: LonLat): Promise<LandValue | null | undefined> {
  // Wohnbau mehrgeschossig (17), ein-/zweigeschossig (14), Gewerbe (20), Mischgebiet/Kerngebiet (15/18/21)
  let reachable = false;
  for (const layer of ['17', '14', '15', '18', '20', '21']) {
    const res = await getFeatureInfo(deps, { base: 'https://www.wms.nrw.de/boris/wms_nw_brw', layers: [layer], at, format: 'text/xml', featureCount: 1 });
    if (!res) continue;
    reachable = true;
    for (const f of res) {
      const v = landValueFromNw(f);
      if (v) return v;
    }
  }
  return reachable ? null : undefined;
}

/** mittlere jährliche Änderung zwischen erstem und letztem Wert der Reihe */
export function changePerYear(series: { year: number; value: number }[]): number | undefined {
  if (series.length < 2) return undefined;
  const a = series[0]!;
  const b = series[series.length - 1]!;
  const years = b.year - a.year;
  if (years <= 0 || a.value <= 0) return undefined;
  return Math.round((Math.pow(b.value / a.value, 1 / years) - 1) * 1000) / 1000;
}

export async function landValuesAt(deps: SiteDeps, at: LonLat): Promise<LandValues> {
  const region = landValueRegions(at)[0];
  if (!region) return { series: [], source: SOURCES.SN, unavailable: true };
  if (region === 'NW') {
    const v = await nwCurrent(deps, at);
    if (v === undefined) throw new Error('BORIS-NRW nicht erreichbar');
    return { ...(v ? { current: v } : {}), series: v ? [{ year: v.year, value: v.value }] : [], source: { ...SOURCES.NW, ...(v ? { stand: v.stand } : {}) } };
  }
  const id = region === 'SN' ? 'sn-brw' : 'be-brw';
  const last = datasetYear(id);
  const first = YEAR_SOURCES[id]!.first;
  const years = Array.from({ length: last - first + 1 }, (_, i) => first + i);
  const one = region === 'SN' ? snYear : beYear;
  const results = await Promise.all(years.map((y) => one(deps, at, y)));
  if (results[results.length - 1] === undefined && results.every((r) => r === undefined)) throw new Error(`${SOURCES[region].name} nicht erreichbar`);
  const values = results.map((r, i) => ({ y: years[i]!, r })).filter((x): x is { y: number; r: LandValue } => !!x.r);
  const series = values.map((x) => ({ year: x.y, value: x.r.value }));
  const current = values[values.length - 1]?.r;
  return {
    ...(current ? { current } : {}),
    series,
    ...(changePerYear(series) !== undefined ? { changePa: changePerYear(series) } : {}),
    source: { ...SOURCES[region], ...(current ? { stand: current.stand } : {}) },
  };
}
