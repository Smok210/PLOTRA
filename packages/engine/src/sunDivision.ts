/**
 * Besonnung in der Teilung (Regel BES-T1, Nutzer 05.12.2026: „Das Besonnung-verbessern-Werkzeug sollte nicht nur die Höhe der Gebäude
 * verändern, sondern auch die Wohnungsteilung. Es werden reine Nordwohnungen (teilweise sogar in der Innenecke eines Blocks) geplant“).
 *
 * Die Teilung kennt die möglichen Sonnenstunden am 21. März je Blockseite (Block.sunSides: von „Besonnung verbessern“ gegen Szenario
 * und Umgebung gerechnet und am Block gespeichert). Liegt eine Längsseite unter dem Mindestwert der DIN EN 17037 (1,5 h) und die
 * andere darüber, gilt die dunkle Seite für die Teilung wie die laute Seite der Regel UMW-L12 (noiseDivision.ts) – dieselbe Mechanik:
 *  - gerade Drei- und Mehrspänner bekommen den Kern an die dunkle Seite (die einseitige Wohnung vor dem Kern liegt zur Sonne),
 *  - die Eckteilung meidet Felder, deren Fassaden alle an der dunklen Seite liegen (Innenecke eines Blocks mit verschattetem Hof,
 *    Außenecke nach Norden), und prüft den Kern an der Außenfassade, wenn die dunkle Seite außen liegt,
 *  - der Wohnungsmix bleibt ±10 % (Eckmodule behalten sonst ihre Typen), die Teilung ohne Besonnung steht als Ersatz in der Kette.
 * Zweispänner sind durchgesteckt und bleiben. Lärm geht vor: greift UMW-L12 am Block, gilt die Teilung nach Lärm.
 * Ohne Block.sunSides ändert sich nichts (bitgleiche Teilung).
 */
import type { BlockNoisePlan, TeilungNoise } from './noiseDivision.js';

/** mögliche Sonnenstunden am 21. März je Blockseite (links/rechts der Mittellinie, Anfang/Ende = Giebel); fehlend = unbekannt */
export interface SunSides {
  left?: number;
  right?: number;
  start?: number;
  end?: number;
}

/** Mindestwert der Besonnungsdauer nach DIN EN 17037 (wie EN17037_SUN_LEVELS.min der Sonnenrechnung) */
export const SUN_SIDE_MIN_H = 1.5;

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/**
 * Sonnenlage eines Blocks für die Teilung in der Form der Lärmlage (`loud` = dunkle Längsseite, `gableQuiet` = Giebel mit Sonne).
 * null, wenn die Regel nicht greift: Werte fehlen, beide Längsseiten hell oder beide dunkel.
 */
export function blockSunPlan(s: SunSides | undefined): BlockNoisePlan | null {
  if (!s) return null;
  const l = num(s.left);
  const r = num(s.right);
  if (l === null || r === null) return null;
  const darkL = l < SUN_SIDE_MIN_H - 1e-9;
  const darkR = r < SUN_SIDE_MIN_H - 1e-9;
  if (darkL === darkR) return null;
  const ok = (v: unknown): boolean => (num(v) ?? 0) >= SUN_SIDE_MIN_H - 1e-9;
  const gableQuiet: [boolean, boolean] = [ok(s.start), ok(s.end)];
  // Kennung ohne die Stunden selbst: die Teilung hängt nur an der dunklen Seite und den hellen Giebeln
  return { loud: darkL ? 'left' : 'right', veryHigh: false, gableQuiet, sig: `sun:${darkL ? 'l' : 'r'}${gableQuiet[0] ? 's' : ''}${gableQuiet[1] ? 'e' : ''}` };
}

/** Ergebnis der Regel in der Teilung (Teilung.sun) */
export interface TeilungSun {
  rule: 'BES-T1';
  dark: 'left' | 'right';
  /** wie TeilungNoise.stage: Eckteilung 'strict' | 'studio' | 'min', gerader Abschnitt 'core' (Kern an der dunklen Seite), sonst 'none' */
  stage: TeilungNoise['stage'];
  /** Wohnungen je Geschoss, deren Fassaden alle an der dunklen Seite liegen */
  darkOnly: number;
  /** Kennung der verwendeten Sonnenlage (blockSunPlan.sig) */
  sig: string;
  /** Eckmodul: gewählte Kernlage an der Außenfassade (wie TeilungNoise.coreAt) */
  coreAt?: 'street' | 'outer';
  befund_de?: string;
}

/** Kennzahlen der Lärmmechanik → Teilung.sun */
export function teilungSunOf(n: TeilungNoise): TeilungSun {
  const out: TeilungSun = { rule: 'BES-T1', dark: n.loud, stage: n.stage, darkOnly: n.loudOnly, sig: n.sig };
  if (n.coreAt) out.coreAt = n.coreAt;
  if (n.loudOnly > 0)
    out.befund_de = `Regel BES-T1: ${n.loudOnly} Wohnung(en) je Geschoss nur an der Seite mit weniger als 1,5 h Sonne am 21. März (DIN EN 17037) – keine andere Teilung dieses Abschnitts hält Wohnungsmix und Kernzugang.`;
  return out;
}

/** Nordlage: Fassadennormale höchstens 60° neben Nord (Nordkomponente ≥ cos 60°) */
const NORTH_MIN = 0.5;
/** angesetzte Stunden für die Orientierung (keine Rechnung): Nordseite 0 h, andere Seiten über dem Mindestwert */
const ORIENT_DARK_H = 0;
const ORIENT_LIGHT_H = 4;

/**
 * Sonnenlage aus der reinen Himmelsrichtung (Nutzer 17.12.2026: „Sonne sollte auch bei der Teilung mit reinspielen, zumindest die reine
 * Orientierung“ – vorher griff Regel BES-T1 nur nach „Besonnung verbessern“, ohne sie plante die Teilung reine Nordwohnungen).
 * Längsseiten: links/rechts der Mittellinie; bei einem Eckabschnitt die Mittelrichtung beider Schenkel. Eine Seite, deren Normale
 * nach Norden zeigt (±60°), gilt als dunkel, die gegenüberliegende als hell; Giebel nach ihrer eigenen Richtung. Ost/West-Lagen
 * lösen nichts aus (beide Seiten hell). `rotationDeg`: Drehung lokal → Welt (Welt +y = Nord), wie chooseCoreSide.
 * Ein gerechneter Wert (Block.sunSides aus „Besonnung verbessern“) geht immer vor.
 */
export function orientationSunSides(centerline: readonly { x: number; y: number }[], rotationDeg = 0): SunSides | undefined {
  if (centerline.length < 2) return undefined;
  const rot = (v: { x: number; y: number }) => {
    const a = (rotationDeg * Math.PI) / 180;
    return { x: v.x * Math.cos(a) - v.y * Math.sin(a), y: v.x * Math.sin(a) + v.y * Math.cos(a) };
  };
  const unit = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    return l > 1e-9 ? { x: (b.x - a.x) / l, y: (b.y - a.y) / l } : null;
  };
  // Normale links (+90°) je Segment, nach Länge gewichtet
  let nx = 0, ny = 0;
  for (let i = 1; i < centerline.length; i++) {
    const a = centerline[i - 1]!, b = centerline[i]!;
    const l = Math.hypot(b.x - a.x, b.y - a.y);
    const d = unit(a, b);
    if (!d) continue;
    nx += -d.y * l;
    ny += d.x * l;
  }
  const nl = Math.hypot(nx, ny);
  if (nl < 1e-9) return undefined;
  const left = rot({ x: nx / nl, y: ny / nl });
  const hours = (northness: number) => (northness >= NORTH_MIN ? ORIENT_DARK_H : ORIENT_LIGHT_H);
  const d0 = unit(centerline[0]!, centerline[1]!);
  const d1 = unit(centerline[centerline.length - 2]!, centerline[centerline.length - 1]!);
  const start = d0 ? rot({ x: -d0.x, y: -d0.y }) : null;
  const end = d1 ? rot(d1) : null;
  return {
    left: hours(left.y),
    right: hours(-left.y),
    ...(start ? { start: hours(start.y) } : {}),
    ...(end ? { end: hours(end.y) } : {}),
  };
}
