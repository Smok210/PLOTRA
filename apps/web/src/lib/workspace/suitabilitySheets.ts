// Eignungsprofil im Bericht, neu auf drei Blätter + Anhang (Konzept 61 §6, Rückmeldung 20.11.2026): eine Aussage je Blatt als
// Überschrift, höchstens etwa acht Zahlen, eine Grafik trägt das Blatt, Quellen als eine Fußzeile (vollständig im Anhang).
// Reine Funktionen (ohne Svelte, getestet): Kernaussagen und Überschriften aus den Beiträgen der Kriterien, wichtigste Kriterien je
// Teilbereich, Risiken mit Status, Planungsrecht in einem Satz, Mietvergleich und Lizenzhinweise der Fußzeile.
//
// Beitrag eines Kriteriums zur Gesamtnote = Gewicht des Teilbereichs × Gewicht im Teilbereich × Note (beide Gewichte auf 100
// normiert). Daraus:
// - stärkster Pluspunkt: größter Beitrag über der neutralen Mitte 50 (Gewichte × (Note − 50)), nur Noten ab 60;
// - größte Schwäche: größter verschenkter Beitrag (Gewichte × (100 − Note)), nur Noten unter 60; Kriterien, die Ausschlussgrund sein
//   können, zählen hier nicht (sie stehen bei der offenen Prüfung);
// - wichtigste offene Prüfung, Vorrang: ungeprüfter Ausschlussgrund (Befund) › Problem in der Prüfliste › fehlende Auskunft zu einem
//   möglichen Ausschlussgrund › offener Prüflistenpunkt, der sperrt › fehlende Daten (größtes Gewicht) › erster offener Prüflistenpunkt.
import { t } from '../i18n/index.svelte';
import { formatNumber } from '../util/math';
import { checklistLabel, criterionLabel, criterionValue, exclusionText, missingInfoLabel, missingLabel, shortSourceName, subAreaLabel } from './suitabilityText';
import type {
  CriterionId,
  CriterionSource,
  MarketFigure,
  MarketSource,
  SubAreaId,
  SuitabilityChecklistItem,
  SuitabilityCriterion,
  SuitabilityMarket,
  SuitabilityProfile,
  SuitabilitySubArea
} from './suitabilityTypes';

/* ---------------- Einordnung ---------------- */

export type Quality = 'good' | 'medium' | 'weak';
/** ab 70 gut, ab 50 mittel, darunter schwach (gleiche Schwellen in allen Überschriften) */
export function quality(score: number | null | undefined): Quality | null {
  if (score === null || score === undefined) return null;
  return score >= 70 ? 'good' : score >= 50 ? 'medium' : 'weak';
}

/** Kriterium mit seinem Teilbereich und den Beiträgen zur Gesamtnote (Punkte von 100) */
export interface Weighted {
  c: SuitabilityCriterion;
  sub: SuitabilitySubArea;
  /** Beitrag über der Mitte 50 */
  gain: number;
  /** verschenkter Beitrag bis 100 */
  loss: number;
}

/** alle Kriterien mit Note und Gewicht über 0 */
export function weightedCriteria(p: Pick<SuitabilityProfile, 'subAreas'>): Weighted[] {
  const out: Weighted[] = [];
  for (const sub of p.subAreas)
    for (const c of sub.criteria) {
      if (c.score === null || !(c.weight > 0) || !(sub.weight > 0)) continue;
      const w = (sub.weight / 100) * (c.weight / 100);
      out.push({ c, sub, gain: w * (c.score - 50), loss: w * (100 - c.score) });
    }
  return out;
}

export type OpenCheck =
  | { kind: 'exclusion'; c: SuitabilityCriterion }
  | { kind: 'checklist-problem'; item: SuitabilityChecklistItem }
  | { kind: 'missing-info'; c: SuitabilityCriterion }
  | { kind: 'checklist-open'; item: SuitabilityChecklistItem }
  | { kind: 'missing-data'; c: SuitabilityCriterion };

export interface KeyFacts {
  plus: Weighted | null;
  weakness: Weighted | null;
  check: OpenCheck | null;
}

const PLUS_MIN = 60;
const WEAK_MAX = 60;

/** Gewicht eines Kriteriums in der Gesamtnote (0–1) */
function overallWeight(p: Pick<SuitabilityProfile, 'subAreas'>, id: CriterionId): number {
  for (const sub of p.subAreas) {
    const c = sub.criteria.find((x) => x.id === id);
    if (c) return (sub.weight / 100) * (c.weight / 100);
  }
  return 0;
}

export function keyFacts(p: Pick<SuitabilityProfile, 'subAreas'>, checklist: readonly SuitabilityChecklistItem[] = []): KeyFacts {
  const all = weightedCriteria(p);
  const plus = all.filter((w) => w.c.score! >= PLUS_MIN && w.gain > 0).sort((a, b) => b.gain - a.gain)[0] ?? null;
  const weakness = all.filter((w) => w.c.score! < WEAK_MAX && !w.c.exclusion).sort((a, b) => b.loss - a.loss)[0] ?? null;
  return { plus, weakness, check: openCheck(p, checklist) };
}

export function openCheck(p: Pick<SuitabilityProfile, 'subAreas'>, checklist: readonly SuitabilityChecklistItem[] = []): OpenCheck | null {
  const crits = p.subAreas.flatMap((s) => s.criteria);
  const byWeight = (a: SuitabilityCriterion, b: SuitabilityCriterion) => overallWeight(p, b.id) - overallWeight(p, a.id);
  const found = crits.filter((c) => c.exclusion?.kind === 'found' && !c.exclusion.checked).sort(byWeight)[0];
  if (found) return { kind: 'exclusion', c: found };
  const problem = checklist.find((i) => i.status === 'problem');
  if (problem) return { kind: 'checklist-problem', item: problem };
  const missing = crits.filter((c) => c.exclusion?.kind === 'missing' && !c.exclusion.checked).sort(byWeight)[0];
  if (missing) return { kind: 'missing-info', c: missing };
  const blocking = checklist.find((i) => i.status === 'open' && i.blocksWhenOpen);
  if (blocking) return { kind: 'checklist-open', item: blocking };
  const noData = crits.filter((c) => c.missing && !c.exclusion && overallWeight(p, c.id) > 0).sort(byWeight)[0];
  if (noData) return { kind: 'missing-data', c: noData };
  const open = checklist.find((i) => i.status === 'open');
  return open ? { kind: 'checklist-open', item: open } : null;
}

/* ---------------- Texte der Kernaussagen ---------------- */

/** kurze Wendung für eine Schwäche in der Überschrift („laute Straße“); unbekannte: „Schwachpunkt: …“ */
export function weaknessPhrase(id: CriterionId): string {
  switch (id) {
    case 'noise_lden':
    case 'noise_lnight':
      return t('loud street');
    case 'green_share':
    case 'park':
      return t('little green nearby');
    case 'sun_march':
    case 'sun_winter':
      return t('little sunlight');
    case 'stop':
    case 'rail_tram':
    case 'transit_frequency':
      return t('weak public transport');
    case 'kita':
    case 'primary_school':
    case 'school_route':
    case 'playground':
      return t('long ways for children');
    case 'supermarket':
    case 'supply_mix':
    case 'gp':
    case 'pharmacy':
    case 'doctor':
      return t('long ways to shops and doctors');
    case 'gradient':
      return t('steep everyday routes');
    case 'plot_compactness':
    case 'plot_width':
    case 'plot_angle':
      return t('difficult plot shape');
    case 'floor_area':
      return t('low building potential');
    case 'frontage':
    case 'access':
    case 'road_access':
      return t('weak access');
    default:
      return t('weak point: {name}', { name: criterionLabel(id) });
  }
}

/** Wendung für die offene Prüfung in der Überschrift („Hochwasser klären“) */
export function checkPhrase(ch: OpenCheck): string {
  switch (ch.kind) {
    case 'exclusion':
      return t('clarify {name}', { name: criterionLabel(ch.c.id) });
    case 'checklist-problem':
      return t('resolve {name}', { name: checklistLabel(ch.item.id) });
    case 'missing-info':
      return t('obtain {name}', { name: missingInfoLabel(ch.c.id) });
    case 'checklist-open':
      return t('check {name}', { name: checklistLabel(ch.item.id) });
    case 'missing-data':
      return t('add data: {name}', { name: criterionLabel(ch.c.id) });
  }
}

export interface KeyStatement {
  kind: 'plus' | 'weakness' | 'check';
  /** Art („Stärkster Pluspunkt“) */
  label: string;
  /** Aussage (Kriterium bzw. Prüfpunkt) */
  text: string;
  /** Wert bzw. Befund */
  value: string;
  /** Teilbereich bzw. Zusatz */
  note: string;
  /** rote Kennzeichnung: nur Ausschlussgründe und Probleme der Prüfliste */
  problem?: boolean;
}

export function keyStatements(p: Pick<SuitabilityProfile, 'subAreas'>, checklist: readonly SuitabilityChecklistItem[] = []): KeyStatement[] {
  const k = keyFacts(p, checklist);
  const out: KeyStatement[] = [];
  if (k.plus)
    out.push({ kind: 'plus', label: t('Strongest plus'), text: criterionLabel(k.plus.c.id), value: criterionValue(k.plus.c), note: t('{area} · {score} points', { area: subAreaLabel(k.plus.sub.id), score: k.plus.c.score! }) });
  if (k.weakness)
    out.push({ kind: 'weakness', label: t('Biggest weakness'), text: criterionLabel(k.weakness.c.id), value: criterionValue(k.weakness.c), note: t('{area} · {score} points', { area: subAreaLabel(k.weakness.sub.id), score: k.weakness.c.score! }) });
  const ch = k.check;
  if (ch) {
    const label = t('Most important open check');
    switch (ch.kind) {
      case 'exclusion':
        out.push({ kind: 'check', label, text: criterionLabel(ch.c.id), value: exclusionText(ch.c), note: t('exclusion reason – not checked yet'), problem: true });
        break;
      case 'checklist-problem':
        out.push({ kind: 'check', label, text: checklistLabel(ch.item.id), value: ch.item.note ?? t('problem'), note: t('site checklist – problem'), problem: true });
        break;
      case 'missing-info':
        out.push({ kind: 'check', label, text: t('{name} is missing', { name: missingInfoLabel(ch.c.id) }), value: ch.c.missing ? missingLabel(ch.c.missing) : '', note: t('possible exclusion reason – blocks the overall score') });
        break;
      case 'checklist-open':
        out.push({ kind: 'check', label, text: checklistLabel(ch.item.id), value: t('open'), note: t('site checklist') });
        break;
      case 'missing-data':
        out.push({ kind: 'check', label, text: criterionLabel(ch.c.id), value: ch.c.missing ? missingLabel(ch.c.missing) : '', note: t('not included in the score') });
        break;
    }
  }
  return out;
}

/** erster Buchstabe groß (Wendungen beginnen klein, die Überschrift nicht) */
function capital(s: string): string {
  return s ? s.charAt(0).toLocaleUpperCase() + s.slice(1) : s;
}

function locationQualityText(q: Quality): string {
  return { good: t('Good location'), medium: t('Average location'), weak: t('Weak location') }[q];
}

const subArea = (p: Pick<SuitabilityProfile, 'subAreas'>, id: SubAreaId) => p.subAreas.find((s) => s.id === id);

/**
 * Überschrift Blatt 1 als Aussage: „Gute Lage, laute Straße – Hochwasser klären“ (Lage nach der Teilnote, größte Schwäche, wichtigste
 * offene Prüfung; fehlende Teile fallen weg)
 */
export function overviewHeadline(p: Pick<SuitabilityProfile, 'subAreas'>, checklist: readonly SuitabilityChecklistItem[] = []): string {
  const k = keyFacts(p, checklist);
  const q = quality(subArea(p, 'location')?.score);
  const lead = [q ? locationQualityText(q) : '', k.weakness ? weaknessPhrase(k.weakness.c.id) : ''].filter(Boolean).join(', ');
  const tail = k.check ? checkPhrase(k.check) : '';
  const s = lead && tail ? `${lead} – ${tail}` : lead || tail;
  return capital(s || t('Suitability at a glance'));
}

/** Überschrift Blatt 2: Alltagswege nach der Teilnote Lage, Umwelt nach der schwächsten Umweltgröße bzw. Teilnote */
export function locationHeadline(p: Pick<SuitabilityProfile, 'subAreas'>): string {
  const loc = quality(subArea(p, 'location')?.score);
  const env = subArea(p, 'environment');
  const a = loc ? { good: t('short everyday routes'), medium: t('everyday destinations within reach'), weak: t('long everyday routes') }[loc] : '';
  let b = '';
  if (env) {
    const worst = env.criteria.filter((c) => c.score !== null && c.weight > 0 && c.score < 50).sort((x, y) => y.weight * (100 - y.score!) - x.weight * (100 - x.score!))[0];
    const eq = quality(env.score);
    b = worst ? weaknessPhrase(worst.id) : eq === 'good' ? t('quiet and green') : eq ? t('average environment') : '';
  }
  return capital([a, b].filter(Boolean).join(', ') || t('Location and environment'));
}

/* ---------------- wichtigste Kriterien je Teilbereich (Blatt 2) ---------------- */

/**
 * Die n wichtigsten Kriterien eines Teilbereichs: mit Wert und Gewicht über 0, nach Gewicht im Profil; bei gleichem Gewicht das
 * entschiedenere zuerst (Note weiter von der Mitte 50), dann die Reihenfolge des Profils.
 */
export function topCriteria(sub: Pick<SuitabilitySubArea, 'criteria'>, n = 3): SuitabilityCriterion[] {
  return sub.criteria
    .map((c, i) => ({ c, i }))
    .filter(({ c }) => !c.missing && c.score !== null && c.weight > 0)
    .sort((a, b) => b.c.weight - a.c.weight || Math.abs(b.c.score! - 50) - Math.abs(a.c.score! - 50) || a.i - b.i)
    .slice(0, n)
    .map(({ c }) => c);
}

/* ---------------- Risiken, Recht, Markt (Blatt 3) ---------------- */

export type RiskStatus = 'found' | 'ok' | 'missing' | 'checked';

export interface RiskRow {
  c: SuitabilityCriterion;
  status: RiskStatus;
  /** Ausschlussgrund (rot, solange ungeprüft) */
  exclusion: boolean;
  /** Befund bzw. Grund (leer bei „unauffällig“) */
  text: string;
}

/** Note unter dieser Schwelle gilt bei Risiken ohne Ausschluss als Befund (z. B. Radonvorsorgegebiet) */
const RISK_FOUND_BELOW = 50;

export function riskRows(p: Pick<SuitabilityProfile, 'subAreas'>): RiskRow[] {
  const sub = subArea(p, 'risks');
  if (!sub) return [];
  const order: Record<RiskStatus, number> = { found: 0, missing: 1, checked: 2, ok: 3 };
  return sub.criteria
    .map((c, i): RiskRow & { i: number } => {
      const ex = c.exclusion;
      let status: RiskStatus;
      if (ex) status = ex.checked ? 'checked' : ex.kind === 'found' ? 'found' : 'missing';
      else if (c.missing) status = 'missing';
      else status = c.score !== null && c.score < RISK_FOUND_BELOW ? 'found' : 'ok';
      // Befund ohne Ausschluss (z. B. Radon): Wert mit Note, damit eine Kennzahl wie „68,7“ einzuordnen ist
      const text =
        status === 'ok' ? '' : ex?.kind === 'found' ? exclusionText(c) : c.missing ? missingLabel(c.missing) : t('{value} · {score} points', { value: criterionValue(c), score: c.score ?? '–' });
      return { c, status, exclusion: ex?.kind === 'found', text, i };
    })
    .sort((a, b) => order[a.status] - order[b.status] || a.i - b.i)
    .map(({ i: _i, ...r }) => r);
}

/** Status in Worten; ein Befund ohne Ausschlussgrund heißt „Hinweis“ (kein „festgestellt“ wie beim Ausschluss) */
export function riskStatusLabel(s: RiskStatus, exclusion = true): string {
  if (s === 'found' && !exclusion) return t('note');
  return { found: t('found'), ok: t('nothing found'), missing: t('data missing'), checked: t('checked') }[s];
}

/** Planungsrecht in einem Satz: Grundlage (Hinweis der Standortanalyse) und was die Variante erreicht */
/** @param current Kennzahlen der Variante jetzt (Bericht 17.12.2026: die Eignung nannte 128 Wohnungen aus einem älteren Stand, das Blatt 124) */
export function planningSentence(p: Pick<SuitabilityProfile, 'subAreas'>, current?: { far?: number; units?: number }): string {
  const sub = subArea(p, 'planning');
  const basis = sub?.criteria.find((c) => c.id === 'planning_basis');
  const far = sub?.criteria.find((c) => c.id === 'floor_area');
  const parts: string[] = [];
  if (basis) parts.push(basis.missing ? t('Planning law basis: {reason}', { reason: missingLabel(basis.missing) }) : criterionValue(basis));
  if (far && !far.missing && far.value !== null) {
    const units = current?.units !== undefined ? current.units : far.note?.units !== undefined ? Number(far.note.units) : null;
    const v = current?.far ?? far.value;
    parts.push(
      units
        ? t('the scenario reaches FAR {far} with {n} apartments', { far: formatNumber(v, 2), n: units })
        : t('the scenario reaches FAR {far}', { far: formatNumber(v, 2) })
    );
  }
  return parts.length ? `${capital(parts.join('; '))}.` : '';
}

export interface MarketBar {
  level: 'plot' | 'km' | 'area' | 'germany';
  label: string;
  value: number;
}

/** Bundeswert der Nettokaltmiete (Zensus 2022), falls die Antwort keinen mitliefert – wie bisher auf dem Blatt */
const RENT_GERMANY = 7.28;

/**
 * Vergleich einer Zensus-Kennzahl: Grundstück (100-m-Zelle) – Viertel (1 km) – Stadt/Kreis (sonst Gemeinde, sonst 10-km-Umgebung) –
 * Deutschland. Fehlende Stufen fallen weg (nie 0 statt „fehlt“); ohne Werte null.
 */
export function marketBars(m: SuitabilityMarket | undefined, id: 'rent' | 'vacancy', withPlot = true): { figure: MarketFigure; bars: MarketBar[] } | null {
  const f = m?.figures.find((x) => x.id === id && x.scope !== 'district');
  if (!f || f.missing) return null;
  const bars: MarketBar[] = [];
  if (withPlot && f.value !== null) bars.push({ level: 'plot', label: t('Plot (100 m cell)'), value: f.value });
  if (f.km !== null && f.km !== undefined) bars.push({ level: 'km', label: t('Neighbourhood (1 km)'), value: f.km });
  const cmp = (l: 'district' | 'municipality' | 'region' | 'germany') => f.compare.find((c) => c.level === l)?.value;
  const district = cmp('district');
  const municipality = cmp('municipality');
  const region = cmp('region');
  if (district !== undefined) bars.push({ level: 'area', label: m?.area?.cityDistrict ? t('City') : t('County'), value: district });
  else if (municipality !== undefined) bars.push({ level: 'area', label: t('Municipal'), value: municipality });
  else if (region !== undefined) bars.push({ level: 'area', label: t('Surroundings (10 km)'), value: region });
  const de = cmp('germany') ?? (id === 'rent' ? RENT_GERMANY : undefined);
  if (de !== undefined) bars.push({ level: 'germany', label: t('Germany'), value: de });
  return bars.length ? { figure: f, bars } : null;
}

/** Überschrift Blatt 3: wichtigster Befund der Risiken, dazu die Miete des Viertels gegen den Bund */
export function riskHeadline(p: Pick<SuitabilityProfile, 'subAreas'>, checklist: readonly SuitabilityChecklistItem[] = [], m?: SuitabilityMarket): string {
  const rows = riskRows(p);
  const found = rows.filter((r) => r.status === 'found' && r.exclusion);
  const problem = checklist.find((i) => i.status === 'problem');
  const missing = rows.filter((r) => r.status === 'missing' && r.c.exclusion);
  const checkedFound = rows.filter((r) => r.status === 'checked' && r.c.exclusion?.kind === 'found');
  let a: string;
  if (found.length > 1) a = t('{n} exclusion reasons at the site – clarify before purchase', { n: found.length });
  else if (found.length) a = t('clarify {name} at the site', { name: criterionLabel(found[0]!.c.id) });
  else if (problem) a = t('problem in the site checklist: {name}', { name: checklistLabel(problem.id) });
  else if (checkedFound.length) a = t('exclusion reason checked: {list}', { list: checkedFound.map((r) => criterionLabel(r.c.id)).join(', ') });
  else if (missing.length) a = t('no exclusion reason found, {list} still missing', { list: missing.map((r) => missingInfoLabel(r.c.id)).join(', ') });
  else a = t('no exclusion reason found');
  let b = '';
  const rent = marketBars(m, 'rent');
  if (rent) {
    const own = rent.bars.find((x) => x.level === 'km') ?? rent.bars.find((x) => x.level === 'plot');
    const de = rent.bars.find((x) => x.level === 'germany');
    if (own && de && de.value > 0) {
      const q = own.value / de.value;
      b = q > 1.05 ? t('rents above the German average') : q < 0.95 ? t('rents below the German average') : t('rents about the German average');
    }
  }
  return capital([a, b].filter(Boolean).join(', '));
}

/* ---------------- Quellen ---------------- */

/** Kurzform einer Lizenz (Datenlizenz Deutschland → dl-de/by-2.0) */
export function licenceShort(license: string): string {
  if (/Namensnennung 2\.0/.test(license)) return 'dl-de/by-2.0';
  if (/Zero 2\.0/.test(license)) return 'dl-de/zero-2.0';
  return license;
}

/**
 * Namensnennung einer Marktquelle für die Fußzeile: der Urhebervermerk bis zum ersten Zusatz („; Auszug …“, „, Datenquellen: …“,
 * Lizenz im Vermerk, Web-Adresse in Klammern), dazu die Lizenz kurz: „© BBSR Bonn 2025, INKAR 2025 (dl-de/by-2.0)“
 */
export function marketCredit(s: Pick<MarketSource, 'attribution' | 'license'>): string {
  const base = s.attribution
    .split(/;|, Datenquellen| dl-de/)[0]!
    .replace(/\s*\((?:www\.|https?:)[^)]*\)/g, '')
    .trim();
  const lic = licenceShort(s.license);
  return lic ? `${base} (${lic})` : base;
}

/**
 * Pflichtangaben der Lizenzen für die Fußzeile eines Blatts: OpenStreetMap (ODbL), CC-BY-Quellen mit Urheber („Daten: DELFI e.V.,
 * CC BY 4.0“) und die Marktquellen mit Datenlizenz Deutschland. Jede Angabe einmal, Reihenfolge wie gefunden.
 */
export function licenceCredits(sources: readonly (CriterionSource | null | undefined)[], market: readonly Pick<MarketSource, 'attribution' | 'license'>[] = [], opts: { osm?: boolean } = {}): string[] {
  const out: string[] = [];
  const add = (s: string) => {
    if (s && !out.includes(s)) out.push(s);
  };
  if (opts.osm || sources.some((s) => s && /OpenStreetMap/i.test(s.name))) add(`${t('© OpenStreetMap contributors')} (ODbL)`);
  for (const s of sources) {
    if (!s) continue;
    const cc = /CC BY(?:-SA)? \d\.\d/.exec(s.name)?.[0];
    if (!cc) continue;
    const by = /Daten: ([^),]+)/.exec(s.name)?.[1]?.trim();
    add(by ? `${t('Data: {by}', { by })}, ${cc}` : shortSourceName(s.name));
  }
  for (const m of market) add(marketCredit(m));
  return out;
}

export interface AnnexSource {
  name: string;
  detail: string;
}

/** vollständige Quellenliste für den Anhang: Kriterien (voller Name, Stand), Marktquellen mit Vermerk und Lizenz, dazu weitere Zeilen */
export function annexSources(sources: readonly (CriterionSource | null | undefined)[], market: readonly MarketSource[] = [], extra: readonly string[] = []): AnnexSource[] {
  const out: AnnexSource[] = [];
  const seen = new Set<string>();
  for (const s of sources) {
    if (!s || seen.has(s.name)) continue;
    seen.add(s.name);
    out.push({ name: s.name, detail: s.stand ? t('As of {date}', { date: s.stand }) : '' });
  }
  for (const m of market) {
    if (seen.has(m.name)) continue;
    seen.add(m.name);
    out.push({ name: m.name, detail: [m.attribution, m.license, m.stand ? t('As of {date}', { date: m.stand }) : '', m.url ?? ''].filter(Boolean).join(' · ') });
  }
  for (const e of extra) {
    if (seen.has(e)) continue;
    seen.add(e);
    out.push({ name: e, detail: '' });
  }
  return out;
}

/** Prüflistenpunkte gezählt */
export function checklistCounts(list: readonly SuitabilityChecklistItem[]): { checked: number; open: number; problem: number } {
  return {
    checked: list.filter((i) => i.status === 'checked').length,
    open: list.filter((i) => i.status === 'open').length,
    problem: list.filter((i) => i.status === 'problem').length
  };
}

