/**
 * Gemeinsame Kennwerte der Dichte- und Freiraum-Angaben (Projektübersicht, Berichtsblatt „Dichte und Freiraum“, Übersicht in
 * Auswerten): Belegung je Wohnungstyp und Freifläche. Eine Quelle für API und Web.
 *
 * Belegung je Wohnungstyp (Einwohner je Wohnung) – Annahme für die Dichte „Einwohner je ha (geschätzt)“. Eine Quelle für die
 * Projektübersicht (apps/api lib/projectFigures.ts), das Berichtsblatt „Dichte und Freiraum“ (apps/web lib/workspace/densitySheet.ts)
 * und die Übersicht in Auswerten (apps/web lib/modes/density.ts).
 *
 * Studio (1 Zi.) 1,3 · 1-bed (2 Zi.) 1,7 · 2-bed (3 Zi.) 2,4 · 3-bed (4 Zi.) 3,1 · 4-bed (5 Zi.) 3,6; ohne Typ 2,0 (mittlere
 * Haushaltsgröße DE).
 */
export const OCCUPANCY: Readonly<Record<string, number>> = Object.freeze({ Studio: 1.3, '1-bed': 1.7, '2-bed': 2.4, '3-bed': 3.1, '4-bed': 3.6 });
export const OCCUPANCY_DEFAULT = 2.0;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** geschätzte Einwohner (ungerundet): Wohnungen je Typ × Belegung, Wohnungen ohne Typ × OCCUPANCY_DEFAULT */
export function estimateResidents(units: number, unitsByType: Record<string, number | undefined> | null | undefined): number {
  const byType = unitsByType ?? {};
  let typed = 0;
  let residents = 0;
  for (const [k, n] of Object.entries(byType)) {
    if (!finite(n) || n <= 0) continue;
    typed += n;
    residents += n * (OCCUPANCY[k] ?? OCCUPANCY_DEFAULT);
  }
  return residents + Math.max(0, (finite(units) ? units : 0) - typed) * OCCUPANCY_DEFAULT;
}

export interface OpenSpaceAreas {
  siteArea?: number | null;
  footprintArea?: number | null;
  roadArea?: number | null;
  parkingArea?: number | null;
}

/**
 * Freifläche (m²) = unbebaute Grundstücksfläche ohne Verkehrsflächen und Stellplätze: Grundstück − Grundfläche der Gebäude −
 * Straßen/Wege − Stellplatzflächen. Grünflächen (Parks) zählen als Freifläche. null ohne Grundstück.
 */
export function openSpaceArea(a: OpenSpaceAreas): number | null {
  const site = a.siteArea;
  if (!finite(site) || site <= 0) return null;
  const minus = (v: number | null | undefined) => (finite(v) && v > 0 ? v : 0);
  return Math.max(0, site - minus(a.footprintArea) - minus(a.roadArea) - minus(a.parkingArea));
}

/** Freifläche als Anteil des Grundstücks 0–1 (null ohne Grundstück) */
export function openSpaceShare(a: OpenSpaceAreas): number | null {
  const open = openSpaceArea(a);
  return open === null ? null : Math.min(1, open / (a.siteArea as number));
}
