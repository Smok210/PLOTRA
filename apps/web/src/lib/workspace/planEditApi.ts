// Anbindung des Grundriss-Editors an den Server (plan-edits, siehe lib/api/endpoints.ts).
import { ApiError } from '../api/http';
import { checkPlanEdit, deletePlanEdit, getPlanEdit, listPlanEdits, savePlanEdit, shareApi } from '../api/endpoints';
import { detailedPlans } from './detailedPlans.svelte';
import type { FpVariant } from './floorPlanDto';
import { withModelAreas } from './planAreas';
import type { PlanCheckResult } from './planCheck';
import type { PlanEditApi } from './planEditor.svelte';

export const planEditApi: PlanEditApi = {
  list: (projectId, scenarioId) => listPlanEdits(projectId, scenarioId),
  async get(projectId, scenarioId, buildingId, blockIndex) {
    try {
      // eingefrorene Ausgangsfassung: Raumflächen aus dem Modell wie bei frischen Ergebnissen (planAreas.ts)
      const got = await getPlanEdit<FpVariant>({ projectId, scenarioId, buildingId, blockIndex });
      return { ...got, base: withModelAreas(got.base) };
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  },
  // Lernkontext ohne Ortsbezug (Dok. 52 §4.4 Nr. 5): Landesrecht, mit dem gerechnet wurde bzw. das am Standort gilt
  save: (projectId, scenarioId, buildingId, blockIndex, body) =>
    savePlanEdit({ projectId, scenarioId, buildingId, blockIndex }, { ...body, learningContext: { state: detailedPlans.entries[buildingId]?.job?.settings?.state ?? detailedPlans.legalState } }),
  remove: (projectId, scenarioId, buildingId, blockIndex) => deletePlanEdit({ projectId, scenarioId, buildingId, blockIndex }),
  // Landesrecht, mit dem der Grundriss berechnet wurde (Auftrag); sonst das aktuelle (Standort bzw. Übersteuerung)
  // Prüfmodus der Bewegungsflächen (Dok. 58): Standard oder barrierefrei (DIN 18040-2)
  check: (projectId, scenarioId, buildingId, blockIndex, variant, opts) =>
    checkPlanEdit<PlanCheckResult>(
      { projectId, scenarioId, buildingId, blockIndex },
      { variant: { units: variant.units, model: variant.model }, ...(opts?.ops ? { ops: opts.ops } : {}), state: detailedPlans.entries[buildingId]?.job?.settings?.state ?? detailedPlans.legalState, ...(opts?.clearanceMode && opts.clearanceMode !== 'standard' ? { clearanceMode: opts.clearanceMode } : {}) }
    )
};

/**
 * Freigabe-Link (nur lesend): Bearbeitungen samt Ausgangsfassung kommen in einem Abruf; Speichern und Löschen gibt es nicht.
 * Je Token und Variante ein Objekt, damit planEditor.connect bei gleichem Stand nichts neu lädt.
 */
const sharedApis = new Map<string, PlanEditApi>();
export function sharedPlanEditApi(token: string): PlanEditApi {
  const hit = sharedApis.get(token);
  if (hit) return hit;
  let cache: Promise<{ edit: import('./planEditTypes').PlanEdit; base: unknown }[]> | null = null;
  let cachedFor = '';
  const load = (scenarioId: string) => {
    if (!cache || cachedFor !== scenarioId) { cachedFor = scenarioId; cache = shareApi.sharedPlanEdits(scenarioId, token); }
    return cache;
  };
  const api: PlanEditApi = {
    list: async (_p, s) => (await load(s)).map((x) => x.edit),
    async get(_p, s, b, i) {
      const x = (await load(s)).find((y) => y.edit.buildingId === b && y.edit.blockIndex === i);
      return x ? { edit: x.edit, base: withModelAreas(x.base as FpVariant) } : null;
    },
    save: async () => { throw new Error('read-only'); },
    remove: async () => { throw new Error('read-only'); }
  };
  sharedApis.set(token, api);
  return api;
}

/** die eine Anbindung für Workspace und Plan-Blatt: im Freigabe-Link nur lesend, sonst am Projekt */
export const planEditApiFor = (shareToken: string | null): PlanEditApi => (shareToken ? sharedPlanEditApi(shareToken) : planEditApi);
