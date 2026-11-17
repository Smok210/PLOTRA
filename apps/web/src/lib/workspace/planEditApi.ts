// Anbindung des Grundriss-Editors an den Server (plan-edits, siehe lib/api/endpoints.ts).
import { ApiError } from '../api/http';
import { deletePlanEdit, getPlanEdit, listPlanEdits, savePlanEdit } from '../api/endpoints';
import type { FpVariant } from './floorPlanDto';
import type { PlanEditApi } from './planEditor.svelte';

export const planEditApi: PlanEditApi = {
  list: (projectId, scenarioId) => listPlanEdits(projectId, scenarioId),
  async get(projectId, scenarioId, buildingId, blockIndex) {
    try {
      return await getPlanEdit<FpVariant>({ projectId, scenarioId, buildingId, blockIndex });
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  },
  save: (projectId, scenarioId, buildingId, blockIndex, body) => savePlanEdit({ projectId, scenarioId, buildingId, blockIndex }, body),
  remove: (projectId, scenarioId, buildingId, blockIndex) => deletePlanEdit({ projectId, scenarioId, buildingId, blockIndex })
};
