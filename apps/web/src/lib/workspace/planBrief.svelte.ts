// Steckbrief eines Bebauungsplans am Klickpunkt der 3D-Ansicht (Dok. 75 §21): ein Klick auf eine eingeblendete Planebene
// fragt die Pläne an dieser Stelle ab und zeigt sie als Karte am Mauszeiger. Die Werte (Art, Maß der Nutzung) kommen aus dem
// Steckbrief des Projekts bzw. aus bestätigten Werten anderer Nutzer – die Dienste selbst liefern nur Name, Datum und Unterlagen.
import { bplan, type PlanBrief } from './bplan.svelte';
import type { BplanZone } from './bplanTypes';
import { t } from '../i18n/index.svelte';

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
  /** null: kein Dienst hat geantwortet */
  plans = $state.raw<PlanBrief[] | null>([]);
  /** aufgeklappter Plan */
  expanded = $state(0);
  private seq = 0;

  /** `onSheet`: der Klick traf eine eingepasste Planzeichnung – dann gehört der Steckbrief des Projekts dazu, auch ohne Dienst */
  async show(x: number, y: number, lon: number, lat: number, onSheet = false) {
    const mine = ++this.seq;
    this.x = x;
    this.y = y;
    this.open = true;
    this.loading = true;
    this.plans = [];
    this.expanded = 0;
    const plans = await bplan.plansAt(lon, lat);
    if (mine !== this.seq) return;
    const own = bplan.record;
    const mineToo = onSheet && own?.planName && !(plans ?? []).some((p) => samePlan(own.planName, p.name));
    this.plans = mineToo
      ? [{ name: own.planName!, date: own.date, kind: 'bplan', draft: !!own.stage && !/in\s?kraft|rechtskr/i.test(own.stage), source: t('Plan sheet of the project'), attribution: '', license: t('entered in the project'), documents: own.files.map((f) => ({ id: f.fileId, name: f.name })) }, ...(plans ?? [])]
      : plans;
    this.loading = false;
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
