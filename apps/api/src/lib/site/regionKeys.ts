// Gemeinde und Kreis am Grundstück (Markt im Eignungsprofil, Dok. 60 §4.6): Amtlicher Regionalschlüssel (ARS, 12 Stellen) und
// Gemeindeschlüssel (AGS, 8 Stellen) aus dem WFS der BKG-Verwaltungsgebiete 1 : 250 000 (VG250, Ebene Gemeinden), Punktabfrage mit
// fes:Intersects, ohne Geometrie in der Antwort. Kreisschlüssel = die ersten 5 Stellen. Geprüft 20.11.2026 (Dresden-Neustadt →
// ARS 146120000000, AGS 14612000, „Dresden“). Kostenlos, ohne Anmeldung; Datenlizenz Deutschland – Namensnennung 2.0.
//
// Gebietsstand: VG250 ist aktuell (2026); die Zensus-Datenbank führt Gemeinden auf dem Stand 15.05.2022, INKAR 2025 Kreise auf dem
// Stand 31.12.2023. Ist eine Gemeinde seitdem fusioniert, fehlt ihr Zensus-Gemeindewert (benannt, nicht geraten); Kreise sind seit
// 2021 unverändert.
import type { MarketSource } from './suitabilityTypes.js';
import type { LonLat, SiteDeps } from './types.js';

export const VG250_WFS = 'https://sgx.geodatenzentrum.de/wfs_vg250';

export const VG250_SOURCE: MarketSource = {
  id: 'bkg-vg250',
  name: 'BKG Verwaltungsgebiete 1 : 250 000 (Gemeinde und Kreis am Grundstück)',
  attribution: '© BKG (2026) dl-de/by-2-0, Datenquellen: https://sgx.geodatenzentrum.de/web_public/gdz/datenquellen/datenquellen_vg_nuts.pdf',
  license: 'Datenlizenz Deutschland – Namensnennung 2.0',
  url: 'https://gdz.bkg.bund.de',
};

/** Gemeinde am Punkt */
export interface RegionKeys {
  /** Amtlicher Regionalschlüssel, 12 Stellen (so führt ihn die Zensus-Datenbank, GEOGM4) */
  ars: string;
  /** Amtlicher Gemeindeschlüssel, 8 Stellen */
  ags: string;
  /** Kreisschlüssel, 5 Stellen (Zensus GEOLK4, INKAR Kreise) */
  district: string;
  /** Gemeindename (VG250 „gen“) */
  name: string;
}

export function vg250Url(at: LonLat): string {
  const filter =
    '<fes:Filter xmlns:fes="http://www.opengis.net/fes/2.0" xmlns:gml="http://www.opengis.net/gml/3.2"><fes:Intersects><fes:ValueReference>geom</fes:ValueReference>' +
    `<gml:Point srsName="urn:ogc:def:crs:EPSG::4326"><gml:pos>${at[1].toFixed(6)} ${at[0].toFixed(6)}</gml:pos></gml:Point></fes:Intersects></fes:Filter>`;
  const q = new URLSearchParams({
    SERVICE: 'WFS',
    VERSION: '2.0.0',
    REQUEST: 'GetFeature',
    TYPENAMES: 'vg250:vg250_gem',
    OUTPUTFORMAT: 'application/json',
    PROPERTYNAME: 'ars,ags,gen,gf',
    FILTER: filter,
  });
  return `${VG250_WFS}?${q.toString()}`;
}

/** Antwort lesen; bei mehreren Treffern (Gewässerflächen, Grenzpunkt) zählt die Landfläche (gf 4 vor 3 vor Gewässer) */
export function parseVg250(text: string): RegionKeys | null {
  let j: { features?: { properties?: Record<string, unknown> }[] };
  try {
    j = JSON.parse(text);
  } catch {
    throw new Error('vg250: keine JSON-Antwort');
  }
  const cands = (j.features ?? [])
    .map((f) => f.properties ?? {})
    .filter((p) => typeof p.ars === 'string' && /^\d{12}$/.test(p.ars as string))
    .sort((a, b) => Number(b.gf ?? 0) - Number(a.gf ?? 0));
  const p = cands[0];
  if (!p) return null;
  const ars = p.ars as string;
  const ags = typeof p.ags === 'string' && /^\d{8}$/.test(p.ags) ? p.ags : ars.slice(0, 5) + ars.slice(9);
  return { ars, ags, district: ars.slice(0, 5), name: String(p.gen ?? '') };
}

export async function regionKeysAt(deps: SiteDeps, at: LonLat): Promise<RegionKeys | null> {
  const r = await deps.fetch(vg250Url(at), { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(deps.timeoutMs) });
  if (!r.ok) throw new Error(`vg250 ${r.status}`);
  return parseVg250(await r.text());
}
