import { UNIT_SIZES, type UnitType } from './typologies.js';

/**
 * Teilung eines Eckmoduls (Kern an der hofseitigen Innenecke) in Felder, die der Grundrissgenerator ableiten kann
 * (Nutzer 12.11.2026, Dok. 41). Regeln für jedes Feld:
 *  A  keine Streifen: jedes Rechteck-Teilstück hat eine kurze Seite ≥ MIN_PIECE (3,5 m), höchstens zwei Rechtecke
 *  B  Typ nach Fläche: der Typ, dessen Flächenband die Feldfläche enthält (unter dem Band der 2 Zi → 1 Zi)
 *  C  Obergrenze: Feldfläche ≤ Obergrenze von UNIT_SIZES['3-bed'] (4 Zi); Kontakt ≥ DOOR zum Kern, zusammenhängend
 *  D  Fassadenlänge ≥ 4 m (1/2 Zi) bzw. ≥ 7 m (3/4 Zi)
 * Das Modul arbeitet in Strip-Koordinaten des ersten Strips (x längs, y quer, Innenseite bei +y). Der zweite Arm
 * (`arm1`) liegt als virtuelles Rechteck [xb − D, xb] × [y1, y1 + arm1] in demselben Rahmen (frame 1).
 */
export const MIN_PIECE = 3.5;
export const FACADE_MIN_SMALL = 4;
export const FACADE_MIN_LARGE = 7;
/** Obergrenze einer Eckwohnung: Obergrenze des 4-Zimmer-Bands (UNIT_SIZES['3-bed']) */
export const CORNER_MAX_AREA = UNIT_SIZES['3-bed'].max;
/** Untergrenze einer Eckwohnung: 1 Zi wird bis 10 % unter dem Studio-Band zugelassen (Feld brutto, Wände noch nicht abgezogen) */
export const CORNER_MIN_AREA = UNIT_SIZES.Studio.min * 0.9;

const EPS = 1e-6;
/**
 * Bein der Arm-1-Wohnung (L aus Arm 1 und einem Stück neben dem Kern, über das sie ihren Eingang am Kern erhält):
 * Breite ab Kernkante und Höhe ab Innenfassade. Der Generator leitet das L nur für schmale Spannen ab (Messung
 * 12.11.2026, Eckmodul 17,4 × 17,4 m, Tiefe 12,3 m: Breite 3,875 m, Höhe 4,35–4,65 m ergibt 3 Ableitungen; 3,5–3,75 m
 * Breite und andere Höhen scheitern an „Tür nicht erfüllbar“ bzw. „Öffnung nicht erfüllbar“).
 */
/** Ein L-Feld mit 4 Zi leitet der Generator in den Eckmodulen nicht ab (Messung 12.11.2026: Fassadenkontakt/Abstellraum) – Strafe in der Auswahl */
const L4_PENALTY = 0.5;
const LEG_WIDTHS = [3.875];
const LEG_HEIGHTS = [4.35];
/**
 * Zugangsstreifen (zweiter Durchgang, wenn mit dem gemessenen Bein keine Teilung ohne 4-Zi-L-Feld zustande kommt): das Bein
 * ist so breit wie die Seite neben dem Kern und niedriger als MIN_PIECE – der Eingangsflur der Arm-1-Wohnung, wie ihn der
 * Generator ableitet (Messung 12.11.2026: L aus Arm 1 und einem 7,5 × 1,4 m Streifen → 3 Zi). Die einzige Ausnahme von Regel A.
 */
const STRIP_HEIGHTS = [2, 2.25, 2.5];
const ASC: UnitType[] = ['Studio', '1-bed', '2-bed', '3-bed'];

export interface CornerGeom {
  xa: number;
  xs: number;
  xb: number;
  cx0: number;
  cx1: number;
  y0: number;
  y1: number;
  /** Vorderkante des Bands vor dem Kern */
  fyi: number;
  /** Unterkante des Kerns */
  coreY0: number;
  /** Länge des zweiten Arms (quer zum ersten) */
  arm1: number;
  startGable: boolean;
  endGable: boolean;
  door: number;
  /** zusätzliche Bedingung an jedes Feld (z. B. Verträglichkeit mit der Rektifizierung schiefer Ecken); `variant` fließt in den Cache-Schlüssel */
  fieldOk?: (rects: CRect[]) => boolean;
  variant?: string;
}

export interface CRect {
  f: 0 | 1;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export interface CornerField {
  rects: CRect[];
  area: number;
  type: UnitType;
  facade: number;
}

const rectArea = (r: CRect): number => (r.x1 - r.x0) * (r.y1 - r.y0);

/**
 * Typ nach Fläche (Regel B): der Typ, dessen Flächenband die Feldfläche enthält. Wo sich Bänder überlappen, gilt der
 * kleinere Typ (der Generator leitet große L-Felder mit kleinerem Typ eher ab); unter dem Band der 2 Zi → 1 Zi.
 * null, wenn die Fläche außerhalb von Studio-Untergrenze und 4-Zi-Obergrenze liegt.
 */
export function unitTypeForArea(area: number): UnitType | null {
  if (area > CORNER_MAX_AREA + EPS || area < CORNER_MIN_AREA - EPS) return null;
  if (area < UNIT_SIZES['1-bed'].min - EPS) return 'Studio';
  for (const u of ASC.slice(1)) if (area <= UNIT_SIZES[u].max + EPS) return u;
  return null;
}

/** Länge der belichteten Fassade, an der ein Rechteck liegt */
function facadeOf(g: CornerGeom, r: CRect): number {
  let len = 0;
  if (r.f === 0) {
    if (Math.abs(r.y0 - g.y0) < EPS) len += r.x1 - r.x0;
    if (Math.abs(r.y1 - g.y1) < EPS && r.x1 <= g.xs + EPS) len += r.x1 - r.x0;
    if (g.startGable && Math.abs(r.x0 - g.xa) < EPS) len += r.y1 - r.y0;
    if (Math.abs(r.x1 - g.xb) < EPS) len += r.y1 - r.y0;
  } else {
    len += 2 * (r.y1 - r.y0);
    if (g.endGable && Math.abs(r.y1 - (g.y1 + g.arm1)) < EPS) len += r.x1 - r.x0;
  }
  return len;
}

/** Länge des Kontakts eines Rechtecks mit dem Kern (Toleranz wie coreContact: Trennwand/Schachtwand) */
function contactOf(g: CornerGeom, r: CRect, tol = 0.5): number {
  const ov = (a0: number, a1: number, b0: number, b1: number): number => Math.max(0, Math.min(a1, b1) - Math.max(a0, b0));
  let best = 0;
  // Arm 1 liegt zwar am Kern an, bekommt dort aber keinen Eingang am Podest (Messung 12.11.2026: „ohne Eingang am Podest“)
  if (r.f === 1) return 0;
  if (Math.abs(r.x1 - g.cx0) <= tol) best = Math.max(best, ov(r.y0, r.y1, g.coreY0, g.y1));
  if (Math.abs(r.x0 - g.cx1) <= tol) best = Math.max(best, ov(r.y0, r.y1, g.coreY0, g.y1));
  if (r.y1 <= g.coreY0 + EPS && g.coreY0 - r.y1 <= tol) best = Math.max(best, ov(r.x0, r.x1, g.cx0, g.cx1));
  return best;
}

/** Zerlegung der Vereinigung von Rechtecken (Rahmen 0) in ≤ 2 Rechtecke; bevorzugt die mit der größten kleinsten Seite */
function decompose(cells: CRect[]): CRect[] | null {
  if (!cells.length) return [];
  const bb = (rs: CRect[]): CRect => ({ f: 0, x0: Math.min(...rs.map((r) => r.x0)), x1: Math.max(...rs.map((r) => r.x1)), y0: Math.min(...rs.map((r) => r.y0)), y1: Math.max(...rs.map((r) => r.y1)) });
  const total = cells.reduce((s, r) => s + rectArea(r), 0);
  const whole = bb(cells);
  if (Math.abs(rectArea(whole) - total) < 1e-4) return [whole];
  let best: CRect[] | null = null;
  let bestShort = -1;
  const tryCut = (axis: 'x' | 'y', at: number): void => {
    const lo = cells.filter((r) => (axis === 'x' ? r.x1 <= at + EPS : r.y1 <= at + EPS));
    const hi = cells.filter((r) => (axis === 'x' ? r.x0 >= at - EPS : r.y0 >= at - EPS));
    if (lo.length + hi.length !== cells.length || !lo.length || !hi.length) return;
    const a = bb(lo);
    const b = bb(hi);
    const areaLo = lo.reduce((s, r) => s + rectArea(r), 0);
    const areaHi = hi.reduce((s, r) => s + rectArea(r), 0);
    if (Math.abs(rectArea(a) - areaLo) > 1e-4 || Math.abs(rectArea(b) - areaHi) > 1e-4) return;
    const short = Math.min(a.x1 - a.x0, a.y1 - a.y0, b.x1 - b.x0, b.y1 - b.y0);
    if (short > bestShort + EPS) {
      bestShort = short;
      best = [a, b];
    }
  };
  for (const r of cells) {
    tryCut('x', r.x0);
    tryCut('x', r.x1);
    tryCut('y', r.y0);
    tryCut('y', r.y1);
  }
  return best;
}

const adjacent = (a: CRect, b: CRect, minLen = 1): boolean => {
  const ox = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const oy = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  if (a.f !== b.f) {
    // Arm 1 liegt über der Oberkante des ersten Strips (y1): berührt die Zellen, deren Oberkante y1 ist
    const lower = a.f === 0 ? a : b;
    const upper = a.f === 0 ? b : a;
    return Math.abs(lower.y1 - upper.y0) < EPS && Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) >= minLen;
  }
  if (ox >= minLen - EPS && (Math.abs(a.y1 - b.y0) < EPS || Math.abs(b.y1 - a.y0) < EPS)) return true;
  if (oy >= minLen - EPS && (Math.abs(a.x1 - b.x0) < EPS || Math.abs(b.x1 - a.x0) < EPS)) return true;
  return false;
};

/** Gültigkeit einer Zellgruppe als Feld (Regeln A–D); null, wenn ungültig */
function evaluateGroup(g: CornerGeom, cells: CRect[], mode: SearchMode): CornerField | null {
  // zusammenhängend
  const seen = new Set<number>([0]);
  const stack = [0];
  while (stack.length) {
    const i = stack.pop()!;
    cells.forEach((c, j) => {
      if (!seen.has(j) && adjacent(cells[i]!, c)) {
        seen.add(j);
        stack.push(j);
      }
    });
  }
  if (seen.size !== cells.length) return null;
  const f0 = cells.filter((c) => c.f === 0);
  const f1 = cells.filter((c) => c.f === 1);
  // Arm 1 hat nur über ein Bein am Kern ihren Eingang (strict: das gemessene Bein, siehe LEG_*)
  const leg = f1.length && f0.length === 1 ? f0[0]! : null;
  if (mode !== 'free' && f1.length) {
    const heights = mode === 'measured' ? LEG_HEIGHTS : STRIP_HEIGHTS;
    const legOk = !!leg && Math.abs(leg.x0 - g.cx1) < 1e-3 && Math.abs(leg.y1 - g.y1) < 1e-3 && heights.some((h) => Math.abs(leg.y1 - leg.y0 - h) < 1e-3);
    if (!legOk) return null;
  }
  const dec = decompose(f0);
  if (!dec) return null;
  const rects = [...dec, ...f1.map((c) => ({ ...c }))];
  if (rects.length > 2) return null;
  for (const r of rects) {
    const stripLeg = mode === 'strip' && leg && r.f === 0 && Math.abs(r.y0 - leg.y0) < 1e-3 && Math.abs(r.x0 - leg.x0) < 1e-3;
    if (!stripLeg && Math.min(r.x1 - r.x0, r.y1 - r.y0) < MIN_PIECE - EPS) return null;
  }
  const area = rects.reduce((s, r) => s + rectArea(r), 0);
  const type = unitTypeForArea(area);
  if (!type) return null;
  if (mode !== 'free' && type === '3-bed' && rects.length > 1) return null; // kein 4-Zi-L-Feld ableitbar (Messung)
  if (Math.max(...rects.map((r) => contactOf(g, r))) < g.door - EPS) return null;
  // Fassadenlänge: Summe über die Zellen (die Zerlegung teilt Fassadenkanten nicht)
  const facade = cells.reduce((s, c) => s + facadeOf(g, c), 0);
  const need = ASC.indexOf(type) >= 2 ? FACADE_MIN_LARGE : FACADE_MIN_SMALL;
  if (facade < need - EPS) return null;
  if (g.fieldOk && !g.fieldOk(rects)) return null;
  return { rects, area, type, facade };
}

/** Prüft beliebige Rechtecke eines (alten) Felds gegen die Regeln A–D; Anzahl verletzter Regeln */
export function fieldViolations(g: CornerGeom, rects: CRect[]): number {
  let bad = 0;
  if (rects.length > 2) bad++;
  if (rects.some((r) => Math.min(r.x1 - r.x0, r.y1 - r.y0) < MIN_PIECE - EPS)) bad++;
  const area = rects.reduce((s, r) => s + rectArea(r), 0);
  const type = unitTypeForArea(area);
  if (!type) bad++;
  if (Math.max(0, ...rects.map((r) => contactOf(g, r))) < g.door - EPS) bad++;
  const need = type && ASC.indexOf(type) >= 2 ? FACADE_MIN_LARGE : FACADE_MIN_SMALL;
  if (rects.reduce((s, r) => s + facadeOf(g, r), 0) < need - EPS) bad++;
  return bad;
}

export function cornerFieldType(area: number): UnitType {
  return unitTypeForArea(area) ?? (area > CORNER_MAX_AREA ? '3-bed' : 'Studio');
}

type SearchMode = 'measured' | 'strip' | 'free';

const cache = new Map<string, CornerField[] | null>();

/**
 * Beste Teilung des Eckmoduls in `shares.length` Felder (Regeln A–D) oder null. Die Felder zielen auf die Flächen der
 * Nennwerte `shares`. Zuerst mit dem gemessenen Bein der Arm-1-Wohnung (strict), sonst mit beliebigem Bein.
 */
export function divideCorner(g: CornerGeom, shares: number[]): CornerField[] | null {
  const key = [g.xa, g.xs, g.xb, g.cx0, g.cx1, g.y0, g.y1, g.fyi, g.coreY0, g.arm1, g.startGable, g.endGable, g.door, g.variant ?? '', ...shares].map((v) => (typeof v === 'number' ? v.toFixed(3) : String(v))).join('|');
  if (cache.has(key)) return cache.get(key)!;
  // schiefe Ecke (rektifizierter Rahmen, `variant` gesetzt): zuerst das Streifen-Bein – das gemessene L-Bein (4,35 m) plant der
  // Generator nach dem Zurückdrehen seltener (Matrix 12.11.2026: 75 statt 74 saubere Abschnitte, Tiefe 11,5 m / 96°)
  const res = g.variant
    ? search(g, shares, 'strip') ?? search(g, shares, 'measured') ?? search(g, shares, 'free')
    : search(g, shares, 'measured') ?? search(g, shares, 'strip') ?? search(g, shares, 'free');
  cache.set(key, res);
  return res;
}

function search(g: CornerGeom, shares: number[], mode: SearchMode): CornerField[] | null {
  const N = shares.length;
  const D = g.y1 - g.y0;
  const r3 = (v: number): number => Math.round(v * 1000) / 1000;
  // Schnittkandidaten x: im Band vor dem Kern (nur Unterreihe), an der Kernkante und rechts davon (beide Reihen)
  const cands = new Set<number>();
  const lo = g.xs + MIN_PIECE;
  const hi = g.cx1 - g.door;
  // gemessen (12.11.2026): der Schnitt an der Kernflanke – das Band vor dem Kern behält genau den Türkontakt – leitet der
  // Generator in allen Eckabschnitten ab, die Schnitte 3,5 m und Mitte nicht (EV-FLUR-STICH); nur der freie Durchgang probiert sie
  if (hi >= lo - EPS) for (const v of mode === 'free' ? [lo, (lo + hi) / 2, hi] : [hi]) cands.add(r3(v));
  if (g.cx1 - g.xs >= MIN_PIECE) cands.add(r3(g.cx1));
  const sideW = g.xb - g.cx1;
  if (sideW >= 2 * MIN_PIECE - EPS) {
    const ws = mode === 'measured' ? LEG_WIDTHS : mode === 'free' ? [MIN_PIECE, sideW / 2, sideW - MIN_PIECE] : [];
    for (const w of ws) if (w >= MIN_PIECE - EPS && sideW - w >= MIN_PIECE - EPS) cands.add(r3(g.cx1 + w));
  }
  const list = [...cands].sort((a, b) => a - b);
  const cutSets: number[][] = [[]];
  list.forEach((a, i) => {
    cutSets.push([a]);
    for (let j = i + 1; j < list.length; j++) if ((list[j] as number) - a >= MIN_PIECE - EPS) cutSets.push([a, list[j] as number]);
  });
  // Querschnitt der Seite neben dem Kern: der obere Teil (das Bein von Arm 1) ist mindestens MIN_PIECE hoch
  const ymOpts: (number | null)[] = mode === 'free' ? [null] : [];
  for (const h of mode === 'measured' ? LEG_HEIGHTS : mode === 'strip' ? STRIP_HEIGHTS : [MIN_PIECE, 4, 4.5, 5, 5.5]) {
    const ym = g.y1 - h;
    if (ym - g.fyi >= 0.5 && (mode === 'strip' || g.y1 - ym >= MIN_PIECE - EPS)) ymOpts.push(r3(ym));
  }
  if (!ymOpts.length) return null;
  const armT: CRect = { f: 1, x0: g.xb - D, x1: g.xb, y0: g.y1, y1: g.y1 + g.arm1 };
  const totalArea = (g.xs - g.xa) * D + (g.xb - g.xs) * (g.fyi - g.y0) + (g.xb - g.cx1) * (g.y1 - g.fyi) + rectArea(armT);
  const sumShares = shares.reduce((a, b) => a + b, 0) || 1;
  const wantSorted = shares.map((s) => (totalArea * s) / sumShares).sort((a, b) => a - b);
  let best: { cost: number; fields: CornerField[] } | null = null;
  for (const cuts of cutSets) for (const ym of ymOpts) {
    const lowerB = [g.xs, ...cuts, g.xb];
    const cells: CRect[] = [];
    if (g.xs - g.xa > EPS) {
      cells.push({ f: 0, x0: g.xa, x1: g.xs, y0: g.y0, y1: g.fyi });
      cells.push({ f: 0, x0: g.xa, x1: g.xs, y0: g.fyi, y1: g.y1 });
    }
    for (let i = 0; i + 1 < lowerB.length; i++) cells.push({ f: 0, x0: lowerB[i] as number, x1: lowerB[i + 1] as number, y0: g.y0, y1: g.fyi });
    const upperB = [g.cx1, ...cuts.filter((c) => c > g.cx1 + EPS), g.xb];
    for (let i = 0; i + 1 < upperB.length; i++) {
      const x0 = upperB[i] as number;
      const x1 = upperB[i + 1] as number;
      if (x1 - x0 <= EPS) continue;
      if (ym === null) cells.push({ f: 0, x0, x1, y0: g.fyi, y1: g.y1 });
      else {
        cells.push({ f: 0, x0, x1, y0: g.fyi, y1: ym });
        cells.push({ f: 0, x0, x1, y0: ym, y1: g.y1 });
      }
    }
    cells.push(armT);
    const n = cells.length;
    if (n < N) continue;
    const memo = new Map<number, CornerField | null>();
    const groupOf = (mask: number): CornerField | null => {
      if (memo.has(mask)) return memo.get(mask)!;
      const r = evaluateGroup(g, cells.filter((_, i) => mask & (1 << i)), mode);
      memo.set(mask, r);
      return r;
    };
    const chosen: CornerField[] = [];
    const rec = (remaining: number): void => {
      if (remaining === 0) {
        if (chosen.length !== N) return;
        const areas = chosen.map((f) => f.area).sort((a, b) => a - b);
        const cost =
          areas.reduce((s, a, i) => s + ((a - (wantSorted[i] as number)) / (wantSorted[i] as number)) ** 2, 0) +
          0.03 * chosen.filter((f) => f.rects.length > 1).length +
          L4_PENALTY * chosen.filter((f) => f.rects.length > 1 && f.type === '3-bed').length;
        if (!best || cost < best.cost - 1e-9) best = { cost, fields: chosen.map((f) => ({ ...f })) };
        return;
      }
      if (chosen.length >= N) return;
      const low = remaining & -remaining;
      const rest = remaining ^ low;
      for (let sub = rest; ; sub = (sub - 1) & rest) {
        const grp = groupOf(sub | low);
        if (grp) {
          chosen.push(grp);
          rec(remaining & ~(sub | low));
          chosen.pop();
        }
        if (sub === 0) break;
      }
    };
    rec((1 << n) - 1);
  }
  return best ? (best as { cost: number; fields: CornerField[] }).fields : null;
}
