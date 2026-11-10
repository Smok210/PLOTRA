/**
 * RFC 017 § 11 – when is a loggia examined for a slot (shared by the pattern derivation `gen/unit/index.ts` and the
 * zone search `gen/unit/zones.ts`, ES-TD07 Loggiaband):
 *  (a) option „Freisitz: Loggia“,
 *  (b) deep units – Zeilen > 14–15 m (single-aspect units from 12 m, ES-TD07): the loggia shortens the lit depth
 *      (Nutzer 04.11.2026; SD v3: loggia share rises from 5 % below 12 m to 17–21 % above 18 m),
 *  (c) the slot's area allotment exceeds the office target of its type – the loggia takes the surplus out of the
 *      Wohnfläche (25 % WoFlV) instead of oversizing the rooms.
 * Layouts without a loggia then carry the penalty (prior and derivation cost, term `loggiaWanted`); the option
 * 'balkon' switches the loggia off.
 */
import type { ProjectOptions, SlotContext, UnitDerivation } from '@/model';
import { UNIT_NET_TARGET_M2 } from '@/core';
import { LOGGIA_DEPTH_M } from './library/dsl';

/** RFC 017: prior penalty of a layout without loggia under the option „Freisitz: Loggia“ (ANNAHME). */
export const LOGGIA_OPTION_PENALTY = 0.5;
/** RFC 017 § 11: penalty when the loggia is wanted by the situation (deep unit, area above the office target), half the option's (ANNAHME). */
export const LOGGIA_SITUATION_PENALTY = 0.25;
/** RFC 017 § 11 (Nutzer 04.11.2026): unit depth from which a loggia is always examined – Zeilen > 14–15 m; single-aspect units from 12 m (ES-TD07). */
export const LOGGIA_DEPTH_DUAL_MM = 14000;
export const LOGGIA_DEPTH_SINGLE_MM = 12000;
/** RFC 017 (Nutzer 04.11.2026 „alle Loggien gleich tief“): the common loggia depth of the patterns and the zone band, mm. */
export const LOGGIA_DEPTH_MM = Math.round(LOGGIA_DEPTH_M * 1000);

export interface LoggiaSituation {
  /** a loggia is examined (option, depth or area); false with the option 'balkon' */
  wanted: boolean;
  deep: boolean;
  over: boolean;
  /** penalty of a layout without loggia (prior and cost term `loggiaWanted`) */
  penalty: number;
  /** German reason for the trace LOGGIA_TRIGGER */
  why: string;
}

/** The loggia situation of a slot; `depthMm` is the unit depth of the pattern frame (frameOf(ctx, 'pattern').D). */
export function loggiaSituation(ctx: SlotContext, depthMm: number, opts: ProjectOptions): LoggiaSituation {
  // RFC 023: a Laubengang slot lights its rooms from the garden side only (C-H7, gallery windows with raised sills) –
  // the single-aspect threshold applies
  const deep = depthMm >= (ctx.kind === 'single' || ctx.galleryFacadeSide ? LOGGIA_DEPTH_SINGLE_MM : LOGGIA_DEPTH_DUAL_MM);
  const target = UNIT_NET_TARGET_M2[ctx.unitType] ?? Number.POSITIVE_INFINITY;
  const over = ctx.targetArea > target;
  const wanted = opts.freisitz !== 'balkon' && (opts.freisitz === 'loggia' || deep || over);
  const penalty = opts.freisitz === 'loggia' ? LOGGIA_OPTION_PENALTY : LOGGIA_SITUATION_PENALTY;
  const why = opts.freisitz === 'loggia'
    ? 'Option „Freisitz: Loggia“'
    : deep
      ? `Wohnungstiefe ${(depthMm / 1000).toFixed(2).replace('.', ',')} m (Loggia verkürzt die belichtete Tiefe)`
      : `Flächenzuteilung ${Math.round(ctx.targetArea)} m² über dem Zielwert ${Number.isFinite(target) ? target : 0} m² (Loggia nimmt Fläche aus der Wohnung)`;
  return { wanted, deep, over, penalty, why };
}

/** The layout carries a loggia leaf (pattern leaf or zone band): a FREISITZ room rect of the derivation. */
export function hasLoggia(d: Pick<UnitDerivation, 'rooms'>): boolean {
  return d.rooms.some((r) => r.type === 'FREISITZ');
}
