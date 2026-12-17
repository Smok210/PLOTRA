// Amtliche Geländemodelle (DGM1, 1 m) der Länder: Bezugswege je Land (Dok. 127, 17.12.2026).
// Jedes Land gibt sein DGM1 anders heraus: feste Kachel-URL, Kachelliste mit Jahrgang im Dateinamen, Kachelindex als
// Kartendienst oder WCS-Ausschnitt; als GeoTIFF, GeoTIFF im ZIP oder XYZ-Text. Eine Quelle liefert deshalb je Kachel
// (linke untere Ecke E, N in km, UTM der Zone `zone`) eine URL (oder null, wenn es die Kachel nicht gibt). Was danach
// kommt (ZIP auspacken, TIFF oder XYZ lesen), erkennt dgm.ts am Inhalt.
import fs from 'node:fs';
import path from 'node:path';
import type { StateCode } from './germanStates.js';

/** URL der Kachel mit der linken unteren Ecke (E, N) in km; null = gibt es nicht, Fehler = Dienst gestört. cacheDir für Kachelverzeichnisse. */
export type TileUrl = (e: number, n: number, cacheDir: string) => string | null | Promise<string | null>;

export interface DemSource {
  id: string;
  state: StateCode;
  label: string;
  attribution: string;
  license: string;
  zone: 32 | 33;
  /** Kachelkante in m */
  tileM: number;
  dgmUrl: TileUrl;
  domUrl?: TileUrl;
  domLabel?: string;
}

const UA = 'plotra/0.1 (terrain model)';
const DAY = 86_400_000;

/** Text eines Verzeichnisses/Index, einen Monat lang unter cacheDir/<id>/<name> zwischengespeichert */
async function cachedText(cacheDir: string, id: string, name: string, url: string, maxAgeDays = 30): Promise<string | null> {
  const file = path.join(cacheDir, id, name);
  try {
    const st = fs.statSync(file);
    if (Date.now() - st.mtimeMs < maxAgeDays * DAY) return fs.readFileSync(file, 'utf8');
  } catch {
    /* noch nicht geholt */
  }
  try {
    const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(300_000) });
    if (!r.ok) throw new Error(String(r.status));
    const txt = await r.text();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, txt);
    return txt;
  } catch {
    // Dienst gestört: alte Fassung ist besser als keine
    return fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
  }
}

/** Verzeichnis „Kachel → URL“ aus einem Index, im Speicher gehalten (neu geladen, wenn die Datei neu geholt wurde) */
function indexed(id: string, name: string, url: string, parse: (txt: string) => Map<string, string>): TileUrl {
  let memo: { txt: string; map: Map<string, string> } | null = null;
  return async (e, n, cacheDir) => {
    const txt = await cachedText(cacheDir, id, name, url);
    if (!txt) throw new Error(`index ${id} unavailable`); // Dienst gestört: nicht als „keine Kachel“ merken
    if (memo?.txt !== txt) memo = { txt, map: parse(txt) };
    return memo.map.get(`${e}_${n}`) ?? null;
  };
}

/** Einzelabfrage je Kachel (Kartendienst), Ergebnis dauerhaft je Kachel gemerkt (leere Datei = keine Kachel) */
function perTile(id: string, lookup: (e: number, n: number) => Promise<string | null | undefined>): TileUrl {
  return async (e, n, cacheDir) => {
    const file = path.join(cacheDir, id, 'idx', `${e}_${n}.url`);
    try {
      const st = fs.statSync(file);
      if (Date.now() - st.mtimeMs < 30 * DAY) return fs.readFileSync(file, 'utf8') || null;
    } catch {
      /* noch nicht nachgeschlagen */
    }
    const url = await lookup(e, n).catch(() => undefined);
    if (url === undefined) {
      // Dienst gestört: alte Antwort nehmen, sonst Fehler (nicht als „keine Kachel“ merken)
      if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8') || null;
      throw new Error(`index ${id} unavailable`);
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, url ?? '');
    return url;
  };
}

/** WCS 2.0.1 GetCoverage für eine Kachel; Achsnamen je Dienst (NRW x/y, Hessen E/N) */
const wcs = (base: string, cov: string, ax: [string, string], tileM = 1000): TileUrl => (e, n) =>
  `${base}${base.includes('?') ? '&' : '?'}SERVICE=WCS&VERSION=2.0.1&REQUEST=GetCoverage&COVERAGEID=${cov}&FORMAT=image/tiff` +
  `&SUBSET=${ax[0]}(${e * 1000},${e * 1000 + tileM})&SUBSET=${ax[1]}(${n * 1000},${n * 1000 + tileM})`;

/* ---------------- Kachelverzeichnisse ---------------- */

/** Schleswig-Holstein: GeoJSON der Massendownloads, je Kachel die jüngste Befliegung */
export function parseShIndex(txt: string): Map<string, string> {
  const best = new Map<string, { date: string; url: string }>();
  const re = /"kachel":\s*"32(\d{3})(\d{4})",\s*"datum":\s*"([^"]*)",\s*"link_data":\s*"([^"]+)"/g;
  for (let m; (m = re.exec(txt)); ) {
    const key = `${+m[1]!}_${+m[2]!}`;
    const prev = best.get(key);
    if (!prev || m[3]! > prev.date) best.set(key, { date: m[3]!, url: m[4]! });
  }
  return new Map([...best].map(([k, v]) => [k, v.url]));
}

/** Rheinland-Pfalz: Verzeichnisliste …/current/tif/ mit dgm1_32_<E>_<N>_1_rp_<Jahr>.tif; jüngster Jahrgang je Kachel */
export function parseRpIndex(base: string, prefix: 'dgm1' | 'dom1') {
  return (txt: string): Map<string, string> => {
    const best = new Map<string, { year: number; file: string }>();
    const re = new RegExp(`${prefix}_32_(\\d{3})_(\\d{4})_1_rp_(\\d{4})\\.tif`, 'g');
    for (let m; (m = re.exec(txt)); ) {
      const key = `${+m[1]!}_${+m[2]!}`;
      const year = +m[3]!;
      if (!best.has(key) || year > best.get(key)!.year) best.set(key, { year, file: m[0] });
    }
    return new Map([...best].map(([k, v]) => [k, base + v.file]));
  };
}

/** Niedersachsen: Kachelindex des LGLN als ArcGIS-Dienst; tile_id = 32EEENNNN, Feld dgm1 = URL im Objektspeicher */
const niLookup = async (e: number, n: number) => {
  const q = `https://services-eu1.arcgis.com/4v3xxN52w88W065F/arcgis/rest/services/lgln_opengeodata_dgm1/FeatureServer/0/query?where=tile_id%3D32${e}${String(n).padStart(4, '0')}&outFields=dgm1&returnGeometry=false&f=json`;
  const r = await fetch(q, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(60_000) });
  if (!r.ok) return undefined;
  const j = (await r.json()) as { features?: { attributes?: { dgm1?: string } }[]; error?: unknown };
  if (j.error || !j.features) return undefined;
  return j.features[0]?.attributes?.dgm1 ?? null;
};

/* ---------------- Länder ---------------- */

// Freigabe-Token der GeoCloud (Nextcloud) – ändern sich, wenn GeoSN die Freigaben neu anlegt; dann hier nachtragen
const SN_DGM = process.env.SN_DGM1_SHARE ?? 'https://geocloud.landesvermessung.sachsen.de/public.php/dav/files/JCcXyifaNdLDnxZ';
const SN_DOM = process.env.SN_DOM1_SHARE ?? 'https://geocloud.landesvermessung.sachsen.de/public.php/dav/files/S6wwnFwX7882sZm';
const RP_DGM = 'https://geobasis-rlp.de/data/dgm1/current/tif/';
const RP_DOM = 'https://geobasis-rlp.de/data/dom1/current/tif/';

export const SOURCES: DemSource[] = [
  {
    // 2-km-Kacheln, Float32-GeoTIFF (LZW) im ZIP, Befliegung Nov. 2024
    id: 'sn',
    state: 'SN',
    label: 'Sachsen – DGM1 (GeoSN, 1 m)',
    attribution: 'Quelle: GeoSN, dl-de/by-2-0',
    license: 'dl-de/by-2-0',
    zone: 33,
    tileM: 2000,
    dgmUrl: (e, n) => `${SN_DGM}/dgm1_33${e}_${n}_2_sn_tiff.zip`,
    domUrl: (e, n) => `${SN_DOM}/dom1_33${e}_${n}_2_sn_tiff.zip`,
    domLabel: 'DOM1 Sachsen (GeoSN), dl-de/by-2-0',
  },
  {
    // WCS 2.0.1, beliebiger Ausschnitt bis 2 × 2 km – hier je 1-km-Kachel abgefragt
    id: 'nw',
    state: 'NW',
    label: 'Nordrhein-Westfalen – DGM1 (Geobasis NRW, 1 m)',
    attribution: '© Geobasis NRW',
    license: 'dl-de/zero-2-0',
    zone: 32,
    tileM: 1000,
    dgmUrl: wcs('https://www.wcs.nrw.de/geobasis/wcs_nw_dgm', 'nw_dgm', ['x', 'y']),
    domUrl: wcs('https://www.wcs.nrw.de/geobasis/wcs_nw_dom', 'nw_dom', ['x', 'y']),
    domLabel: 'DOM1 NRW (Geobasis NRW), dl-de/zero-2-0',
  },
  {
    // 1-km-Kacheln; ein offenes DOM gibt es in Bayern nicht → Brückenhöhe nur aus den Widerlagern
    id: 'by',
    state: 'BY',
    label: 'Bayern – DGM1 (Bayerische Vermessungsverwaltung, 1 m)',
    attribution: '© Bayerische Vermessungsverwaltung – www.geodaten.bayern.de',
    license: 'CC BY 4.0',
    zone: 32,
    tileM: 1000,
    dgmUrl: (e, n) => `https://download1.bayernwolke.de/a/dgm/dgm1/${e}_${n}.tif`,
  },
  {
    // 1-km-Kacheln als XYZ-Text (≈ 28 MB je Kachel), Kachelliste als GeoJSON mit Befliegungsdatum (2005–2025)
    id: 'sh',
    state: 'SH',
    label: 'Schleswig-Holstein – DGM1 (LVermGeo SH, 1 m)',
    attribution: '© GeoBasis-DE/LVermGeo SH',
    license: 'CC BY 4.0',
    zone: 32,
    tileM: 1000,
    dgmUrl: indexed(
      'sh',
      'index_dgm1.geojson',
      'https://geodaten.schleswig-holstein.de/gaialight-sh/_apps/dladownload/single.php?file=DGM1_SH__Massendownload.geojson&id=4',
      parseShIndex,
    ),
  },
  {
    // 1-km-Kacheln, GeoTIFF (COG) im IBM-Objektspeicher; Ordner (Befliegungslos) und Jahr aus dem Kachelindex
    id: 'ni',
    state: 'NI',
    label: 'Niedersachsen – DGM1 (LGLN, 1 m)',
    attribution: '© GeoBasis-DE/LGLN',
    license: 'CC BY 4.0',
    zone: 32,
    tileM: 1000,
    dgmUrl: perTile('ni', niLookup),
  },
  {
    // WCS 2.0.1 des HVBG; Achsen heißen E/N (x/y wird abgelehnt)
    id: 'he',
    state: 'HE',
    label: 'Hessen – DGM1 (HVBG, 1 m)',
    attribution: '© GeoBasis-DE/HVBG',
    license: 'dl-de/zero-2-0',
    zone: 32,
    tileM: 1000,
    dgmUrl: wcs('https://inspire-hessen.de/raster/dgm1/ows', 'he_dgm1', ['E', 'N']),
  },
  {
    // 1-km-Kacheln, GeoTIFF; Jahrgang im Dateinamen → Verzeichnisliste
    id: 'rp',
    state: 'RP',
    label: 'Rheinland-Pfalz – DGM1 (LVermGeo RP, 1 m)',
    attribution: '© GeoBasis-DE/LVermGeoRP',
    license: 'dl-de/by-2-0',
    zone: 32,
    tileM: 1000,
    dgmUrl: indexed('rp', 'index_dgm1.html', RP_DGM, parseRpIndex(RP_DGM, 'dgm1')),
    domUrl: indexed('rp', 'index_dom1.html', RP_DOM, parseRpIndex(RP_DOM, 'dom1')),
    domLabel: 'DOM1 Rheinland-Pfalz (LVermGeo RP), dl-de/by-2-0',
  },
  {
    // 1-km-Kacheln, GeoTIFF im ZIP, UTM 33
    id: 'bb',
    state: 'BB',
    label: 'Brandenburg – DGM1 (LGB, 1 m)',
    attribution: '© GeoBasis-DE/LGB',
    license: 'dl-de/by-2-0',
    zone: 33,
    tileM: 1000,
    dgmUrl: (e, n) => `https://data.geobasis-bb.de/geobasis/daten/dgm/tif/dgm_33${String(e).padStart(3, '0')}-${n}.zip`,
  },
  {
    // 2-km-Kacheln, GeoTIFF, UTM 33
    id: 'mv',
    state: 'MV',
    label: 'Mecklenburg-Vorpommern – DGM1 (LAiV M-V, 1 m)',
    attribution: '© GeoBasis-DE/M-V',
    license: 'CC BY 4.0',
    zone: 33,
    tileM: 2000,
    dgmUrl: (e, n) =>
      `https://www.geodaten-mv.de/dienste/dgm_download?index=4&dataset=ca268792-s2q1-4a39-b34c-9ec5bf9a4469&file=dgm1_33_${e}_${n}_2_gtiff.tif&`,
  },
];
