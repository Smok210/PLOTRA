// Anbieter Standortgefahren (Dok. 49, Paket U3): Hochwasser (ÜSG/HQ100, HQextrem), Starkregen, Radon, Störfallbetriebe aus
// öffentlichen Karten (WMS GetFeatureInfo). Phase 0: Platzhalter ohne Abfrage.

import type { EnvDeps, EnvQuery, ProviderResult, SiteHazards } from './types.js';

export const HAZARDS_REVISION = 0;

export async function hazardsForSite(_q: EnvQuery, _deps: EnvDeps): Promise<ProviderResult<SiteHazards>> {
  return { sources: [] };
}
