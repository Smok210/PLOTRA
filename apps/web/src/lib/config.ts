// Laufzeit-Konfiguration (Vite-Env). Mapbox-Token NIE hart codieren.
export const APP_VERSION = '0.1.0';
export const MAPBOX_TOKEN = (import.meta.env.VITE_MAPBOX_TOKEN as string | undefined) ?? '';
/** own Google Maps Platform key for the Map Tiles API (Photorealistic 3D Tiles); empty = option hidden */
export const GOOGLE_MAPS_KEY = (import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined) ?? '';

/**
 * Export-Sperre für den Free-Tarif (rein clientseitig, „Export is a Pro feature“).
 * VITE_EXPORT_GATE = "plan" (Default: Free gesperrt) | "off" (alle Exporte frei).
 */
export const EXPORT_GATE = ((import.meta.env.VITE_EXPORT_GATE as string | undefined) ?? 'plan') as 'plan' | 'off';

export const MAPBOX_STYLE_LIGHT = 'mapbox://styles/mapbox/light-v11';
/** Terrain base map style (own Mapbox Studio style). Empty → built-in fallback style. */
export const MAPBOX_TERRAIN_STYLE = (import.meta.env.VITE_MAPBOX_TERRAIN_STYLE as string | undefined) ?? '';
export const MAPBOX_STYLE_SATELLITE = 'mapbox://styles/mapbox/satellite-v9'; // aerial imagery without labels
export const DEFAULT_MAP_CENTER: [number, number] = [13.7373, 51.0504]; // Dresden (Altstadt): Flurstücke liegen derzeit für Sachsen vor
