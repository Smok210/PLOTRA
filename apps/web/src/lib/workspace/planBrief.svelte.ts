// Steckbrief eines Bebauungsplans am Klickpunkt der 3D-Ansicht (Dok. 75 §21/§22): ein Klick auf eine farbige Planfläche einer
// eingeblendeten Planebene zeigt die Pläne an dieser Stelle als Karte am Mauszeiger. Ohne Ebene oder neben den Flächen geschieht nichts. Die Werte (Art, Maß der Nutzung) kommen aus dem
// Steckbrief des Projekts bzw. aus bestätigten Werten anderer Nutzer – die Dienste selbst liefern nur Name, Datum und Unterlagen.
import { bplan, type PlanBrief } from './bplan.svelte';
import type { BplanZone } from './bplanTypes';

/** Nummern in einer Planbezeichnung („3052“, „129.3“, „85 z“ → „85z“); zum Abgleich zweier Schreibweisen desselben Plans */
const numbers = (s: string): string[] => [...s.toLowerCase().matchAll(/\d+(?:[.,]\d+)?(?:\s?[a-z]\b)?/g)].map((m) => m[0].replace(/\s/g, '').replace(',', '.'));
const plain = (s: string): string => s.toLowerCase().replace(/[^a-z0-9äöüß]+/g, '');

/** Bezeichnen zwei Namen denselben Plan? Gemeinsame Nummer mit mindestens drei Zeichen oder ein Name enthält den anderen. */
export function samePlan(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const pa = plain(a);
  const pb = plain(b);
  if (pa.length >= 4 && pb.length >= 4 && (pa.includes(pb) || pb.includes(pa))) return true;
  const nb = new Set(numbers(b).filter((n) => n.length >= 3));
  return numbers(a).some((n) => nb.has(n));
}

/** Zahl der Vollgeschosse in römischen Ziffern, wie auf dem Plan */
export function roman(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 39) return String(n);
  return 'X'.repeat(Math.floor(n / 10)) + ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX'][n % 10];
}

class PlanBriefStore {
  open = $state(false);
  /** Klickpunkt im Fenster (px) */
  x = $state(0);
  y = $state(0);
  loading = $state(false);
  plans = $state.raw<PlanBrief[]>([]);
  /** aufgeklappter Plan */
  expanded = $state(0);
  private seq = 0;

  /** Pläne der eingeblendeten Ebenen am Klickpunkt abfragen; die Karte klappt nur auf, wenn dort eine Planfläche liegt */
  async show(projectId: string, x: number, y: number, lon: number, lat: number, layerIds: string[]) {
    const mine = ++this.seq;
    this.open = false;
    this.loading = true;
    // Werte des Projekts für den Abgleich bereithalten (lädt nur beim ersten Mal)
    bplan.open(projectId);
    const plans = await bplan.plansAt(projectId, lon, lat, layerIds);
    if (mine !== this.seq) return;
    this.loading = false;
    if (!plans.length) return;
    this.x = x;
    this.y = y;
    this.plans = plans;
    this.expanded = 0;
    this.open = true;
  }

  close() {
    this.seq++;
    this.open = false;
    this.loading = false;
  }

  /** Werte zu einem Plan: aus dem Steckbrief des Projekts, sonst von anderen Nutzern bestätigt */
  valuesFor(plan: PlanBrief): { zone: BplanZone; zones: number; origin: 'project' | 'shared' } | null {
    const own = bplan.record;
    if (own?.zones.length && samePlan(own.planName, plan.name)) return { zone: bplan.activeZone ?? own.zones[0], zones: own.zones.length, origin: 'project' };
    const shared = bplan.shared;
    if (shared?.zones.length && samePlan(shared.planName, plan.name)) return { zone: shared.zones[0], zones: shared.zones.length, origin: 'shared' };
    return null;
  }
}

export const planBrief = new PlanBriefStore();
