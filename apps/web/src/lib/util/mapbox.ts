import { MAPBOX_TOKEN } from '../config';
import { locale } from '../i18n/index.svelte';
import { regionOfFeatures, type SiteRegion } from '../workspace/siteDefaults';

/** Statisches Kartenbild für Bounds (Projekt-Thumbnails, Fallback wenn kein Server-Thumbnail). */
export function staticMapUrl(bounds: [number, number, number, number] | undefined, w = 320, h = 200, style = 'mapbox/light-v11'): string | null {
  if (!bounds || !MAPBOX_TOKEN) return null;
  const b = bounds.map((v) => v.toFixed(6)).join(',');
  return `https://api.mapbox.com/styles/v1/${style}/static/[${b}]/${w}x${h}@2x?padding=0&attribution=false&logo=false&access_token=${MAPBOX_TOKEN}`;
}

/** Raster-Kachel (Static Tiles API) – Bodentextur der 3D-Szene. */
export function tileUrl(z: number, x: number, y: number, style = 'mapbox/light-v11'): string {
  return `https://api.mapbox.com/styles/v1/${style}/tiles/512/${z}/${x}/${y}@2x?access_token=${MAPBOX_TOKEN}`;
}

export interface GeocodeResult {
  id: string;
  title: string;
  subtitle: string;
  center: [number, number];
  bbox?: [number, number, number, number];
}

/** Mapbox Geocoding API v5 (gleicher Token). */
export async function geocode(q: string, proximity?: [number, number], signal?: AbortSignal): Promise<GeocodeResult[]> {
  if (!MAPBOX_TOKEN || !q.trim()) return [];
  const url = new URL(`https://api.mapbox.com/geocoding/v5/mapbox.places/${encodeURIComponent(q.trim())}.json`);
  url.searchParams.set('access_token', MAPBOX_TOKEN);
  url.searchParams.set('autocomplete', 'true');
  url.searchParams.set('limit', '6');
  // Adressen zuerst: Mit einer Hausnummer in der Eingabe liefert Mapbox so die genaue Adresse statt nur die Straße.
  url.searchParams.set('types', 'address,poi,postcode,place,locality,neighborhood,district');
  url.searchParams.set('language', locale.current);
  if (proximity) url.searchParams.set('proximity', proximity.join(','));
  const res = await fetch(url, { signal });
  if (!res.ok) return [];
  const data = await res.json();
  return (data.features ?? []).map((f: any) => {
    const [title, ...rest] = String(f.place_name ?? f.text).split(', ');
    // Der erste Teil von place_name enthält die Hausnummer in der Schreibweise der Sprache („Hauptstraße 12“);
    // f.text ist bei Adressen nur der Straßenname.
    return { id: f.id, title: title || f.text, subtitle: rest.join(', '), center: f.center, bbox: f.bbox };
  });
}

/** Reverse-Geocoding für Stadt/Bezirk eines neuen Projekts. */
export async function reverseGeocode(lon: number, lat: number): Promise<{ city?: string; district?: string; name?: string }> {
  if (!MAPBOX_TOKEN) return {};
  try {
    const res = await fetch(
      `https://api.mapbox.com/geocoding/v5/mapbox.places/${lon},${lat}.json?types=place,locality,neighborhood,address&access_token=${MAPBOX_TOKEN}`
    );
    const data = await res.json();
    const find = (t: string) => data.features?.find((f: any) => String(f.place_type).includes(t))?.text;
    const city = find('place');
    const district = find('neighborhood') ?? find('locality');
    return { city, district, name: [district, city].filter(Boolean).join(', ') || undefined };
  } catch {
    return {};
  }
}

/**
 * Bundesland und Staat eines Punkts (Reverse-Geocoding, Typen region/country) – für das Landesrecht der Grundrisse
 * (workspace/siteDefaults.ts). null ohne Token, ohne Treffer oder bei einem Fehler des Dienstes.
 */
export async function reverseRegion(lon: number, lat: number, signal?: AbortSignal): Promise<SiteRegion | null> {
  if (!MAPBOX_TOKEN || !Number.isFinite(lon) || !Number.isFinite(lat)) return null;
  try {
    const res = await fetch(`https://api.mapbox.com/geocoding/v5/mapbox.places/${lon},${lat}.json?types=region,country&language=${locale.current}&access_token=${MAPBOX_TOKEN}`, { signal });
    if (!res.ok) return null;
    return regionOfFeatures((await res.json()).features);
  } catch {
    return null;
  }
}
