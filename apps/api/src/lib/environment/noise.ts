// Anbieter Lärm (Dok. 49, Paket U1): Lärmpegel je Fassadenseite aus der UBA-Lärmkartierung (WMS GetFeatureInfo,
// info_format application/geo+json, Feld `Lärmpegelklasse`), Eigenabschirmung (UMW-L7), maßgeblicher Außenlärmpegel und
// Lärmpegelbereich (UMW-L8). Phase 0: Platzhalter ohne Abfrage.

import type { BlockEnvironment, EnvDeps, EnvQuery, ProviderResult } from './types.js';

export const NOISE_REVISION = 0;

export async function noiseForFacades(_q: EnvQuery, _deps: EnvDeps): Promise<ProviderResult<BlockEnvironment[]>> {
  return { sources: [] };
}
