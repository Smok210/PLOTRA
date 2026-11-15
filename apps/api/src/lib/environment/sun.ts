// Anbieter Besonnung/Tageslicht (Dok. 49, Paket U2): mögliche Sonnenstunden am 21.3./17.1. und VSC je Fassadenseite mit
// Verschattung durch Umgebung und eigene Baukörper (UMW-B5). Phase 0: Platzhalter ohne Rechnung.

import type { BlockEnvironment, EnvDeps, EnvQuery, ProviderResult } from './types.js';

export const SUN_REVISION = 0;

export async function sunForFacades(_q: EnvQuery, _deps: EnvDeps): Promise<ProviderResult<BlockEnvironment[]>> {
  return { sources: [] };
}
