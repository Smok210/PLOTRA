import type { GenInput, GenResult } from '@/model';
import { hazardGroundInput, withoutSleeping } from '../rules/environment.hazards';
import { resolveProjectOptions } from './options';
import { rejection } from './trace';

/**
 * Lockerungsleiter (Nutzer, 02.11.2026: „Bevor ein Generator 0 Ergebnisse ausspuckt, sollte er immer einen Parameter
 * verändern, der am geringsten priorisiert wurde … lieber eine kleine Abweichung als kein Ergebnis“). A run without a
 * variant (precheck passed) is repeated with these relaxations, cumulative, lowest priority first; the first run with
 * a variant is the result, and every relaxation it needed is reported (rejection 'RELAX' + profile warning).
 *
 * Order (Bürovorgaben, CLAUDE.md): the mix weighs least (Grundrissqualität vor Mix), then the options Abstellraum and
 * „Durchgangszimmer vermeiden“, then Sonderlösungen (Vorlagenvarianten, ausdrücklich erwünscht), last the variants with
 * design deviations (exploration). Landesrecht is never relaxed.
 */
export interface RelaxationStep {
  input: GenInput;
  note_de: string;
}

export function relaxationSteps(input: GenInput): RelaxationStep[] {
  const out: RelaxationStep[] = [];
  let cur = input;
  const notes: string[] = [];
  const push = (next: GenInput, note: string): void => {
    cur = next;
    notes.push(note);
    out.push({ input: cur, note_de: notes.join('; ') });
  };
  const opt = () => resolveProjectOptions(cur.options);
  if (opt().mixStrict) push({ ...cur, options: { ...cur.options, mixStrict: false } }, '„Mix strikt“ aufgehoben');
  if (opt().storage.enabled) push({ ...cur, options: { ...cur.options, storage: { ...cur.options?.storage, enabled: false } } }, 'Abstellraum-Option ausgeschaltet');
  if (opt().avoidPassThrough) push({ ...cur, options: { ...cur.options, avoidPassThrough: false } }, '„Durchgangszimmer vermeiden“ ausgeschaltet');
  if (opt().templateVariants !== 'sonderloesungen') push({ ...cur, options: { ...cur.options, templateVariants: 'sonderloesungen' } }, 'Sonderlösungen (Vorlagenvarianten) zugelassen');
  if (!cur.exploration) push({ ...cur, exploration: true }, 'Varianten mit Entwurfsabweichungen gezeigt');
  return out;
}

/** The result of a relaxed run, with the relaxations reported. */
export function markRelaxed(r: GenResult, note_de: string): GenResult {
  const msg = `Ohne Lockerung kein Ergebnis – gelockert: ${note_de}`;
  return {
    ...r,
    rejections: [...r.rejections, rejection('select', 'relax', 'RELAX', msg)],
    profile: { ...r.profile, warnings_de: [...r.profile.warnings_de, msg] },
  };
}

/**
 * Regelwerk Umweltfaktoren UMW-H3 (Hochwasser, rules/environment.hazards.ts): ein Erdgeschoss-Plan am Hochwasser wird zuerst
 * ohne Schlafräume versucht (vor der Lockerungsleiter, ohne sie – die Leiter höbe „Mix strikt“ auf). Ohne Ergebnis gilt die
 * normale Erzeugung (kein Geschoss ohne Grundriss); der Bericht meldet dann die Schlafräume im EG.
 */
function markHazard(r: GenResult, note_de: string, ruleId: 'UMW-H3' | 'UMW-H3-RUECKFALL'): GenResult {
  return {
    ...r,
    rejections: [...r.rejections, rejection('select', 'hazard', ruleId, note_de)],
    profile: { ...r.profile, warnings_de: [...r.profile.warnings_de, note_de] },
  };
}
const HAZARD_FALLBACK_DE = 'UMW-H3 Hochwasser: Erdgeschoss ohne Schlafräume nicht lösbar – Grundriss ohne diese Einschränkung (Schlafräume im EG siehe Bericht)';

/** Runs `once` and, while it yields no variant (precheck passed), the relaxation steps of `input`. */
export function withRelaxation(input: GenInput, once: (i: GenInput) => GenResult): GenResult {
  const h = hazardGroundInput(input);
  if (h) {
    const rh = withoutSleeping(once(h.input));
    if (rh.variants.length) return markHazard(rh, h.note_de, 'UMW-H3');
  }
  const r = relaxed(input, once);
  return h && r.variants.length ? markHazard(r, HAZARD_FALLBACK_DE, 'UMW-H3-RUECKFALL') : r;
}

function relaxed(input: GenInput, once: (i: GenInput) => GenResult): GenResult {
  const r0 = once(input);
  if (r0.variants.length || !r0.precheck.ok) return r0;
  for (const s of relaxationSteps(input)) {
    const r = once(s.input);
    if (r.variants.length) return markRelaxed(r, s.note_de);
  }
  return r0;
}

/** Async variant for the worker pool. */
export async function withRelaxationAsync(input: GenInput, once: (i: GenInput) => Promise<GenResult>): Promise<GenResult> {
  const h = hazardGroundInput(input);
  if (h) {
    const rh = withoutSleeping(await once(h.input));
    if (rh.variants.length) return markHazard(rh, h.note_de, 'UMW-H3');
  }
  const r = await relaxedAsync(input, once);
  return h && r.variants.length ? markHazard(r, HAZARD_FALLBACK_DE, 'UMW-H3-RUECKFALL') : r;
}

async function relaxedAsync(input: GenInput, once: (i: GenInput) => Promise<GenResult>): Promise<GenResult> {
  const r0 = await once(input);
  if (r0.variants.length || !r0.precheck.ok) return r0;
  for (const s of relaxationSteps(input)) {
    const r = await once(s.input);
    if (r.variants.length) return markRelaxed(r, s.note_de);
  }
  return r0;
}
