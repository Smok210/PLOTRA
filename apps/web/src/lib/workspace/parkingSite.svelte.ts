// Stellplatzregel am Projektstandort (GET /api/parking-site/:projectId): Satzung der Gemeinde bzw. Landesrecht, Haltestellen mit Takt
// und der Vorschlag für Zone und Minderungen. Je Projekt einmal geladen; die Rechnung selbst läuft im Browser mit
// @plotra/engine/parkingDemand (dieselbe Funktion wie im Generator).
import type { ParkingChoices, ParkingRule, TransitStop } from '@plotra/engine/parkingDemand';
import { http } from '../api/http';

export interface ParkingSite {
  region: { ags: string; name: string } | null;
  land: string | null;
  rules: ParkingRule[];
  suggestions: Record<string, { choices: ParkingChoices; met: Record<string, TransitStop>; possible: string[] }>;
  transit: { stops: TransitStop[]; source: string; refDate: string } | null;
}

class ParkingSiteStore {
  data = $state<ParkingSite | null>(null);
  loading = $state(false);
  failed = $state(false);
  #key = '';

  async load(projectId: string, scenarioId?: string) {
    const key = `${projectId}|${scenarioId ?? ''}`;
    if (key === this.#key && (this.data || this.loading)) return;
    this.#key = key;
    this.loading = true;
    this.failed = false;
    this.data = null;
    try {
      const r = await http.get<{ site: ParkingSite | null }>(`/parking-site/${projectId}${scenarioId ? `?scenario=${encodeURIComponent(scenarioId)}` : ''}`);
      if (key === this.#key) this.data = r.site;
    } catch {
      if (key === this.#key) this.failed = true;
    } finally {
      if (key === this.#key) this.loading = false;
    }
  }
}

export const parkingSite = new ParkingSiteStore();

/** Beispielwohnungen aus dem Wohnungsmix (je Prozentpunkt eine Wohnung mit der mittleren Fläche ihres Typs) für die Vorschau */
export function sampleUnits(mix: readonly { name: string; percentage: number }[], spans: readonly { name: string; areaSpan?: { t0: number; t1: number } }[]): { area: number }[] {
  const out: { area: number }[] = [];
  for (const m of mix) {
    const s = spans.find((x) => x.name === m.name)?.areaSpan;
    const area = s ? (s.t0 + s.t1) / 2 : 70;
    for (let i = 0; i < Math.round(m.percentage); i++) out.push({ area });
  }
  return out.length ? out : Array.from({ length: 100 }, () => ({ area: 70 }));
}
