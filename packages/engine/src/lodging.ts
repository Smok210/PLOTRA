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
}

/** Richtwerte nach Dok. 121 §2.1/§2.2 */
const SPECS: Record<string, Omit<LodgingSpec, 'use'>> = {
  hotel: { axis: 3.6, bfAxis: 4.4, bfShare: 0.1, corridor: 1.8, minDepth: 3.0, lobby: true },
  student: { axis: 3.45, bfAxis: 4.2, bfShare: 0.1, corridor: 2.5, minDepth: 3.0, lobby: false },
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
}

/** Zimmerzahl einer Strecke bei Regelachse: Breite bleibt zwischen 0,85 und 1,3 Achsen */
function roomsFor(len: number, axis: number): number {
  if (len < axis * 0.8) return 0;
  let n = Math.max(1, Math.round(len / axis));
  if (len / n < axis * 0.85 && n > 1) n--;
  while (len / n > axis * 1.3) n++;
  return n;
}

/**
 * Module je Strecke: Breiten in Achsrichtung (Summe = Streckenlänge) und Art. BF-Zimmer werden so verteilt, dass je Geschoss
 * mindestens `bfShare` der Zimmer barrierefrei sind – zuerst an Strecken mit Kernanschluss, dort am Kernende; die übrigen Zimmer
 * der Strecke werden schmaler (höchstens bis 0,85 Achsen). Zu kurze Strecken werden Nebenfläche (Etagenoffice).
 */
export function divideLodging(segs: readonly LodgingSegment[], spec: LodgingSpec): { widths: number[]; kinds: ModuleKind[] }[] {
  const n = segs.map((s) => roomsFor(s.len, spec.axis));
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
    return w >= spec.axis * 0.85 - 1e-6 && w <= spec.axis * 1.3 + 1e-6;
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
