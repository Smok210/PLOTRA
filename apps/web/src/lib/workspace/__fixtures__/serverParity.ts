// Gleichlauf Browser ↔ Server (Dok. 57 E4): Der Server rechnet eine Bearbeitung selbst nach (apps/api, @plotra/planedit aus dist).
// Hier beide Wege nebeneinander:
//  - Browser: wie planEditor.svelte.ts (applyEdits) auf der Ausgangsfassung im Speicher und den Operationen der Liste
//  - Server: wie apps/api (PUT/check) auf der gespeicherten Ausgangsfassung (kanonisches JSON, wie in floorplan_edits.base) und den
//    gespeicherten Operationen (compactOps, so sendet der Editor sie)
// Der Server-Weg lädt das gebaute Paket (packages/planedit/dist), damit genau der Code geprüft wird, den die API ausführt; fehlt dist
// (nicht gebaut), nimmt er den Quelltext und meldet das.

import { applyPlanOps, compactOps, type PlanOp } from '../planEdit';
import { withEditedMetrics } from '../planMetrics';
import { withModelAreas } from '../planAreas';
import type { FpVariant } from '../floorPlanDto';
import * as source from '@plotra/planedit';

type ServerMod = Pick<typeof source, 'replayPlanEdit' | 'compareVariants'>;

/**
 * Wie apps/api canonicalJson (floorplan_edits.base): Schlüssel sortiert, undefined entfällt, nicht endliche Zahlen werden null – hier
 * über einen Weg durch JSON (die API-Tests sichern, dass beides dasselbe ergibt; kein Import aus apps/api, damit der Web-Build ohne sie
 * auskommt)
 */
function canonicalJson(v: unknown): string {
  const sort = (x: unknown): unknown => (Array.isArray(x) ? x.map(sort) : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, sort((x as Record<string, unknown>)[k])])) : x);
  return JSON.stringify(sort(JSON.parse(JSON.stringify(v ?? null))));
}

/** gebautes Paket (dist) bzw. Quelltext */
export async function loadServer(): Promise<{ mod: ServerMod; from: 'dist' | 'src' }> {
  try {
    const url = new URL('../../../../../../packages/planedit/dist/index.js', import.meta.url).href;
    const mod = (await import(/* @vite-ignore */ url)) as ServerMod;
    if (typeof mod.replayPlanEdit === 'function') return { mod, from: 'dist' };
  } catch { /* nicht gebaut */ }
  console.warn('[serverParity] packages/planedit/dist fehlt – Vergleich mit dem Quelltext (npm run build -w packages/planedit)');
  return { mod: source, from: 'src' };
}

/** Browser: Editor (planEditor.svelte.ts applyEdits) */
export function browserVariant(base: FpVariant, ops: readonly PlanOp[]): { variant: FpVariant; skipped: number; parts: unknown } {
  const res = applyPlanOps(base, ops);
  return { variant: res.parts ? withEditedMetrics(res.variant, base) : res.variant, skipped: res.skipped, parts: res.parts };
}

/** Server: gespeicherte Ausgangsfassung und gespeicherte (zusammengefasste) Operationen */
export function serverVariant(server: ServerMod, base: FpVariant, ops: readonly PlanOp[]) {
  const stored = JSON.parse(canonicalJson(base)) as FpVariant;
  return server.replayPlanEdit(stored, JSON.parse(JSON.stringify(compactOps(ops))) as PlanOp[]);
}

/**
 * Unterschied (Text) oder null: Ergebnis des Servers gegen den Browser auf denselben gespeicherten Operationen (exakt: Wohnungen,
 * Räume, Kennzahlen, Modell) und gegen die Anzeige im Browser (Operationsliste ungekürzt; Vergleich wie der Server ihn protokolliert).
 */
export function parityDiff(server: ServerMod, base0: FpVariant, ops: readonly PlanOp[]): { diff: string | null; ms: number } {
  // der Editor hält die Ausgangsfassung mit Raumflächen aus dem Modell (Ergebnis des Dienstes bzw. GET, planEditApi.ts)
  const base = withModelAreas(base0);
  const s = serverVariant(server, base, ops);
  const stored = compactOps(ops);
  const b = browserVariant(base, stored);
  const canon = (x: unknown) => JSON.parse(canonicalJson(x)) as unknown;
  if (s.skipped !== b.skipped) return { diff: `übersprungen: Server ${s.skipped}, Browser ${b.skipped}`, ms: s.ms };
  for (const k of ['units', 'metrics', 'model'] as const) {
    const a = JSON.stringify(canon(s.variant[k] ?? null)), c = JSON.stringify(canon(b.variant[k] ?? null));
    if (a !== c) return { diff: `${k}: Server und Browser verschieden: ${firstDiff(JSON.parse(a), JSON.parse(c), k)}`, ms: s.ms };
  }
  const shown = browserVariant(base, ops);
  const cmp = server.compareVariants(s.variant, { units: shown.variant.units, model: shown.variant.model });
  if (!cmp.same) return { diff: `Anzeige im Browser weicht ab: ${cmp.diffs.join('; ')}`, ms: s.ms };
  return { diff: null, ms: s.ms };
}

/** erster Unterschied (Pfad und Werte) */
function firstDiff(a: unknown, b: unknown, path: string): string {
  if (JSON.stringify(a) === JSON.stringify(b)) return '';
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = firstDiff((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${path}.${k}`);
      if (d) return d;
    }
  }
  return `${path}: ${JSON.stringify(a)?.slice(0, 200)} ≠ ${JSON.stringify(b)?.slice(0, 200)}`;
}
