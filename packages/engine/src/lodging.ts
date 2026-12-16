/**
 * Beherbergung (Dok. 121 §7.1, Stufe N1): Hotel- und Wohnheimgeschosse als gleiche Zimmermodule an einem Flur.
 * Hier die reine Teilung entlang der Achse (Strecken → Modulbreiten, BF-Zimmer, Reststücke als Etagenoffice); die Geometrie
 * (Strips, Kerne, Flur) liegt in floorplan.ts.
 */
import { useOf } from './uses.js';

export interface LodgingSpec {
  use: string;
  /** Regelachse eines Zimmers (m) */
  axis: number;
  /** Achse eines barrierefreien Zimmers (m) */
  bfAxis: number;
  /** Mindestanteil barrierefreier Zimmer je Geschoss */
  bfShare: number;
  /** Flurbreite, wenn der Abschnitt keinen eigenen Mittelflur hat (m) */
  corridor: number;
  /** Mindesttiefe eines Zimmerbands (m); flacher = Nebenfläche */
  minDepth: number;
  /** Erdgeschoss als Lobby/Frühstück (Fläche, keine Zimmer) */
  lobby: boolean;
  /** Gemeinschafts- bzw. Nebenfläche je Geschoss: m² je Zimmer (Wohnheim ≈ 1 m² je Bewohner, Dok. 123 §5) und Mindestzahl Räume */
  servicePerRoom: number;
  serviceMin: number;
}

/** Richtwerte nach Dok. 121 §2.1/§2.2 */
const SPECS: Record<string, Omit<LodgingSpec, 'use'>> = {
  hotel: { axis: 3.6, bfAxis: 4.4, bfShare: 0.1, corridor: 1.8, minDepth: 3.0, lobby: true, servicePerRoom: 0, serviceMin: 1 },
  student: { axis: 3.45, bfAxis: 4.2, bfShare: 0.1, corridor: 2.5, minDepth: 3.0, lobby: false, servicePerRoom: 1, serviceMin: 1 },
};

/** Grenzwerte für Befunde (MBeVO § 6) */
export const LODGING_ROUTE_MAX = 35;
export const LODGING_STICH_MAX = 15;

export function lodgingSpec(use: string | null | undefined): LodgingSpec | null {
  const p = useOf(use);
  if (!p || p.family !== 'beherbergung') return null;
  const s = SPECS[p.id] ?? SPECS.hotel!;
  return { use: p.id, ...s };
}

export type ModuleKind = 'Room' | 'Room-BF' | 'Service';

export interface LodgingSegment {
  len: number;
  /** Seite, an der ein Kern anschließt (BF-Zimmer dorthin, kurze Wege zum Aufzug) */
  coreSide: 'start' | 'end' | 'both' | null;
  /**
   * Verhältnis der Zimmerbreite in der Bandmitte zur Länge längs der Mittellinie (Ringglied mit Gehrung, Vieleck-Ring 16.12.2026):
   * Zimmerzahl und Achsen werden in der Bandmitte bemessen, die Breiten danach auf die Mittellinie umgerechnet. Fehlt = 1.
   */
  scale?: number;
  /** Tiefe des Zimmerbands (m): in flachen Bändern werden die Zimmer breiter, damit der Wohnraum die Mindestfläche hält */
  depth?: number;
}

/**
 * Mindestbreite eines Zimmers einer Strecke (Formvergleich 15.12.2026: am Achteck Ø 32 m fielen Regelzimmer im flachen Ringband auf 11,8 m²):
 * Wohnraum ≈ Achse × Bandtiefe − Abzug (Bad und Wände im Band, gemessen: Hotel 3,0 m², Wohnheim 1,3 m²) ≥ 12 m² mit 0,1 m² Reserve;
 * höchstens 1,25 Regelachsen
 */
const ROOM_MIN = 12.1;
const BAND_LOSS: Record<string, number> = { hotel: 3.0, student: 1.3 };
function minWidthFor(s: LodgingSegment, spec: LodgingSpec): number {
  if (!s.depth || s.depth <= 0) return 0;
  // Hotel (Dok. 121 §17): Zimmer = Modul − Bad (1,90 × min(2,40, Tiefe − 2,80), LODGING_BATH) – der feste Abzug von 3,0 m² ließ im
  // 5,1–5,35-m-Band Zimmer mit 3,06–3,1 m Breite und 11,3–11,7 m² zu
  // Wohnheim (unabhängige Prüfung 16.12.: Zeile 12 × 20 m, Zimmer 3,17 m breit im 4,9-m-Band mit 11,8 m²): ebenso das Bad
  // 1,65 × min(2,20, Tiefe − 2,80) statt pauschal 1,3 m²
  const loss = spec.use === 'hotel' ? 1.9 * Math.max(0, Math.min(2.4, s.depth - 2.8)) : spec.use === 'student' ? 1.65 * Math.max(0, Math.min(2.2, s.depth - 2.8)) : (BAND_LOSS[spec.use] ?? 3.0);
  return Math.min(spec.axis * 1.25, (ROOM_MIN + loss) / s.depth);
}

/** Zimmerzahl einer Strecke bei Regelachse: Breite bleibt zwischen 0,85 und 1,3 Achsen */
function roomsFor(len: number, axis: number, minW = 0): number {
  if (len < axis * 0.8) return 0;
  let n = Math.max(1, Math.round(len / axis));
  if (len / n < axis * 0.85 && n > 1) n--;
  while (len / n > axis * 1.3) n++;
  // nie unter 0,85 Achsen teilen (3,86 m bei Achse 2,90 → ein breites Zimmer statt zwei mit 1,93 m)
  if (n > 1 && len / n < axis * 0.85 - 1e-6) n--;
  // Mindestbreite aus der Bandtiefe (minWidthFor): lieber ein Zimmer weniger als Zimmer unter der Mindestfläche
  while (minW && n > 1 && len / n < minW - 1e-6) n--;
  // ein einzelnes Zimmer unter der Mindestbreite (Reststrecke 3,0 m im 5,1-m-Band → 11,7 m², Dok. 121 §17): Nebenfläche
  if (minW && n === 1 && len < minW - 1e-6) return 0;
  return n;
}

/**
 * Module je Strecke: Breiten in Achsrichtung (Summe = Streckenlänge) und Art. BF-Zimmer werden so verteilt, dass je Geschoss
 * mindestens `bfShare` der Zimmer barrierefrei sind – zuerst an Strecken mit Kernanschluss, dort am Kernende; die übrigen Zimmer
 * der Strecke werden schmaler (höchstens bis 0,85 Achsen). Zu kurze Strecken werden Nebenfläche (Etagenoffice).
 */
export function divideLodging(segs: readonly LodgingSegment[], spec: LodgingSpec): { widths: number[]; kinds: ModuleKind[] }[] {
  if (!segs.some((s) => s.scale !== undefined && Math.abs(s.scale - 1) > 1e-6)) return divideAtAxis(segs, spec);
  const eff = segs.map((s) => ({ ...s, len: s.len * (s.scale ?? 1) }));
  return divideAtAxis(eff, spec).map((d, i) => ({ ...d, widths: d.widths.map((w) => w / (segs[i]!.scale ?? 1)) }));
}

function divideAtAxis(segs: readonly LodgingSegment[], spec: LodgingSpec): { widths: number[]; kinds: ModuleKind[] }[] {
  const n = segs.map((s) => roomsFor(s.len, spec.axis, minWidthFor(s, spec)));
  const need = () => Math.ceil(n.reduce((a, b) => a + b, 0) * spec.bfShare - 1e-9);
  const bf = segs.map(() => 0);
  /** passt ein weiteres BF-Zimmer bei m Zimmern der Strecke? */
  const fits = (i: number, m: number) => {
    const k = bf[i]! + 1;
    if (k > m) return false;
    const rest = m - k;
    const left = segs[i]!.len - k * spec.bfAxis;
    // ganze Strecke barrierefrei: bis 10 % schmaler als die BF-Achse (4,40 → 3,96 m, Bewegungsfläche 1,50 m neben dem Bett bleibt)
    if (rest === 0) return segs[i]!.len / k >= spec.bfAxis * 0.9 - 1e-6 && segs[i]!.len / k <= spec.bfAxis * 1.3;
    const w = left / rest;
    // die schmaleren Regelzimmer halten die Mindestbreite aus der Bandtiefe (Dok. 121 §17: 3,06 m im 5,35-m-Band → 11,3 m²)
    return w >= Math.max(spec.axis * 0.85, minWidthFor(segs[i]!, spec)) - 1e-6 && w <= spec.axis * 1.3 + 1e-6;
  };
  const order = segs.map((_, i) => i).sort((a, b) => Number(!!segs[b]!.coreSide) - Number(!!segs[a]!.coreSide) || segs[b]!.len - segs[a]!.len);
  let placed = 0;
  // zuerst ohne Zimmerverlust; reicht das nicht, ersetzt ein BF-Zimmer ein Regelzimmer (eine Achse weniger)
  for (const drop of [false, true])
    for (let round = 0; placed < need() && round < 50; round++) {
      let progress = false;
      for (const i of order) {
        if (placed >= need()) break;
        if (fits(i, n[i]!)) {
          bf[i]!++;
          placed++;
          progress = true;
        } else if (drop && n[i]! >= 2 && fits(i, n[i]! - 1)) {
          n[i]!--;
          bf[i]!++;
          placed++;
          progress = true;
        }
      }
      if (!progress) break;
    }
  return segs.map((s, i) => {
    const m = n[i]!;
    if (m === 0) return s.len >= 1 ? { widths: [s.len], kinds: ['Service'] } : { widths: [], kinds: [] };
    const k = bf[i]!;
    const stdW = m - k > 0 ? (s.len - k * spec.bfAxis) / (m - k) : 0;
    const bfW = m - k > 0 ? spec.bfAxis : s.len / k;
    const kinds: ModuleKind[] = Array.from({ length: m }, () => 'Room');
    // BF-Zimmer ans Kernende (bei beiden Seiten abwechselnd), sonst an den Anfang
    const atEnd = s.coreSide === 'end';
    for (let j = 0; j < k; j++) {
      const idx = s.coreSide === 'both' ? (j % 2 === 0 ? Math.floor(j / 2) : m - 1 - Math.floor(j / 2)) : atEnd ? m - 1 - j : j;
      kinds[idx] = 'Room-BF';
    }
    return { widths: kinds.map((t) => (t === 'Room-BF' ? bfW : stdW)), kinds };
  });
}

/**
 * Nebenräume je Geschoss (Dok. 121, Dok. 123 §5, 15.12.2026): Hotel ein Etagenoffice (Wäsche, Reinigung) je Abschnitt ab 10 Zimmern, Wohnheim
 * Gemeinschaftsraum mit Küche ≈ 1 m² je Bewohner. Reicht die Fläche der Reststücke nicht, werden Regelzimmer am Kern zu Nebenräumen
 * (kurze Wege, Schacht nah). `depth`: Tiefe je Strecke (m). Ändert `div` in place.
 */
export function assignService(div: { widths: number[]; kinds: ModuleKind[] }[], segs: readonly LodgingSegment[], depth: readonly number[], spec: LodgingSpec): void {
  const rooms = div.reduce((s, d) => s + d.kinds.filter((k) => k !== 'Service').length, 0);
  // Hotel: je Abschnitt (Treppenhaus) ab 10 Zimmern ein Etagenoffice
  if (rooms < 10 && spec.servicePerRoom === 0) return;
  // Wohnheim: kleine Abschnitte (Vieleck-Ring mit 2 Zimmern je Abschnitt: jedes zweite Zimmer wurde Gemeinschaftsraum) bekommen keinen
  // eigenen – der Gemeinschaftsraum wird je Geschoss vergeben (lodgingRooms, officeBlocks)
  if (spec.servicePerRoom > 0 && rooms < 6) return;
  // Breite an der Strecke (Vieleck-Fächer: Trapezmodule sind an der Flurkante 2,2 m schmal, nach außen breiter – Achteck Ø 24 machte
  // sonst jedes zweite Wohnheimzimmer zum Gemeinschaftsraum, weil keines mitzählte)
  const svcW = 1.8;
  const svc = () => div.reduce((s, d, i) => s + d.kinds.reduce((t, k, j) => t + (k === 'Service' && d.widths[j]! >= svcW ? d.widths[j]! * depth[i]! : 0), 0), 0);
  const svcCount = () => div.reduce((s, d) => s + d.kinds.filter((k, j) => k === 'Service' && d.widths[j]! >= svcW).length, 0);
  const needArea = spec.servicePerRoom * rooms;
  // Kandidaten: Regelzimmer an Kernenden zuerst (erste/letzte Stelle einer Strecke mit Kern), dann beliebige Regelzimmer
  const cands: [number, number, number][] = [];
  div.forEach((d, i) => d.kinds.forEach((k, j) => {
    if (k !== 'Room') return;
    const cs = segs[i]!.coreSide;
    const atCore = (cs === 'start' || cs === 'both') && j === 0 ? 0 : (cs === 'end' || cs === 'both') && j === d.kinds.length - 1 ? 0 : 1;
    cands.push([atCore, i, j]);
  }));
  cands.sort((a, b) => a[0] - b[0]);
  for (const [, i, j] of cands) {
    if (svcCount() >= spec.serviceMin && svc() >= needArea - 1e-6) break;
    if (div.reduce((s, d) => s + d.kinds.filter((k) => k !== 'Service').length, 0) <= 1) break;
    div[i]!.kinds[j] = 'Service';
  }
}

/** Zimmerachse aus den Gebäudeeigenschaften (`lodgingAxis`, Raumprogramm Hotel/Wohnheim); nur plausible Werte 2,9–4,8 m */
export function lodgingAxisOf(properties: unknown): number | undefined {
  const v = (properties as { lodgingAxis?: unknown } | undefined)?.lodgingAxis;
  return typeof v === 'number' && Number.isFinite(v) && v >= 2.9 && v <= 4.8 ? v : undefined;
}

/** Achse der barrierefreien Zimmer aus den Gebäudeeigenschaften (`lodgingBfAxis`); 3,9–5,2 m (Bewegungsflächen DIN 18040-2 R) */
export function lodgingBfAxisOf(properties: unknown): number | undefined {
  const v = (properties as { lodgingBfAxis?: unknown } | undefined)?.lodgingBfAxis;
  return typeof v === 'number' && Number.isFinite(v) && v >= 3.9 && v <= 5.2 ? v : undefined;
}
