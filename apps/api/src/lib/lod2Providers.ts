// LoD2 sources of the 16 states (Dok. 89). Each provider maps project bounds to tiles and knows how to download one.
// Live-checked 28.11.2026 (one city-centre tile per state); quirks of each service are noted at the provider.
//
// Kinds of access:
// - static tile URLs on a km grid (SN, BY, BW, RP, BE, BB, MV, NW, NI, TH): computed from UTM coordinates
// - tile index + download endpoint (ST: map downloader with numeric tile ids; SH: mass download with a GeoJSON index)
// - one large ZIP read by HTTP range requests (HH: citywide archive; HB: archive in an archive)
// - INSPIRE BU-core3d WFS by bbox (HE, SL): no wall/roof semantics, classified from the surface normals
//
// The nationwide BKG product LoD2-DE is not open (authorities only, non-commercial) and is therefore not used.
//
// City models (LOD2_CITY_PROVIDERS): a few cities keep their own open LoD2 that can be newer than the state's (survey
// 29.11.2026, Dok. 89: Dresden, Karlsruhe). Once a month per city tile the data currency of city and state tile is
// compared (`cityTileCheck`): the newer city tile replaces the state buildings of that municipality, an older one only
// adds buildings the state tile doesn't have yet (newer than its footprints, not overlapping a state building).
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { statesNear, type StateCode } from './germanStates.js';
import {
  fetchGmlTile,
  fromUtm,
  cachedTile,
  tileDates,
  tileMeta,
  toUtm,
  fetchZipTile,
  gmlEntriesFromZip,
  textEntriesFromZip,
  gridTiles,
  lod2BuildingsFrom,
  tileText,
  type Lod2ContextBuilding,
  httpGet,
  zipDirectory,
  zipEntries,
  zipEntryData,
  type Lod2Payload,
  type ZipEntry,
} from './lod2.js';

export interface Lod2Tile {
  /** cache file name (unique across states) */
  key: string;
  /** area the tile covers, [minE, minN, maxE, maxN] in metres of the provider's UTM zone (km-grid tiles) */
  extent?: [number, number, number, number];
  download(): Promise<Lod2Payload | null>;
}

export interface Lod2Provider {
  state: StateCode;
  /** product and operator */
  name: string;
  /** licence note to show with the data */
  attribution: string;
  /** coordinate zone of the CityGML (EPSG:25832 / 25833); INSPIRE WFS answers in lat/lon but is filtered in this zone */
  zone: 32 | 33;
  tiles(bounds: number[], cacheDir: string): Lod2Tile[] | Promise<Lod2Tile[]>;
  /** not verified live (service unreachable at the check) */
  unverified?: boolean;
  /**
   * Data currency of a cached tile (ISO date) where the building dates mislead (GeoSN: creationDate is the export
   * date); default: `tileDates(file).data`.
   */
  dataDate?(file: string, tile: Lod2Tile): Promise<string | undefined>;
}

/** A city's own LoD2 model, compared monthly with the state model it competes with. */
export interface Lod2CityProvider extends Omit<Lod2Provider, 'state'> {
  /** short id, also the cache folder (e.g. 'DD') */
  city: string;
  /** state whose model it competes with */
  state: StateCode;
  /** municipality key (AGS); state buildings with this key give way where the city tile is the newer one */
  ags: string;
  /** rough lon/lat box of the city area [w, s, e, n]; outside it the city source is not asked */
  box: [number, number, number, number];
}

/** how often city releases are looked up and city/state tiles compared (and the state tile fetched again) */
export const LOD2_CHECK_MS = 30 * 24 * 3600 * 1000;

const pad = (v: number, n: number) => String(v).padStart(n, '0');

/** km-grid provider: tile lower-left corners → URL */
function grid(
  zone: 32 | 33,
  sizeKm: number,
  key: (e: number, n: number) => string,
  download: (e: number, n: number, cacheDir: string) => Promise<Lod2Payload | null>,
  origin: [number, number] = [0, 0],
): Lod2Provider['tiles'] {
  return (bounds, cacheDir) =>
    gridTiles(bounds, zone, sizeKm, origin).map(([e, n]) => ({ key: key(e, n), extent: kmExtent(e, n, sizeKm), download: () => download(e, n, cacheDir) }));
}

const kmExtent = (e: number, n: number, sizeKm: number): [number, number, number, number] => [e * 1000, n * 1000, (e + sizeKm) * 1000, (n + sizeKm) * 1000];

/** GeoSN: the `*_akt.csv` in each tile zip names the years of production, laser scan, DTM and DLM */
const SN_AKT = /_akt\.csv$/i;
function snDataDate(meta: Record<string, string> | null): string | undefined {
  const csv = meta && Object.entries(meta).find(([k]) => SN_AKT.test(k))?.[1];
  if (!csv) return undefined;
  const [head, row] = csv.trim().split(/\r?\n/);
  const cols = head?.split(';') ?? [];
  const vals = row?.split(';') ?? [];
  const year = Number(vals[cols.indexOf('lsc')]);
  // roof shapes and heights come from the laser scan; end of that year
  return year > 1990 ? `${year}-12-31` : undefined;
}

/* ---------------- index files (cached on disk) ---------------- */

const INDEX_TTL_MS = 30 * 24 * 3600 * 1000;
const memo = new Map<string, { at: number; job: Promise<unknown> }>();

/** JSON derived from a remote index, cached on disk for `ttlMs` (30 days) and in memory per process for the same time. */
function cachedIndex<T>(cacheDir: string, name: string, load: () => Promise<T>, ttlMs = INDEX_TTL_MS): Promise<T> {
  const file = path.join(cacheDir, `${name}.json`);
  const hit = memo.get(file);
  if (hit && Date.now() - hit.at < ttlMs) return hit.job as Promise<T>;
  const job = (async () => {
    if (fs.existsSync(file) && Date.now() - fs.statSync(file).mtimeMs < ttlMs) return JSON.parse(fs.readFileSync(file, 'utf8')) as T;
    const v = await load();
    fs.mkdirSync(cacheDir, { recursive: true });
    fs.writeFileSync(file, JSON.stringify(v));
    return v;
  })();
  memo.set(file, { at: Date.now(), job });
  job.catch(() => memo.delete(file));
  return job;
}

/* ---------------- ZIP over HTTP range requests ---------------- */

/** A ZIP archive (or a stored ZIP inside one, from `base` on) read with HTTP range requests. */
class RemoteZip {
  private dir?: Promise<ZipEntry[]>;
  constructor(
    readonly url: string,
    readonly base = 0,
    readonly length?: number,
  ) {}

  async range(start: number, end: number): Promise<Buffer> {
    const r = await httpGet(this.url, { headers: { Range: `bytes=${this.base + start}-${this.base + end - 1}` }, timeoutMs: 600_000 });
    if (r.status !== 206) throw new Error(`LoD2 ${this.url}: range request answered HTTP ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  }

  private async size(): Promise<number> {
    if (this.length !== undefined) return this.length;
    const r = await httpGet(this.url, { headers: { Range: 'bytes=0-0' } });
    const total = Number(r.headers.get('content-range')?.split('/')[1]);
    await r.arrayBuffer().catch(() => undefined);
    if (!Number.isFinite(total)) throw new Error(`LoD2 ${this.url}: no size`);
    return total;
  }

  entries(): Promise<ZipEntry[]> {
    this.dir ??= (async () => {
      const size = await this.size();
      const tailStart = Math.max(0, size - 66_000);
      const { cdOffset, cdSize } = zipDirectory(await this.range(tailStart, size), tailStart);
      return zipEntries(await this.range(cdOffset, cdOffset + cdSize));
    })();
    this.dir.catch(() => (this.dir = undefined));
    return this.dir;
  }

  /** start of an entry's data (after its local header) */
  async dataStart(e: ZipEntry): Promise<number> {
    const h = await this.range(e.local, e.local + 30);
    return e.local + 30 + h.readUInt16LE(26) + h.readUInt16LE(28);
  }

  async read(e: ZipEntry): Promise<Buffer> {
    const h = await this.range(e.local, e.local + 30);
    const start = e.local + 30 + h.readUInt16LE(26) + h.readUInt16LE(28);
    const data = await this.range(e.local, start + e.csize);
    return zipEntryData(e, data);
  }
}

const remoteZips = new Map<string, RemoteZip>();

/* ---------------- providers ---------------- */

const SN_SHARE = 'https://geocloud.landesvermessung.sachsen.de/public.php/dav/files/AyJqXpJAZJXomCb';
const snUrl = (e: number, n: number) => `${SN_SHARE}/lod2_33${e}_${n}_2_sn_citygml.zip`;
const MV_DATASET = '8397b554-5cb9-4274-8be8-c20490d9a6e8';
const ST_PORTAL = 'https://www.geodatenportal.sachsen-anhalt.de/gfds/de';
const SH_INDEX = 'https://geodaten.schleswig-holstein.de/gaialight-sh/_apps/dladownload/single.php?file=LOD2_SH_Massendownload.geojson&id=4';
const HB_ZIP = 'https://gdi2.geo.bremen.de/inspire/download/LoD/data/LOD2_CITYGML_HB.zip';
const HB_BHV_ZIP = 'https://gdi2.geo.bremen.de/inspire/download/LoD/data/LOD2_CITYGML_BHV.zip';
const HE_WFS = 'https://inspire-hessen.de/ows/services/org.2.ef07833e-78a6-4c2c-a895-e31de788aac3_wfs';
const SL_WFS = 'https://geoportal.saarland.de/gdi-sl/inspirewfs_Gebaeude_3D_LoD2';

/** Hamburg: current citywide archive from the transparency portal (file name carries the release date) */
async function hamburgZipUrl(cacheDir: string): Promise<string> {
  const idx = await cachedIndex(cacheDir, 'hh-index', async () => {
    const r = await httpGet('https://suche.transparenz.hamburg.de/api/3/action/package_search?q=LoD2-DE_HH&rows=20');
    if (!r.ok) throw new Error(`LoD2 HH index: HTTP ${r.status}`);
    const j = (await r.json()) as { result: { results: { resources: { url: string }[] }[] } };
    const urls = j.result.results.flatMap((p) => p.resources.map((x) => x.url)).filter((u) => /\/opendata\/.*LoD2-DE_HH_\d{4}-\d{2}-\d{2}\.zip$/.test(u));
    urls.sort((a, b) => (a.match(/\d{4}-\d{2}-\d{2}/)![0] < b.match(/\d{4}-\d{2}-\d{2}/)![0] ? 1 : -1));
    if (!urls[0]) throw new Error('LoD2 HH: no archive in the index');
    return { url: urls[0].replace('://daten-hamburg.de', '://www.daten-hamburg.de').replace(/^http:/, 'https:') };
  });
  return idx.url;
}

/** Bremen: the archive stores (uncompressed) an inner archive with the 2 km tiles */
async function bremenInner(url: string): Promise<RemoteZip> {
  let z = remoteZips.get(url);
  if (z) return z;
  const outer = new RemoteZip(url);
  const inner = (await outer.entries()).find((e) => /\.zip$/i.test(e.name));
  if (inner) {
    if (inner.method !== 0) throw new Error('LoD2 HB: inner archive is compressed');
    z = new RemoteZip(url, await outer.dataStart(inner), inner.csize);
  } else z = outer;
  remoteZips.set(url, z);
  return z;
}

/** INSPIRE BU-core3d WFS: all buildings in the (rounded) bounds, paged */
function inspireWfs(state: StateCode, url: string, crs: string, pageSize: number, timeoutMs: number): Lod2Provider['tiles'] {
  return (bounds) => {
    const [w, s, e, n] = bounds.map((v) => Math.round(v * 2000) / 2000) as [number, number, number, number];
    const b = [s - 0.0005, w - 0.0005, n + 0.0005, e + 0.0005].map((v) => v.toFixed(4));
    return [
      {
        key: `${state.toLowerCase()}_wfs_${b.join('_')}`,
        download: async () => {
          const docs: Buffer[] = [];
          for (let start = 0; start < 20_000; start += pageSize) {
            const q = `${url}?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=bu-core3d:Building&COUNT=${pageSize}&STARTINDEX=${start}&BBOX=${b.join(',')},urn:ogc:def:crs:${crs}&SRSNAME=urn:ogc:def:crs:EPSG::7423`;
            const r = await httpGet(q, { timeoutMs });
            if (!r.ok) throw new Error(`LoD2 ${state} WFS: HTTP ${r.status}`);
            const doc = Buffer.from(await r.arrayBuffer());
            const head = doc.toString('utf8', 0, 3000);
            if (/ExceptionReport/.test(head)) throw new Error(`LoD2 ${state} WFS: ${head.match(/<ows:ExceptionText>([^<]*)/)?.[1] ?? 'exception'}`);
            docs.push(doc);
            const returned = Number(head.match(/numberReturned="(\d+)"/)?.[1] ?? NaN);
            if (!(returned >= pageSize)) break;
          }
          return { gml: docs };
        },
      },
    ];
  };
}

export const LOD2_PROVIDERS: Lod2Provider[] = [
  {
    state: 'SN',
    name: '3D-Stadtmodell LoD2, GeoSN',
    attribution: '3D-Stadtmodell LoD2 © GeoSN, dl-de/by-2-0',
    zone: 33,
    // 2 km, even km, `lod2_33<E>_<N>_2_sn_citygml.zip` on the GeoCloud share
    tiles: grid(33, 2, (e, n) => `lod2_33${e}_${n}_2_sn_citygml`, (e, n, cacheDir) => {
      // zips cached by the Saxony-only version (cache root) are reused instead of downloaded again
      const old = path.join(path.dirname(cacheDir), `lod2_33${e}_${n}_2_sn_citygml.zip`);
      if (fs.existsSync(old)) {
        const buf = fs.readFileSync(old);
        return Promise.resolve({ gml: gmlEntriesFromZip(buf), meta: textEntriesFromZip(buf, SN_AKT) });
      }
      return fetchZipTile(snUrl(e, n), { 'X-Requested-With': 'XMLHttpRequest' }, SN_AKT);
    }),
    // creationDate is the export date; the laser-scan year from `*_akt.csv` tells the currency (fetched for tiles
    // cached before the table was kept)
    dataDate: async (file, tile) => {
      let meta = tileMeta(file);
      if (!meta) {
        const m = tile.key.match(/^lod2_33(\d+)_(\d+)_2_sn_citygml$/);
        const p = m && (await fetchZipTile(snUrl(Number(m[1]), Number(m[2])), { 'X-Requested-With': 'XMLHttpRequest' }, SN_AKT));
        meta = p?.meta ?? null;
        if (meta) fs.writeFileSync(file.replace(/\.gml\.gz$/, '.meta.json'), JSON.stringify(meta));
      }
      return snDataDate(meta);
    },
  },
  {
    state: 'BY',
    name: '3D-Gebäudemodell LoD2, Bayerische Vermessungsverwaltung',
    attribution: 'LoD2 © Bayerische Vermessungsverwaltung – www.geodaten.bayern.de, CC BY 4.0',
    zone: 32,
    // 2 km, even km, plain CityGML (≈ 160 MB in cities); ground height as `HoeheGrund`
    tiles: grid(32, 2, (e, n) => `by_${e}_${n}`, (e, n) => fetchGmlTile(`https://download1.bayernwolke.de/a/lod2/citygml/${e}_${n}.gml`)),
  },
  {
    state: 'BW',
    name: '3D-Gebäudemodell LoD2, LGL Baden-Württemberg',
    attribution: 'LoD2 © LGL, www.lgl-bw.de, dl-de/by-2-0',
    zone: 32,
    // 2 km on odd eastings / even northings; the zip holds four 1 km GML files
    tiles: grid(32, 2, (e, n) => `bw_${e}_${n}`, (e, n) => fetchZipTile(`https://opengeodata.lgl-bw.de/data/lod2/LoD2_32_${e}_${n}_2_bw.zip`), [1, 0]),
  },
  {
    state: 'RP',
    name: '3D-Gebäudemodell LoD2, LVermGeo Rheinland-Pfalz',
    attribution: 'LoD2 ©GeoBasis-DE / LVermGeoRP, dl-de/by-2-0, www.lvermgeo.rlp.de',
    zone: 32,
    // 2 km, even km, plain CityGML (≈ 160 MB in cities)
    tiles: grid(32, 2, (e, n) => `rp_${e}_${n}`, (e, n) => fetchGmlTile(`https://geobasis-rlp.de/data/geb3dlo/current/gml/LoD2_32_${e}_${n}_2_RP.gml`)),
  },
  {
    state: 'BE',
    name: '3D-Gebäudemodelle LoD2, Geoportal Berlin',
    attribution: 'LoD2 Geoportal Berlin / 3D-Gebäudemodelle LoD2, dl-de/zero-2-0',
    zone: 33,
    // 1 km, `LoD2_<E>_<N>.zip` (no zone prefix) with one `.xml` inside
    tiles: grid(33, 1, (e, n) => `be_${e}_${n}`, (e, n) => fetchZipTile(`https://gdi.berlin.de/data/a_lod2/atom/LoD2_${e}_${n}.zip`)),
  },
  {
    state: 'BB',
    name: '3D-Gebäudemodelle LoD2, LGB Brandenburg',
    attribution: 'LoD2 © GeoBasis-DE/LGB, dl-de/by-2-0',
    zone: 33,
    // 1 km, `lod2_33<E>-<N>.zip` (hyphen); the grid has gaps where there are no buildings
    tiles: grid(33, 1, (e, n) => `bb_${e}_${n}`, (e, n) => fetchZipTile(`https://data.geobasis-bb.de/geobasis/daten/3d_gebaeude/lod2_gml/lod2_33${e}-${n}.zip`)),
  },
  {
    state: 'MV',
    name: '3D-Gebäudemodell LoD2, LAiV M-V',
    attribution: 'LoD2 © GeoBasis-DE/M-V, CC BY 4.0',
    zone: 33,
    // 2 km, even km, INSPIRE ATOM download (dataset UUID from the service feed)
    tiles: grid(33, 2, (e, n) => `mv_${e}_${n}`, (e, n) =>
      fetchZipTile(`https://www.geodaten-mv.de/dienste/gebaeude_download?index=0&dataset=${MV_DATASET}&file=lod2_33_${e}_${pad(n, 4)}_2_gml.zip`),
    ),
  },
  {
    state: 'NW',
    name: '3D-Gebäudemodell LoD2, Geobasis NRW',
    attribution: 'LoD2 © Geobasis NRW, dl-de/zero-2-0',
    zone: 32,
    // 1 km, plain CityGML (20–70 MB in cities); empty tiles exist as small stubs
    tiles: grid(32, 1, (e, n) => `nw_${e}_${n}`, (e, n) => fetchGmlTile(`https://www.opengeodata.nrw.de/produkte/geobasis/3dg/lod2_gml/lod2_gml/LoD2_32_${e}_${n}_1_NW.gml`)),
  },
  {
    state: 'NI',
    name: '3D-Gebäudemodell LoD2, LGLN Niedersachsen',
    attribution: 'LoD2 © LGLN, CC BY 4.0',
    zone: 32,
    // 1 km, plain CityGML in a public bucket (suffix in lower case)
    tiles: grid(32, 1, (e, n) => `ni_${e}_${n}`, (e, n) => fetchGmlTile(`https://lod2.opengeodata.lgln.niedersachsen.de/LoD2_32_${e}_${n}_1_ni.gml`)),
  },
  {
    state: 'TH',
    name: '3D-Gebäudedaten LoD2, TLBG Thüringen',
    attribution: 'LoD2 © GDI-Th, CC BY 4.0',
    zone: 32,
    // 2 km tiles as listed for the open data (not verifiable on 28.11.2026: the host answered every path with a
    // maintenance page). Such pages are not cached as "missing"; the tile is asked again later.
    tiles: grid(32, 2, (e, n) => `th_${e}_${n}`, (e, n) => fetchZipTile(`https://geoportal.geoportal-th.de/3dgebaeude/LoD2/LoD2_32_${e}_${n}_2_TH.zip`)),
    unverified: true,
  },
  {
    state: 'ST',
    name: '3D-Gebäudemodell LoD2, LVermGeo Sachsen-Anhalt',
    attribution: 'LoD2 © GeoBasis-DE / LVermGeo ST, dl-de/by-2-0',
    zone: 32,
    // 2 km, even km; the map downloader knows tiles by numeric id (index embedded in the download page, label
    // `32<E><N>`), a prepare call returns the link to a freshly packed zip
    tiles: async (bounds, cacheDir) => {
      const idx = await cachedIndex(cacheDir, 'st-index', async () => {
        const r = await httpGet(`${ST_PORTAL}/gdp-download-lod2.html`);
        if (!r.ok) throw new Error(`LoD2 ST index: HTTP ${r.status}`);
        const html = await r.text();
        const map: Record<string, string> = {};
        for (const m of html.matchAll(/"id":\s*"(\d+)",\s*"label":\s*"(\d+)"/g)) map[m[2]!] = m[1]!;
        if (!Object.keys(map).length) throw new Error('LoD2 ST: no tiles in the index');
        return map;
      });
      return gridTiles(bounds, 32, 2).flatMap(([e, n]) => {
        const id = idx[`32${e}${n}`];
        if (!id) return [];
        return [
          {
            key: `st_${e}_${n}`,
            download: async () => {
              const r = await httpGet(`${ST_PORTAL}/mod/4,1965,501/ajax/1/prepare/?items=${id}&format=zip`);
              if (!r.ok) throw new Error(`LoD2 ST prepare: HTTP ${r.status}`);
              const link = (await r.text()).trim();
              if (!/mapdownloader|\.zip/.test(link)) throw new Error(`LoD2 ST prepare: unexpected answer`);
              return fetchZipTile(new URL(link, `${ST_PORTAL}/mod/4,1965,501/ajax/1/`).href);
            },
          },
        ];
      });
    },
  },
  {
    state: 'SH',
    name: '3D-Gebäude LoD2, LVermGeo SH',
    attribution: 'LoD2 © GeoBasis-DE/LVermGeo SH/CC BY 4.0',
    zone: 32,
    // 1 km, plain XML; the mass-download link (with release and 10 km block) comes from the GeoJSON index. Wrong links
    // answer HTTP 200 with a short HTML page, which the cache rejects.
    tiles: async (bounds, cacheDir) => {
      const idx = await cachedIndex(cacheDir, 'sh-index', async () => {
        const r = await httpGet(SH_INDEX);
        if (!r.ok) throw new Error(`LoD2 SH index: HTTP ${r.status}`);
        const j = (await r.json()) as { features: { properties: { data_link: string } }[] };
        const map: Record<string, string> = {};
        for (const f of j.features) {
          const m = f.properties.data_link.match(/LoD2_32_(\d+)_(\d+)_1_SH/);
          if (m) map[`${m[1]}_${m[2]}`] = f.properties.data_link;
        }
        return map;
      });
      return gridTiles(bounds, 32, 1).flatMap(([e, n]) => {
        const link = idx[`${e}_${n}`];
        return link ? [{ key: `sh_${e}_${n}`, download: () => fetchGmlTile(link) }] : [];
      });
    },
  },
  {
    state: 'HH',
    name: '3D-Gebäudemodell LoD2-DE Hamburg, LGV',
    attribution: 'LoD2 © Freie und Hansestadt Hamburg, LGV, dl-de/by-2-0',
    zone: 32,
    // one citywide archive (≈ 660 MB) with 1 km members `LoD2_32_<E>_<N>_1_HH.gml`: only the members needed are read
    tiles: async (bounds, cacheDir) => {
      const url = await hamburgZipUrl(cacheDir);
      const release = url.match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? 'x';
      let z = remoteZips.get(url);
      if (!z) remoteZips.set(url, (z = new RemoteZip(url)));
      const zip = z;
      return gridTiles(bounds, 32, 1).map(([e, n]) => ({
        key: `hh_${release}_${e}_${n}`,
        download: async () => {
          const entry = (await zip.entries()).find((x) => x.name.endsWith(`LoD2_32_${e}_${n}_1_HH.gml`));
          return entry ? { gml: [await zip.read(entry)] } : null;
        },
      }));
    },
  },
  {
    state: 'HB',
    name: '3D-Gebäudemodell LoD2, Landesamt GeoInformation Bremen',
    attribution: 'LoD2 © Landesamt GeoInformation Bremen, CC BY 4.0',
    zone: 32,
    // two archives (Bremen, Bremerhaven), each storing an inner archive with 2 km tiles `LoD2_32_<E>_<N>_2_HB.gml`
    tiles: (bounds) =>
      gridTiles(bounds, 32, 2).map(([e, n]) => ({
        key: `hb_${e}_${n}`,
        download: async () => {
          for (const url of [HB_ZIP, HB_BHV_ZIP]) {
            const zip = await bremenInner(url);
            const entry = (await zip.entries()).find((x) => x.name.endsWith(`LoD2_32_${e}_${n}_2_HB.gml`));
            if (entry) return { gml: [await zip.read(entry)] };
          }
          return null;
        },
      })),
  },
  {
    state: 'HE',
    name: '3D-Gebäudemodelle LoD2 (INSPIRE), HVBG Hessen',
    attribution: 'LoD2 © HVBG Hessen, dl-de/zero-2-0',
    zone: 32,
    // CityGML only per cadastral district without a bbox → INSPIRE WFS by bbox (≈ 5 s per 500 m)
    tiles: inspireWfs('HE', HE_WFS, 'EPSG::4326', 1000, 300_000),
  },
  {
    state: 'SL',
    name: 'INSPIRE SL Gebäude 3D LoD2, LVGL Saarland',
    attribution: 'LoD2 © GeoBasis DE/LVGL-SL, dl-de/by-2-0',
    zone: 32,
    // only the INSPIRE WFS is open; slow (minutes for 500 m), so long timeouts and small pages
    tiles: inspireWfs('SL', SL_WFS, 'EPSG::4258', 250, 900_000),
  },
];

/** release date (YYYY-MM-DD) of a remote file from its Last-Modified header, looked up once a month */
function releaseOf(cacheDir: string, name: string, url: string): Promise<string> {
  return cachedIndex(
    cacheDir,
    name,
    async () => {
      const res = await httpGet(url, { headers: { Range: 'bytes=0-0' } });
      await res.arrayBuffer().catch(() => undefined);
      if (res.status !== 206 && !res.ok) throw new Error(`LoD2 ${url}: HTTP ${res.status}`);
      const d = new Date(res.headers.get('last-modified') ?? '');
      return { release: Number.isNaN(d.getTime()) ? 'x' : d.toISOString().slice(0, 10) };
    },
    LOD2_CHECK_MS,
  ).then((r) => r.release);
}

/** one member per km cell of a citywide ZIP read by range requests */
function cityZipTiles(
  prefix: string,
  zone: 32 | 33,
  sizeKm: number,
  zipUrl: (cacheDir: string) => Promise<{ url: string; release: string }>,
  member: (e: number, n: number) => string,
): Lod2CityProvider['tiles'] {
  return async (bounds, cacheDir) => {
    const { url, release } = await zipUrl(cacheDir);
    let z = remoteZips.get(url);
    if (!z) remoteZips.set(url, (z = new RemoteZip(url)));
    const zip = z;
    return gridTiles(bounds, zone, sizeKm).map(([e, n]) => ({
      key: `${prefix}_${release}_${e}_${n}`,
      extent: kmExtent(e, n, sizeKm),
      download: async () => {
        const name = member(e, n);
        const entry = (await zip.entries()).find((x) => x.name.endsWith(name));
        return entry ? { gml: [await zip.read(entry)] } : null;
      },
    }));
  };
}

const DD_ZIP = 'https://kommisdd.dresden.de/3d_stadtmodell/LOD2_citygml.zip';
const KA_PACKAGE = 'https://transparenz.karlsruhe.de/api/3/action/package_show?id=3d-gebaudemodell-der-stadt-karlsruhe';

export const LOD2_CITY_PROVIDERS: Lod2CityProvider[] = [
  {
    city: 'DD',
    state: 'SN',
    ags: '14612000',
    box: [13.57, 50.96, 13.97, 51.18],
    name: '3D-Stadtmodell LoD2, Landeshauptstadt Dresden',
    attribution: '3D-Stadtmodell LoD2 © Landeshauptstadt Dresden, Amt für Geodaten und Kataster, dl-de/by-2-0',
    zone: 33,
    // one citywide archive (≈ 190 MB, OpenDataPortal Dresden) with 2 km members `citygml/LoD2_33_<E>_<N>_2_SN_dd.gml`
    // on the GeoSN grid; roofs photogrammetric, modelled up to 2025, ground height `H_DGM`
    tiles: cityZipTiles('dd', 33, 2, async (cacheDir) => ({ url: DD_ZIP, release: await releaseOf(cacheDir, 'dd-release', DD_ZIP) }), (e, n) => `LoD2_33_${e}_${n}_2_SN_dd.gml`),
  },
  {
    city: 'KA',
    state: 'BW',
    ags: '08212000',
    box: [8.27, 48.94, 8.55, 49.1],
    name: '3D-Gebäudemodell LoD2, Stadt Karlsruhe',
    attribution: '3D-Gebäudemodell LoD2 © Stadt Karlsruhe, Liegenschaftsamt, CC BY 4.0',
    zone: 32,
    // transparency portal (CKAN): one archive (≈ 245 MB, file name changes per release) with 1 km members
    // `CityGML/gebaeude_lod2_<E m>_<N m>.gml`, not clipped to the cell; footprints updated every January and July
    // (ahead of LGL), roofs from 2024, new buildings partly flat boxes; ground `hoehe_gelaende`
    tiles: cityZipTiles(
      'ka',
      32,
      1,
      (cacheDir) =>
        cachedIndex(
          cacheDir,
          'ka-release',
          async () => {
            const r = await httpGet(KA_PACKAGE);
            if (!r.ok) throw new Error(`LoD2 KA index: HTTP ${r.status}`);
            const j = (await r.json()) as { result: { resources: { format?: string; name?: string; url: string; last_modified?: string }[] } };
            const res = j.result.resources.find((x) => /citygml/i.test(`${x.name} ${x.url}`) && /\.zip$/i.test(x.url));
            if (!res) throw new Error('LoD2 KA: no CityGML archive in the index');
            return { url: res.url, release: (res.url.match(/(\d{8})_citygml/)?.[1] ?? res.last_modified?.slice(0, 10) ?? 'x').replace(/-/g, '') };
          },
          LOD2_CHECK_MS,
        ),
      (e, n) => `gebaeude_lod2_${e * 1000}_${n * 1000}.gml`,
    ),
  },
];

export const lod2Provider = (state: StateCode) => LOD2_PROVIDERS.find((p) => p.state === state);

const boxesOverlap = (a: number[], b: number[]) => a[0]! <= b[2]! && a[2]! >= b[0]! && a[1]! <= b[3]! && a[3]! >= b[1]!;

/** city models for the bounds (their state must be among the states asked) */
export function lod2CitiesFor(bounds: number[], states: Lod2Provider[]): Lod2CityProvider[] {
  if (bounds.length !== 4) return [];
  return LOD2_CITY_PROVIDERS.filter((c) => states.some((p) => p.state === c.state) && boxesOverlap(bounds, c.box));
}

/** decompress helper for tests */
export const gunzipText = (file: string) => zlib.gunzipSync(fs.readFileSync(file)).toString('utf8');

/* ---------------- context buildings ---------------- */

/** States (with a LoD2 source) the bounds lie in or reach into; near a border all of them. */
export function lod2StatesFor(bounds: number[]): Lod2Provider[] {
  if (bounds.length !== 4) return [];
  const [w, s, e, n] = bounds as [number, number, number, number];
  const halfDiagM = Math.hypot((e - w) * 111_320 * Math.cos((((s + n) / 2) * Math.PI) / 180), (n - s) * 110_540) / 2;
  const { near } = statesNear([(w + e) / 2, (s + n) / 2], halfDiagM + 500);
  return near.map(lod2Provider).filter((p): p is Lod2Provider => !!p);
}

/** true when an official LoD2 model can be asked for the bounds (any German state) */
export const hasLod2Source = (bounds: number[]) => lod2StatesFor(bounds).length > 0;

/** run `fn` over `items` with at most `limit` at a time */
async function pool<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]!);
      }
    }),
  );
  return out;
}

export interface Lod2CityCheck {
  /** replace: city tile newer, state buildings of the municipality give way; supplement: only add missing buildings */
  mode: 'replace' | 'supplement';
  cityDate?: string;
  stateDate?: string;
  /** newest footprint date of the state tile: supplemented city buildings must be newer */
  stateFootprint?: string;
  stateTile?: string;
  checked: string;
}

/**
 * Monthly comparison of a city tile with the state tile at its centre. The state tile is fetched again when it is
 * older than a month, so both sides are current; a new city release has a new tile key and is compared at once.
 */
export function cityTileCheck(city: Lod2CityProvider, tile: Lod2Tile, cityFile: string, cacheDir: string): Promise<Lod2CityCheck> {
  return cachedIndex(
    path.join(cacheDir, city.city),
    `check_${tile.key}`,
    async (): Promise<Lod2CityCheck> => {
      const state = lod2Provider(city.state);
      const ext = tile.extent;
      const cityDate = (await tileDates(cityFile)).data;
      const checked = new Date().toISOString().slice(0, 10);
      if (!state || !ext) return { mode: 'replace', cityDate, checked };
      const [lon, lat] = fromUtm((ext[0] + ext[2]) / 2, (ext[1] + ext[3]) / 2, city.zone);
      const stateDir = path.join(cacheDir, state.state);
      const st = (await state.tiles([lon - 1e-5, lat - 1e-5, lon + 1e-5, lat + 1e-5], stateDir))[0];
      const stateFile = st && (await cachedTile(stateDir, st.key, st.download, { maxAgeMs: LOD2_CHECK_MS }));
      if (!st || !stateFile) return { mode: 'replace', cityDate, checked };
      const dates = await tileDates(stateFile);
      const stateDate = state.dataDate ? await state.dataDate(stateFile, st) : dates.data;
      const mode = cityDate && (!stateDate || cityDate > stateDate) ? 'replace' : 'supplement';
      return { mode, cityDate, stateDate, stateFootprint: dates.footprint ?? stateDate, stateTile: st.key, checked };
    },
    LOD2_CHECK_MS,
  );
}

/** centre of a building's first footprint in UTM */
function centreUtm(b: Lod2ContextBuilding, zone: 32 | 33): [number, number] | null {
  const ring = b.parts[0]?.footprints[0]?.[0];
  if (!ring?.length) return null;
  let x = 0, y = 0;
  for (const [lon, lat] of ring) {
    const [e, n] = toUtm(lon!, lat!, zone);
    x += e;
    y += n;
  }
  return [x / ring.length, y / ring.length];
}

const inExtent = (c: [number, number], e: [number, number, number, number]) => c[0] >= e[0] && c[0] < e[2] && c[1] >= e[1] && c[1] < e[3];

function pointInRing(lon: number, lat: number, ring: number[][]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!;
    const [xj, yj] = ring[j]!;
    if (yi! > lat !== yj! > lat && lon < ((xj! - xi!) * (lat - yi!)) / (yj! - yi!) + xi!) inside = !inside;
  }
  return inside;
}

/** true when the building's centre lies in a footprint of one of `others` */
function overlapsAny(b: Lod2ContextBuilding, others: Lod2ContextBuilding[]): boolean {
  const ring = b.parts[0]?.footprints[0]?.[0];
  if (!ring?.length) return true;
  const lon = ring.reduce((s, p) => s + p[0]!, 0) / ring.length;
  const lat = ring.reduce((s, p) => s + p[1]!, 0) / ring.length;
  return others.some((o) => o.parts.some((p) => p.footprints.some((f) => f[0] && pointInRing(lon, lat, f[0]))));
}

/**
 * Official LoD2 buildings for the project bounds from every state the bounds touch, plus city models (see
 * cityTileCheck); null when no source has a tile there (or none answered). Throws when sources failed and nothing was
 * found, so the caller can try again later.
 */
export async function computeLod2Buildings(bounds: number[], cacheDir: string): Promise<Lod2ContextBuilding[] | null> {
  const states = lod2StatesFor(bounds);
  if (!states.length) return null;
  const cities = lod2CitiesFor(bounds, states);
  const sources: { p: Lod2Provider | Lod2CityProvider; dir: string; city?: Lod2CityProvider }[] = [
    ...states.map((p) => ({ p, dir: path.join(cacheDir, p.state) })),
    ...cities.map((c) => ({ p: c, dir: path.join(cacheDir, c.city), city: c })),
  ];
  const jobs: { src: (typeof sources)[number]; tile: Lod2Tile }[] = [];
  const errors: string[] = [];
  for (const src of sources) {
    try {
      for (const tile of await src.p.tiles(bounds, src.dir)) jobs.push({ src, tile });
    } catch (e) {
      errors.push(`${src.city?.city ?? src.p.state}: ${(e as Error).message}`);
    }
  }
  const seen = new Set<string>();
  const stateFound: Lod2ContextBuilding[] = [];
  const cityFound: { b: Lod2ContextBuilding; city: Lod2CityProvider }[] = [];
  /** city tiles that loaded, with the outcome of their monthly check */
  const cityTiles: { city: Lod2CityProvider; extent: [number, number, number, number]; check: Lod2CityCheck }[] = [];
  let any = false;
  await pool(jobs, 3, async ({ src, tile }) => {
    const label = src.city?.city ?? src.p.state;
    try {
      const file = await cachedTile(src.dir, tile.key, tile.download);
      if (!file) return;
      if (src.city) {
        if (!tile.extent) return;
        // without a check result the city tile is left out and the state model stays
        cityTiles.push({ city: src.city, extent: tile.extent, check: await cityTileCheck(src.city, tile, file, cacheDir) });
      }
      any = true;
      for (const b of await lod2BuildingsFrom(tileText(file), bounds, src.p.zone)) {
        if (seen.has(b.gmlId)) continue;
        seen.add(b.gmlId);
        if (src.city) cityFound.push({ b: { ...b, state: src.p.state, city: src.city.city }, city: src.city });
        else stateFound.push({ ...b, state: src.p.state });
      }
    } catch (e) {
      errors.push(`${label} ${tile.key}: ${(e as Error).message}`);
    }
  });
  // state buildings of a municipality give way where its city tile is the newer one
  const kept = stateFound.filter((b) => {
    for (const t of cityTiles) {
      if (t.check.mode !== 'replace' || t.city.state !== b.state || t.city.ags !== b.ags) continue;
      const c = centreUtm(b, t.city.zone);
      if (c && inExtent(c, t.extent)) return false;
    }
    return true;
  });
  const out = [...kept];
  // city buildings: all from newer tiles; from older ones only buildings newer than the state footprints that the
  // state model doesn't have (each building belongs to the tile its centre lies in; members may overlap)
  for (const { b, city } of cityFound) {
    const c = centreUtm(b, city.zone);
    const t = c && cityTiles.find((x) => x.city === city && inExtent(c, x.extent));
    if (!t) continue;
    if (t.check.mode === 'replace') out.push(b);
    else if (b.date && t.check.stateFootprint && b.date > t.check.stateFootprint && !overlapsAny(b, kept)) out.push(b);
  }
  if (errors.length) console.warn('[api] LoD2 sources failed', errors.join('; '));
  if (!out.length && errors.length) throw new Error(errors[0]);
  return any ? out : null;
}

/** licence notes of the state and city models the buildings come from */
export function lod2Attribution(buildings: { source?: string; state?: string; city?: string }[]): string[] {
  const lod2 = buildings.filter((b) => b?.source === 'lod2');
  const states = new Set(lod2.filter((b) => !b.city).map((b) => b.state ?? 'SN'));
  const cities = new Set(lod2.map((b) => b.city).filter(Boolean));
  return [
    ...LOD2_CITY_PROVIDERS.filter((c) => cities.has(c.city)).map((c) => c.attribution),
    ...LOD2_PROVIDERS.filter((p) => states.has(p.state)).map((p) => p.attribution),
  ];
}
