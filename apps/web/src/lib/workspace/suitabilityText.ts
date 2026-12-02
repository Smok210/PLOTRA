// Eignungsprofil (Dok. 60): Beschriftungen und Werte für den Reiter „Eignung“. Der Server liefert Kennungen und Zahlen, die Texte
// stehen hier (übersetzbar). Zahlen in Geist Mono Variable setzt die Oberfläche (hk-num), hier nur die Zeichenfolge.
import { t } from '../i18n/index.svelte';
import { formatNumber } from '../util/math';
import { categoryLabel, formatDistance } from './siteAnalysis.svelte';
import type { ChecklistGroup, ChecklistItemId, ChecklistStatus, CriterionId, MarketCompare, MarketFigure, MarketFigureId, SuitabilityMarket, MissingReason, SubAreaId, SuitabilityBlock, SuitabilityCriterion, SuitabilityProfile, SuitabilityProfileId } from './suitabilityTypes';

export function profileLabel(p: SuitabilityProfileId): string {
  return { family: t('Residential – family'), compact: t('Residential – compact'), senior: t('Residential – seniors'), office: t('Office / commercial'), mixed: t('Mixed use') }[p];
}

/** Hinweis zur Gewichtung unter Profil und auf dem Berichtsblatt (Stufe 5, Entscheidung B: angepasste Gewichte sind gekennzeichnet) */
export function weightingNote(p: Pick<SuitabilityProfile, 'customWeights'>): string {
  return p.customWeights
    ? t('Adjusted weighting – scores are not comparable with the standard profile of other projects. Missing data is left out of the weighting and named.')
    : t('Standard weighting. Missing data is left out of the weighting and named.');
}

/**
 * Gewichte einer Ebene auf 100 normieren (ganze Zahlen, Summe 100, größte Reste) – dieselbe Rechnung wie der Server
 * (suitability.ts normalizeWeights), damit der Anteil beim Verstellen sofort stimmt
 */
export function normalizeWeights(input: readonly number[]): number[] {
  const sum = input.reduce((a, b) => a + Math.max(0, b), 0);
  if (!(sum > 0)) return input.map(() => 0);
  const exact = input.map((w) => (Math.max(0, w) * 100) / sum);
  const out = exact.map(Math.floor);
  let rest = 100 - out.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => ({ i, f: e - Math.floor(e) })).sort((a, b) => b.f - a.f || a.i - b.i);
  for (const { i } of order) {
    if (rest <= 0) break;
    out[i]!++;
    rest--;
  }
  return out;
}

export function subAreaLabel(a: SubAreaId): string {
  return {
    location: t('Location and accessibility'),
    environment: t('Environment'),
    risks: t('Risks and constraints'),
    planning: t('Planning law and building potential')
  }[a];
}

export function criterionLabel(id: CriterionId): string {
  switch (id) {
    case 'kita':
    case 'primary_school':
    case 'playground':
    case 'supermarket':
    case 'gp':
    case 'pharmacy':
    case 'carsharing':
      return categoryLabel(id);
    case 'school_route':
      return t('Safe route to primary school');
    case 'gastro':
      return t('Restaurants and cafés within 500 m');
    case 'gradient':
      return t('Gradient on everyday routes');
    case 'road_access':
      return t('Access to main roads');
    case 'ground_floor':
      return t('Ground-floor footfall (main axis)');
    case 'transit_frequency':
      return t('Public transport frequency');
    case 'sun_march':
      return t('Sunlight on the site, 21 March');
    case 'sun_winter':
      return t('Sunlight on the site, 21 December');
    case 'doctor':
      return t('Specialist doctor');
    case 'culture':
      return categoryLabel('culture');
    case 'park':
      return t('Park or woods');
    case 'stop':
      return t('Public transport stop');
    case 'rail_tram':
      return t('Railway or tram stop');
    case 'supply_mix':
      return t('Local shops within 10 minutes');
    case 'noise_lden':
      return t('Noise over the day (Lden)');
    case 'noise_lnight':
      return t('Noise at night (Lnight)');
    case 'green_share':
      return t('Green share within 500 m');
    case 'flood':
      return t('Flooding');
    case 'heavy_rain':
      return t('Heavy rain');
    case 'radon':
      return t('Radon potential');
    case 'seveso':
      return t('Major-accident sites (Seveso)');
    case 'nature':
      return t('Nature conservation areas');
    case 'water_protection':
      return t('Water protection area');
    case 'monument':
      return t('Listed monument');
    case 'mining':
      return t('Mining and old mining');
    case 'contamination':
      return t('Contaminated land');
    case 'planning_basis':
      return t('Planning law basis');
    case 'floor_area':
      return t('Achievable floor area (FAR)');
    case 'plot_compactness':
      return t('Plot shape: compactness');
    case 'plot_width':
      return t('Plot shape: minimum width');
    case 'plot_angle':
      return t('Plot shape: sharpest corner');
    case 'frontage':
      return t('Street frontage');
    case 'access':
      return t('Access road');
  }
}

/** Punkt der Prüfliste Grundstück */
export function checklistLabel(id: ChecklistItemId): string {
  return {
    soil: t('Subsoil (geotechnical report)'),
    groundwater: t('Groundwater level'),
    easements: t('Register of building encumbrances'),
    land_register: t('Land register, third-party rights'),
    preemption: t('Municipal right of first refusal'),
    charges: t('Development and road charges'),
    water_supply: t('Water supply'),
    sewage: t('Sewage'),
    power: t('Electricity'),
    district_heating: t('District heating'),
    telecom: t('Telecommunications'),
    contamination: t('Contaminated land information'),
    ordnance: t('Unexploded ordnance information')
  }[id];
}

export function checklistGroupLabel(g: ChecklistGroup): string {
  return { ground: t('Ground'), legal: t('Rights and charges'), utilities: t('Utilities'), authorities: t('Information from authorities') }[g];
}

export function checklistStatusLabel(s: ChecklistStatus): string {
  return { open: t('open'), checked: t('checked'), problem: t('problem') }[s];
}

/** Name der fehlenden Auskunft („nicht bewertbar: Altlastenauskunft fehlt“) */
export function missingInfoLabel(id: CriterionId): string {
  switch (id) {
    case 'flood':
      return t('flood information');
    case 'seveso':
      return t('major-accident information');
    case 'monument':
      return t('monument information');
    case 'contamination':
      return t('contaminated land information');
    default:
      return criterionLabel(id);
  }
}

export function missingLabel(r: MissingReason): string {
  return {
    pending: t('being calculated'),
    'no-site-map': t('no analysis plan'),
    'service-off': t('environmental services switched off'),
    'service-failed': t('service not reachable'),
    'not-in-state': t('no service for this federal state'),
    'no-answer': t('no information for the location'),
    'not-available': t('no source in PLOTRA yet'),
    'no-massing': t('no massing yet'),
    'no-plot': t('no site boundary'),
    'no-crossing-data': t('crossing data missing (plan file not yet rebuilt)'),
    'no-timetable': t('timetable data missing'),
    'no-buildings': t('no neighbouring buildings loaded'),
    'partial-coverage': t('service covers only part of the state – no hit is not an all-clear'),
    'no-gastro-data': t('restaurant data missing (POI file not yet rebuilt)'),
    'no-access': t('access to the census database not set up')
  }[r];
}

const CLASS_LABEL: Record<string, () => string> = {
  designated: () => t('designated flood area'),
  'hq100-open': () => t('HQ100 area, designation unknown'),
  hq100: () => t('HQ100 area, not designated'),
  extreme: () => t('extreme flood (HQextrem) only'),
  nsg: () => t('nature reserve or national park'),
  natura2000: () => t('FFH or bird protection area'),
  'zone-1-2': () => t('zone I or II'),
  'zone-unknown': () => t('zone not known'),
  'zone-3': () => t('zone III'),
  monument: () => t('monument on the site'),
  area: () => t('monument area or ensemble'),
  cavity: () => t('underground cavities or mine workings at the site'),
  restriction: () => t('mining building restriction area at the site'),
  operation: () => t('active mining operation nearby'),
  permit: () => t('mining permit or mining property at the site'),
  'b-plan': () => t('§ 30: within a binding land-use plan'),
  inner: () => t('§ 34: built-up area'),
  outer: () => t('outer area (§ 35) – clarify whether building is permitted'),
  unknown: () => t('inner or outer area unclear'),
  local: () => t('residential street'),
  collector: () => t('collector road'),
  arterial: () => t('main road'),
  service: () => t('service road only')
};

const dist = (m: number) => formatDistance(m, formatNumber);
/** Gehminuten bei 4,8 km/h */
const walkMin = (m: number) => Math.max(1, Math.round(m / 80));

/** Verkehrsmittel der Fahrplandaten (Reihenfolge der Anzeige) */
const TRANSIT_ORDER = ['tram', 'rail', 'subway', 'bus', 'other'] as const;
function transitModeLabel(m: (typeof TRANSIT_ORDER)[number]): string {
  return { tram: t('Tram'), rail: t('S-Bahn/regional train'), subway: t('Subway'), bus: t('Bus'), other: t('Other (ferry, cable car)') }[m];
}
/** „Straßenbahn 12/h · Bus 6/h“ aus den Zusatzangaben des Kriteriums */
export function transitModesText(note: SuitabilityCriterion['note']): string {
  return TRANSIT_ORDER.filter((m) => Number(note?.[m] ?? 0) > 0)
    .map((m) => `${transitModeLabel(m)} ${formatNumber(Number(note![m]), Number.isInteger(Number(note![m])) ? 0 : 1)}/h`)
    .join(' · ');
}
const hours = (v: number) => `${formatNumber(v, 1)} h`;

const db = (v: number, below?: boolean) => `${below ? '< ' : ''}${formatNumber(v, Number.isInteger(v) ? 0 : 1)}`;

/** Wert eines Kriteriums als kurzer Text (ohne Daten: der Grund) */
export function criterionValue(c: SuitabilityCriterion): string {
  if (c.missing) return missingLabel(c.missing);
  if (c.valueClass === 'none-in-area') return t('none within {d}', { d: dist(Number(c.note?.radius ?? 1600)) });
  switch (c.unit) {
    case 'm':
      if (c.id === 'seveso') return c.value === null ? t('none within 3 km') : dist(c.value);
      if (c.id === 'plot_width' || c.id === 'frontage' || c.id === 'ground_floor') return c.value === null ? '–' : `${formatNumber(c.value, 0)} m`;
      if (c.id === 'road_access') return c.value === null ? '–' : c.value === 0 ? t('at the site boundary') : dist(c.value);
      return c.value === null ? '–' : `${formatNumber(Math.max(1, Math.round(c.target?.minutes ?? walkMin(c.value))), 0)} min · ${dist(c.value)}`;
    case 'db':
      if (c.value === null) return '–';
      // laute Seite / ruhige Seite
      if (c.sides) return `${db(c.sides.loud.value, c.sides.loud.below)} / ${db(c.sides.quiet.value, c.sides.quiet.below)} dB(A)`;
      return `${db(c.value, c.below)} dB(A)`;
    case 'ratio':
      return c.value === null ? '–' : `${t('FAR')} ${formatNumber(c.value, 2)}`;
    case 'deg':
      return c.value === null ? '–' : `${formatNumber(c.value, 0)}°`;
    case 'share':
      if ((c.id === 'sun_march' || c.id === 'sun_winter') && c.value !== null)
        return t('{p} % of the site ≥ {h}', { p: formatNumber(c.value * 100, 0), h: hours(Number(c.note?.minHours ?? 0)) });
      return c.value === null ? '–' : `${formatNumber(c.value * 100, 0)} %`;
    case 'count':
      if (c.id === 'school_route') {
        if (c.value === null) return '–';
        const secured = Number(c.note?.secured ?? 0);
        return t('{u} unsecured, {s} secured crossings', { u: c.value, s: secured });
      }
      if (c.id === 'gastro') return c.value === null ? '–' : t('{n} places', { n: c.value });
      return c.value === null ? '–' : t('{n} shops', { n: c.value });
    case 'perhour':
      return c.value === null ? '–' : t('{n} departures/h', { n: formatNumber(c.value, Number.isInteger(c.value) ? 0 : 1) });
    case 'percent':
      return c.value === null ? '–' : t('max. {p} %', { p: formatNumber(c.value, 1) });
    case 'depth':
      return c.valueClass === 'none' || c.value === null ? t('under 10 cm') : `${formatNumber(c.value * 100, 0)} cm`;
    case 'index': {
      const area = c.valueClass === 'precaution' ? t('radon precaution area') : '';
      return c.value === null ? area : area ? `${formatNumber(c.value, 1)} · ${area}` : formatNumber(c.value, 1);
    }
    case 'class':
      if (c.id === 'access' && c.valueClass === 'none') return t('no street at the site boundary');
      if (c.valueClass === 'none') return t('nothing found');
      return CLASS_LABEL[c.valueClass ?? '']?.() ?? (c.valueClass ?? '–');
  }
}

/** Zusatz unter dem Kriterium: Ziel bzw. Haltestelle, Lärmkarten-Abdeckung, ruhige Seite, Kennzahlen */
/** Ziele der Steigung (Reihenfolge der Anzeige) */
const GRADIENT_TARGETS = ['gp', 'pharmacy', 'supermarket', 'stop'] as const;
function gradientTargetLabel(k: (typeof GRADIENT_TARGETS)[number]): string {
  return k === 'stop' ? t('Public transport stop') : categoryLabel(k);
}

export function criterionDetail(c: SuitabilityCriterion): string {
  // Stufe 5
  if (c.id === 'gastro' && !c.missing && c.note) {
    const p: string[] = [];
    if (c.note.nearestM !== undefined) p.push(t('nearest {d}', { d: dist(Number(c.note.nearestM)) }) + (c.target?.name ? `: ${c.target.name}` : ''));
    p.push(t('restaurants, cafés, snack bars, bars and pubs within {d} walk', { d: dist(Number(c.note.walkM ?? 500)) }));
    return p.join(' · ');
  }
  if (c.id === 'gradient' && !c.missing && c.note) {
    const p = GRADIENT_TARGETS.filter((k) => c.note![`grade_${k}`] !== undefined).map((k) => `${gradientTargetLabel(k)} ${formatNumber(Number(c.note![`grade_${k}`]), 1)} %`);
    const parts = [p.join(' · ')];
    parts.push(t('steepest {w} m section, climb up to {m} m; DIN 18040: ramps at most 6 %', { w: Number(c.note.window ?? 50), m: formatNumber(Number(c.note.climb ?? 0), 0) }));
    return parts.filter(Boolean).join(' · ');
  }
  if (c.id === 'road_access' && !c.missing && c.note?.name) return String(c.note.name);
  if (c.id === 'ground_floor' && !c.missing && c.note) {
    const p = [t('main road {a} m, collector road {b} m (counted half)', { a: formatNumber(Number(c.note.arterial ?? 0), 0), b: formatNumber(Number(c.note.collector ?? 0), 0) })];
    if (c.note.street) p.push(String(c.note.street));
    return p.join(' · ');
  }
  if (c.target?.name && c.id !== 'school_route') return c.target.name;
  if (c.id === 'stop' && c.note?.name) return String(c.note.name);
  if ((c.id === 'noise_lden' || c.id === 'noise_lnight') && !c.missing) {
    const parts: string[] = [];
    if (c.sides) {
      parts.push(
        t('loud side {a} points, quiet side {b} points (weighted {pa} / {pb} %)', {
          a: c.sides.loud.score,
          b: c.sides.quiet.score,
          pa: Math.round(c.sides.loudShare * 100),
          pb: Math.round((1 - c.sides.loudShare) * 100)
        })
      );
      if (c.note?.quietDistance) parts.push(t('quiet side {d} m from the loudest point', { d: c.note.quietDistance }));
    } else parts.push(t('loudest point at the site edge; quiet side not measured'));
    if (c.note?.coverage === 'major-sources') parts.push(t('outside conurbations only main roads are mapped'));
    return parts.join(' · ');
  }
  if (c.id === 'supply_mix' && !c.missing) return t('Supermarkets, bakeries, drugstores within 800 m walk');
  if (c.id === 'transit_frequency' && !c.missing && c.note) {
    const p: string[] = [];
    const modes = transitModesText(c.note);
    p.push(modes || t('no departures 7–9 am'));
    const lines = TRANSIT_ORDER.filter((m) => c.note![`lines_${m}`]).map((m) => `${transitModeLabel(m)} ${c.note![`lines_${m}`]}`);
    if (lines.length) p.push(lines.join(' · '));
    p.push(
      c.note.method === 'air'
        ? t('{n} stops within 800 m walk (straight line with detour factor), weekdays 7–9 am', { n: Number(c.note.stops ?? 0) })
        : t('{n} stops within the 10-minute walking area, weekdays 7–9 am', { n: Number(c.note.stops ?? 0) })
    );
    return p.join(' · ');
  }
  if (c.id === 'school_route' && !c.missing && c.note) {
    const p: string[] = [];
    if (c.target?.name) p.push(c.target.name);
    const aids: string[] = [];
    if (Number(c.note.signals)) aids.push(t('{n} with traffic lights', { n: Number(c.note.signals) }));
    if (Number(c.note.marked)) aids.push(t('{n} zebra or marked', { n: Number(c.note.marked) }));
    if (Number(c.note.island)) aids.push(t('{n} with refuge island', { n: Number(c.note.island) }));
    if (aids.length) p.push(aids.join(', '));
    if (c.note.streets) p.push(t('main roads crossed: {list}', { list: String(c.note.streets) }));
    p.push(t('−{n} points per secured crossing', { n: Number(c.note.securedPenalty ?? 0) }));
    return p.join(' · ');
  }
  if ((c.id === 'sun_march' || c.id === 'sun_winter') && !c.missing && c.note) {
    return t('on average {h} of {free} possible · grid {s} m, {n} points, {b} neighbouring buildings{plan}', {
      h: hours(Number(c.note.meanHours ?? 0)),
      free: hours(Number(c.note.freeHours ?? 0)),
      s: formatNumber(Number(c.note.spacing ?? 0), 0),
      n: Number(c.note.points ?? 0),
      b: Number(c.note.buildings ?? 0),
      plan: c.note.basis === 'plan' ? ` (${t('heights estimated from storeys')})` : Number(c.note.fromPlan ?? 0) > 0 ? ` (${t('beyond the 3D surroundings heights estimated from storeys')})` : ''
    });
  }
  if (c.id === 'floor_area' && !c.missing && c.note) {
    const p = [`${t('GFA')} ${formatNumber(Number(c.note.gfa ?? 0), 0)} m²`];
    if (c.note.grz !== undefined) p.push(`${t('SCR')} ${formatNumber(Number(c.note.grz), 2)}`);
    if (c.note.units !== undefined) p.push(t('{n} apartments', { n: Number(c.note.units) }));
    return p.join(' · ');
  }
  if (c.id === 'plot_width' && !c.missing && c.note) return t('depth {d} m · area {a} m²', { d: formatNumber(Number(c.note.depth ?? 0), 0), a: formatNumber(Number(c.note.area ?? 0), 0) });
  if ((c.id === 'frontage' || c.id === 'access') && !c.missing && c.note?.street) return String(c.note.street);
  if (c.id === 'planning_basis' && !c.missing) return t('hint from the site analysis, not an official statement');
  // Stufe 4: Name des Treffers (Eigenname aus dem Landesdienst), Achtungsabstand laut Land, nächster aktiver Bergbaubetrieb
  if ((c.id === 'monument' || c.id === 'mining' || c.id === 'seveso') && !c.missing && c.note) {
    const p: string[] = [];
    if (c.note.name) p.push(String(c.note.name));
    if (c.id === 'seveso' && c.note.guidance !== undefined) p.push(t('separation distance stated by the state: {d}', { d: dist(Number(c.note.guidance)) }));
    if (c.id === 'mining' && c.note.operationM !== undefined && c.valueClass !== 'operation') p.push(t('active mining operation {d} away', { d: dist(Number(c.note.operationM)) }));
    return p.join(' · ');
  }
  return '';
}

/** Befund eines Ausschlussgrunds als kurzer Text hinter dem Kriterium (rote Leiste, Bericht) */
export function exclusionText(c: SuitabilityCriterion): string {
  return c.id === 'planning_basis' ? t('Outer area – clarify whether building is permitted') : criterionValue(c);
}

/** Kurve als Text, z. B. „≤ 400 m 100 · ≥ 1,2 km 0“; Klassen „Klasse: Note“ */
export function curveText(c: SuitabilityCriterion): string {
  const unit = (x: number) => {
    switch (c.unit) {
      case 'm':
        return x >= 1000 ? `${formatNumber(x / 1000, 1)} km` : `${formatNumber(x, 0)} m`;
      case 'db':
        return `${formatNumber(x, 0)} dB`;
      case 'share':
        return `${formatNumber(x * 100, 0)} %`;
      case 'depth':
        return `${formatNumber(x * 100, 0)} cm`;
      case 'ratio':
        return formatNumber(x, 1);
      case 'perhour':
        return `${formatNumber(x, 0)}/h`;
      case 'percent':
        return `${formatNumber(x, 0)} %`;
      case 'deg':
        return `${formatNumber(x, 0)}°`;
      default:
        return formatNumber(x, 0);
    }
  };
  if (c.curve?.length) return c.curve.map(([x, y]) => `${unit(x)} → ${y}`).join(' · ');
  const noneLabel = c.id === 'access' ? t('no street at the site boundary') : t('nothing found');
  if (c.classes) return Object.entries(c.classes).map(([k, v]) => `${k === 'none' ? noneLabel : (CLASS_LABEL[k]?.() ?? (k === 'precaution' ? t('radon precaution area') : k))} → ${v}`).join(' · ');
  return '';
}

/** Grund, warum keine Gesamtnote erscheint (alle Gründe einer Art zusammengefasst, Vorrang wie in `blocks`) */
export function blockText(blocks: SuitabilityBlock[]): string {
  const ex = blocks.filter((b): b is Extract<SuitabilityBlock, { reason: 'exclusion' }> => b.reason === 'exclusion');
  const cl = blocks.filter((b): b is Extract<SuitabilityBlock, { reason: 'checklist' }> => b.reason === 'checklist');
  const hard: string[] = [];
  // 02.12.2026: ungeprüfter Ausschlussgrund ist offen, nicht gesperrt; gesperrt nur bei Problem in der Prüfliste
  if (ex.length) hard.push(t('open: exclusion reason not checked ({list})', { list: ex.map((b) => criterionLabel(b.criterion)).join(', ') }));
  if (cl.length) hard.push(t('blocked: problem in the site checklist ({list})', { list: cl.map((b) => checklistLabel(b.item)).join(', ') }));
  if (hard.length) return hard.join(' · ');
  const miss = blocks.filter((b): b is Extract<SuitabilityBlock, { reason: 'missing' }> => b.reason === 'missing');
  if (miss.length === 1) return t('not assessable: {name} is missing', { name: missingInfoLabel(miss[0]!.criterion) });
  if (miss.length > 1) return t('not assessable: {list} are missing', { list: miss.map((b) => missingInfoLabel(b.criterion)).join(', ') });
  const prov = blocks.filter((b): b is Extract<SuitabilityBlock, { reason: 'provisional' }> => b.reason === 'provisional');
  if (prov.length) return t('not assessable: data basis below 70 % ({list})', { list: prov.map((b) => subAreaLabel(b.subArea)).join(', ') });
  return '';
}

/** Punkte mit einer Nachkommastelle, ganze ohne */
export function pointsText(v: number): string {
  return formatNumber(v, Number.isInteger(v) ? 0 : 1);
}

/* ---------------- Markt (Konzept §4.6, Entscheidung D: Kennzahlen ohne Note) ---------------- */

export function marketLabel(id: MarketFigureId): string {
  return {
    land_value: t('Standard land value'),
    rent: t('Net cold rent'),
    vacancy: t('Vacancy rate'),
    market_vacancy: t('Market-active vacancy'),
    owner_share: t('Owner-occupier rate'),
    flat_size: t('Living space per flat'),
    offer_rent: t('Asking rent (re-letting)'),
    completions: t('New flats per 1,000 inhabitants'),
    pop_change: t('Population change, 5 years'),
    pop_forecast: t('Population forecast'),
    income: t('Household income per inhabitant'),
  }[id];
}

/** Nachkommastellen je Kennzahl (INKAR-Angebotsmieten sind auf ganze Euro gerundet veröffentlicht) */
function marketDigits(f: Pick<MarketFigure, 'id' | 'unit'>): number {
  if (f.id === 'land_value' || f.id === 'offer_rent' || f.unit === 'eur_month' || f.unit === 'sqm') return 0;
  if (f.unit === 'per_1000') return 1;
  return 2;
}

/** Zahl mit Einheit; null = „–“ */
export function marketNumber(f: Pick<MarketFigure, 'id' | 'unit'>, v: number | null | undefined): string {
  if (v === null || v === undefined) return '–';
  return `${marketPlain(f, v)} ${marketUnit(f)}`;
}

/** Einheit für die Spaltenköpfe der Tabelle (Zahlen ohne Einheit, damit die Spalten in Reiter und Blatt passen) */
export function marketUnit(f: Pick<MarketFigure, 'unit'>): string {
  switch (f.unit) {
    case 'share':
    case 'change':
      return '%';
    case 'sqm':
      return 'm²';
    case 'per_1000':
      return '‰';
    case 'eur_month':
      return t('€/month');
    default:
      return '€/m²';
  }
}

/** Zahl ohne Einheit; Veränderungen mit Vorzeichen; null = „–“ */
export function marketPlain(f: Pick<MarketFigure, 'id' | 'unit'>, v: number | null | undefined): string {
  if (v === null || v === undefined) return '–';
  if (f.unit === 'share') return formatNumber(v * 100, 1);
  if (f.unit === 'change') return `${v > 0 ? '+' : v < 0 ? '−' : '±'}${formatNumber(Math.abs(v) * 100, 1)}`;
  return formatNumber(v, marketDigits(f));
}

/** Jahrgang bzw. Zeitraum einer Kreiskennzahl (INKAR) */
export function marketVintage(f: MarketFigure): string {
  const p = f.note?.period;
  if (typeof p === 'string' && p) return p;
  return f.note?.year !== undefined ? String(f.note.year) : '';
}

/**
 * Spalten Gemeinde/Kreis der Zensus-Tabelle: nur, wo mindestens eine Kennzahl einen Wert hat; kreisfreie Stadt → eine Spalte
 * „Stadt“ (der Server liefert dort nur den Kreiswert).
 */
export function marketAreaColumns(m: SuitabilityMarket): { level: 'municipality' | 'district'; label: string; title: string }[] {
  const grid = marketGrid(m.figures);
  const has = (level: 'municipality' | 'district') => grid.some((f) => f.compare.some((c) => c.level === level));
  const out: { level: 'municipality' | 'district'; label: string; title: string }[] = [];
  if (has('municipality')) out.push({ level: 'municipality', label: t('Municipal'), title: m.area?.municipality?.name ?? '' });
  if (has('district')) out.push({ level: 'district', label: m.area?.cityDistrict ? t('City') : t('County'), title: m.area?.district?.name ?? '' });
  return out;
}

/** Gemeinde und Kreis in Worten, dazu warum Gemeinde-/Kreiswerte fehlen („Zugang … nicht eingerichtet“) */
export function marketAreaText(m: SuitabilityMarket): string {
  const a = m.area;
  if (!a) return '';
  const parts: string[] = [];
  if (a.cityDistrict && a.district) parts.push(t('City: {name}', { name: a.district.name }));
  else {
    if (a.municipality) parts.push(t('Municipality: {name}', { name: a.municipality.name }));
    if (a.district) parts.push(t('County: {name}', { name: a.district.name }));
  }
  if (a.missing) parts.push(t('Municipality and county: {reason}', { reason: missingLabel(a.missing) }));
  else if (a.compareMissing) parts.push(t('Municipality/county values: {reason}', { reason: missingLabel(a.compareMissing) }));
  return parts.join(' · ');
}

/** Kurzname einer Kreiskennzahl für die Zeile auf dem Berichtsblatt */
function marketShortLabel(id: MarketFigureId): string {
  switch (id) {
    case 'offer_rent':
      return t('Asking rent');
    case 'completions':
      return t('New builds');
    case 'pop_change':
      return t('Population');
    case 'pop_forecast':
      return t('Forecast');
    default:
      return marketLabel(id);
  }
}

/**
 * Kreiswerte (INKAR) als eine Zeile für das Berichtsblatt: „Kreis Dresden, Stadt (INKAR): Angebotsmiete 9 €/m² (2024) · …“ –
 * spart gegenüber Tabellenzeilen Platz in der Seitenspalte. Fehlende Werte fallen weg; ohne Werte leer.
 */
export function marketDistrictLine(m: SuitabilityMarket, ids: readonly MarketFigureId[]): string {
  const items = marketDistrict(m.figures)
    .filter((f) => ids.includes(f.id) && !f.missing && f.value !== null)
    .map((f) => {
      const v = marketVintage(f);
      return `${marketShortLabel(f.id)} ${marketNumber(f, f.value)}${v ? ` (${v})` : ''}`;
    });
  if (!items.length) return '';
  const head = m.area?.district ? t('County {name} (INKAR)', { name: m.area.district.name }) : t('County (INKAR)');
  return `${head}: ${items.join(' · ')}`;
}

/** Zensus-Kennzahlen (Grundstück, Viertel, Umgebung, Gemeinde, Kreis) bzw. INKAR-Kreiswerte */
export function marketGrid(figures: MarketFigure[]): MarketFigure[] {
  return figures.filter((f) => f.scope !== 'district');
}
export function marketDistrict(figures: MarketFigure[]): MarketFigure[] {
  return figures.filter((f) => f.scope === 'district');
}

/** Wert am Grundstück bzw. Grund, warum er fehlt */
export function marketValue(f: MarketFigure): string {
  if (f.missing) return f.missing === 'service-off' ? t('data services switched off') : missingLabel(f.missing);
  return marketNumber(f, f.value);
}

/**
 * Neutrale Einordnung ohne Note: Viertel (1 km, sonst Grundstück) gegen die 10-km-Umgebung; ±5 % gelten als „etwa wie“.
 * Bodenrichtwert: mittlere Änderung je Jahr seit dem ersten Wert der Reihe.
 */
export function marketHint(f: MarketFigure): string {
  if (f.id === 'land_value') {
    const ch = f.note?.changePa;
    if (typeof ch !== 'number' || f.note?.since === undefined) return '';
    return t('{pct} per year since {year}', { pct: `${ch >= 0 ? '+' : '−'}${formatNumber(Math.abs(ch) * 100, 1)} %`, year: String(f.note.since) });
  }
  if (f.scope === 'district') {
    // Kreis gegen Bund: Veränderungen nach Prozentpunkten (±0,5), sonst ±5 %
    const de = f.compare.find((c) => c.level === 'germany')?.value;
    if (f.value === null || de === undefined) return '';
    if (f.unit === 'change') {
      const d = (f.value - de) * 100;
      return d > 0.5 ? t('above the German average') : d < -0.5 ? t('below the German average') : t('about the German average');
    }
    if (!(de > 0)) return '';
    const q = f.value / de;
    return q > 1.05 ? t('above the German average') : q < 0.95 ? t('below the German average') : t('about the German average');
  }
  const own = f.km ?? f.value;
  const ref = f.compare.find((c) => c.level === 'region')?.value;
  if (own === null || own === undefined || ref === undefined || !(ref > 0)) return '';
  const r = own / ref;
  return r > 1.05 ? t('above the 10 km area') : r < 0.95 ? t('below the 10 km area') : t('about the same as the 10 km area');
}

export function marketCompare(f: MarketFigure, level: MarketCompare['level']): number | undefined {
  return f.compare.find((c) => c.level === level)?.value;
}

/** Hinweise, die in der kurzen Quellenangabe bleiben müssen (Lizenz, Urheber, „nicht angebunden“) */
const SOURCE_KEEP = /CC BY|ODbL|Lizenz|licen|Daten:|©|nicht|not /i;

/**
 * Kurzname einer Quelle für das Berichtsblatt: ohne Erläuterung nach „ – “, ohne erläuternde Zusätze nach Komma (auf oberster
 * Klammerebene) und ohne lange Klammern; Lizenz- und Urheberhinweise (CC BY 4.0, „Daten: DELFI e.V.“) und „nicht angebunden“ bleiben.
 */
export function shortSourceName(name: string): string {
  const base = name.split(' – ')[0]!.trim();
  const segs: string[] = [];
  let depth = 0;
  let cur = '';
  for (let i = 0; i < base.length; i++) {
    const ch = base[i]!;
    if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    if (depth === 0 && ch === ',' && base[i + 1] === ' ') {
      segs.push(cur.trim());
      cur = '';
      i++;
      continue;
    }
    cur += ch;
  }
  segs.push(cur.trim());
  const first = segs[0]!.replace(/\s*\(([^()]*)\)/g, (m, inner: string) => (inner.length <= 24 || SOURCE_KEEP.test(inner) ? m : '')).trim();
  return [first, ...segs.slice(1).filter((x) => SOURCE_KEEP.test(x))].filter(Boolean).join(', ');
}
