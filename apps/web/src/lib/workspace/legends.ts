// Legenden (Nutzer 17.11.2026: „Generell überall Legenden für die Kartenebenen anzeigen“): ein Modell für alle Legenden der App –
// Kartenebenen (vom Server aus dem Dienst geholt oder im Katalog hinterlegt) und eigene Farbdarstellungen (Fassadenfarben Lärm/
// Sonne, Abstandsflächen, Gebäudefarben). Angezeigt von components/ui/Legend.svelte: im Panel an der Stelle, wo die Darstellung
// eingeschaltet wird, und in der Ansicht (workspace/SceneLegend.svelte).
// Die Farben der eigenen Darstellungen kommen aus denselben Konstanten wie die Zeichnung (NOISE_COLORS, SUN_COLORS, SETBACK_STYLE,
// unitTypeColor, Farben der Gebäudefunktionen) – nichts ist hier abgetippt.
import { t, tServer } from '../i18n/index.svelte';
import { formatNumber } from '../util/math';
import { SETBACK_STYLE, unitTypeColor } from '../scene/SceneView';
import { UNIT_SUN_COLORS, unitSunShare, type UnitSunResult } from './unitSun';
import { BLUE_GREEN_COLORS, HAND_COLORS, HEAT_COLORS, TWI_COLORS } from '../analysis/colors';
import { HEAT_CLASSES, type HeatClass } from '../analysis/heat';
import { HAND_CLASSES, HAND_LIMITS, TWI_CLASSES, TWI_LIMITS, type HandClass, type TwiClass } from '../analysis/hydrology';
import { HEIGHT_CLASSES } from './heightClasses';
import { NOISE_CLASSES, NOISE_CLASS_RANGE, NOISE_COLORS, SUN_BANDS, SUN_BAND_LIMITS, SUN_COLORS, noiseClassLabel, type BandMode } from './environment';

export type LegendShape = 'fill' | 'line' | 'dash' | 'hatch' | 'point';
const SHAPES: readonly LegendShape[] = ['fill', 'line', 'dash', 'hatch', 'point'];

/** Eine Zeile: Farbe (Fläche oder Linie, mit Deckkraft und Randfarbe wie gezeichnet) oder Symbolbild eines Dienstes, Text, Zusatz */
export interface LegendEntry {
  label: string;
  color?: string;
  /** fill Fläche · line Linie · dash gestrichelte Linie · hatch schraffierte Fläche · point Punktsymbol */
  shape?: LegendShape;
  /** Deckkraft der Fläche wie in der Zeichnung (Standard 1) */
  opacity?: number;
  /** Randfarbe wie in der Zeichnung */
  outline?: string;
  /** Symbolbild des Dienstes (data:-URL) */
  image?: string;
  /** Zusatz neben dem Text (Wertebereich) */
  detail?: string;
  /** Nutzung (Dok. 121): Eintrag lässt sich auf ein Geschoss in der Szene ziehen */
  useId?: string;
}
export interface LegendImage {
  src: string;
  width: number;
  height: number;
}
/** Herkunft: 'own' eigene Darstellung der App; sonst wie der Server sie meldet (Dienst, Katalog, keine) */
export type LegendOrigin = 'own' | 'service' | 'catalog' | 'none';
export interface LegendModel {
  id: string;
  /** Name der Ebene bzw. Darstellung */
  name: string;
  /** Titel der Skala (z. B. „Lärmpegelklasse Lden“) */
  title?: string;
  origin: LegendOrigin;
  entries: LegendEntry[];
  images: LegendImage[];
  note?: string;
}

/** Legende einer Kartenebene, wie der Server sie liefert (apps/api lib/layerLegends.ts LayerLegend) */
export interface ServerLegend {
  layerId: string;
  origin: 'service' | 'catalog' | 'none';
  title?: string;
  entries: { label: string; color?: string; shape?: LegendShape; outline?: string; opacity?: number; image?: string }[];
  images: LegendImage[];
  note?: string;
  serviceIssue?: string;
}

/** nur Bilder, die der Server als PNG-data:-URL liefert (nie eine fremde Adresse im Browser laden) */
const safeImage = (src: unknown): src is string => typeof src === 'string' && src.startsWith('data:image/png;base64,');
const safeColor = (c: unknown): c is string => typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c);

/** Antwort des Servers prüfen und in das Legendenmodell bringen; Texte des Katalogs über die Server-Übersetzung */
export function layerLegendModel(name: string, g: ServerLegend): LegendModel {
  const entries: LegendEntry[] = [];
  for (const e of Array.isArray(g.entries) ? g.entries : []) {
    if (!e || typeof e.label !== 'string' || !e.label) continue;
    const label = tServer(e.label);
    if (safeImage(e.image)) entries.push({ label, image: e.image });
    else if (safeColor(e.color)) {
      const shape = SHAPES.includes(e.shape as LegendShape) ? (e.shape as LegendShape) : 'fill';
      entries.push({
        label,
        color: e.color,
        shape,
        ...(safeColor(e.outline) ? { outline: e.outline } : {}),
        ...(typeof e.opacity === 'number' && e.opacity >= 0 && e.opacity <= 1 ? { opacity: e.opacity } : {})
      });
    }
  }
  const images = (Array.isArray(g.images) ? g.images : []).filter((i) => i && safeImage(i.src) && i.width > 0 && i.height > 0).map((i) => ({ src: i.src, width: i.width, height: i.height }));
  const has = entries.length > 0 || images.length > 0;
  const origin: LegendOrigin = has ? (g.origin === 'catalog' ? 'catalog' : 'service') : 'none';
  const note = g.note ? tServer(g.note) : has ? undefined : t('No legend from the service.');
  return { id: `layer:${g.layerId}`, name, ...(g.title ? { title: tServer(g.title) } : {}), origin, entries, images, ...(note ? { note } : {}) };
}

const hex = (n: number) => `#${n.toString(16).padStart(6, '0')}`;

/** Fassadenfarben nach Lärm: Klassen und Farben wie facadeBands (NOISE_COLORS), Bereich des Außenlärmpegels je Klasse */
export function noiseLegend(): LegendModel {
  return {
    id: 'own:noise',
    name: t('Facade colours: noise'),
    title: t('Relevant outdoor noise level La'),
    origin: 'own',
    entries: NOISE_CLASSES.map((c) => ({ label: noiseClassLabel(c), color: NOISE_COLORS[c], detail: NOISE_CLASS_RANGE[c] })),
    images: [],
    note: t('Facades without a colour have no noise value.')
  };
}

/** Fassadenfarben nach Besonnung: Stufen und Farben wie sunColor (SUN_COLORS), Grenzen aus SUN_BAND_LIMITS */
export function sunLegend(): LegendModel {
  const [a, b, c] = SUN_BAND_LIMITS;
  const h = (v: number) => formatNumber(v, v % 1 ? 1 : 0);
  const range = [`< ${h(a)} h`, `${h(a)}–${h(b)} h`, `${h(b)}–${h(c)} h`, `≥ ${h(c)} h`];
  return {
    id: 'own:sun',
    name: t('Facade colours: sun'),
    title: t('Hours of sunlight on 21 March'),
    origin: 'own',
    entries: SUN_BANDS.map((band, i) => ({ label: range[i]!, color: SUN_COLORS[band] })),
    images: []
  };
}

export function bandLegend(mode: BandMode): LegendModel | null {
  return mode === 'noise' ? noiseLegend() : mode === 'sun' ? sunLegend() : null;
}

/** Abstandsflächen: Farben, Deckkraft und Kante wie SceneView.setSetbackAreas (SETBACK_STYLE); `withExisting`: Bestand gezeigt */
export function setbackLegend(withExisting = true, withStreet = false): LegendModel {
  // frei und Bestand schraffiert (Schraffur-Deckkraft), Konflikt flächig rot
  const row = (s: (typeof SETBACK_STYLE)[keyof typeof SETBACK_STYLE], label: string): LegendEntry =>
    s.hatch > 0 ? { label, shape: 'hatch', color: hex(s.fill), opacity: s.hatch, outline: hex(s.line) } : { label, color: hex(s.fill), opacity: s.fillOpacity, outline: hex(s.line) };
  return {
    id: 'own:setbacks',
    name: t('Setback areas'),
    origin: 'own',
    entries: [
      row(SETBACK_STYLE.free, t('Setback area')),
      ...(withExisting ? [row(SETBACK_STYLE.existing, t('Setback area of neighbouring buildings'))] : []),
      ...(withStreet
        ? [
            row(SETBACK_STYLE.street, t('Note: past the street middle')),
            row(SETBACK_STYLE.streetPart, t('Part past the street middle')),
            { label: t('Street middle'), shape: 'dash' as const, color: hex(SETBACK_STYLE.streetMiddle.line) }
          ]
        : []),
      row(SETBACK_STYLE.conflict, t('Conflict: off the plot or overlapping'))
    ],
    images: []
  };
}

/** Wohnungstypen der Szene in der Reihenfolge der Flächenspannen (wie die Einfärbung der Baukörper: unitTypeColor) */
export function unitTypeEntries(present: Iterable<string>, spans: readonly { name: string; areaSpan?: { t0: number; t1: number } }[]): { label: string; color: string; areaSpan?: { t0: number; t1: number } }[] {
  const left = new Set(present);
  const order = spans.map((a) => a.name);
  const names = [...order.filter((n) => left.delete(n)), ...[...left].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))];
  return names.map((n) => ({ label: n, color: unitTypeColor(n, order), areaSpan: n === 'Generic' ? undefined : spans.find((a) => a.name === n)?.areaSpan }));
}

/** Gebäudefarben der Szene (Ansicht „Einfärben nach“): Funktion, Wohnungsgrößen bzw. Gebäudehöhe; null für neutrale Darstellung */
export function colourLegend(
  colorBy: string,
  functions: readonly { name: string; color: string; id?: string; detail?: string }[],
  units: readonly { label: string; color: string; areaSpan?: { t0: number; t1: number } }[]
): LegendModel | null {
  if (colorBy === 'function' && functions.length) {
    return { id: 'own:function', name: t('Building function'), origin: 'own', entries: functions.map((f) => ({ label: t(f.name), color: f.color, ...(f.detail ? { detail: f.detail } : {}), ...(f.id ? { useId: f.id } : {}) })), images: [] };
  }
  if (colorBy === 'unit' && units.length) {
    return {
      id: 'own:unit',
      name: t('Apartment sizes'),
      origin: 'own',
      // Stufe 5 (Nutzer 25.11.): nur Farbfeld + Name, keine Flächenspannen
      entries: units.map((u) => ({ label: t(u.label), color: u.color })),
      images: []
    };
  }
  if (colorBy === 'heights') {
    // Gebäudehöhe je Abschnitt (lib/workspace/heightClasses.ts), Grenzen der Gebäudeklassen
    const lim = HEIGHT_CLASSES.map((c) => c.max);
    const label = (i: number) =>
      i === 0 ? t('up to {m} m', { m: lim[0] }) : i === lim.length - 1 ? t('over {m} m', { m: lim[i - 1] }) : t('{a} to {b} m', { a: lim[i - 1], b: lim[i] });
    return {
      id: 'own:heights',
      name: t('Building height'),
      title: t('Height of each section above ground'),
      origin: 'own',
      entries: HEIGHT_CLASSES.map((c, i) => ({ label: label(i) + (i === 3 ? ` · ${t('High-rise')}` : ''), color: c.color })),
      images: []
    };
  }
  return null;
}

/** Legende „Besonnung je Wohnung“ (Dok. 85 §4): Stufen nach DIN EN 17037 und Anteil der Wohnungen über dem Mindestwert */
export function unitSunLegend(r: UnitSunResult | null, running: boolean): LegendModel {
  const n = (k: keyof UnitSunResult['byLevel']) => (r ? ` · ${r.byLevel[k]}` : '');
  return {
    id: 'own:unitSun',
    name: t('Sunlight per apartment'),
    title: t('Sun hours on 21 March (DIN EN 17037)'),
    origin: 'own',
    entries: [
      { label: t('High · 4 h and more') + n('high'), color: UNIT_SUN_COLORS.high },
      { label: t('Medium · 3 h and more') + n('medium'), color: UNIT_SUN_COLORS.medium },
      { label: t('Minimum · 1.5 h and more') + n('min'), color: UNIT_SUN_COLORS.min },
      { label: t('Below minimum') + n('fail'), color: UNIT_SUN_COLORS.fail }
    ],
    images: [],
    note: running && !r ? t('Calculating…') : r ? t('{share} % of {count} apartments reach at least 1.5 h.', { share: unitSunShare(r), count: r.count }) : undefined
  };
}

/**
 * Abgeleitete Geländeanalysen (Planimetric-Ideen): TWI, HAND, Oberflächenwärme, Blau-grünes Gerüst. Klassen und Farben wie die
 * Zeichnung (lib/analysis/colors.ts, Grenzen aus hydrology.ts / heat.ts). Alle sind Schätzungen – der Hinweis sagt woraus.
 */
export function terrainAnalysisLegend(mode: 'twi' | 'hand' | 'heat' | 'bluegreen'): LegendModel {
  const f = (v: number) => formatNumber(v, 0);
  if (mode === 'hand') {
    const [a, b, c] = HAND_LIMITS;
    const label: Record<HandClass, string> = { high: t('High flood exposure'), medium: t('Elevated flood exposure'), low: t('Low flood exposure'), minimal: t('Minimal flood exposure') };
    const detail: Record<HandClass, string> = { high: `< ${f(a)} m`, medium: `${f(a)}–${f(b)} m`, low: `${f(b)}–${f(c)} m`, minimal: `> ${f(c)} m` };
    return {
      id: 'own:hand',
      name: t('Height above drainage (HAND)'),
      title: t('Height above the nearest drainage line'),
      origin: 'own',
      entries: HAND_CLASSES.map((k) => ({ label: label[k], color: HAND_COLORS[k], detail: detail[k] })),
      images: [],
      note: t('Estimate from the elevation model (approx. 10–30 m): a proxy for flood exposure, not an official flood map.')
    };
  }
  if (mode === 'twi') {
    const [a, b, c, d] = TWI_LIMITS;
    const label: Record<TwiClass, string> = { dry: t('Dry'), fairlyDry: t('Fairly dry'), moderate: t('Moderately moist'), moist: t('Moist'), wet: t('Wet') };
    const detail: Record<TwiClass, string> = { dry: `< ${f(a)}`, fairlyDry: `${f(a)}–${f(b)}`, moderate: `${f(b)}–${f(c)}`, moist: `${f(c)}–${f(d)}`, wet: `> ${f(d)}` };
    return {
      id: 'own:twi',
      name: t('Wetness index (TWI)'),
      title: t('Topographic wetness index ln(a / tan β)'),
      origin: 'own',
      entries: TWI_CLASSES.map((k) => ({ label: label[k], color: TWI_COLORS[k], detail: detail[k] })),
      images: [],
      note: t('Estimate from the elevation model: where water collects by terrain, not measured soil moisture.')
    };
  }
  if (mode === 'heat') {
    const label: Record<HeatClass, string> = { hot: t('Hot'), warm: t('Warm'), neutral: t('Neutral'), cool: t('Cool'), cold: t('Very cool') };
    return {
      id: 'own:heat',
      name: t('Surface heat · estimate'),
      origin: 'own',
      entries: HEAT_CLASSES.map((k) => ({ label: label[k], color: HEAT_COLORS[k] })),
      images: [],
      note: t('Estimate from land cover (ESA WorldCover 10 m) and your planned buildings, not thermal imagery.')
    };
  }
  return {
    id: 'own:bluegreen',
    name: t('Blue-green framework'),
    title: t('Analysis and proposals – nothing is built or changed'),
    origin: 'own',
    entries: [
      { label: t('Water'), color: BLUE_GREEN_COLORS.water },
      { label: t('Protect: protected areas, wetlands, woodland'), color: BLUE_GREEN_COLORS.protect },
      { label: t('Eco park / retention on wet low ground'), color: BLUE_GREEN_COLORS.ecoPark },
      { label: t('Existing green'), color: BLUE_GREEN_COLORS.green },
      { label: t('Proposed green corridor'), color: BLUE_GREEN_COLORS.corridor, shape: 'dash' },
      { label: t('Pocket park candidate'), color: BLUE_GREEN_COLORS.pocketPark, shape: 'point' }
    ],
    images: [],
    note: t('Reads water, wetness and flood exposure (terrain), green and habitats (WorldCover, OpenStreetMap). Estimate for early planning.')
  };
}
