// UI language (English is the source language).
// Keys are the English source texts: `t('Roof pitch [°]')` → current dictionary entry, English as fallback.
// Interpolation with `{name}`: `t('Language updated to {lang}', { lang })`.
// Reactive: `t()` reads rune state, so templates re-render when the language changes. Do not call `t()` at module top
// level (the value would be frozen); call it in templates, `$derived` or functions.
//
// Language choice (no IP geolocation): saved choice (localStorage, then the account setting `uiLanguage`) →
// browser languages (`navigator.languages`, i.e. Accept-Language) → English.

export const LOCALES = [
  { code: 'en', name: 'English' },
  { code: 'de', name: 'Deutsch' },
  { code: 'fr', name: 'Français' },
  { code: 'it', name: 'Italiano' },
  { code: 'es', name: 'Español' },
  { code: 'nl', name: 'Nederlands' },
  { code: 'pl', name: 'Polski' },
  { code: 'sv', name: 'Svenska' }
] as const;

export type Locale = (typeof LOCALES)[number]['code'];
export const isLocale = (v: unknown): v is Locale => typeof v === 'string' && LOCALES.some((l) => l.code === v);

const STORAGE_KEY = 'plotra.uiLanguage';

type Dict = Record<string, string>;
const loaders: Record<Exclude<Locale, 'en'>, () => Promise<{ default: Dict }>> = {
  de: () => import('./locales/de'),
  fr: () => import('./locales/fr'),
  it: () => import('./locales/it'),
  es: () => import('./locales/es'),
  nl: () => import('./locales/nl'),
  pl: () => import('./locales/pl'),
  sv: () => import('./locales/sv')
};

let current = $state<Locale>('en');
let dict = $state.raw<Dict>({});

/** Best supported locale from the browser languages (`de-AT` → `de`). */
export function browserLocale(langs: readonly string[] = typeof navigator !== 'undefined' ? navigator.languages ?? [navigator.language] : []): Locale | null {
  for (const l of langs) {
    const base = l?.toLowerCase().split('-')[0];
    if (isLocale(base)) return base;
  }
  return null;
}

function storedLocale(): Locale | null {
  try {
    const v = localStorage.getItem(STORAGE_KEY);
    return isLocale(v) ? v : null;
  } catch {
    return null;
  }
}

export function detectLocale(): Locale {
  return storedLocale() ?? browserLocale() ?? 'en';
}

/** True when the user has chosen a language explicitly (then the browser language no longer applies). */
export const hasStoredLocale = () => storedLocale() !== null;

async function load(l: Locale): Promise<Dict> {
  if (l === 'en') return {};
  try {
    return (await loaders[l]()).default;
  } catch {
    return {};
  }
}

/** Switch the UI language. `persist`: remember the choice on this device. */
export async function setLocale(l: Locale, persist = true): Promise<void> {
  const d = await load(l);
  dict = d;
  current = l;
  if (typeof document !== 'undefined') document.documentElement.lang = l;
  if (persist) {
    try {
      localStorage.setItem(STORAGE_KEY, l);
    } catch {
      /* ignore */
    }
  }
}

/** Initial language before the app mounts. */
export const initLocale = () => setLocale(detectLocale(), false);

export const locale = {
  get current(): Locale {
    return current;
  }
};

/** BCP 47 tag for Intl (dates, numbers). */
export const intlLocale = (): string => ({ en: 'en-GB', de: 'de-DE', fr: 'fr-FR', it: 'it-IT', es: 'es-ES', nl: 'nl-NL', pl: 'pl-PL', sv: 'sv-SE' })[current];

/** Decimal separator of the UI language. */
export const decimalSeparator = (): string => (current === 'en' ? '.' : ',');

/**
 * Thousands separator of the UI language, as on plotra.ai („10.965 m²“).
 * A real character, not a space: in Geist Mono Variable a space is as wide as a digit
 * and splits one number visually into two. fr/sv/pl keep their space.
 */
export const groupSeparator = (): string =>
  current === 'en' ? ',' : current === 'fr' || current === 'sv' || current === 'pl' ? '\u00A0' : '.';

/**
 * English plural forms. The keys (English source texts with "(s)") stay unchanged because code and SERVER_PATTERNS
 * refer to them; in English the key is shown in this form instead.
 */
const EN_MEHRZAHL: Record<string, string> = {
  '{n} building(s) as volumes, true to scale': '{n} {n:building|buildings} as volumes, true to scale',
  '{n} stop(s), catchment 300 m': '{n} {n:stop|stops}, catchment 300 m',
  '{n} destination(s) in the 10-minute area': '{n} {n:destination|destinations} in the 10-minute area',
  'open · {n} check(s)': 'open · {n} {n:check|checks}',
  // kein Plural, aber englische Anzeige ohne Hilfszusatz im Schlüssel (02.12.2026)
  'Units (abbr.)': 'Units',
  'Abstandsflächen: {n} wall(s) still violate the setback rules.': 'Abstandsflächen: {n} {n:wall still violates|walls still violate} the setback rules.',
  'Delete {n} scenario(s)? This action cannot be undone.': 'Delete {n} {n:scenario|scenarios}? This action cannot be undone.',
  'Includes {n} planned building(s).': 'Includes {n} planned {n:building|buildings}.',
  'Note: {n} area(s) reach past the street middle': 'Note: {n} {n:area reaches|areas reach} past the street middle',
  'Parking: demand {n} spot(s) by {rule} ({src}; base {base}, reduction {p} %).': 'Parking: demand {n} {n:spot|spots} by {rule} ({src}; base {base}, reduction {p} %).',
  'Office: {n} tenant unit(s) without direct access to a stair need a protected corridor.': 'Office: {n} tenant {n:unit|units} without direct access to a stair {n:needs|need} a protected corridor.',
  'Parking: {n} spot(s) for non-residential uses (guide values of the use profiles).': 'Parking: {n} {n:spot|spots} for non-residential uses (guide values of the use profiles).',
  'Parking: the underground garage is limited to {n} level(s).': 'Parking: the underground garage is limited to {n} {n:level|levels}.',
  'Parking: the underground garage may reach under the root zone of {n} protected tree(s); please check.': 'Parking: the underground garage may reach under the root zone of {n} protected {n:tree|trees}; please check.',
  'Parking: {n} spot(s) of the 1st basement give way to the cellar zone.': 'Parking: {n} {n:spot of the 1st basement gives|spots of the 1st basement give} way to the cellar zone.',
  'Setback areas: {n} wall(s) violate': 'Setback areas: {n} {n:wall violates|walls violate}',
  'The setback check shows {n} wall(s) that violate the setback areas ({area} m² off the plot or overlapping). Change the design so that all setback areas are kept, keep as much floor area as possible, and show me the change.': 'The setback check shows {n} {n:wall that violates|walls that violate} the setback areas ({area} m² off the plot or overlapping). Change the design so that all setback areas are kept, keep as much floor area as possible, and show me the change.',
  'The setback check shows {n} wall(s) that violate the setback areas ({area} m² off the plot or overlapping). Fix them with as few changes as possible and keep as much floor area as possible. If that would cost a lot of floor area, ask me first and show me the options.': 'The setback check shows {n} {n:wall that violates|walls that violate} the setback areas ({area} m² off the plot or overlapping). {n:Fix it|Fix them} with as few changes as possible and keep as much floor area as possible. If that would cost a lot of floor area, ask me first and show me the options.',
  'Windows, doors and balconies of the selected floor plans on {n} building(s).': 'Windows, doors and balconies of the selected floor plans on {n} {n:building|buildings}.',
  '{n} building(s) use the material of their facade design.': '{n} {n:building uses|buildings use} the material of {n:its|their} facade design.',
  '{n} dead end(s)': '{n} {n:dead end|dead ends}',
  'Programme rooms': 'Rooms',
  '{n} drive aisle(s) are reached from one end only (dead end): provide a turning area at the end.': '{n} {n:drive aisle is|drive aisles are} reached from one end only (dead end): provide a turning area at the end.',
  '{n} projection(s) left out ({law}).': '{n} {n:projection|projections} left out ({law}).',
  '{n} wall(s) violate · {area} m² off the plot or overlapping': '{n} {n:wall violates|walls violate} · {area} m² off the plot or overlapping'
};

const pluralRules = new Map<string, Intl.PluralRules>();
function pluralCategory(n: number): Intl.LDMLPluralRule {
  const tag = intlLocale();
  let r = pluralRules.get(tag);
  if (!r) pluralRules.set(tag, (r = new Intl.PluralRules(tag)));
  return r.select(n);
}

/**
 * Plural syntax: `{n:wall|walls}` (one | other) or, e.g. Polish, `{n:ściana|ściany|ścian}` (one | few | many/other).
 * The form is chosen with Intl.PluralRules of the UI language from the parameter `n` (number or number string).
 * Without a matching numeric parameter the placeholder stays as it is.
 */
function plural(s: string, params: Record<string, string | number>): string {
  return s.replace(/\{(\w+):([^{}]*)\}/g, (m, k: string, body: string) => {
    if (!(k in params)) return m;
    const v = params[k];
    const n = typeof v === 'number' ? v : v.trim() ? Number(v.replace(',', '.')) : NaN;
    if (!Number.isFinite(n)) return m;
    const forms = body.split('|');
    const cat = pluralCategory(Math.abs(n));
    if (forms.length >= 3) return cat === 'one' ? forms[0] : cat === 'few' ? forms[1] : forms[2];
    return cat === 'one' || forms.length === 1 ? forms[0] : forms[1];
  });
}

/** Translate an English source text. */
export function t(src: string, params?: Record<string, string | number>): string {
  const s = dict[src] ?? (current === 'en' ? EN_MEHRZAHL[src] : undefined) ?? src;
  if (!params) return s;
  return plural(s, params).replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m));
}

/**
 * Messages coming from the API / engine (English, partly with numbers): exact match first, then the patterns below
 * (the numbers are re-inserted).
 */
const SERVER_PATTERNS: [RegExp, string, string[]][] = [
  // Angebot ohne Typologiewahl (Dok. 125 Stufe 3)
  [/^Use mix: one use reaches (\d+) % instead of (\d+) % – too few building sections to split\.$/, 'Use mix: one use reaches {a} % instead of {b} % – too few building sections to split.', ['a', 'b']],
  [/^Use programme: one use reaches (\d+) % instead of (\d+) % – the programme does not fit into separate buildings\. Choose podium or mixed\.$/, 'Use programme: one use reaches {a} % instead of {b} % – the programme does not fit into separate buildings. Choose podium or mixed.', ['a', 'b']],
  [/^Composition (\d+) of (\d+): urban ensemble\.$/, 'Composition {k} of {n}: urban ensemble.', ['k', 'n']],
  [/^Composition (\d+) of (\d+): single typology\.$/, 'Composition {k} of {n}: single typology.', ['k', 'n']],
  [/^Composition (\d+) of (\d+): single typology \(no ensemble fits here\)\.$/, 'Composition {k} of {n}: single typology (no ensemble fits here).', ['k', 'n']],
  // Hallen-Generator (Dok. 121 N7): Zahlen ohne Tausenderzeichen, werden im Format der Sprache eingesetzt (HALL_NUMBERS)
  [/^Data center: (\d+(?:\.\d+)?) MW IT, (\d+(?:\.\d+)?) racks, (\d+(?:\.\d+)?) storeys, (\d+(?:\.\d+)?) emergency generators\.$/, 'Data center: {mw} MW IT, {r} racks, {f} storeys, {g} emergency generators.', ['mw', 'r', 'f', 'g']],
  [/^Retail store: (\d+(?:\.\d+)?) m² sales area, (\d+(?:\.\d+)?) parking spaces in front\.$/, 'Retail store: {a} m² sales area, {n} parking spaces in front.', ['a', 'n']],
  [/^Logistics: (\d+(?:\.\d+)?) m² hall area, (\d+(?:\.\d+)?) dock doors, truck yard (\d+(?:\.\d+)?) m deep\.$/, 'Logistics: {a} m² hall area, {n} dock doors, truck yard {d} m deep.', ['a', 'n', 'd']],
  [/^Production: (\d+(?:\.\d+)?) m² hall area, yard (\d+(?:\.\d+)?) m deep\.$/, 'Production: {a} m² hall area, yard {d} m deep.', ['a', 'd']],
  [/^Target not reached: (\d+(?:\.\d+)?) of (\d+(?:\.\d+)?) MW IT fit on the plot\.$/, 'Target not reached: {a} of {b} MW IT fit on the plot.', ['a', 'b']],
  [/^Target not reached: (\d+(?:\.\d+)?) of (\d+(?:\.\d+)?) m² fit on the plot\.$/, 'Target not reached: {a} of {b} m² fit on the plot.', ['a', 'b']],
  [/^Parking: (\d+(?:\.\d+)?) of (\d+(?:\.\d+)?) parking spaces fit on the plot\.$/, 'Parking: {a} of {b} parking spaces fit on the plot.', ['a', 'b']],
  [/^Parking: the underground garage may reach under the root zone of (\d+) protected tree\(s\); please check\.$/, 'Parking: the underground garage may reach under the root zone of {n} protected tree(s); please check.', ['n']],
  [/^Solitaire: high point with (\d+) storeys on one wing\.$/, 'Solitaire: high point with {n} storeys on one wing.', ['n']],
  [/^Solitaire: storeys rise from (\d+) to (\d+) across the wings\.$/, 'Solitaire: storeys rise from {a} to {b} across the wings.', ['a', 'b']],
  [/^Solitaire as a cross of two wings at (\d+)°, (\d+) storeys\.$/, 'Solitaire as a cross of two wings at {n}°, {f} storeys.', ['n', 'f']],
  [/^Solitaire as a T of two wings at (\d+)°, (\d+) storeys\.$/, 'Solitaire as a T of two wings at {n}°, {f} storeys.', ['n', 'f']],
  [/^Solitaire as an L of two wings at (\d+)°, (\d+) storeys\.$/, 'Solitaire as an L of two wings at {n}°, {f} storeys.', ['n', 'f']],
  [/^Solitaire as a kinked block of two wings at (\d+)°, (\d+) storeys\.$/, 'Solitaire as a kinked block of two wings at {n}°, {f} storeys.', ['n', 'f']],
  [/^Solitaire as a polygon with (\d+) corners, (\d+) storeys, units around a central core\.$/, 'Solitaire as a polygon with {n} corners, {f} storeys, units around a central core.', ['n', 'f']],
  [/^Solitaire as a round building, (\d+) storeys, units around a central core\.$/, 'Solitaire as a round building, {f} storeys, units around a central core.', ['f']],
  // Kopf an der spitzen Ecke (Dok. 121 K2)
  [/^Head building: a polygonal point house with (\d+) storeys marks the (\d+)° tip of the plot\.$/, 'Head building: a polygonal point house with {f} storeys marks the {a}° tip of the plot.', ['f', 'a']],
  [/^With the head building the zone reaches a FAR of ([\d.]+) \(target ([\d.]+)\)\.$/, 'With the head building the zone reaches a FAR of {g} (target {t}).', ['g', 't']],
  [/^Solitaire as an obtuse corner of two wings at (\d+)°, (\d+) storeys, core in the wedge\.$/, 'Solitaire as an obtuse corner of two wings at {n}°, {f} storeys, core in the wedge.', ['n', 'f']],
  [/^Solitaire as a cube with a light court, (\d+) storeys\.$/, 'Solitaire as a cube with a light court, {f} storeys.', ['f']],
  [/^Solitaire as a high-rise with a central core, (\d+) storeys\.$/, 'Solitaire as a high-rise with a central core, {f} storeys.', ['f']],
  [/^High-rise of (\d+) m: above 60 m every floor needs two safety stairwells \(MHHR 4\.2\.1\)\.$/, 'High-rise of {m} m: above 60 m every floor needs two safety stairwells (MHHR 4.2.1).', ['m']],
  // frei stehender Winkelbau der Bauform L-Winkel (Nutzer 30.11.2026, früher beim Solitär)
  [/^Corner building: high point with (\d+) storeys on one wing\.$/, 'Corner building: high point with {n} storeys on one wing.', ['n']],
  [/^Corner building: storeys rise from (\d+) to (\d+) across the wings\.$/, 'Corner building: storeys rise from {a} to {b} across the wings.', ['a', 'b']],
  [/^Free-standing corner building as a cross of two wings at (\d+)°, (\d+) storeys\.$/, 'Free-standing corner building as a cross of two wings at {n}°, {f} storeys.', ['n', 'f']],
  [/^Free-standing corner building as a T of two wings at (\d+)°, (\d+) storeys\.$/, 'Free-standing corner building as a T of two wings at {n}°, {f} storeys.', ['n', 'f']],
  [/^Free-standing corner building as an L of two wings at (\d+)°, (\d+) storeys\.$/, 'Free-standing corner building as an L of two wings at {n}°, {f} storeys.', ['n', 'f']],
  [/^Free-standing corner building as a kinked block of two wings at (\d+)°, (\d+) storeys\.$/, 'Free-standing corner building as a kinked block of two wings at {n}°, {f} storeys.', ['n', 'f']],
  [/^Free-standing corner building as an obtuse corner of two wings at (\d+)°, (\d+) storeys, core in the wedge\.$/, 'Free-standing corner building as an obtuse corner of two wings at {n}°, {f} storeys, core in the wedge.', ['n', 'f']],
  [/^The corner building reaches a FAR of ([\d.]+); the target is not reached\.$/, 'The corner building reaches a FAR of {x}; the target is not reached.', ['x']],
  [/^Existing trees protected: (\d+) \(crown \+ 1\.5 m, DIN 18920\)\.$/, 'Existing trees protected: {n} (crown + 1.5 m, DIN 18920).', ['n']],
  [/^The solitaire reaches a FAR of ([\d.]+); the target is not reached\.$/, 'The solitaire reaches a FAR of {x}; the target is not reached.', ['x']],
  [/^Divided into (\d+) parts of one building complex \((\d+) with a unit division\)\.$/, 'Divided into {n} parts of one building complex ({k} with a unit division).', ['n', 'k']],
  [/^Subdivided into (\d+) zones$/, 'Subdivided into {n} zones', ['n']],
  [/^Abstandsflächen: (\d+) wall\(s\) still violate the setback rules\.$/, 'Abstandsflächen: {n} wall(s) still violate the setback rules.', ['n']],
  [
    /^Abstandsflächen \(([\d.]+) H, min\. ([\d.]+) m\) limit position and height of the buildings; the target FAR is not reached\.$/,
    'Abstandsflächen ({factor} H, min. {min} m) limit position and height of the buildings; the target FAR is not reached.',
    ['factor', 'min']
  ],
  [
    /^The target FAR cannot be reached with the selected typologies and storeys on this zone: about ([\d.]+) without Abstandsflächen, ([\d.]+) with them\.$/,
    'The target FAR cannot be reached with the selected typologies and storeys on this zone: about {max} without Abstandsflächen, {far} with them.',
    ['max', 'far']
  ],
  [/^Office: escape route of (\d+) m to the next stair \(at most 35 m\)\.$/, 'Office: escape route of {m} m to the next stair (at most 35 m).', ['m']],
  [/^Office: (\d+) tenant unit\(s\) without direct access to a stair need a protected corridor\.$/, 'Office: {n} tenant unit(s) without direct access to a stair need a protected corridor.', ['n']],
  [/^Lodging: only (\d+) % barrier-free rooms on a floor \(at least 10 %\)\.$/, 'Lodging: only {p} % barrier-free rooms on a floor (at least 10 %).', ['p']],
  [/^Lodging: dead-end corridor of (\d+) m to a room door \(at most 15 m, MBeVO § 6\)\.$/, 'Lodging: dead-end corridor of {m} m to a room door (at most 15 m, MBeVO § 6).', ['m']],
  [/^Lodging: escape route of (\d+) m to the next stair \(at most 35 m\)\.$/, 'Lodging: escape route of {m} m to the next stair (at most 35 m).', ['m']],
  [/^Lodging: (\d+) guest beds with only one stair direction – above 60 beds a second structural escape route is needed\.$/, 'Lodging: {n} guest beds with only one stair direction – above 60 beds a second structural escape route is needed.', ['n']],
  [/^Parking: (\d+) spot\(s\) for non-residential uses \(guide values of the use profiles\)\.$/, 'Parking: {n} spot(s) for non-residential uses (guide values of the use profiles).', ['n']],
  [/^Parking: demand (\d+) spot\(s\) by (.+?) \((.+); base ([\d.]+), reduction (\d+) %\)\.$/, 'Parking: demand {n} spot(s) by {rule} ({src}; base {base}, reduction {p} %).', ['n', 'rule', 'src', 'base', 'p']],
  [/^Garage: spot length ([\d.]+) m is below the minimum ([\d.]+) m \((.+)\)\.$/, 'Garage: spot length {v} m is below the minimum {min} m ({law}).', ['v', 'min', 'law']],
  [/^Garage: spot width ([\d.]+) m is below the minimum ([\d.]+) m \((.+)\)\.$/, 'Garage: spot width {v} m is below the minimum {min} m ({law}).', ['v', 'min', 'law']],
  [/^Garage: aisle width ([\d.]+) m is below the minimum ([\d.]+) m \((.+)\)\.$/, 'Garage: aisle width {v} m is below the minimum {min} m ({law}).', ['v', 'min', 'law']],
  [/^Garage: ramp slope ([\d.]+) % exceeds the maximum ([\d.]+) % \((.+)\)\.$/, 'Garage: ramp slope {v} % exceeds the maximum {max} % ({law}).', ['v', 'max', 'law']],
  [/^Garage: a level has (\d+) m², more than one fire or smoke section of (\d+) m² \((.+)\)\.$/, 'Garage: a level has {a} m², more than one fire or smoke section of {max} m² ({law}).', ['a', 'max', 'law']],
  [/^Parking: (\d+) of (\d+) required spots provided\.$/, 'Parking: {got} of {need} required spots provided.', ['got', 'need']],
  [/^Parking: the underground garage is limited to (\d+) level\(s\)\.$/, 'Parking: the underground garage is limited to {n} level(s).', ['n']],
  [/^Parking: (\d+) spot\(s\) of the 1st basement give way to the cellar zone\.$/, 'Parking: {n} spot(s) of the 1st basement give way to the cellar zone.', ['n']],
  [/^High point with (\d+) storeys; the other sections were lowered to keep the floor area\.$/, 'High point with {n} storeys; the other sections were lowered to keep the floor area.', ['n']],
  [
    /^High-rise: sections with (\d+) storeys have their top floor level above 22 m – high-rise rules apply \(e\.g\. a second structural escape route\)\.$/,
    'High-rise: sections with {n} storeys have their top floor level above 22 m – high-rise rules apply (e.g. a second structural escape route).',
    ['n']
  ]
];

/** Meldungen mit Zahlen im Engine-Format (1336, 20.0): im Format der Sprache einsetzen */
const HALL_NUMBERS = new Set(SERVER_PATTERNS.slice(0, 7).map((p) => p[1]));
const localNumber = (v: string): string => {
  if (!/^\d+(\.\d+)?$/.test(v)) return v;
  const [int, frac] = v.split('.');
  return int!.replace(/\B(?=(\d{3})+(?!\d))/g, groupSeparator()) + (frac ? decimalSeparator() + frac : '');
};

export function tServer(msg: string | undefined | null): string {
  if (!msg) return '';
  if (dict[msg]) return dict[msg];
  for (const [re, key, names] of SERVER_PATTERNS) {
    const m = re.exec(msg);
    if (m) return t(key, Object.fromEntries(names.map((n, i) => [n, HALL_NUMBERS.has(key) ? localNumber(m[i + 1]!) : m[i + 1]])));
  }
  return msg;
}
