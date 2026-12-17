// Bodenrichtwerte am Grundstück (Dok. 56 §1b und §4.1): aktueller Wert mit Art der Nutzung, Entwicklungszustand, WGFZ, Beitragsrecht
// und – wo der Dienst ältere Jahrgänge anbietet – die Zeitreihe. Abfrage per GetFeatureInfo, geprüft 18.11.2026:
// - Sachsen: BORIS boris_<Jahr> (2018–2026), Layer brw_bauland_<Jahr> und brw_massnahme_<Jahr>, text/plain. Viele
//   Gutachterausschüsse (z. B. Dresden) beschließen nur alle zwei Jahre – Jahre ohne Wert fehlen in der Reihe.
// - Berlin: brw<Jahr> (2018–2026), application/json.
// - NRW: BORIS-NRW wms_nw_brw (nur aktueller Stand), text/xml.
import { datasetYear, YEAR_SOURCES } from '../datasetYears.js';
import type { LandValue, LandValues, LonLat, ManualLandValue, SiteDeps, SiteSource } from './types.js';
import { statesNear, type StateCode } from '../germanStates.js';
import { featureInfoUrl, getFeatureInfo, parseGml, type InfoFeature } from './featureInfo.js';

type Region = 'SN' | 'BE' | 'NW' | 'NI' | 'HB' | 'HH' | 'HE' | 'BB' | 'TH' | 'MV' | 'ST' | 'RP';

const DLBY = 'Datenlizenz Deutschland – Namensnennung 2.0';
const SOURCES: Record<Region, SiteSource> = {
  SN: { id: 'boris-sn', name: 'BORIS Sachsen', attribution: '© Gutachterausschüsse Sachsen, GeoSN', license: DLBY, url: 'https://www.boris.sachsen.de' },
  BE: { id: 'boris-be', name: 'Bodenrichtwerte Berlin', attribution: 'Geoportal Berlin / Bodenrichtwerte', license: 'Datenlizenz Deutschland – Zero 2.0', url: 'https://fbinter.stadt-berlin.de' },
  NW: { id: 'boris-nw', name: 'BORIS-NRW', attribution: 'Gutachterausschüsse NRW, BORIS-NRW', license: 'Datenlizenz Deutschland – Zero 2.0', url: 'https://www.boris.nrw.de' },
  NI: { id: 'boris-ni', name: 'BORIS Niedersachsen', attribution: '© Gutachterausschüsse für Grundstückswerte Niedersachsen, LGLN', license: DLBY, url: 'https://immobilienmarkt.niedersachsen.de' },
  HB: { id: 'boris-hb', name: 'BORIS Bremen', attribution: '© Gutachterausschüsse für Grundstückswerte Bremen und Bremerhaven, LGLN', license: DLBY, url: 'https://immobilienmarkt.niedersachsen.de/bodenrichtwerte?lang=de&bundesland=hb' },
  HH: { id: 'boris-hh', name: 'Bodenrichtwerte Hamburg', attribution: '© Gutachterausschuss für Grundstückswerte Hamburg, LGV', license: DLBY, url: 'https://www.geoportal-hamburg.de/boris' },
  HE: { id: 'boris-he', name: 'BORIS Hessen', attribution: '© Zentrale Geschäftsstelle der Gutachterausschüsse Hessen, HVBG', license: 'frei nutzbar mit Quellenangabe', url: 'https://www.boris.hessen.de' },
  BB: { id: 'boris-bb', name: 'BORIS Brandenburg', attribution: '© Gutachterausschüsse Brandenburg, LGB', license: DLBY, url: 'https://www.boris-brandenburg.de' },
  TH: { id: 'boris-th', name: 'BORIS Thüringen', attribution: '© GDI-Th, Gutachterausschüsse Thüringen', license: 'CC BY 4.0', url: 'https://www.geoportal-th.de/de-de/Bodenrichtwerte' },
  MV: { id: 'boris-mv', name: 'Bodenrichtwerte Mecklenburg-Vorpommern', attribution: '© Gutachterausschüsse Mecklenburg-Vorpommern, LAiV', license: 'CC BY 4.0', url: 'https://www.geoportal-mv.de/bodenrichtwerte' },
  RP: { id: 'boris-d-rp', name: 'BORIS-D (Rheinland-Pfalz)', attribution: `© Daten der Gutachterausschüsse für Grundstückswerte ${new Date().getFullYear()}, www.bodenrichtwerte-boris.de`, license: DLBY, url: 'https://www.bodenrichtwerte-boris.de' },
  ST: { id: 'boris-st', name: 'Bodenrichtwerte Sachsen-Anhalt', attribution: '© Gutachterausschuss für Grundstückswerte Sachsen-Anhalt, LVermGeo', license: DLBY, url: 'https://www.lvermgeo.sachsen-anhalt.de/de/bodenrichtwerte.html' },
};

/**
 * Länder ohne nutzbaren Dienst (Recherche 17.12.2026, Dok. 128 §C1): Saarland nur mit Vertrag beim LVGL, SH/BW/BY nur
 * Auskunftsportale (BY gebührenpflichtig). Auch BORIS-D lässt diese vier „auf Grund rechtlicher Rahmenbedingungen“ im WMS aus.
 * Hier stehen das Landesportal und BORIS-D am Punkt zum Nachsehen; den Wert trägt man im Projekt selbst ein.
 */
const PORTALS: Partial<Record<StateCode, SiteSource>> = {
  SL: { id: 'boris-sl', name: 'Geoportal Saarland – Bodenrichtwerte', attribution: 'Gutachterausschüsse Saarland', license: '', url: 'https://geoportal.saarland.de/article/Bodenrichtwerte' },
  SH: { id: 'boris-sh', name: 'VBORIS Schleswig-Holstein', attribution: 'Gutachterausschüsse Schleswig-Holstein', license: '', url: 'https://danord.gdi-sh.de/viewer/resources/apps/VBORIS/index.html?lang=de' },
  BW: { id: 'boris-bw', name: 'BORIS-BW', attribution: 'Gutachterausschüsse Baden-Württemberg', license: '', url: 'https://www.gutachterausschuesse-bw.de/borisbw/' },
  BY: { id: 'boris-by', name: 'BORIS-Bayern', attribution: 'Gutachterausschüsse Bayern', license: 'gebührenpflichtig', url: 'https://www.boris-bayern.de/' },
};

/** BORIS-D (map.apps) am Punkt öffnen: center=Länge,Breite,EPSG-Code */
export const borisDViewUrl = (at: LonLat) => `https://www.bodenrichtwerte-boris.de/boris-d/?lang=de&center=${at[0].toFixed(6)},${at[1].toFixed(6)},4326&lod=16`;

/** grobe Rechtecke wie im Kartenkatalog (das Rechteck ist nur ein Vorfilter, der Dienst entscheidet) */
const BOUNDS: Record<'SN' | 'BE' | 'NW', [number, number, number, number]> = {
  SN: [11.87, 50.17, 15.04, 51.69],
  BE: [13.08, 52.33, 13.77, 52.68],
  NW: [5.86, 50.32, 9.46, 52.53],
};

const REGIONS = new Set<string>(Object.keys(SOURCES));

/** Länder am Punkt, für die ein Bodenrichtwertdienst angebunden ist (Land am Punkt zuerst, dann Nachbarn im 300-m-Saum) */
export function landValueRegions(at: LonLat): Region[] {
  const { state, near } = statesNear(at, 300);
  const list = [state, ...near].filter((s): s is StateCode => !!s && REGIONS.has(s)) as Region[];
  // ohne Ländergrenzen (Test, Ausland am Rand): die alten Rechtecke
  for (const r of Object.keys(BOUNDS) as (keyof typeof BOUNDS)[]) {
    const b = BOUNDS[r];
    if (!list.length && at[0] >= b[0] && at[0] <= b[2] && at[1] >= b[1] && at[1] <= b[3]) list.push(r);
  }
  return [...new Set(list)];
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

// ---------------------------------------------------------------------------------------------------------------------------
// AdV-Modell (BRM/BORIS-GML): NI, HB, HE (BORIS 2.0, Buchstaben-Codes) und BB, ST (BRM 3.0, Zahlen-Codes) liefern dieselben
// Feldnamen. Geprüft 17.12.2026 an Hannover, Bremen, Bremerhaven, Frankfurt, Potsdam, Magdeburg.

const ENTW: Record<string, string> = {
  B: 'Baureifes Land', R: 'Rohbauland', E: 'Bauerwartungsland', LF: 'Fläche der Land- oder Forstwirtschaft', SF: 'Sonstige Fläche',
  '1000': 'Baureifes Land', '2000': 'Rohbauland', '3000': 'Bauerwartungsland', '4000': 'Fläche der Land- oder Forstwirtschaft', '5000': 'Sonstige Fläche',
};
const BEIT: Record<string, string> = {
  '1': 'beitragsfrei', '2': 'erschließungsbeitragsfrei, abgabenpflichtig nach KAG', '3': 'beitragspflichtig',
  '1000': 'beitragsfrei', '2000': 'erschließungsbeitragsfrei, abgabenpflichtig nach KAG', '3000': 'beitragspflichtig',
};
const ART: Record<string, string> = {
  ...NW_USE, MD: 'Dorfgebiet', MU: 'urbanes Gebiet', WS: 'Kleinsiedlungsgebiet', WB: 'besonderes Wohngebiet', GI: 'Industriegebiet',
  SE: 'Sondergebiet Erholung', SO: 'Sondergebiet', LW: 'Landwirtschaft', A: 'Acker', GR: 'Grünland', F: 'Forst',
};
const ERG: Record<string, string> = { EFH: 'Ein- und Zweifamilienhäuser', MFH: 'Mehrfamilienhäuser', GH: 'Geschäftshäuser', WGH: 'Wohn- und Geschäftshäuser', BGH: 'Büro- und Geschäftshäuser', RH: 'Reihenhäuser', DH: 'Doppelhäuser' };

const isoYear = (s: string | undefined) => Number(/(\d{4})/.exec(s ?? '')?.[1] ?? NaN);
const baureif = (v: LandValue) => v.development === 'Baureifes Land';

/** ein Merkmal aus BORIS-/BRM-GML (Feldnamen ohne Namensraum, wie parseGml sie liefert) */
export function landValueFromAdv(f: InfoFeature, committee?: string): LandValue | null {
  const p = f.properties;
  const value = euro(p.bodenrichtwert?.replace(/\.0+$/, ''));
  if (!value) return null;
  const stichtag = clean(p.stichtag);
  const year = isoYear(stichtag);
  const art = clean(p.art);
  const erg = clean(p.ergaenzung);
  const use = art ? [ART[art] ? `${art} – ${ART[art]}` : art, erg ? ERG[erg] ?? erg : undefined].filter(Boolean).join(', ') : undefined;
  const entw = clean(p.entwicklungszustand);
  const beit = clean(p.beitragsAbgabenrechtlicherZustand) ?? clean(p.beitragsrechtlicherZustand);
  const gfz = clean(p.wertrelevanteGeschossflaechenzahl) ?? clean(p.geschossflaechenzahl) ?? (p.wert && /^\d+(\.\d+)?$/.test(p.wert) && Number(p.wert) < 20 ? p.wert : undefined);
  const zone = clean(p.bodenrichtwertNummer);
  const name = clean(p.bodenrichtwertzoneName);
  return {
    value,
    year: Number.isFinite(year) ? year : new Date().getFullYear(),
    stand: isoToDe(stichtag) ?? '',
    ...(use ? { use } : {}),
    ...(entw ? { development: ENTW[entw] ?? entw } : {}),
    ...(gfz ? { wgfz: gfz.replace('.', ',') } : {}),
    ...(beit ? { contribution: BEIT[beit] ?? beit } : {}),
    ...(zone ? { zone: name && !/^(Zone\s|\d+$)/.test(name) ? `${zone} (${name})` : zone } : {}),
    ...(committee ? { committee } : {}),
  };
}

/** Thüringen (deegree-Proxy, text/plain): `_featuremember_$#$FELD=Wert$#$…` je Zeile */
export function parseThPlain(text: string): InfoFeature[] | null {
  if (!/_featuremember_/.test(text)) return /<xml|^\s*$/.test(text) ? [] : null;
  return text
    .split(/\r?\n/)
    .filter((l) => l.startsWith('_featuremember_'))
    .map((l) => ({ layer: '', properties: Object.fromEntries(l.split('$#$').slice(1).map((kv) => [kv.slice(0, kv.indexOf('=')), kv.slice(kv.indexOf('=') + 1)])) }));
}

export function landValueFromTh(f: InfoFeature): LandValue | null {
  const p = f.properties;
  const value = euro(p.BODENRICHTWERT);
  if (!value) return null;
  const use = [clean(p.NUTZUNG_ART), clean(p.NUTZUNG_ERGAENZUNG)].filter(Boolean).join(', ');
  return {
    value,
    year: isoYear(p.STICHTAG) || new Date().getFullYear(),
    stand: isoToDe(clean(p.STICHTAG)) ?? '',
    ...(use ? { use } : {}),
    ...(clean(p.ENTWICKLUNGSZUSTAND) ? { development: clean(p.ENTWICKLUNGSZUSTAND)!.replace(/\s*\([A-Z]+\)$/, '') } : {}),
    ...(clean(p.BEITRAGSRECHTLICHERZUSTAND) ? { contribution: clean(p.BEITRAGSRECHTLICHERZUSTAND)!.replace(/\s*\(\w+\)$/, '') } : {}),
    ...(clean(p.BODENRICHTWERTNUMMER) ? { zone: clean(p.BODENRICHTWERTZONENAME) ? `${clean(p.BODENRICHTWERTNUMMER)} (${clean(p.BODENRICHTWERTZONENAME)})` : clean(p.BODENRICHTWERTNUMMER) } : {}),
    ...(clean(p.GUTACHTERAUSSCHUSSBEZEICHNUNG) ? { committee: clean(p.GUTACHTERAUSSCHUSSBEZEICHNUNG) } : {}),
  };
}

/** Mecklenburg-Vorpommern (MapServer text/plain, Kurzfelder) */
export function landValueFromMv(f: InfoFeature): LandValue | null {
  const p = f.properties;
  const value = euro(p.brwkon);
  if (!value) return null;
  const stand = clean(p.stag) ?? '';
  const art = clean(p.anukuerzel);
  const use = [clean(p.class), art ? (ART[art] ? `${art} – ${ART[art]}` : art) : undefined].filter(Boolean).join(', ');
  const gfz = /([\d,.]+)/.exec(clean(p.wgfkon) ?? '')?.[1];
  const ewz = clean(p.ewzkuerzel);
  const baz = clean(p.bazkuerzel);
  return {
    value,
    year: Number(/(\d{4})/.exec(stand)?.[1] ?? new Date().getFullYear()),
    stand,
    ...(use ? { use } : {}),
    ...(ewz ? { development: ENTW[ewz] ?? ewz } : {}),
    ...(gfz ? { wgfz: gfz } : {}),
    ...(baz ? { contribution: baz === 'frei' ? 'beitragsfrei' : baz === 'pflichtig' ? 'beitragspflichtig' : baz } : {}),
    ...(clean(p.otn) ? { zone: clean(p.otn) } : {}),
    ...(clean(p.gas_name) ? { committee: clean(p.gas_name) } : {}),
  };
}

/** Hamburg (WFS lgv_brw_zoniert_alle): je Zone mehrere Gruppen (EFH, MFH, Läden, Büro …) über alle Jahrgänge */
export function landValueFromHh(f: InfoFeature): (LandValue & { group: string }) | null {
  const p = f.properties;
  const value = euro(p.richtwert_euro?.replace(/\.(\d{1,2})$/, ',$1'));
  const year = Number(p.jahrgang);
  if (!value || !year) return null;
  return {
    value: Math.round(value),
    year,
    stand: `01.01.${year}`,
    group: clean(p.nutzung_ergaenzung) ?? '',
    ...(clean(p.nutzung_kombiniert) ? { use: [clean(p.nutzung) ? `${clean(p.nutzung)} – ${ART[clean(p.nutzung)!] ?? clean(p.nutzung)}` : undefined, clean(p.nutzung_kombiniert)].filter(Boolean).join(', ') } : {}),
    ...(clean(p.entwicklungszustand) ? { development: clean(p.entwicklungszustand)!.replace(/^[A-Z]+\s/, '') } : {}),
    ...(clean(p.geschossfl_zahl) ? { wgfz: clean(p.geschossfl_zahl)!.replace(/\.?0+$/, '').replace('.', ',') } : {}),
    ...(clean(p.beitragszustand) ? { contribution: /frei/.test(p.beitragszustand!) ? 'beitragsfrei' : clean(p.beitragszustand) } : {}),
    ...(clean(p.richtwertnummer) ? { zone: clean(p.richtwertnummer) } : {}),
    committee: 'Gutachterausschuss für Grundstückswerte in Hamburg',
  };
}

/** Wohnungsbau zuerst: Mehrfamilienhaus vor Wohn-/Geschäftshaus vor Einfamilienhaus, dann der Rest */
const HH_PREF = ['MFH', 'WGH', 'GH', 'EFH', 'BH', 'LAD'];
const hhRank = (g: string) => (HH_PREF.indexOf(g) < 0 ? 99 : HH_PREF.indexOf(g));

const UA = { 'User-Agent': 'Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/130 Safari/537.36' };
async function getText(deps: SiteDeps, url: string): Promise<string | null> {
  try {
    const r = await deps.fetch(url, { headers: UA, signal: AbortSignal.timeout(deps.timeoutMs) });
    return r.ok ? await r.text() : null;
  } catch {
    return null;
  }
}

/** WFS 2.0 GetFeature am Punkt (BBOX ±1 m, Achsen lat/lon); wfs:member wird wie featureMember gelesen */
async function wfsAt(deps: SiteDeps, base: string, typeName: string, at: LonLat, count = 50): Promise<InfoFeature[] | null> {
  const d = 0.00001;
  const q = new URLSearchParams({ SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', TYPENAMES: typeName, COUNT: String(count), BBOX: `${at[1] - d},${at[0] - d},${at[1] + d},${at[0] + d},urn:ogc:def:crs:EPSG::4326` });
  const t = await getText(deps, `${base}?${q}`);
  if (!t || /ExceptionReport/.test(t)) return null;
  return parseGml(t.replace(/<(\/?)wfs:member>/g, '<$1gml:featureMember>'));
}

/** erstes baureifes Merkmal, sonst das erste überhaupt */
function pick(values: (LandValue | null)[]): LandValue | null {
  const ok = values.filter((v): v is LandValue => !!v);
  return ok.find(baureif) ?? ok[0] ?? null;
}

async function advWms(deps: SiteDeps, base: string, layers: string[], at: LonLat, committee?: string): Promise<LandValue[] | undefined> {
  const res = await getFeatureInfo(deps, { base, layers, at, format: 'text/xml', halfM: 1, featureCount: 50, mapFormat: 'image/png' });
  if (!res) return undefined;
  return res.map((f) => landValueFromAdv(f, committee)).filter((v): v is LandValue => !!v);
}

/** Ergebnis eines Landes: aktueller Wert und – wo der Dienst mehrere Jahrgänge kennt – die Reihe; undefined = Dienst nicht erreichbar */
type Found = { current: LandValue | null; series?: { year: number; value: number }[] } | undefined;

const thisYear = () => new Date().getFullYear();

async function niLike(deps: SiteDeps, at: LonLat, base: string): Promise<Found> {
  const v = await advWms(deps, base, ['Bauland'], at);
  return v === undefined ? undefined : { current: pick(v) };
}

async function stCurrent(deps: SiteDeps, at: LonLat): Promise<Found> {
  for (const y of [thisYear() + 1, thisYear(), thisYear() - 1]) {
    const v = await advWms(deps, `https://www.geodatenportal.sachsen-anhalt.de/ows_st_lvermgeo_brw${y}`, ['Bauland'], at);
    if (v !== undefined) return { current: pick(v) };
  }
  return undefined;
}

async function heCurrent(deps: SiteDeps, at: LonLat): Promise<Found> {
  for (const y of [thisYear() + 1, thisYear(), thisYear() - 1, thisYear() - 2]) {
    const res = await wfsAt(deps, `https://www.gds.hessen.de/wfs2/boris/cgi-bin/brw/${y}/wfs`, 'boris:BR_BodenrichtwertZonal', at);
    if (res) return { current: pick(res.map((f) => landValueFromAdv(f))) };
  }
  return undefined;
}

/** Brandenburg: Jahrgänge brw_<Jahr> in einer Abfrage, das Jahr steht im Stichtag */
async function bbSeries(deps: SiteDeps, at: LonLat): Promise<Found> {
  const last = thisYear() + 1;
  for (const top of [last, last - 1, last - 2]) {
    const layers = Array.from({ length: top - 2018 + 1 }, (_, i) => `brw_${2018 + i}`);
    const v = await advWms(deps, 'https://isk.geobasis-bb.de/ows/boris_wms', layers, at);
    if (v === undefined) continue;
    const byYear = new Map<number, LandValue>();
    for (const x of v.filter(baureif).length ? v.filter(baureif) : v) if (!byYear.has(x.year)) byYear.set(x.year, x);
    const years = [...byYear.keys()].sort((a, b) => a - b);
    return { current: byYear.get(years[years.length - 1]!) ?? null, series: years.map((y) => ({ year: y, value: byYear.get(y)!.value })) };
  }
  return undefined;
}

async function thCurrent(deps: SiteDeps, at: LonLat): Promise<Found> {
  const t = await getText(deps, featureInfoUrlTh(at));
  const res = t === null ? null : parseThPlain(t);
  return res ? { current: pick(res.map(landValueFromTh)) } : undefined;
}
const featureInfoUrlTh = (at: LonLat) => featureInfoUrl({ base: 'https://www.geoproxy.geoportal-th.de/geoproxy/services/boris/boris_wms?client=boris', layers: ['BODENRICHTWERTZONE_aktuell'], at, format: 'text/plain', halfM: 1, featureCount: 10 });

async function mvCurrent(deps: SiteDeps, at: LonLat): Promise<Found> {
  const res = await getFeatureInfo(deps, { base: 'https://www.geodaten-mv.de/dienste/bodenrichtwerte_wms', layers: ['bodenrichtwerte'], at, format: 'text/plain', halfM: 1, featureCount: 10 });
  return res ? { current: pick(res.map(landValueFromMv)) } : undefined;
}

async function hhSeries(deps: SiteDeps, at: LonLat): Promise<Found> {
  const res = await wfsAt(deps, 'https://geodienste.hamburg.de/HH_WFS_Bodenrichtwerte', 'app:lgv_brw_zoniert_alle', at, 200);
  if (!res) return undefined;
  const all = res.map(landValueFromHh).filter((v): v is LandValue & { group: string } => !!v);
  if (!all.length) return { current: null };
  // eine Gruppe über alle Jahre verfolgen: die im jüngsten Jahrgang am besten passende
  const lastYear = Math.max(...all.map((v) => v.year));
  const group = all.filter((v) => v.year === lastYear).sort((a, b) => hhRank(a.group) - hhRank(b.group))[0]!.group;
  const byYear = new Map<number, LandValue>();
  for (const v of all.filter((x) => x.group === group)) if (!byYear.has(v.year)) byYear.set(v.year, v);
  const years = [...byYear.keys()].sort((a, b) => a - b);
  const { group: _g, ...current } = byYear.get(lastYear)! as LandValue & { group: string };
  return { current, series: years.map((y) => ({ year: y, value: byYear.get(y)!.value })) };
}

/** BORIS-D (BRM 3.0.1, ArcGIS-WMS text/xml): Feldnamen wie im AdV-Modell, nur anders geschrieben */
export function landValueFromBorisD(f: InfoFeature): LandValue | null {
  const p = f.properties;
  if (!p.Bodenrichtwert) return null;
  const map: Record<string, string | undefined> = {
    bodenrichtwert: p.Bodenrichtwert,
    stichtag: p.Stichtag,
    entwicklungszustand: p.Entwicklungszustand,
    beitragsrechtlicherZustand: p.beitragsrechtlicherZustand,
    wertrelevanteGeschossflaechenzahl: p.wertrelevanteGeschossflaechenzahl || p.Geschossflaechenzahl,
    bodenrichtwertNummer: p.BodenrichtwertNummer,
    bodenrichtwertzoneName: p.bodenrichtwertzoneName || p.ortsteilName,
  };
  const props = Object.fromEntries(Object.entries(map).filter(([, v]) => v !== undefined && v !== '')) as Record<string, string>;
  return landValueFromAdv({ layer: f.layer, properties: props }, clean(p.Gutachterausschussname));
}

const BORIS_D_LAYERS = ['brw_wohnbauflaeche', 'brw_gemischte_bauweise', 'brw_gewerbliche_bauweise', 'brw_sonderbauflaeche', 'brw_sonstige_flaechen'];
async function borisD(deps: SiteDeps, at: LonLat): Promise<Found> {
  const res = await getFeatureInfo(deps, { base: 'https://www.wms.nrw.de/boris/wms_de_bodenrichtwerte', layers: BORIS_D_LAYERS, at, format: 'text/xml', halfM: 1, featureCount: 10 });
  return res ? { current: pick(res.map(landValueFromBorisD)) } : undefined;
}

const STATE_FETCH: Partial<Record<Region, (deps: SiteDeps, at: LonLat) => Promise<Found>>> = {
  NI: (d, a) => niLike(d, a, 'https://opendata.lgln.niedersachsen.de/doorman/noauth/boris_wms'),
  HB: (d, a) => niLike(d, a, 'https://opendata.lgln.niedersachsen.de/doorman/noauth/borishb_wms'),
  ST: stCurrent,
  HE: heCurrent,
  BB: bbSeries,
  TH: thCurrent,
  MV: mvCurrent,
  HH: hhSeries,
  RP: borisD,
};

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
  if (!region) {
    const st = statesNear(at, 300).state;
    const portal = st ? PORTALS[st] : undefined;
    return { series: [], source: portal ?? SOURCES.SN, unavailable: true, ...(portal?.url ? { portal: { name: portal.name, url: portal.url } } : {}), viewUrl: borisDViewUrl(at) };
  }
  if (region === 'NW') {
    const v = await nwCurrent(deps, at);
    if (v === undefined) throw new Error('BORIS-NRW nicht erreichbar');
    return { ...(v ? { current: v } : {}), series: v ? [{ year: v.year, value: v.value }] : [], source: { ...SOURCES.NW, ...(v ? { stand: v.stand } : {}) } };
  }
  const fetcher = STATE_FETCH[region];
  if (fetcher) {
    const r = await fetcher(deps, at);
    if (r === undefined) throw new Error(`${SOURCES[region].name} nicht erreichbar`);
    const current = r.current ?? undefined;
    const series = r.series ?? (current ? [{ year: current.year, value: current.value }] : []);
    const change = changePerYear(series);
    return { ...(current ? { current } : {}), series, ...(change !== undefined ? { changePa: change } : {}), source: { ...SOURCES[region], ...(current ? { stand: current.stand } : {}) } };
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

// ---------------------------------------------------------------------------------------------------------------------------
// Eigene Eingabe im Projekt: ersetzt den aktuellen Wert, der abgefragte bleibt als `official` erhalten.

/** prüft und säubert eine Eingabe; null bei ungültigem Wert */
export function parseManualLandValue(body: unknown, by?: string): ManualLandValue | null {
  const b = (body ?? {}) as Record<string, unknown>;
  const value = typeof b.value === 'number' ? b.value : Number(String(b.value ?? '').replace(/\s/g, '').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  if (!Number.isFinite(value) || value <= 0 || value > 200_000) return null;
  const str = (k: string, max = 200) => (typeof b[k] === 'string' && (b[k] as string).trim() ? (b[k] as string).trim().slice(0, max) : undefined);
  const stand = str('stand', 20);
  return {
    value: Math.round(value * 100) / 100,
    ...(stand ? { stand } : {}),
    ...(str('use') ? { use: str('use') } : {}),
    ...(str('wgfz', 20) ? { wgfz: str('wgfz', 20) } : {}),
    ...(str('source') ? { source: str('source') } : {}),
    ...(str('note', 1000) ? { note: str('note', 1000) } : {}),
    ...(by ? { enteredBy: by } : {}),
    enteredAt: new Date().toISOString(),
  };
}

export function applyManualLandValue(lv: LandValues | undefined, m: ManualLandValue | null): LandValues | undefined {
  if (!m) return lv;
  const year = Number(/(\d{4})/.exec(m.stand ?? '')?.[1] ?? new Date(m.enteredAt).getFullYear());
  const current: LandValue = {
    value: m.value,
    year,
    stand: m.stand ?? '',
    ...(m.use ? { use: m.use } : {}),
    ...(m.wgfz ? { wgfz: m.wgfz } : {}),
  };
  const base = lv ?? { series: [], source: SOURCES.SN };
  const official = base.manual ? base.official : base.current;
  return {
    ...base,
    current,
    manual: m,
    ...(official ? { official } : {}),
    unavailable: false,
    series: base.series.length ? base.series : [{ year, value: m.value }],
    source: { id: 'manual', name: 'Eigene Eingabe im Projekt', attribution: m.source ?? 'Angabe im Projekt', license: '', ...(m.stand ? { stand: m.stand } : {}) },
  };
}
