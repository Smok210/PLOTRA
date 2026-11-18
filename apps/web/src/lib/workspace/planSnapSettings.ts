// Fangarten des Grundriss-Editors (Dok. 57 E1): Schalter je Art und Hauptschalter, lokal im Browser gespeichert. Der Speicher
// kann fehlen oder werfen (privates Fenster, gesperrte Daten) – dann gelten die Standardwerte.

import { SNAP_KINDS, type SnapKind } from './planSnap';

const KEY = 'plotra.planSnap.v1';

export interface SnapSettings { on: boolean; kinds: SnapKind[] }
/** Standard: alle Fangarten außer dem festen 15°-Raster (Winkel frei auf 0,1°) */
export const DEFAULT_SNAP: SnapSettings = { on: true, kinds: SNAP_KINDS.filter((k) => k !== 'step15') };

export function loadSnapSettings(storage: Pick<Storage, 'getItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null): SnapSettings {
  try {
    const raw = storage?.getItem(KEY);
    if (!raw) return { ...DEFAULT_SNAP, kinds: [...DEFAULT_SNAP.kinds] };
    const v = JSON.parse(raw) as Partial<SnapSettings>;
    const kinds = Array.isArray(v.kinds) ? SNAP_KINDS.filter((k) => v.kinds!.includes(k)) : [...DEFAULT_SNAP.kinds];
    return { on: v.on !== false, kinds };
  } catch {
    return { ...DEFAULT_SNAP, kinds: [...DEFAULT_SNAP.kinds] };
  }
}

export function saveSnapSettings(s: SnapSettings, storage: Pick<Storage, 'setItem'> | null = typeof localStorage !== 'undefined' ? localStorage : null): void {
  try {
    storage?.setItem(KEY, JSON.stringify({ on: s.on, kinds: SNAP_KINDS.filter((k) => s.kinds.includes(k)) }));
  } catch {
    /* ohne Speicher gilt die Einstellung nur bis zum Neuladen */
  }
}

/** Fangsymbol je Art als SVG-Pfad im Feld [-1, 1]² (nur Linien; Bildschirmgröße gibt der Aufrufer vor) */
export const SNAP_GLYPH: Record<SnapKind, string> = {
  endpoint: 'M-1 -1H1V1H-1Z',
  midpoint: 'M0 -1.05L1.05 0.85H-1.05Z',
  intersection: 'M-1 -1L1 1M1 -1L-1 1',
  perpendicular: 'M-1 1H1M0 1V-1M0 0.35H0.65V1',
  face: 'M-1 -1H1L-1 1H1Z',
  extension: 'M-1 0H-0.35M0.35 0H1M0 -1V-0.35M0 0.35V1',
  parallel: 'M-1 0.55L0.15 -1M-0.15 1L1 -0.55',
  angle: 'M-1 1H1M-1 1L0.7 -0.9M0.2 1A1.2 1.2 0 0 0 -0.05 0.15',
  step15: 'M-1 1H1M-1 1L1 -0.15M-1 1L0.35 -0.9',
  grid: 'M-1 -0.4H1M-1 0.4H1M-0.4 -1V1M0.4 -1V1'
};

/** Namen der Fangarten (englische Schlüssel für t(); deutsch in i18n/parts/snap.de.json) */
export const SNAP_NAME: Record<SnapKind, string> = {
  endpoint: 'Endpoint',
  midpoint: 'Midpoint',
  intersection: 'Intersection',
  perpendicular: 'Perpendicular',
  face: 'Wall face',
  extension: 'Extension',
  parallel: 'Parallel/perpendicular to the wall',
  angle: 'Facade angle',
  step15: 'Angle in 15° steps',
  grid: 'Grid 62.5 mm'
};
