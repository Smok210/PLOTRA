// Schrittleiste je Arbeitsmodus (Dok. 61 §5.2, Stufe 3). Der Modus ordnet nur die Leiste – alle fünf Schritte bleiben erreichbar
// (Modus = Voreinstellung, keine Sperre), gespeicherte Schritte und Sprünge aus anderen Panels (ws.setStep('plans')) gelten weiter.
//
//   Entwicklung: Grundstück · Standort · Baukörper · Auswerten – „Grundrisse“ eingeklappt unter Baukörper (Unterreiter im Panel
//                des Baukörpers; in der Leiste leuchtet dann Baukörper)
//   Entwurf:     Grundstück · Standort · Baukörper · Grundrisse · Auswerten (wie bisher)
//   Prüfung:     Grundstück · Standort · Vorhaben · Auswerten – „Grundrisse“ ausgeblendet wie im Städtebau (Dok. 75 §4.5)
//   Städtebau:   Gebiet · Standort · Bebauung · Auswerten – „Grundrisse“ ausgeblendet, über das Menü „Weitere Schritte“ am Ende
//                der Leiste erreichbar
//
// Tasten 1–5: 1–4 folgen der sichtbaren Leiste (Position = Taste, wie im Tooltip angezeigt); die 5 öffnet den eingeklappten bzw.
// ausgeblendeten Schritt (Grundrisse). Im Entwurf bleibt alles wie bisher (1–5 = die fünf Schritte).
import { t } from '../i18n/index.svelte';
import type { Step } from '../workspace/store.svelte';
import { modePreset, type WorkMode } from './presets';
import { programPresence } from '../program/presence.svelte';

/** feste Schritte; „Programm“ kommt nur mit geladenem Raumprogramm dazu (stepLayout) */
export const ALL_STEPS: readonly Step[] = ['site', 'location', 'design', 'plans', 'review'];

export interface StepLayout {
  /** sichtbare Schritte der Leiste, in dieser Reihenfolge */
  bar: Step[];
  /** eingeklappte Schritte: Schritt → Schritt der Leiste, unter dem er als Unterreiter steht */
  folded: Partial<Record<Step, Step>>;
  /** ausgeblendete Schritte (nur über das Menü am Ende der Leiste und die Tasten) */
  hidden: Step[];
  /** abweichende Bezeichnung je Schritt (Städtebau: Gebiet, Bebauung) */
  labels: Partial<Record<Step, 'area' | 'development' | 'proposal'>>;
}

/**
 * Leiste des Modus; mit geladenem Raumprogramm (Dok. 121 §9) steht „Programm“ vor dem Baukörper, sonst fehlt der Schritt ganz
 * (auch in Menü und Tasten) – ohne Programm ändert sich am Ablauf nichts.
 */
export const stepLayout = (mode: unknown): StepLayout => {
  const s = modePreset(mode).steps;
  if (!programPresence.on) return s;
  const at = s.bar.indexOf('design');
  const bar = [...s.bar];
  bar.splice(at < 0 ? bar.length : at, 0, 'program');
  return { ...s, bar };
};

/** Name des Schritts im Modus (Leiste, Chip des eingeklappten Panels, Menü) */
export function stepName(step: Step, mode?: unknown): string {
  const alt = mode === undefined ? undefined : stepLayout(mode).labels[step];
  if (alt === 'area') return t('Study area');
  if (alt === 'development') return t('Built form');
  if (alt === 'proposal') return t('Proposal');
  return { site: t('Site'), location: t('Location'), program: t('Programme'), design: t('Massing'), plans: t('Floor plans'), review: t('Review'), visualize: t('Visualise') }[step];
}

/** Kurzbeschreibung im Tooltip */
export function stepHint(step: Step, mode?: unknown): string {
  const alt = mode === undefined ? undefined : stepLayout(mode).labels[step];
  if (alt === 'area') return t('Study area: plot or drawn area, zones, surroundings, map layers');
  if (alt === 'development') return t('Density scenarios and building volumes');
  if (alt === 'proposal') return t('Buildings of the proposal: draw or generate');
  return {
    site: t('Plot, zones, surroundings, map layers'),
    location: t('Reach, routes, structure and layers of the surroundings'),
    program: t('Room programme: check table, organigram, balance against the massing'),
    design: t('Generate and draw buildings, parking'),
    plans: t('Unit division, rooms, plan export'),
    review: t('Key figures, sun, scenarios, export'),
    visualize: t('AI images of the scene: exterior, pedestrian and interior views, editable in layers')
  }[step];
}

/** Schritt der Leiste, der für den aktiven Schritt leuchtet (eingeklappt/ausgeblendet → sein Elternschritt bzw. keiner) */
export function barStepFor(mode: unknown, step: Step): Step | null {
  const l = stepLayout(mode);
  if (l.bar.includes(step)) return step;
  if (l.folded[step]) return l.folded[step]!;
  // ausgeblendet: Grundrisse gehören fachlich zum Baukörper / zur Bebauung
  if (l.hidden.includes(step) && step === 'plans' && l.bar.includes('design')) return 'design';
  return null;
}

/** Schritte außerhalb der Leiste in Tastenreihenfolge (eingeklappte zuerst, dann ausgeblendete) */
export function offBarSteps(mode: unknown): Step[] {
  const l = stepLayout(mode);
  return ALL_STEPS.filter((s) => !l.bar.includes(s) && (l.folded[s] || l.hidden.includes(s)));
}

/** Tastenbelegung 1–5: die Leiste der Reihe nach, danach die Schritte außerhalb der Leiste */
export function keyOrder(mode: unknown): Step[] {
  const l = stepLayout(mode);
  const order = [...l.bar, ...offBarSteps(mode)];
  // was der Modus nicht nennt, hängt hinten an – so bleibt jeder Schritt per Taste erreichbar
  for (const s of ALL_STEPS) if (!order.includes(s)) order.push(s);
  return order.slice(0, 6);
}

/** Schritt zur Taste '1'…'5' (sonst null) */
export function stepForKey(mode: unknown, key: string): Step | null {
  const n = Number(key);
  if (!Number.isInteger(n) || n < 1 || n > (programPresence.on ? 6 : 5)) return null;
  return keyOrder(mode)[n - 1] ?? null;
}

/** Ziffer 1–5 ohne Umschalt-/Befehlstaste (Schrittwechsel) */
export function isStepKey(e: { key: string; metaKey?: boolean; ctrlKey?: boolean; altKey?: boolean }): boolean {
  return (programPresence.on ? /^[1-6]$/ : /^[1-5]$/).test(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey;
}

/**
 * Schritt nach einer Zifferntaste. Hat ein Editor die Taste verbraucht (Grundriss-Editor: Ziffer öffnet die Maßeingabe,
 * `defaultPrevented`), kein Wechsel. Vorher sperrte der offene Grundriss-Editor die Ziffern ganz – dann blieb nach 5 (Grundrisse,
 * Leiste zeigt Bebauung/Baukörper) die 4 ohne Wirkung und Bebauung leuchtete weiter.
 */
export function stepAfterKey(mode: unknown, key: string, opts: { consumed?: boolean } = {}): Step | null {
  if (opts.consumed) return null;
  return stepForKey(mode, key);
}

/** Taste des Schritts (für Tooltips) */
export function keyForStep(mode: unknown, step: Step): string {
  const i = keyOrder(mode).indexOf(step);
  return i < 0 ? '' : String(i + 1);
}

/** eingeklappte Unterreiter eines Schritts der Leiste (Entwicklung: Baukörper → Grundrisse) */
export function foldedUnder(mode: unknown, parent: Step): Step[] {
  const l = stepLayout(mode);
  return ALL_STEPS.filter((s) => l.folded[s] === parent);
}

export type { WorkMode };
