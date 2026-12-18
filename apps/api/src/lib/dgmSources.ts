// Amtliche Geländemodelle (DGM1, 1 m) der Länder: Bezugswege je Land (Dok. 127, 17.12.2026).
// Jedes Land gibt sein DGM1 anders heraus: feste Kachel-URL, Kachelliste mit Jahrgang im Dateinamen, Kachelindex als
// Kartendienst oder WCS-Ausschnitt; als GeoTIFF, GeoTIFF im ZIP oder XYZ-Text. Eine Quelle liefert deshalb je Kachel
// (linke untere Ecke E, N in km, UTM der Zone `zone`) eine URL (oder null, wenn es die Kachel nicht gibt). Was danach
// kommt (ZIP auspacken, TIFF oder XYZ lesen), erkennt dgm.ts am Inhalt.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { StateCode } from './germanStates.js';
import { zipDirectory, zipEntries, zipEntryData } from './lod2.js';

/** Inhalt einer Kachel, die nicht unter einer eigenen URL liegt (Teil eines großen ZIP); null = Dienst gestört */
export interface TileFetch {
  fetch: () => Promise<Buffer | null>;
}

/**
 * URL (oder Abruf) der Kachel mit der linken unteren Ecke (E, N) in km; null = gibt es nicht, Fehler = Dienst gestört.
 * cacheDir für Kachelverzeichnisse.
 */
export type TileUrl = (e: number, n: number, cacheDir: string) => string | TileFetch | null | Promise<string | TileFetch | null>;

export interface DemSource {
  id: string;
  state: StateCode;
  label: string;
  attribution: string;
  license: string;
  zone: 32 | 33;
  /** Kachelkante in m */
  tileM: number;
  /** Ursprung des Kachelrasters in km, wenn nicht (0, 0) – Baden-Württemberg: 2-km-Kacheln beginnen bei ungeradem E */
  tileOriginKm?: [number, number];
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


/* ---------------- Kacheln in großen ZIP-Archiven (Hamburg, Bremen, Saarland) ---------------- */

interface MemberIndex {
  url: string;
  entries: { key: string; name: string; method: number; csize: number; local: number }[];
}

/** Kachelschlüssel „E_N“ aus einem Dateinamen: dgm1_32_566_5935_1_hh_2022.tif, dgm1_32487_5882_1_hb.xyz, dgm1_32466__5924_1_hb.xyz */
export function tileKeyOfName(name: string): string | null {
  const base = name.split('/').pop() ?? name;
  const m = /(?:^|\D)(?:3[23]_?)?(\d{3})_+(\d{4})_\d/.exec(base);
  return m ? `${+m[1]!}_${+m[2]!}` : null;
}

async function rangeGet(url: string, range: string, headers: Record<string, string>): Promise<{ buf: Buffer; total: number } | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((r) => setTimeout(r, 2000 * attempt));
    try {
      const r = await fetch(url, { headers: { 'User-Agent': UA, Range: `bytes=${range}`, ...headers }, signal: AbortSignal.timeout(120_000) });
      if (r.status !== 206) continue;
      const total = Number(/\/(\d+)$/.exec(r.headers.get('content-range') ?? '')?.[1] ?? NaN);
      return { buf: Buffer.from(await r.arrayBuffer()), total };
    } catch {
      /* nochmal */
    }
  }
  return null;
}

/** Inhaltsverzeichnis eines ZIP über HTTP-Range (Ende lesen, dann das Zentralverzeichnis); ein Vierteljahr gemerkt */
async function memberIndex(cacheDir: string, id: string, url: string, headers: Record<string, string>): Promise<MemberIndex | null> {
  const file = path.join(cacheDir, id, `zipidx_${crypto.createHash('sha1').update(url).digest('hex').slice(0, 12)}.json`);
  try {
    if (Date.now() - fs.statSync(file).mtimeMs < 90 * DAY) return JSON.parse(fs.readFileSync(file, 'utf8')) as MemberIndex;
  } catch {
    /* noch nicht gelesen */
  }
  const tail = await rangeGet(url, '-66000', headers);
  if (!tail || !Number.isFinite(tail.total)) return null;
  const tailOffset = tail.total - tail.buf.length;
  const { cdOffset, cdSize } = zipDirectory(tail.buf, tailOffset);
  const cd = cdOffset >= tailOffset ? { buf: tail.buf.subarray(cdOffset - tailOffset, cdOffset - tailOffset + cdSize) } : await rangeGet(url, `${cdOffset}-${cdOffset + cdSize - 1}`, headers);
  if (!cd) return null;
  const entries = zipEntries(cd.buf)
    .map((e) => ({ key: tileKeyOfName(e.name) ?? '', name: e.name, method: e.method, csize: e.csize, local: e.local }))
    .filter((e) => e.key && /\.(tiff?|xyz|txt|asc)$/i.test(e.name));
  const idx: MemberIndex = { url, entries };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(idx));
  return idx;
}

/** Kachel als Eintrag eines oder mehrerer großer ZIP-Archive (das erste Archiv mit der Kachel gilt) */
function zipMember(id: string, urls: string[], headers: Record<string, string> = {}): TileUrl {
  return async (e, n, cacheDir) => {
    const key = `${e}_${n}`;
    for (const url of urls) {
      const idx = await memberIndex(cacheDir, id, url, headers);
      if (!idx) throw new Error(`zip index ${id} unavailable`);
      const m = idx.entries.find((x) => x.key === key);
      if (!m) continue;
      return {
        fetch: async () => {
          const r = await rangeGet(url, `${m.local}-${m.local + m.csize + 1024}`, headers);
          return r ? zipEntryData({ name: m.name, method: m.method, csize: m.csize, size: 0, local: m.local }, r.buf) : null;
        },
      };
    }
    return null;
  };
}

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
// Saarland: öffentliche Nextcloud-Freigabe des LVGL (Token = Benutzername, leeres Passwort)
const SL_SHARE = 'https://www.shop.lvgl.saarland.de/cloud/public.php/dav/files/NK8ndP55qAqGEZD';
const SL_TOKEN = 'NK8ndP55qAqGEZD';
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
  {
    // 2-km-Kacheln (E, N gerade), ZIP mit einer XYZ-Datei (≈ 17 MB), UTM 33; 297 Kacheln
    id: 'be',
    state: 'BE',
    label: 'Berlin – DGM1 (SenStadt Berlin, 1 m)',
    attribution: 'Geoportal Berlin / DGM1',
    license: 'dl-de/zero-2-0',
    zone: 33,
    tileM: 2000,
    dgmUrl: (e, n) => `https://gdi.berlin.de/data/dgm1/atom/DGM1_${e}_${n}.zip`,
  },
  {
    // 2-km-Kacheln mit ungeradem E, ZIP mit vier 1-km-XYZ (Jahrgang je Kachel im Namen); der WCS des LGL liefert nur
    // Darstellungswerte (8 bit), nicht die Höhen
    id: 'bw',
    state: 'BW',
    label: 'Baden-Württemberg – DGM1 (LGL, 1 m)',
    attribution: `LGL-BW (${new Date().getFullYear()}) Datenlizenz Deutschland - Namensnennung - Version 2.0, www.lgl-bw.de`,
    license: 'dl-de/by-2-0',
    zone: 32,
    tileM: 2000,
    tileOriginKm: [1, 0],
    dgmUrl: (e, n) => `https://opengeodata.lgl-bw.de/data/dgm/dgm1_32_${e}_${n}_2_bw.zip`,
  },
  {
    // WCS 1.0.0 (der 2.0.1-Dienst liefert nur multipart), beliebiger Ausschnitt – je 1-km-Kachel abgefragt
    id: 'st',
    state: 'ST',
    label: 'Sachsen-Anhalt – DGM1 (LVermGeo ST, 1 m)',
    attribution: '© GeoBasis-DE / LVermGeo ST',
    license: 'dl-de/by-2-0',
    zone: 32,
    tileM: 1000,
    dgmUrl: (e, n) =>
      `https://www.geodatenportal.sachsen-anhalt.de/ows_WCS_ST_DGM1?SERVICE=WCS&VERSION=1.0.0&REQUEST=GetCoverage&COVERAGE=ST_DGM1&CRS=EPSG:25832` +
      `&BBOX=${e * 1000},${n * 1000},${e * 1000 + 1000},${n * 1000 + 1000}&WIDTH=1000&HEIGHT=1000&FORMAT=GeoTIFF`,
  },
  {
    // ein stadtweites ZIP (1,4 GB, 880 GeoTIFF-Kacheln, Stand 2022) – Kacheln per HTTP-Range daraus
    id: 'hh',
    state: 'HH',
    label: 'Hamburg – DGM1 (LGV Hamburg, 1 m)',
    attribution: 'Freie und Hansestadt Hamburg, LGV',
    license: 'dl-de/by-2-0',
    zone: 32,
    tileM: 1000,
    dgmUrl: zipMember('hh', ['https://www.daten-hamburg.de/opendata/fernerkundung_hoehenmodelle/dgm/dgm1_hh_2022-04-30.zip']),
  },
  {
    // zwei ZIPs mit XYZ-Kacheln: Stadt Bremen 2017 (ganzzahlige Koordinaten), Bremerhaven 2015 (Zone im Rechtswert, spaltenweise)
    id: 'hb',
    state: 'HB',
    label: 'Bremen – DGM1 (GeoInformation Bremen, 1 m)',
    attribution: 'Landesamt GeoInformation Bremen',
    license: 'CC BY 4.0',
    zone: 32,
    tileM: 1000,
    dgmUrl: zipMember('hb', [
      'https://gdi2.geo.bremen.de/inspire/download/DGM/data/Gitternetz_DGM1_2017_HB_ASCII_XYZ.zip',
      'https://gdi2.geo.bremen.de/inspire/download/DGM/data/Gitternetz_DGM1_2015_BHV_ASCII_XYZ.zip',
    ]),
  },
  {
    // sechs Landkreis-ZIPs (GeoTIFF, Stand 2025) auf der öffentlichen Freigabe des LVGL; Kacheln per HTTP-Range
    id: 'sl',
    state: 'SL',
    label: 'Saarland – DGM1 (LVGL, 1 m)',
    attribution: `© GeoBasis DE/LVGL-SL (${new Date().getFullYear()})`,
    license: 'dl-de/by-2-0',
    zone: 32,
    tileM: 1000,
    dgmUrl: zipMember(
      'sl',
      ['SB', 'SLS', 'NK', 'MZG', 'WND', 'SPK'].map(
        (lk) => `${SL_SHARE}/OD_DGM1_2025_tif_LK/DGM1_tif_${lk}_EPSG-25832_Entstehung-2025.zip`,
      ),
      { Authorization: `Basic ${Buffer.from(`${SL_TOKEN}:`).toString('base64')}` },
    ),
  },
  {
    // 1-km-Kacheln als ZIP; Befliegung 2020–2025, sonst 2014–2019. Der Server zeigte am 17.12.2026 nur eine Wartungsseite –
    // die wird nicht als „keine Kachel“ gemerkt, Thüringen kommt also von selbst, sobald der Dienst wieder läuft
    id: 'th',
    state: 'TH',
    label: 'Thüringen – DGM1 (TLBG, 1 m)',
    attribution: '© GDI-Th',
    license: 'CC BY 4.0',
    zone: 32,
    tileM: 1000,
    dgmUrl: (e, n) => ({
      fetch: async () => {
        for (const url of [
          `https://geoportal.geoportal-th.de/hoehendaten/DGM/dgm_2020-2025/dgm1_32_${e}_${n}_1_th_2020-2025.zip`,
          `https://geoportal.geoportal-th.de/hoehendaten/DGM/dgm_2014-2019/dgm1_${e}_${n}_1_th_2014-2019.zip`,
        ]) {
          try {
            const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(300_000) });
            if (!r.ok) continue;
            const buf = Buffer.from(await r.arrayBuffer());
            if (buf.readUInt32LE(0) === 0x04034b50) return buf;
          } catch {
            /* nächster Jahrgang */
          }
        }
        return null;
      },
    }),
  },
];
