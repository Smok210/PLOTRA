/**
 * Phase E Fixer 1 – design deviations of a variant as an explicit Sonderlösung list (RFC 014 U4: office/design rules are
 * weighted; a variant that does not meet them 100 % is a Sonderlösung WITH the deviations listed). Before this round
 * the same thresholds were only a lexicographic rank tiebreak (select.ts designDeviations) and `Variant.sonderloesung`
 * was never set, so every plan – also 143-m² 2 Zi with a 68-m² Schlafen or Dielen with 26 % circulation – looked
 * regular.
 *
 * Two levels (all thresholds [ANNAHME BKG-H, BÜRO], about 1,6 × the upper end of usual DE sizes):
 *  - deviation (Sonderlösung, listed): room above ROOM_DEVIATION_M2, unit NWF above UNIT_DEVIATION_M2, circulation share
 *    above CIRC_DEVIATION_RATIO or circulation waste (s_circ_waste = 0), Diele ≥ living room, inverted room hierarchy
 *    (Wohnen < Schlafen, Zimmer > Schlafen), HWR > Bad + 2 m², Abstellraum above ABSTELL cap, windowless circulation or
 *    storage room on the facade;
 *  - severe (implausible, not proposed while a non-severe variant exists): room above SEVERE_FACTOR × cap, unit above
 *    SEVERE_FACTOR × cap, circulation share above CIRC_SEVERE_RATIO.
 * Pure: room and unit-metric data only (rescore gives the same result).
 */
import type { Candidate, FreisitzMode, ScoreGroupId, SonderloesungDeviation, SonderloesungInfo, Unit, UnitTypeKey } from '@/model';
import { ASPECT_DEVIATION_PREFIX, isCirculationRoom, UNIT_NET_TARGET_M2, ZIMMER_FREE_M2 } from '@/core';
import { bboxOf, fluchtNearMisses, partyWallLines } from '@/geom';
import { isAllThrough } from './policy';

type V = Candidate['variant'];

/** RFC 014 (U3b): unit circulation share (Diele + Flur / NWF) above which a unit is a Sonderlösung. */
export const CIRC_DEVIATION_RATIO = 0.18;
/** Fixer 1: above this circulation share the variant is not proposed while another exists (repair before selection). */
export const CIRC_SEVERE_RATIO = 0.22;

/**
 * Integrator round 1 (Phase E): net room areas (m²) above which a room is a design deviation – about 1,6 × the upper end
 * of usual DE sizes (Schlafen 14–18, Kinderzimmer 10–14, Wohnen/Wohnküche 20–35 m²) [ANNAHME BKG-H, BÜRO].
 */
export const ROOM_DEVIATION_M2: Readonly<Partial<Record<string, number>>> = {
  SCHLAFEN: 25, ZIMMER: 22, WOHNEN: 48, WOHNKUECHE: 48, ESSEN: 30, KUECHE: 18, DIELE: 16, FLUR: 14,
};

/**
 * Unit NWF (m²) above which a unit is oversized for its Zimmer count – Zielwerte des Büros (Nutzer, 02.11.2026; was
 * 60/90/115/135/160 [ANNAHME]): a larger unit is a Sonderlösung, above SEVERE_FACTOR × it is not proposed while a smaller
 * partition (e.g. Dreispänner instead of 2 × 134-m² 4 Zi) exists.
 */
export const UNIT_DEVIATION_M2: Readonly<Partial<Record<UnitTypeKey, number>>> = UNIT_NET_TARGET_M2;
/** Zielwert Diele (Summe der Dielenflächen, m²): 1–3 Zi / 4–5 Zi (Nutzer, 02.11.2026). */
export const DIELE_TARGET_M2 = Object.freeze({ small: 6, large: 8 });
/** Zielwert Flur: lichte Breite höchstens 1,25 m (BF 1,35 m) + 0,10 m Toleranz (mm) (Nutzer, 02.11.2026). */
export const FLUR_MAX_WIDTH_MM = 1350;

/** Severe = this factor above a room or unit cap. */
export const SEVERE_FACTOR = 1.2;

/** Abstellraum cap: share of NWF + base (m²) [ANNAHME BKG-H, BÜRO; review: „≤ 2 % NWF + 1 m²“, here 3 % + 1,5 m²]. */
export const ABSTELL_CAP = Object.freeze({ share: 0.03, baseM2: 1.5 });
/** HWR may exceed the largest Bad by at most this (m²). */
export const HWR_OVER_BAD_M2 = 2;
/** Windowless circulation/storage room on the facade: facade length above which it counts (mm). */
export const BLIND_FACADE_MM = 1000;
/** Tolerance of the hierarchy checks (m²). */
const HIER_TOL = 0.5;

const r2 = (x: number) => Math.round(x * 100) / 100;
const rel = (m: number, t: number) => (t > 0 ? Math.round(((m - t) / t) * 1000) / 1000 : 0);
const fmt = (x: number) => x.toFixed(1).replace('.', ',');

/** RFC 017 § 11: weight of a balcony (or no Freisitz) under the option „Freisitz: Loggia“ (ANNAHME: one band of the selection). */
const FREISITZ_OPTION_DELTA = 0.5;

function unitDeviations(u: Unit, requested: ReadonlySet<UnitTypeKey>, freisitz?: FreisitzMode): SonderloesungDeviation[] {
  const out: SonderloesungDeviation[] = [];
  const add = (d: Omit<SonderloesungDeviation, 'unitId'>) => out.push({ ...d, unitId: u.id });
  // RFC 017 § 11: the office asked for loggias – a balcony (or no Freisitz) is a listed deviation, so that the
  // variants with loggias rank first (the derivation costs alone do not reach the ranking by S)
  if (freisitz === 'loggia' && !u.freisitz.some((f) => f.kind === 'loggia')) {
    const has = u.freisitz.length > 0;
    add({ ruleId: 'ZIEL-FREISITZ', klasse: 'buero', measured: has ? 'Balkon' : 'kein Freisitz', target: 'Loggia', delta: FREISITZ_OPTION_DELTA, begruendung_de: `${has ? 'Balkon' : 'Kein Freisitz'} statt Loggia (Option „Freisitz: Loggia“)` });
  }
  const max = (t: string) => u.rooms.filter((r) => r.type === t).reduce((m, r) => Math.max(m, r.areaNet), 0);
  const nwf = u.rooms.reduce((a, r) => a + r.areaNet, 0);
  for (const r of u.rooms) {
    const cap = ROOM_DEVIATION_M2[r.type];
    if (cap !== undefined && r.areaNet > cap) {
      add({ ruleId: 'ENTWURF-RAUMGROESSE', klasse: 'entwurf', roomId: r.id, measured: r2(r.areaNet), target: cap, unit: 'm²', delta: rel(r.areaNet, cap), begruendung_de: `${r.label_de} ${fmt(r.areaNet)} m² über der Plausibilitätsgrenze ${fmt(cap)} m²` });
    }
  }
  const ucap = UNIT_DEVIATION_M2[u.unitType];
  if (ucap !== undefined && nwf > ucap) {
    add({ ruleId: 'ENTWURF-WOHNUNGSGROESSE', klasse: 'entwurf', measured: r2(nwf), target: ucap, unit: 'm²', delta: rel(nwf, ucap), begruendung_de: `${u.unitType} mit ${fmt(nwf)} m² Nettofläche – über ${fmt(ucap)} m² für diese Zimmerzahl` });
  } else if (u.unitType === '3Zi' && requested.has('4Zi') && nwf > BIG_3ZI_NET_M2) {
    add({ ruleId: 'ENTWURF-WOHNUNGSGROESSE', klasse: 'entwurf', measured: r2(nwf), target: BIG_3ZI_NET_M2, unit: 'm²', delta: rel(nwf, BIG_3ZI_NET_M2), begruendung_de: `3 Zi mit ${fmt(nwf)} m² statt einer 4-Zi-Wohnung (4 Zi angefragt)` });
  }
  if (u.unitType !== '1Zi') {
    if (u.metrics.circRatio > CIRC_DEVIATION_RATIO) {
      add({ ruleId: 'ENTWURF-ERSCHLIESSUNG', klasse: 'buero', measured: r2(u.metrics.circRatio * 100), target: CIRC_DEVIATION_RATIO * 100, unit: '%', delta: rel(u.metrics.circRatio, CIRC_DEVIATION_RATIO), begruendung_de: `Erschließungsanteil (Diele + Flur) ${Math.round(u.metrics.circRatio * 100)} % über ${Math.round(CIRC_DEVIATION_RATIO * 100)} %` });
    }
    if (u.metrics.terms.s_circ_waste === 0) {
      add({ ruleId: 'EV-FLUR-STICH', klasse: 'buero', measured: 'Stich/Restfläche', target: 'endet an der letzten Tür', delta: 0, begruendung_de: 'Flur/Diele läuft über die letzte Tür hinaus oder hat Fläche außerhalb des nötigen Gangs' });
    }
  }
  // Zielwerte Diele und Flur (Nutzer, 02.11.2026)
  const dieleSum = u.rooms.filter((r) => r.type === 'DIELE').reduce((a, r) => a + r.areaNet, 0);
  const zimmer = Number.parseInt(u.unitType, 10) || 1;
  const dieleTarget = zimmer <= 3 ? DIELE_TARGET_M2.small : DIELE_TARGET_M2.large;
  if (dieleSum > dieleTarget + 0.05) {
    add({ ruleId: 'ZIEL-DIELE', klasse: 'buero', measured: r2(dieleSum), target: dieleTarget, unit: 'm²', delta: rel(dieleSum, dieleTarget), begruendung_de: `Diele ${fmt(dieleSum)} m² über dem Zielwert ${fmt(dieleTarget)} m²` });
  }
  for (const r of u.rooms) {
    if (r.type === 'FLUR' && r.minWidth > FLUR_MAX_WIDTH_MM) {
      add({ ruleId: 'ZIEL-FLURBREITE', klasse: 'buero', roomId: r.id, measured: r2(r.minWidth / 1000), target: 1.25, unit: 'm', delta: rel(r.minWidth, 1250), begruendung_de: `Flur ${fmt(r.minWidth / 1000)} m breit – Zielwert 1,10–1,25 m` });
    }
  }
  const living = Math.max(max('WOHNEN'), max('WOHNKUECHE'));
  const dayArea = living + max('ESSEN');
  const diele = max('DIELE');
  if (living > 0 && diele >= living) {
    add({ ruleId: 'ENTWURF-DIELE', klasse: 'entwurf', measured: r2(diele), target: r2(living), unit: 'm²', delta: rel(diele, living), begruendung_de: `Diele ${fmt(diele)} m² nicht kleiner als der Wohnraum ${fmt(living)} m²` });
  }
  const sl = max('SCHLAFEN');
  const zi = max('ZIMMER');
  // Nutzer 17.12.2026: Zimmer bis ZIMMER_FREE_M2 (16,7 m²) sind keine Hierarchieabweichung, auch neben einem kleineren Schlafraum
  if (sl > 0 && zi > sl + HIER_TOL && zi > ZIMMER_FREE_M2) {
    add({ ruleId: 'ENTWURF-HIERARCHIE', klasse: 'entwurf', measured: r2(zi), target: r2(sl), unit: 'm²', delta: rel(zi, sl), begruendung_de: `Zimmer ${fmt(zi)} m² größer als das Elternschlafzimmer ${fmt(sl)} m²` });
  }
  if (dayArea > 0 && Math.max(sl, zi) > dayArea + HIER_TOL) {
    const b = Math.max(sl, zi);
    add({ ruleId: 'ENTWURF-HIERARCHIE', klasse: 'entwurf', measured: r2(b), target: r2(dayArea), unit: 'm²', delta: rel(b, dayArea), begruendung_de: `Schlafraum ${fmt(b)} m² größer als Wohnen/Essen ${fmt(dayArea)} m²` });
  }
  const bad = max('BAD');
  for (const r of u.rooms) {
    if (r.type !== 'ABSTELL') continue;
    if (r.variant === 'HWR') {
      if (bad > 0 && r.areaNet > bad + HWR_OVER_BAD_M2) {
        add({ ruleId: 'ENTWURF-HIERARCHIE', klasse: 'entwurf', roomId: r.id, measured: r2(r.areaNet), target: r2(bad + HWR_OVER_BAD_M2), unit: 'm²', delta: rel(r.areaNet, bad + HWR_OVER_BAD_M2), begruendung_de: `HWR ${fmt(r.areaNet)} m² deutlich größer als das Bad ${fmt(bad)} m²` });
      }
    } else {
      const cap = Math.round((ABSTELL_CAP.share * nwf + ABSTELL_CAP.baseM2) * 100) / 100;
      if (r.areaNet > cap) {
        add({ ruleId: 'ENTWURF-ABSTELL', klasse: 'entwurf', roomId: r.id, measured: r2(r.areaNet), target: cap, unit: 'm²', delta: rel(r.areaNet, cap), begruendung_de: `Abstellraum ${fmt(r.areaNet)} m² über ${fmt(cap)} m² (3 % NWF + 1,5 m²)` });
      }
    }
  }
  const lit = new Set(u.windows.map((w) => w.roomId));
  for (const r of u.rooms) {
    if (!(r.type === 'ABSTELL' || r.type === 'DIELE' || r.type === 'FLUR')) continue;
    if (r.facadeLength > BLIND_FACADE_MM && !lit.has(r.id)) {
      add({ ruleId: 'ENTWURF-FASSADE', klasse: 'entwurf', roomId: r.id, measured: r2(r.facadeLength / 1000), target: 0, unit: 'm', delta: 0, begruendung_de: `${r.label_de} ohne Fenster belegt ${fmt(r.facadeLength / 1000)} m Fassade` });
    }
  }
  return out;
}

/** Phase C Fixer 2: a 3-Zi unit above this net area (m²) counts as a missed 4 Zi when 4 Zi are requested. */
export const BIG_3ZI_NET_M2 = 90;

/** Distance (mm, L1 between axis rects) up to which a Bad/WC counts as „am Schacht“ (one wall in between; rules EV-17). */
const WET_TOUCH_MM = 250;

/**
 * Units whose Bad/WC shares no wall with any of the unit's own shafts – D5 „Bad am Schacht“, the measure of the golden
 * check wetAtShaft. Since 03.11.2026 (Nutzer: „Bäder können alle ihre eigenen Schächte haben … schwächer gewichten“) a
 * listed deviation ZIEL-SCHACHT (weight 0,25 per unit), no longer a lexicographic rank key.
 */
export function wetOffShaftUnitIds(v: V): string[] {
  const shafts = new Map(v.floor.shafts.map((s) => [s.id, s.rect]));
  const gap = (a: { x0: number; y0: number; x1: number; y1: number }, b: { x0: number; y0: number; x1: number; y1: number }) =>
    Math.max(0, b.x0 - a.x1, a.x0 - b.x1) + Math.max(0, b.y0 - a.y1, a.y0 - b.y1);
  return v.floor.units.filter((u) => {
    const own = u.shaftIds.map((id) => shafts.get(id)).filter((r): r is NonNullable<typeof r> => !!r);
    const wet = u.rooms.filter((r) => r.type === 'BAD' || r.type === 'WC');
    return own.length > 0 && wet.length > 0 && !wet.some((r) => r.axisRects.some((q) => own.some((sh) => gap(q, sh) <= WET_TOUCH_MM)));
  }).map((u) => u.id);
}

/** All design deviations of a variant (unit order, then rule order inside the unit). */
export function designDeviationList(v: V, requested: ReadonlySet<UnitTypeKey>, freisitz?: FreisitzMode): SonderloesungDeviation[] {
  // B2-ASPECT between maxAspectHard and the Schlauch limit (rules/checks/design, weighted since 02.11.2026): a long room
  // is a listed deviation „Proportion“, no exclusion of the variant
  const aspect = new Map<string, SonderloesungDeviation[]>();
  for (const f of v.report.warnings) {
    if (f.ruleId !== 'B2-ASPECT' || !f.message_de.startsWith(ASPECT_DEVIATION_PREFIX)) continue;
    const roomId = f.elementIds[0];
    const u = v.floor.units.find((x) => x.rooms.some((r) => r.id === roomId));
    if (!u || typeof f.measured !== 'number' || typeof f.required !== 'number') continue;
    const d: SonderloesungDeviation = { unitId: u.id, ruleId: 'ENTWURF-PROPORTION', klasse: 'entwurf', roomId, measured: f.measured, target: f.required, unit: 'ratio', delta: rel(f.measured, f.required), begruendung_de: f.message_de.slice(ASPECT_DEVIATION_PREFIX.length) };
    aspect.set(u.id, [...(aspect.get(u.id) ?? []), d]);
  }
  // the chosen kitchen form (option „geschlossene Küche“, D4) not realised – the zone search fell back to an open kitchen
  // (KITCHEN_MODE_FALLBACK): a listed deviation, so a plan that keeps the option ranks first (03.11.2026, Vierspänner G1)
  const kitchenForm = new Set(v.report.warnings.filter((f) => f.ruleId === 'EV-KUECHE-GESCHLOSSEN' && f.message_de.includes('gewählt ist')).map((f) => f.elementIds[0]));
  const kitchen = (u: Unit): SonderloesungDeviation[] => (kitchenForm.has(u.id)
    ? [{ unitId: u.id, ruleId: 'OPTION-KUECHE', klasse: 'buero', measured: 'offen', target: 'geschlossen', delta: 0, begruendung_de: 'Küche offen, gewählt ist „geschlossene Küche“' }]
    : []);
  const wetOff = new Set(wetOffShaftUnitIds(v));
  const shaft = (u: Unit): SonderloesungDeviation[] => (wetOff.has(u.id)
    ? [{ unitId: u.id, ruleId: 'ZIEL-SCHACHT', klasse: 'buero', measured: 'Bad/WC ohne Schacht', target: 'Bad/WC am Schacht', delta: 0, begruendung_de: 'Bad/WC liegt an keinem Schacht der Wohnung – eigener Schacht nötig' }]
    : []);
  const units = [...v.floor.units].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).flatMap((u) => [...unitDeviations(u, requested, freisitz), ...(aspect.get(u.id) ?? []), ...shaft(u), ...kitchen(u), ...fluchtDeviation(u, v.floor.units)]);
  const cores = extraCores(v);
  return cores ? [...units, { ruleId: 'ENTWURF-KERNE', klasse: 'entwurf', measured: cores.cores, target: 1, unit: 'Kerne', delta: 1, begruendung_de: `${cores.cores} Treppenkerne an einem Riegel mit ${cores.units} Wohnungen (≤ 2 je Kern) – ein Kern mit Drei- oder Vierspänner ist wirtschaftlicher` }] : units;
}

/**
 * Several Spänner cores on one bar with ≤ 2 units per core (Nutzer 03.11.2026: „2 Treppenkerne auf 25 m nicht
 * lohnenswert“) – only worth it when all units must be durchgesteckt (option allThrough, e.g. 2. Rettungsweg).
 * Cores at a joint (armId null), Laubengang and Punkthaus cores are not counted.
 */
export function extraCores(v: V): { cores: number; units: number } | null {
  if (isAllThrough(v.metrics)) return null;
  const spaenner = v.floor.cores.filter((c) => c.placement.baustein.kind.startsWith('stair2'));
  const perArm = new Map<string, number>();
  for (const c of spaenner) if (c.placement.armId !== null) perArm.set(c.placement.armId, (perArm.get(c.placement.armId) ?? 0) + 1);
  if (![...perArm.values()].some((n) => n >= 2)) return null;
  const units = v.floor.units.length;
  return units <= 2 * v.floor.cores.length ? { cores: v.floor.cores.length, units } : null;
}

/** Weight of one near miss in the deviation list (delta per wall end, capped at 1 like every deviation). */
export const FLUCHT_DELTA = 0.25;

/**
 * Wandfluchten über Wohnungsgrenzen (Nutzer 03.11.2026, Büroregel): walls of the unit that end at a party wall beside
 * a wall of the neighbour (offset 6 cm – 1 m) – a step in the party wall instead of a continued line.
 */
function fluchtDeviation(u: Unit, units: readonly Unit[]): SonderloesungDeviation[] {
  const own = u.rooms.flatMap((r) => r.axisRects);
  if (!own.length) return [];
  const lines = partyWallLines(own, units.filter((x) => x.id !== u.id).flatMap((x) => x.rooms.flatMap((r) => r.axisRects)));
  const n = lines.length ? fluchtNearMisses(own, lines, bboxOf(own)) : 0;
  if (!n) return [];
  return [{ unitId: u.id, ruleId: 'ZIEL-FLUCHT', klasse: 'buero', measured: n, target: 0, unit: 'Wandenden', delta: Math.min(1, FLUCHT_DELTA * n), begruendung_de: `${n} Wand${n === 1 ? '' : 'e'} an der Wohnungstrennwand knapp neben der Flucht der Nachbarwohnung (Versatz < 1 m)` }];
}

/** Severe (implausible) deviation: not proposed while a variant without one exists. */
export function hasSevereDeviation(v: V): boolean {
  // RFC 019: an extra core is no longer implausible – it costs in `wirtschaft` (s_erschl and the deviation ENTWURF-KERNE)
  // the explicitly chosen kitchen form (option „geschlossene Küche“) not realised – ranks after every plan that keeps it
  if (v.report.warnings.some((f) => f.ruleId === 'EV-KUECHE-GESCHLOSSEN' && f.message_de.includes('gewählt ist'))) return true;
  for (const u of v.floor.units) {
    const nwf = u.rooms.reduce((a, r) => a + r.areaNet, 0);
    // RFC 022 (Bürovorgabe „Wohnküche als Verteiler ist einer Variante mit viel Verkehrsfläche vorzuziehen“): the hard
    // gate counts Diele/Flur only, not the path strip through a day room that serves as distributor (that one still
    // weighs in s_circ and in the listed deviation)
    const roomCirc = u.rooms.filter(isCirculationRoom).reduce((a, r) => a + r.areaNet, 0);
    if (u.unitType !== '1Zi' && nwf > 0 && roomCirc / nwf > CIRC_SEVERE_RATIO) return true;
    const ucap = UNIT_DEVIATION_M2[u.unitType];
    if (ucap !== undefined && nwf > SEVERE_FACTOR * ucap) return true;
    for (const r of u.rooms) {
      const cap = ROOM_DEVIATION_M2[r.type];
      if (cap !== undefined && r.areaNet > SEVERE_FACTOR * cap) return true;
    }
  }
  return false;
}

/** Weight of a deviation list: Σ min(1, |delta|), non-numeric deviations 0,25 (uncapped; D = weight / 4 capped at 1). */
export function deviationWeight(devs: readonly { delta: number }[]): number {
  return Math.round(devs.reduce((a, d) => a + (d.delta ? Math.min(1, Math.abs(d.delta)) : 0.25), 0) * 1000) / 1000;
}

/**
 * Sonderlösung info of a variant: the existing one (strategy/template deviations) merged with the design deviations;
 * undefined when there is none. D = Σ min(1, |delta|) / 4 (capped at 1; non-numeric deviations count 0,25).
 */
export function sonderloesungOf(v: V, requested: ReadonlySet<UnitTypeKey>, freisitz?: FreisitzMode): SonderloesungInfo | undefined {
  const own = designDeviationList(v, requested, freisitz);
  const prev = v.sonderloesung?.deviations ?? [];
  const seen = new Set(prev.map((d) => `${d.ruleId}|${d.unitId ?? ''}|${d.roomId ?? ''}|${d.begruendung_de}`));
  const all = [...prev, ...own.filter((d) => !seen.has(`${d.ruleId}|${d.unitId ?? ''}|${d.roomId ?? ''}|${d.begruendung_de}`))];
  if (!all.length) return undefined;
  if (all.length === prev.length) return v.sonderloesung;
  const D = Math.min(1, Math.round((deviationWeight(all) / 4) * 1000) / 1000);
  const kinds = [...new Set(all.map((d) => d.ruleId))];
  const label_de = v.sonderloesung?.label_de ?? `Abweichung von Büro-/Entwurfsregeln (${kinds.map((k) => KIND_DE[k] ?? k).join(', ')})`;
  return { deviations: all, D, label_de };
}

const KIND_DE: Readonly<Record<string, string>> = {
  'ENTWURF-RAUMGROESSE': 'Raumgröße',
  'ENTWURF-WOHNUNGSGROESSE': 'Wohnungsgröße',
  'ENTWURF-ERSCHLIESSUNG': 'Erschließungsanteil',
  'ZIEL-SCHACHT': 'Bad ohne Schacht',
  'OPTION-KUECHE': 'Küchenform',
  'EV-FLUR-STICH': 'Stichflur/Restfläche',
  'ZIEL-FREISITZ': 'Freisitz',
  'ENTWURF-DIELE': 'Diele',
  'ENTWURF-HIERARCHIE': 'Raumhierarchie',
  'ENTWURF-ABSTELL': 'Abstellraum',
  'ENTWURF-FASSADE': 'fensterlose Fassadennutzung',
  'ZIEL-FLUCHT': 'Wandflucht',
  'ENTWURF-KERNE': 'Kernzahl',
};

/**
 * RFC 019: group of a listed deviation (Sonderlösung) – each deviation lowers the bar it belongs to. Template and access
 * rules (C-H…, C-S…) count as Verkehrsfläche/Organisation; everything not listed as Nutzbarkeit.
 */
export function deviationGroupOf(ruleId: string): ScoreGroupId {
  const k = ruleId.replace(/^(ZIEL|ENTWURF|OPTION)-/, '');
  if (k === 'KERNE') return 'wirtschaft';
  if (k === 'WOHNUNGSGROESSE') return 'programm';
  if (k === 'SCHACHT' || k === 'FLUCHT' || k === 'C-H8') return 'technik';
  if (k === 'FASSADE' || k.startsWith('LBO-FENSTER') || k === 'LBO-AUFENTHALT-FASSADE') return 'licht';
  if (['DIELE', 'FLURBREITE', 'ERSCHLIESSUNG', 'EV-FLUR-STICH', 'EV-CIRC-FASSADE', 'EV-PASSAGE', 'EV-04', 'EV-18'].includes(k) || /^C-[HS]/.test(k)) return 'verkehr';
  return 'nutzung';
}

/**
 * RFC 020: deviations measured directly by a matrix figure are listed but no extra deduction (no double counting):
 * Diele, Wohnungs- und Raumgröße, Hierarchie, Erschließungsanteil, Proportion, Fluchten, Bad am Schacht, Kerne.
 */
export const MEASURED_DEVIATIONS: ReadonlySet<string> = new Set(['DIELE', 'WOHNUNGSGROESSE', 'RAUMGROESSE', 'HIERARCHIE', 'ERSCHLIESSUNG', 'PROPORTION', 'FLUCHT', 'SCHACHT', 'KERNE']);

/** Deduction per group from a deviation list: Σ min(1, |delta|) (non-numeric 0,25) per unit, times DEVIATION_GROUP_SCALE. */
// 1 → 0,6 (measured 04.11.2026): with 1 the bar Nutzbarkeit reached 0 on G4/G5 and no longer separated the variants
export const DEVIATION_GROUP_SCALE = 0.6;
export function deviationPenalties(devs: readonly { ruleId: string; delta: number }[], units: number): Record<ScoreGroupId, number> {
  const out: Record<ScoreGroupId, number> = { wirtschaft: 0, verkehr: 0, licht: 0, nutzung: 0, technik: 0, programm: 0 };
  for (const d of devs) {
    if (MEASURED_DEVIATIONS.has(d.ruleId.replace(/^(ZIEL|ENTWURF|OPTION)-/, ''))) continue;
    out[deviationGroupOf(d.ruleId)] += d.delta ? Math.min(1, Math.abs(d.delta)) : 0.25;
  }
  const n = Math.max(1, units);
  for (const g of Object.keys(out) as ScoreGroupId[]) out[g] = Math.round(Math.min(1, (DEVIATION_GROUP_SCALE * out[g]) / n) * 1e9) / 1e9;
  return out;
}
