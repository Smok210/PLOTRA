// Eignungsprofil (Dok. 60): Beschriftungen und Werte für den Reiter „Eignung“. Der Server liefert Kennungen und Zahlen, die Texte
// stehen hier (übersetzbar). Zahlen in DM Mono setzt die Oberfläche (hk-num), hier nur die Zeichenfolge.
import { t } from '../i18n/index.svelte';
import { formatNumber } from '../util/math';
import { categoryLabel, formatDistance } from './siteAnalysis.svelte';
import type { CriterionId, MissingReason, SubAreaId, SuitabilityBlock, SuitabilityCriterion, SuitabilityProfileId } from './suitabilityTypes';

export function profileLabel(p: SuitabilityProfileId): string {
  return { family: t('Residential – family'), compact: t('Residential – compact'), senior: t('Residential – seniors') }[p];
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
    case 'contamination':
      return t('Contaminated land');
  }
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
    'not-available': t('no source in PLOTRA yet')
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
  area: () => t('monument area or ensemble')
};

const dist = (m: number) => formatDistance(m, formatNumber);
/** Gehminuten bei 4,8 km/h */
const walkMin = (m: number) => Math.max(1, Math.round(m / 80));

/** Wert eines Kriteriums als kurzer Text (ohne Daten: der Grund) */
export function criterionValue(c: SuitabilityCriterion): string {
  if (c.missing) return missingLabel(c.missing);
  if (c.valueClass === 'none-in-area') return t('none within {d}', { d: dist(Number(c.note?.radius ?? 1600)) });
  switch (c.unit) {
    case 'm':
      if (c.id === 'seveso') return c.value === null ? t('none within 3 km') : dist(c.value);
      return c.value === null ? '–' : `${c.target?.minutes ?? walkMin(c.value)} min · ${dist(c.value)}`;
    case 'db':
      return c.value === null ? '–' : `${c.below ? '< ' : ''}${formatNumber(c.value, Number.isInteger(c.value) ? 0 : 1)} dB(A)`;
    case 'share':
      return c.value === null ? '–' : `${formatNumber(c.value * 100, 0)} %`;
    case 'count':
      return c.value === null ? '–' : t('{n} shops', { n: c.value });
    case 'depth':
      return c.valueClass === 'none' || c.value === null ? t('under 10 cm') : `${formatNumber(c.value * 100, 0)} cm`;
    case 'index': {
      const area = c.valueClass === 'precaution' ? t('radon precaution area') : '';
      return c.value === null ? area : area ? `${formatNumber(c.value, 1)} · ${area}` : formatNumber(c.value, 1);
    }
    case 'class':
      if (c.valueClass === 'none') return t('nothing found');
      return CLASS_LABEL[c.valueClass ?? '']?.() ?? (c.valueClass ?? '–');
  }
}

/** Zusatz unter dem Kriterium: Ziel bzw. Haltestelle, Lärmkarten-Abdeckung */
export function criterionDetail(c: SuitabilityCriterion): string {
  if (c.target?.name) return c.target.name;
  if (c.id === 'stop' && c.note?.name) return String(c.note.name);
  if ((c.id === 'noise_lden' || c.id === 'noise_lnight') && !c.missing) {
    return c.note?.coverage === 'major-sources' ? t('loudest point at the site edge; outside conurbations only main roads are mapped') : t('loudest point at the site edge');
  }
  if (c.id === 'supply_mix' && !c.missing) return t('Supermarkets, bakeries, drugstores within 800 m walk');
  return '';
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
      default:
        return formatNumber(x, 0);
    }
  };
  if (c.curve?.length) return c.curve.map(([x, y]) => `${unit(x)} → ${y}`).join(' · ');
  if (c.classes) return Object.entries(c.classes).map(([k, v]) => `${k === 'none' ? t('nothing found') : (CLASS_LABEL[k]?.() ?? (k === 'precaution' ? t('radon precaution area') : k))} → ${v}`).join(' · ');
  return '';
}

/** Grund, warum keine Gesamtnote erscheint (alle Gründe einer Art zusammengefasst, Vorrang wie in `blocks`) */
export function blockText(blocks: SuitabilityBlock[]): string {
  const ex = blocks.filter((b): b is Extract<SuitabilityBlock, { reason: 'exclusion' }> => b.reason === 'exclusion');
  if (ex.length) return t('blocked: exclusion reason not checked ({list})', { list: ex.map((b) => criterionLabel(b.criterion)).join(', ') });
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
