// Grundrisse aus dem Chat (Ereignis „floorPlans“ des Assistenten, start_floor_plans): dieselbe Berechnung wie der Knopf
// „Grundrisse berechnen“ im Gebäudepanel – Landesrecht des Standorts, Übersteuerungen, Nachbargebäude (Besonnung), Übernahme der
// Teilung nach Lärm. Die Gebäude laufen nacheinander (der Server lässt je Nutzer nur wenige offene Aufträge zu).
import { detailedPlans } from './detailedPlans.svelte';
import { scenarioPrismsBody } from '../scene/scenarioPrisms';
import { notify } from '../stores/ui';
import { t } from '../i18n/index.svelte';
import type { BuildingObject, PlotraObject } from '../types';

/** Teil des Arbeitsbereichs, den die Berechnung braucht */
export interface AgentFloorPlanHost {
  projectId: string;
  evaluationId: string;
  objects: PlotraObject[];
  globalInputs: unknown;
  update: (id: string, fn: (o: PlotraObject) => PlotraObject) => void;
  reloadEvaluation: () => Promise<unknown>;
}

export interface AgentFloorPlanRequest {
  evaluationId: string;
  buildingIds: string[];
  effort?: 'fast' | 'normal';
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** höchstens so viele eigene Aufträge gleichzeitig offen (Server: FLOORPLAN_JOBS_PER_USER, Vorgabe 2) */
const MAX_OPEN = 1;

let chain: Promise<void> = Promise.resolve();

/**
 * Startet die Grundrisse für die genannten Gebäude. Gehört die Anfrage zu einem anderen Szenario als dem offenen, geschieht nichts
 * (der Assistent liest dann „none“ und sagt es). Vorher wird das Szenario neu geladen, damit gerade im Chat gebaute Gebäude da sind.
 * `deps` nur für Tests.
 */
export function startAgentFloorPlans(
  host: AgentFloorPlanHost,
  req: AgentFloorPlanRequest,
  deps: { plans?: Pick<typeof detailedPlans, 'start' | 'running' | 'detecting'>; wait?: (ms: number) => Promise<unknown> } = {}
): Promise<void> {
  const plans = deps.plans ?? detailedPlans;
  const wait = deps.wait ?? sleep;
  const run = async () => {
    if (req.evaluationId !== host.evaluationId) return;
    await host.reloadEvaluation();
    // Landesrecht des Standorts abwarten (höchstens 10 s), sonst rechnete der Server mit dem Rückfallprofil
    for (let k = 0; k < 20 && plans.detecting; k++) await wait(500);
    let started = 0;
    for (const id of req.buildingIds) {
      // eigene offene Aufträge abwarten (höchstens etwa 10 min je Gebäude)
      for (let k = 0; k < 300 && req.buildingIds.filter((x) => plans.running(x)).length >= MAX_OPEN; k++) await wait(2000);
      // Gebäude erst jetzt holen: es kann sich während der Wartezeit geändert haben (z. B. Teilung nach Lärm übernommen)
      const b = host.objects.find((o) => o.id === id && o.type === 'building') as BuildingObject | undefined;
      if (!b) continue;
      await plans.start(host.projectId, b, req.effort ?? 'normal', scenarioPrismsBody(host.objects, b.id), {
        adopt: (nb) => host.update(b.id, () => nb),
        current: () => host.objects.find((o) => o.id === b.id) as BuildingObject | undefined,
        userProjectDefaults: host.globalInputs
      });
      if (++started === 1) notify.info(t('The assistant started the floor plans. Progress is shown in the building panel.'), t('Floor plans'));
    }
  };
  chain = chain.then(run, run);
  return chain;
}
