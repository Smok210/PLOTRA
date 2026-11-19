// Ausgelagert nach @plotra/planedit (Dok. 57 E4: gemeinsamer Kern für Browser und Server); dieser Pfad bleibt für bestehende Importe.
import type { FpJob, FpVariant } from './floorPlanDto';
import { withModelAreas } from '@plotra/planedit/planAreas';
export * from '@plotra/planedit/planAreas';

/** Auftrag mit Raumflächen aus dem Modell in allen Varianten (Ergebnis und Zwischenstand je Abschnitt) */
export function jobWithModelAreas<J extends Pick<FpJob, 'blocks'>>(job: J): J {
  if (!Array.isArray(job?.blocks)) return job;
  const plan = <P extends { variants: FpVariant[] } | null | undefined>(p: P): P => (p && Array.isArray(p.variants) ? { ...p, variants: p.variants.map(withModelAreas) } : p);
  return { ...job, blocks: job.blocks.map((b) => ({ ...b, plan: plan(b.plan), ...(b.preview !== undefined ? { preview: plan(b.preview) } : {}) })) };
}
