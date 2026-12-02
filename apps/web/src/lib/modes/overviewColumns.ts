// Kennwertspalten der Projektübersicht (Dok. 61 §5.1). Werte kommen fertig gerechnet und zwischengespeichert vom Server
// (GET /api/project → figures, apps/api/src/lib/projectFigures.ts); hier nur Anzeige, Sortierwert und Hinweise.
import { t } from '../i18n/index.svelte';
import { formatDate, formatNumber } from '../util/math';
import { profileLabel } from '../workspace/suitabilityText';
import type { SuitabilityProfileId } from '../workspace/suitabilityTypes';
import { consentDeadline } from '../workspace/bplanScenario';

export interface ScenarioFigures {
  id: string;
  name: string;
  updatedAt: string;
  hasMassing: boolean;
  gfa: number;
  nia: number;
  units: number;
  unitsByType: Record<string, number>;
  siteArea: number | null;
  footprint: number;
  openArea: number | null;
  far: number | null;
  scr: number | null;
  parkingSpots: number;
  parkingPerUnit: number | null;
  buildings: number;
  avgFloors: number;
  residentsEst: number;
  unitsPerHa: number | null;
  residentsPerHa: number | null;
  /** Ziele der letzten Generierung (Ziel-GFZ, GRZ-Spanne); null = keine Ziele gespeichert */
  target?: { far: number; scrMin: number; scrMax: number } | null;
  setbackViolations: number | null;
  floorplans: { floors: number; totalFloors: number; editedBlocks: number };
}

export interface SuitabilitySummary {
  profile: string;
  score: number | null;
  blocks: { exclusion: number; checklist: number; missing: number; provisional: number };
  customWeights: boolean;
  status: string;
  openChecks: number;
  problemChecks: number;
  transitPerHour: number | null;
  noiseLden: number | null;
  noiseBelow?: boolean;
  greenShare: number | null;
  computedAt: string;
  revision?: number;
}

/** Kurzform des Bebauungsplan-Steckbriefs (Server: lib/projectFigures.ts BplanSummary) */
export interface BplanSummary {
  planName?: string;
  zone: { name: string; confirmed: boolean; grz?: number; gfz?: number; storeys?: number } | null;
  requestedAt?: string;
  participationDays?: number;
}

export interface ProjectFigures {
  scenario: ScenarioFigures | null;
  pick: 'favourite' | 'latest-massing' | 'latest' | null;
  scenarioCount: number;
  lastChanged: string;
  landValue: { value: number; year?: number } | null;
  suitability: SuitabilitySummary | null;
  /** Eignung wird im Hintergrund berechnet (Stufe 2; Liste lädt nach dem Socket-Ereignis 'projectFiguresUpdated' neu) */
  suitabilityPending?: boolean;
  bplan?: BplanSummary | null;
}

export type OverviewColumnId =
  | 'suitability'
  | 'siteArea'
  | 'livingArea'
  | 'units'
  | 'landValue'
  | 'openChecks'
  | 'status'
  | 'gfa'
  | 'nia'
  | 'unitsMix'
  | 'ratios'
  | 'setbacks'
  | 'parkingPerUnit'
  | 'floorplans'
  | 'areaHa'
  | 'density'
  | 'openSpace'
  | 'transit'
  | 'noise'
  | 'followUp'
  | 'consent'
  | 'planFit';

/** Anzeige einer Zelle: Wert, kleiner Zusatz darunter, grau (nicht vergleichbar bzw. vorläufig), Hinweis beim Überfahren */
export interface Cell {
  text: string;
  sub?: string;
  muted?: boolean;
  title?: string;
  /** Prüfergebnis als Statuspunkt vor dem Wert: ok eingehalten, warn Verstoß */
  tone?: 'ok' | 'warn';
}

/** Zusammenhang über alle Zeilen (Eignung nur bei gleichem Profil und Standardgewichtung vergleichbar) */
export interface ColumnContext {
  /** häufigstes Profil der Liste mit Eignung; Noten anderer Profile stehen grau */
  refProfile: string | null;
}

export interface OverviewColumn {
  id: OverviewColumnId;
  label: () => string;
  /** Erklärung im Spaltenkopf */
  hint?: () => string;
  /** Sortierwert; null steht beim Sortieren immer am Ende */
  value: (f: ProjectFigures | null | undefined) => number | null;
  cell: (f: ProjectFigures | null | undefined, c: ColumnContext) => Cell;
  /** noch nicht verfügbar (spätere Stufe): Zelle „folgt“, nicht sortierbar */
  pending?: boolean;
}

const DASH = '–';
const m2 = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? DASH : `${formatNumber(v, 0)} m²`);
const dec = (v: number | null | undefined, d = 2) => (v === null || v === undefined || !Number.isFinite(v) ? DASH : formatNumber(v, d));
const pct = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? DASH : `${formatNumber(v * 100, 0)} %`);
const sc = (f: ProjectFigures | null | undefined) => f?.scenario ?? null;
const massing = (f: ProjectFigures | null | undefined) => (f?.scenario?.hasMassing ? f.scenario : null);
/** Abweichung vom Ziel als neutrale Marke (±5 % gilt als erreicht): ▲ über, ▼ unter, ≈ am Ziel */
export function targetMark(value: number | null, target: number): '▲' | '▼' | '≈' | '' {
  if (value === null || !Number.isFinite(value) || !(target > 0)) return '';
  const r = value / target;
  return r > 1.05 ? '▲' : r < 0.95 ? '▼' : '≈';
}
/** „GFZ 1,06 / Ziel 3,00 ▼“ bzw. „kein Ziel“ */
export function targetText(s: Pick<ScenarioFigures, 'far' | 'target'>): string {
  if (!s.target) return t('no target');
  return `${t('FAR {v} / target {t}', { v: dec(s.far), t: dec(s.target.far) })} ${targetMark(s.far, s.target.far)}`.trim();
}
function targetTitle(s: Pick<ScenarioFigures, 'far' | 'scr' | 'target'>): string {
  if (!s.target) return t('No generator targets stored for this scenario');
  const m = targetMark(s.far, s.target.far);
  const where = m === '▲' ? t('above the target') : m === '▼' ? t('below the target') : t('at the target');
  return t('FAR {where}; target SCR {lo}–{hi}', { where, lo: dec(s.target.scrMin), hi: dec(s.target.scrMax) });
}
/** Fristende der Zustimmung aus der Kurzform des Steckbriefs */
const deadlineOf = (f: ProjectFigures | null | undefined) => (f?.bplan?.requestedAt ? consentDeadline(f.bplan.requestedAt, f.bplan.participationDays ?? 0) : null);
/** über dem Höchstmaß des Plans (▲) oder eingehalten (kein Zeichen); Rundung auf zwei Stellen wie in der Anzeige */
export function planMark(value: number | null, plan: number): '▲' | '' {
  return value !== null && Number.isFinite(value) && Math.round(value * 100) > Math.round(plan * 100) ? '▲' : '';
}
const noMassing = (): Cell => ({ text: DASH, muted: true, title: t('No buildings in this scenario yet') });
/** Eignung fehlt noch: im Hintergrund in Arbeit oder (ohne Grundstück bzw. abgeschaltet) nicht berechnet */
const notYet = (f: ProjectFigures | null | undefined): Cell =>
  f?.suitabilityPending ? { text: t('calculating…'), muted: true, title: t('The suitability is being calculated in the background.') } : { text: DASH, muted: true, title: t('Not calculated yet: needs a plot; opening the suitability tab in the Location step calculates it.') };
const PENDING: Cell = { text: '', muted: true };

/** Wohnungsmix der Variante als Anteile je Zimmerzahl (1–5) für den Mix-Balken der Übersicht; leer ohne Wohnungen */
export function mixParts(f: ProjectFigures | null | undefined): { rooms: 1 | 2 | 3 | 4 | 5; n: number }[] {
  const by = massing(f)?.unitsByType ?? {};
  const order = ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'];
  return order.map((k, i) => ({ rooms: (i + 1) as 1 | 2 | 3 | 4 | 5, n: by[k] ?? 0 })).filter((x) => x.n > 0);
}

/** Mix als Anteile 1/2/3/4/5 Zimmer (Studio = 1 Zi., n-bed = n+1 Zi.) */
export function mixText(byType: Record<string, number>): string {
  const order = ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'];
  const parts = order.map((k, i) => [i + 1, byType[k] ?? 0] as const).filter(([, n]) => n > 0);
  return parts.map(([rooms, n]) => t('{n}× {rooms} rm', { n, rooms })).join(' · ');
}

/** Eignung grau, wenn das Profil vom häufigsten abweicht oder die Gewichte angepasst sind */
export function suitabilityComparable(s: SuitabilitySummary, c: ColumnContext): boolean {
  return !s.customWeights && (!c.refProfile || s.profile === c.refProfile);
}

/** häufigstes Eignungsprofil der Liste (Gleichstand: das zuerst gefundene) */
export function referenceProfile(list: (ProjectFigures | null | undefined)[]): string | null {
  const counts = new Map<string, number>();
  for (const f of list) if (f?.suitability) counts.set(f.suitability.profile, (counts.get(f.suitability.profile) ?? 0) + 1);
  let best: string | null = null;
  let n = 0;
  for (const [p, k] of counts) if (k > n) [best, n] = [p, k];
  return best;
}

const profileName = (p: string) => {
  try {
    return profileLabel(p as SuitabilityProfileId) || p;
  } catch {
    return p;
  }
};

export const OVERVIEW_COLUMNS: Record<OverviewColumnId, OverviewColumn> = {
  /* ---- Entwicklung ---- */
  suitability: {
    id: 'suitability',
    label: () => t('Suitability'),
    hint: () => t('Comparable only with the same profile and standard weights. Calculated in the background for projects with a plot.'),
    // gesperrt/ohne Note sortiert hinter jede Note
    value: (f) => (f?.suitability?.score ?? null),
    cell: (f, c) => {
      const s = f?.suitability;
      if (!s) return notYet(f);
      const comparable = suitabilityComparable(s, c);
      const why = !comparable ? (s.customWeights ? t('Adjusted weights: not comparable with other projects') : t('Different profile: not comparable with the other projects')) : undefined;
      const provisional = s.status === 'running' || !!f?.suitabilityPending;
      // 02.12.2026: „gesperrt“ nur bei festgestelltem Ausschluss (Prüfliste „Problem“); ungeprüfte Ausschlussgründe und
      // fehlende Prüfungen sind offen, nicht verboten
      if (s.score === null && s.blocks.checklist > 0) return { text: t('blocked'), sub: profileName(s.profile), muted: true, title: why ?? t('No overall score until the exclusion reasons and open checks are cleared') };
      if (s.score === null) {
        const n = s.blocks.exclusion + s.blocks.missing;
        return { text: n ? t('open · {n} check(s)', { n }) : t('provisional'), sub: profileName(s.profile), muted: true, title: why ?? t('No overall score until the exclusion reasons and open checks are cleared') };
      }
      return { text: formatNumber(s.score, 0), sub: profileName(s.profile), muted: !comparable || provisional, title: why ?? (provisional ? t('Provisional: some data is still being calculated') : undefined) };
    },
  },
  siteArea: {
    id: 'siteArea',
    label: () => t('Site area'),
    value: (f) => sc(f)?.siteArea ?? null,
    cell: (f) => ({ text: m2(sc(f)?.siteArea) }),
  },
  livingArea: {
    id: 'livingArea',
    label: () => t('Living area / GFA'),
    value: (f) => massing(f)?.nia ?? null,
    cell: (f) => {
      const s = massing(f);
      return s ? { text: m2(s.nia), sub: `${t('GFA')} ${m2(s.gfa)}` } : noMassing();
    },
  },
  units: {
    id: 'units',
    label: () => t('Units'),
    value: (f) => massing(f)?.units ?? null,
    cell: (f) => {
      const s = massing(f);
      return s ? { text: formatNumber(s.units, 0) } : noMassing();
    },
  },
  landValue: {
    id: 'landValue',
    label: () => t('Land value'),
    value: (f) => f?.landValue?.value ?? null,
    cell: (f) => (f?.landValue ? { text: `${formatNumber(f.landValue.value, 0)} €/m²`, sub: f.landValue.year ? String(f.landValue.year) : undefined } : { text: DASH, muted: true, title: t('From the site analysis (land value service of the state)') }),
  },
  openChecks: {
    id: 'openChecks',
    label: () => t('Open checks'),
    hint: () => t('Exclusion reasons found and open items of the site checklist'),
    value: (f) => (f?.suitability ? f.suitability.blocks.exclusion * 100 + f.suitability.openChecks + f.suitability.problemChecks : null),
    cell: (f) => {
      const s = f?.suitability;
      if (!s) return notYet(f);
      const ex = s.blocks.exclusion;
      return {
        text: ex ? (ex === 1 ? t('1 exclusion reason') : t('{n} exclusion reasons', { n: ex })) : t('{n} open', { n: s.openChecks + s.problemChecks }),
        sub: ex ? t('{n} open', { n: s.openChecks + s.problemChecks }) : undefined,
      };
    },
  },
  // 02.12.2026: Kopf sagt, was drinsteht (vorher „Status“ über Variantenzahl und Änderungsdatum)
  status: {
    id: 'status',
    label: () => t('Scenarios · changed'),
    value: (f) => (f?.lastChanged ? new Date(f.lastChanged).getTime() : null),
    cell: (f) => ({ text: formatNumber(f?.scenarioCount ?? 0, 0), sub: f?.lastChanged ? formatDate(f.lastChanged) : undefined }),
  },

  /* ---- Entwurf ---- */
  gfa: {
    id: 'gfa',
    label: () => t('GFA'),
    value: (f) => massing(f)?.gfa ?? null,
    cell: (f) => (massing(f) ? { text: m2(massing(f)!.gfa) } : noMassing()),
  },
  nia: {
    id: 'nia',
    label: () => t('Living area / NIA'),
    value: (f) => massing(f)?.nia ?? null,
    cell: (f) => (massing(f) ? { text: m2(massing(f)!.nia) } : noMassing()),
  },
  unitsMix: {
    id: 'unitsMix',
    label: () => t('Units and mix'),
    value: (f) => massing(f)?.units ?? null,
    cell: (f) => {
      const s = massing(f);
      return s ? { text: formatNumber(s.units, 0), sub: mixText(s.unitsByType) || undefined } : noMassing();
    },
  },
  ratios: {
    id: 'ratios',
    label: () => t('SCR / FAR'),
    hint: () => t('Site coverage and floor area ratio of the scenario; below: FAR against the target of the last generation'),
    value: (f) => massing(f)?.far ?? null,
    cell: (f) => {
      const s = massing(f);
      if (!s) return noMassing();
      return { text: `${dec(s.scr)} / ${dec(s.far)}`, sub: targetText(s), title: targetTitle(s) };
    },
  },
  setbacks: {
    id: 'setbacks',
    label: () => t('Setback areas'),
    hint: () => t('Own buildings and plot boundary, without neighbouring buildings'),
    value: (f) => massing(f)?.setbackViolations ?? null,
    cell: (f) => {
      const s = massing(f);
      if (!s) return noMassing();
      if (s.setbackViolations === null) return { text: DASH, muted: true, title: t('Not checked') };
      if (s.setbackViolations === 0) return { text: t('complied with'), tone: 'ok' };
      return { text: s.setbackViolations === 1 ? t('1 violation') : t('{n} violations', { n: s.setbackViolations }), tone: 'warn' };
    },
  },
  parkingPerUnit: {
    id: 'parkingPerUnit',
    label: () => t('Parking per unit'),
    value: (f) => massing(f)?.parkingPerUnit ?? null,
    cell: (f) => (massing(f) ? { text: dec(massing(f)!.parkingPerUnit) } : noMassing()),
  },
  floorplans: {
    id: 'floorplans',
    label: () => t('Floor plans'),
    hint: () => t('Storeys with apartment division (floor plan available) and edited sections'),
    value: (f) => (massing(f) ? massing(f)!.floorplans.floors : null),
    cell: (f) => {
      const s = massing(f);
      if (!s) return noMassing();
      const p = s.floorplans;
      if (!p.totalFloors) return { text: DASH, muted: true };
      return { text: t('{n} of {total} storeys', { n: p.floors, total: p.totalFloors }), sub: p.editedBlocks ? (p.editedBlocks === 1 ? t('1 section edited') : t('{n} sections edited', { n: p.editedBlocks })) : undefined };
    },
  },

  /* ---- Städtebau (Stufe 1: je Grundstück; Gebiete aus mehreren Flurstücken folgen in Stufe 4) ---- */
  areaHa: {
    id: 'areaHa',
    label: () => t('Area (ha)'),
    value: (f) => sc(f)?.siteArea ?? null,
    cell: (f) => {
      const a = sc(f)?.siteArea;
      return a ? { text: `${formatNumber(a / 10_000, 2)} ha` } : { text: DASH, muted: true };
    },
  },
  density: {
    id: 'density',
    label: () => t('Density'),
    hint: () => t('Units per ha and residents per ha (estimated from the unit mix)'),
    value: (f) => massing(f)?.unitsPerHa ?? null,
    cell: (f) => {
      const s = massing(f);
      if (!s || s.unitsPerHa === null) return s ? { text: DASH, muted: true } : noMassing();
      return { text: t('{n} units/ha', { n: formatNumber(s.unitsPerHa, 0) }), sub: s.residentsPerHa !== null ? t('≈ {n} residents/ha', { n: formatNumber(s.residentsPerHa, 0) }) : undefined };
    },
  },
  openSpace: {
    id: 'openSpace',
    label: () => t('Open space and green'),
    hint: () => t('Open space (excluding traffic and parking) as share of the plot; green share within 500 m from the suitability'),
    value: (f) => {
      const s = sc(f);
      return s?.openArea !== null && s?.openArea !== undefined && s.siteArea ? s.openArea / s.siteArea : null;
    },
    cell: (f) => {
      const s = sc(f);
      const open = s?.openArea !== null && s?.openArea !== undefined && s.siteArea ? s.openArea / s.siteArea : null;
      const green = f?.suitability?.greenShare ?? null;
      if (open === null && green === null) return f?.suitabilityPending ? notYet(f) : { text: DASH, muted: true };
      return { text: open === null ? DASH : t('{p} open', { p: pct(open) }), sub: green === null ? (f?.suitabilityPending ? t('Green: calculating…') : undefined) : t('Green {p}', { p: pct(green) }) };
    },
  },
  transit: {
    id: 'transit',
    label: () => t('Public transport'),
    hint: () => t('Departures per hour within the 10-minute area (7–9 am). Share of the area within the 10-minute catchment follows.'),
    value: (f) => f?.suitability?.transitPerHour ?? null,
    cell: (f) => {
      const v = f?.suitability?.transitPerHour;
      return v === null || v === undefined ? (f?.suitability && !f.suitabilityPending ? { text: DASH, muted: true, title: t('No timetable data for this site.') } : notYet(f)) : { text: t('{n} dep./h', { n: formatNumber(v, 0) }) };
    },
  },
  noise: {
    id: 'noise',
    label: () => t('Noise'),
    hint: () => t('Lden on the loud side of the plot. Share of facades above 65 dB follows.'),
    value: (f) => f?.suitability?.noiseLden ?? null,
    cell: (f) => {
      const s = f?.suitability;
      if (!s || s.noiseLden === null) return !s || f?.suitabilityPending ? notYet(f) : { text: DASH, muted: true };
      return { text: `${s.noiseBelow ? '< ' : ''}${formatNumber(s.noiseLden, 0)} dB`, sub: 'Lden' };
    },
  },
  followUp: {
    id: 'followUp',
    label: () => t('Social infrastructure'),
    hint: () => t('Daycare and primary school places (estimated): follows with the study area in a later stage'),
    pending: true,
    value: () => null,
    cell: () => ({ ...PENDING, text: t('follows'), title: t('Follows in a later stage') }),
  },

  /* ---- Prüfung (Dok. 75 §4.5) ---- */
  consent: {
    id: 'consent',
    label: () => t('Consent deadline'),
    hint: () => t('Three months from receipt of the request; a public participation extends the period by its duration.') + ' ' + t('Weekends are taken into account, public holidays are not. The calculation does not replace checking the deadline.'),
    // nächstes Fristende zuerst; ohne Eingang des Ersuchens am Ende
    value: (f) => deadlineOf(f)?.daysLeft ?? null,
    cell: (f) => {
      const d = deadlineOf(f);
      if (!d) return { text: DASH, muted: true, title: t('No date of receipt entered in the zoning record') };
      const left = d.daysLeft;
      return { text: formatDate(`${d.end}T12:00:00`), sub: left < 0 ? t('expired') : left === 0 ? t('ends today') : left === 1 ? t('1 day left') : t('{n} days left', { n: left }) };
    },
  },
  planFit: {
    id: 'planFit',
    label: () => t('Proposal / plan'),
    hint: () => t('FAR and site coverage of the proposal against the governing zone of the zoning plan. Storeys, heights and building windows are compared in the project.'),
    // größte Überschreitung zuerst vergleichbar: Verhältnis Entwurf zu Plan (GFZ, sonst GRZ)
    value: (f) => {
      const s = massing(f);
      const z = f?.bplan?.zone;
      if (!s || !z) return null;
      if (z.gfz && s.far !== null) return s.far / z.gfz;
      if (z.grz && s.scr !== null) return s.scr / z.grz;
      return null;
    },
    cell: (f) => {
      const z = f?.bplan?.zone;
      if (!z || (z.gfz === undefined && z.grz === undefined)) return { text: DASH, muted: true, title: t('No FAR or site coverage entered for the governing zone') };
      const s = massing(f);
      if (!s) return noMassing();
      const part = (label: string, v: number | null, plan: number | undefined) => (plan === undefined ? null : `${label} ${dec(v)} / ${dec(plan)} ${planMark(v, plan)}`.trim());
      const [first, second] = [part(t('GFZ'), s.far, z.gfz), part(t('GRZ'), s.scr, z.grz)].filter((x): x is string => !!x);
      return { text: first!, sub: second, muted: !z.confirmed, title: z.confirmed ? z.name : t('{zone}: values not yet confirmed against the plan', { zone: z.name }) };
    },
  },
};

/** Spalten sortieren: null immer ans Ende, sonst auf- bzw. absteigend */
export function sortByColumn<T>(list: T[], col: OverviewColumn, figuresOf: (x: T) => ProjectFigures | null | undefined, ascending: boolean): T[] {
  const dir = ascending ? 1 : -1;
  return [...list].sort((a, b) => {
    const va = col.value(figuresOf(a));
    const vb = col.value(figuresOf(b));
    if (va === null && vb === null) return 0;
    if (va === null) return 1;
    if (vb === null) return -1;
    return dir * (va - vb);
  });
}
