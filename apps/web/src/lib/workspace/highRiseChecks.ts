import type { FpGroundFloor, FpHochhaus, FpRoof, FpHochhausCheck, FpVariant } from '@plotra/planedit/floorPlanDto';
import type { HighRiseFacadeCheck } from './highRiseFacade';

/**
 * Dok. 81 Phase B: Hochhausregeln aus den gewählten Grundrissen eines Gebäudes für das Berichtsblatt „Hochhaus“. Je Regel ein Eintrag
 * über alle Abschnitte: nicht erfüllt, sobald ein Abschnitt sie nicht erfüllt; sonst der knappste Messwert (bei Höchstmaßen der größte,
 * bei Mindestmaßen der kleinste).
 */
export interface HighRiseCheckRow {
  id: string;
  /** Anzeigename (Schlüssel für t()) */
  label: string;
  /** Fundstelle in der Hochhausrichtlinie (Nummer) bzw. Gesetz */
  ref: string;
  status: 'pass' | 'warn' | 'fail' | 'open';
  /** Meldung des Generators (deutsch, mit Messwert) */
  message: string;
}

export interface HighRisePlanSummary {
  tier: string;
  route: string | null;
  core: string | null;
  rows: HighRiseCheckRow[];
  /** Annahmen, die das Büro bestätigen soll (Meldungen mit „Annahme“) */
  assumptions: string[];
  /** Regelgeschoss (Summe der Abschnitte der gewählten Grundrisse): Wohnungen, Wohnfläche m², Brutto-Grundfläche m², Kern + Flur m² */
  perFloor: { units: number; wf: number; bgf: number; coreFlur: number | null } | null;
  /** Dok. 81 Phase F: Erdgeschoss des höchsten Gebäudes (alle Abschnitte, Gebäudemeter); null ohne Erdgeschoss im Ergebnis */
  ground: GroundSketch | null;
  /** Dok. 81 Phase F: Dachaufsicht des Gebäudes (Umrisse, Aufbauten); null ohne Dach im Ergebnis */
  roof: RoofSketch | null;
}

/** Dachaufsicht: Umriss je Abschnitt, Aufbauten über den Hochhauskernen, Oberkante Dach und höchster Punkt (m über Gelände) */
export interface RoofSketch {
  outlines: Pt[][];
  items: FpRoof['items'];
  roofTopM: number;
  topM: number;
}

/** Dachaufsicht aus den gewählten Grundrissen eines Gebäudes (null, solange kein Abschnitt ein Dach trägt) */
export function roofSketch(variants: readonly FpVariant[]): RoofSketch | null {
  const roofs = variants.map((v) => v.hochhaus?.roof).filter((r): r is FpRoof => !!r);
  if (!roofs.length) return null;
  return {
    outlines: variants.map((v) => v.outline),
    items: roofs.flatMap((r) => r.items),
    roofTopM: Math.max(...roofs.map((r) => r.roofTopM)),
    topM: Math.max(...roofs.map((r) => r.topM)),
  };
}

type Pt = { x: number; y: number };
/** Skizze des Erdgeschosses: Umriss je Abschnitt, Wohnungen (bleibend oder weichend), Kerne, Flure, Räume und Türen der Eingangszone */
export interface GroundSketch {
  outlines: Pt[][];
  units: { polygon: Pt[]; kept: boolean }[];
  cores: Pt[][];
  circulation: Pt[][];
  rooms: FpGroundFloor['rooms'];
  doors: FpGroundFloor['doors'];
  /** Wohnungen je Regelgeschoss und im Erdgeschoss */
  unitsTypical: number;
  unitsGround: number;
}

/** Erdgeschoss-Skizze aus den gewählten Grundrissen eines Gebäudes (null, solange kein Abschnitt ein Erdgeschoss trägt) */
export function groundSketch(variants: readonly FpVariant[]): GroundSketch | null {
  if (!variants.some((v) => v.hochhaus?.groundFloor)) return null;
  const g: GroundSketch = { outlines: [], units: [], cores: [], circulation: [], rooms: [], doors: [], unitsTypical: 0, unitsGround: 0 };
  for (const v of variants) {
    const eg = v.hochhaus?.groundFloor;
    const gone = new Set(eg?.units ?? []);
    g.outlines.push(v.outline);
    for (const u of v.units) g.units.push({ polygon: u.polygon, kept: !gone.has(u.index) });
    for (const c of v.cores) g.cores.push(c.stair, ...(c.lift ? [c.lift] : []));
    for (const c of v.circulation) g.circulation.push(c.polygon);
    if (eg) { g.rooms.push(...eg.rooms); g.doors.push(...eg.doors); }
    g.unitsTypical += v.units.length;
    g.unitsGround += v.units.length - gone.size;
  }
  return g;
}

/** Kern + Flur eines gewöhnlichen Kerns unter der Hochhausgrenze je Abschnitt (Querkern mit Podest, rund 5,1 × 5,5 m) – Annahme des Vergleichs */
export const ORDINARY_CORE_M2 = 30;
/** Anteil der Mehrfläche des Hochhauskerns, der unter der Grenze Wohnfläche würde (Annahme) */
export const CORE_TO_WF = 0.75;

/**
 * Höhenvergleich (Dok. 81 Phase B): gewählte Geschosszahl gegen die höchste unter der Hochhausgrenze. Über der Grenze: Regelgeschoss
 * mit Hochhauskern in allen Geschossen; darunter: dasselbe Geschoss mit gewöhnlichem Kern (Mehrfläche des Hochhauskerns zu CORE_TO_WF
 * Wohnfläche, Wohnungszahl unverändert). Schätzung, kein Grundriss.
 */
export function heightComparison(perFloor: NonNullable<HighRisePlanSummary['perFloor']>, floors: number, floorsBelow: number, sections: number): { below: { floors: number; units: number; wf: number }; chosen: { floors: number; units: number; wf: number }; extraCoreM2: number } {
  const extraCore = perFloor.coreFlur === null ? 0 : Math.max(0, perFloor.coreFlur - ORDINARY_CORE_M2 * sections);
  const wfBelow = perFloor.wf + extraCore * CORE_TO_WF;
  return {
    below: { floors: floorsBelow, units: perFloor.units * floorsBelow, wf: Math.round(wfBelow * floorsBelow) },
    chosen: { floors, units: perFloor.units * floors, wf: Math.round(perFloor.wf * floors) },
    extraCoreM2: Math.round(extraCore * floors),
  };
}

/** Regeln des Blatts in dieser Reihenfolge; `max` = Höchstmaß (größter Messwert ist der knappste) */
const KEY: { id: string; label: string; ref: string; max?: boolean; routes?: string[] }[] = [
  { id: 'HH-STR-LAGE', label: 'Safety stairwell at the open gallery', ref: '4.2.1, 4.2.7' },
  { id: 'HH-VORRAUM', label: 'Lobby in front of the safety stairwell', ref: '4.2.8' },
  // Weg C (Dok. 81 Phase G): Treppenpaar am Mittelgang
  { id: 'HH-TR-FENSTER', label: 'Two stairwells, with lobby or at the open gallery', ref: '4.2.3, 4.2.9', routes: ['C'] },
  { id: 'HH-RW-UNABHAENGIG', label: 'Two stairwells in opposite directions', ref: '4.1.1, 4.3.3', routes: ['C'] },
  { id: 'HH-W-C-NORD', label: 'North-facing apartments between the stairwells', ref: 'D-04', max: true, routes: ['C'] },
  { id: 'HH-W-SCHERE', label: 'Scissor stair as two independent escape routes', ref: '4.1.1', routes: ['C'] },
  { id: 'HH-TUERABSTAND', label: 'Door distance in the lobby', ref: '4.2.8' },
  { id: 'HH-TUERABSTAND-GANG', label: 'Door distance on the open gallery', ref: '4.2.7' },
  { id: 'HH-OFFENER-GANG-BREITE', label: 'Width of the open gallery', ref: '4.2.7', max: true },
  { id: 'HH-FWA-VORRAUM', label: 'Lobby of the fire-fighting lift', ref: '6.1.1.4, 6.1.3.1' },
  { id: 'HH-AUFZUG-2', label: 'Two lifts, each with a lobby', ref: '7.1.1, 7.1.2' },
  { id: 'HH-RW-BREITE', label: 'Clear width of escape routes', ref: '4.1.2' },
  { id: 'HH-TUER-WOHNUNG', label: 'Apartment entrance doors', ref: '4.1.2' },
  { id: 'HH-FLUR-STICH', label: 'Dead-end corridor', ref: '4.3.3', max: true },
  { id: 'HH-RW-35', label: 'Escape route to the lobby', ref: '4.3.2', max: true },
  { id: 'HH-FWA-50', label: 'Distance to the fire-fighting lift', ref: '6.1.1.2', max: true },
  { id: 'HH-W-RAUCHABSCHNITT', label: 'Smoke sections of the corridor', ref: 'LBO', max: true },
  { id: 'HH-SCHACHT-SPRINKLER', label: 'Shafts for sprinkler risers', ref: '6.3.1.2' },
  { id: 'HH-HYDRANT', label: 'Wall hydrant in the lobby', ref: '6.3.2.1' },
  { id: 'HH-ZELLE-NE', label: 'Apartments as fire cells', ref: '8.1', max: true },
  { id: 'HH-ZELLE-BRUESTUNG', label: 'Parapet or projecting slab per storey', ref: '8.1' },
  { id: 'HH-FASSADE-NB', label: 'Non-combustible facade', ref: '3.1, 3.4' },
  { id: 'HH-EG-AUSGANG', label: 'Stairwell exit to the open air', ref: '4.2.5' },
  { id: 'HH-EG-FW-EINGANG', label: 'Fire brigade entrance with foyer', ref: '2.2' },
  { id: 'HH-EG-BMZ', label: 'Fire brigade indicator and control panels', ref: '2.3, 6.4.4' },
  { id: 'HH-EG-NEBEN', label: 'Waste and bicycle room', ref: '7.2.4' },
  { id: 'HH-DACH-TREPPE', label: 'Smoke vent of the stairwell', ref: 'LBO' },
  { id: 'HH-DACH-AUFZUG', label: 'Smoke vents of the lift shafts', ref: 'LBO' },
  { id: 'HH-DACH-SCHAECHTE', label: 'Smoke venting of installation shafts', ref: '7.2.2, 7.2.3' },
  { id: 'HH-DACH-DRUCK', label: 'Two separate pressurisation systems', ref: '6.2.1' },
  { id: 'HH-DACH-HOEHE', label: 'Highest point of the roof structures', ref: 'LBO', max: true },
];

const num = (c: FpHochhausCheck): number | null => (typeof c.measured === 'number' && Number.isFinite(c.measured) ? c.measured : null);

export function highRisePlanSummary(plans: readonly (FpHochhaus | undefined)[], variants: readonly FpVariant[] = []): HighRisePlanSummary | null {
  const hs = plans.filter((h): h is FpHochhaus => !!h);
  if (!hs.length) return null;
  const all = hs.flatMap((h) => h.checks);
  const rows: HighRiseCheckRow[] = [];
  for (const k of KEY) {
    if (k.routes && !k.routes.includes(hs[0]!.route ?? '')) continue;
    const cs = all.filter((c) => c.id === k.id);
    if (!cs.length) continue;
    const fails = cs.filter((c) => c.status === 'fail');
    const worstFail = fails.find((c) => c.severity === 'hard') ?? fails[0];
    let pick: FpHochhausCheck;
    if (worstFail) pick = worstFail;
    else {
      const measured = cs.filter((c) => c.status === 'pass' && num(c) !== null);
      pick = measured.length ? measured.reduce((a, b) => ((k.max ? num(b)! > num(a)! : num(b)! < num(a)!) ? b : a)) : cs.find((c) => c.status === 'pass') ?? cs[0]!;
    }
    const status: HighRiseCheckRow['status'] = pick.status === 'notCheckable' ? 'open' : pick.status === 'pass' ? 'pass' : pick.severity === 'hard' ? 'fail' : 'warn';
    rows.push({ id: k.id, label: k.label, ref: k.ref, status, message: pick.message });
  }
  const assumptions = [...new Set(all.filter((c) => /Annahme/.test(c.message)).map((c) => c.message))].slice(0, 3);
  const first = hs[0]!;
  // Kern + Flur: Kernanteil (HH-W-KERNANTEIL, Anteil an der Geschossfläche innen) × Brutto-Grundfläche des Abschnitts
  let coreFlur: number | null = 0;
  for (const v of variants) {
    const share = v.hochhaus?.checks.find((c) => c.id === 'HH-W-KERNANTEIL' && typeof c.measured === 'number')?.measured as number | undefined;
    if (share === undefined) { coreFlur = null; break; }
    coreFlur += share * v.metrics.bgfM2;
  }
  const perFloor = variants.length
    ? { units: variants.reduce((a, v) => a + v.metrics.wohnungen, 0), wf: variants.reduce((a, v) => a + v.metrics.wohnflaecheM2, 0), bgf: variants.reduce((a, v) => a + v.metrics.bgfM2, 0), coreFlur }
    : null;
  return { tier: first.tier, route: first.route, core: first.core, rows, assumptions, perFloor, ground: groundSketch(variants), roof: roofSketch(variants) };
}

const fm = (v: number) => v.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/**
 * Dok. 81 Phase E (Rest): Zeilen aus der gestalteten Fassade der Hochhäuser. Die Brüstung (Nr. 8.1 Nr. 3) gilt nur für die Wege ohne Sprinkler A und C
 * (Zellenbauweise ohne Sprinkler) und ersetzt dort die Zeile „in der Fassade festlegen“ des Generators; nichtbrennbare Außenwände
 * (Nr. 3.1, 3.4) gelten für jedes Hochhaus. Ohne Fassade (`checks` leer) bleibt die Zusammenfassung, wie sie ist.
 */
export function withFacadeRows(s: HighRisePlanSummary, checks: readonly HighRiseFacadeCheck[], need = 1): HighRisePlanSummary {
  if (!checks.length) return s;
  const rows = s.rows.filter((r) => r.id !== 'HH-ZELLE-BRUESTUNG' && r.id !== 'HH-FASSADE-NB');
  if (s.route === 'A' || s.route === 'C') {
    const p = checks.map((c) => c.parapet);
    const pairs = p.reduce((a, x) => a + x.pairs, 0), short = p.reduce((a, x) => a + x.short, 0), bySlab = p.reduce((a, x) => a + x.bySlab, 0);
    const mins = p.flatMap((x) => (x.min === null ? [] : [x.min]));
    const anys = p.flatMap((x) => (x.minAny === null ? [] : [x.minAny]));
    const message = !pairs
      ? 'Keine Öffnungen übereinander an der Fassade gefunden.'
      : short
        ? `${short} von ${pairs} Öffnungen mit Wandstreifen ab ${fm(Math.min(...mins))} m unter der Öffnung darüber, ohne Platte (gefordert ${fm(need)} m oder ${fm(need)} m auskragende Platte): Fenstertüren nur unter einem Balkon über die ganze Breite, sonst Brüstung erhöhen.`
        : `kleinster Wandstreifen zwischen Öffnungen übereinander ${fm(Math.min(...anys))} m${bySlab ? `, ${bySlab} Öffnungen unter Balkon oder Laubengang` : ''} (gefordert ${fm(need)} m).`;
    rows.push({ id: 'HH-ZELLE-BRUESTUNG', label: 'Parapet or projecting slab per storey', ref: '8.1', status: !pairs ? 'open' : short ? 'fail' : 'pass', message });
  } else {
    const old = s.rows.find((r) => r.id === 'HH-ZELLE-BRUESTUNG');
    if (old) rows.push(old);
  }
  const timber = [...new Set(checks.flatMap((c) => c.timber))];
  rows.push({
    id: 'HH-FASSADE-NB', label: 'Non-combustible facade', ref: '3.1, 3.4',
    status: timber.length ? 'fail' : 'pass',
    message: timber.length ? 'Holzbekleidung an der Außenwand: im Hochhaus müssen Außenwände und Bekleidungen nichtbrennbar sein – anderen Stil oder andere Wand wählen.' : 'Wandmaterial der Fassade nichtbrennbar.',
  });
  const order = new Map(KEY.map((k, i) => [k.id, i]));
  rows.sort((a, b) => (order.get(a.id) ?? 99) - (order.get(b.id) ?? 99));
  return { ...s, rows };
}
