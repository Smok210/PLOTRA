// Eingezogene Loggien im Grundriss zeichnen (planBalcony.ts, Fassadenwerkzeug): über der Zeichnung des Plans. Die Loggia deckt die
// Fassadenwand und den Raum dahinter in ihrer Breite ab; gezeichnet werden Rück- und Seitenwände, die Brüstung in der Außenebene und
// die Türen (die Fenstertüren des Modells, an die Rückwand versetzt).
import { fpModelToBuilding, fpWallPoint, parseFpModel, type FpModel, type FpVariant, type PtM } from './floorPlanDto';
import { balconyStretch, balconyWindows, isRecess, loggiaProject, loggiaWall, wallOutside } from '@plotra/planedit/planBalcony';

export interface LoggiaDrawing {
  id: string;
  /** Bodenfläche der Loggia samt der abgedeckten Fassadenwand (weiß) */
  floor: PtM[];
  /** neue Wände (Rückwand, Seitenwände): gefüllt wie Außenwände */
  walls: PtM[][];
  /** dieselben Wände mit ihrer Rolle (Editor: Rückwand → Tiefe, Seitenwand a/b → Breite, planBalcony loggiaResize) */
  edges: { ring: PtM[]; edge: 'back' | 'a' | 'b' | 'front'; /** nur Griff, keine Wand (bündige Seite, Vorderkante) */ grip?: boolean }[];
  /** weißer Streifen vor der Außenfläche: deckt die Kontur der abgedeckten Fassadenwand (Teil-Loggia: Boden deckt sie, null) */
  cover: PtM[] | null;
  /** Kanten ohne eigene Seitenwand (bündig an der Raumwand): Schnitt durch die Außenwand und Raumwandkante, die die Bodenfläche
   *  sonst halb überdeckt (Nutzer 13.12.2026: „Außenwände … korrekt dargestellt und mit Kontur“) */
  cuts: [PtM, PtM][];
  /** Brüstung als Linienzug: in der Außenebene bzw. bei der Teil-Loggia um die Auskragung herum */
  parapet: PtM[];
  /** Türen in der Rückwand: Öffnung (weiß) und Glaslinie */
  doors: { gap: PtM[]; glass: [PtM, PtM]; /** Laibungen: Wandkanten quer an beiden Enden der Öffnung (Nutzer 13.12.2026) */ jambs: [PtM, PtM][]; /** Fenster(tür) des Modells (auf der Fassadenwand geführt) */ windowId: string }[];
  /** Mitte für das Schild */
  at: PtM;
  areaM2: number;
}

/** Zeichnung der eingezogenen Loggien eines Teilstücks, gebäudelokal */
export function loggiaDrawings(part: FpModel): LoggiaDrawing[] {
  const out: LoggiaDrawing[] = [];
  for (const b of part.balconies) {
    if (!isRecess(b)) continue;
    const w = part.walls.find((x) => x.id === b.facadeWallId);
    if (!w) continue;
    const o = wallOutside(part, w);
    const th = loggiaWall(w);
    const B = (t: number, off: number): PtM => fpModelToBuilding(part.frame, fpWallPoint(w, t, off));
    const front = (o * w.thickness) / 2;
    const back = front - o * b.depth;
    // Teil-Loggia: Vorderkante vor der Außenfläche (Auskragung wie ein Balkon)
    const pr = loggiaProject(b), outer = front + o * pr;
    const t0 = b.t - b.width / 2, t1 = b.t + b.width / 2;
    const rect = (ta: number, tb: number, oa: number, ob: number): PtM[] => [B(ta, oa), B(tb, oa), B(tb, ob), B(ta, ob)];
    const s = balconyStretch(part, b);
    const sideA = !s || t0 > s[0] + 0.05, sideB = !s || t1 < s[1] - 0.05;
    const edges: LoggiaDrawing['edges'] = [{ ring: rect(t0 - (sideA ? th : 0), t1 + (sideB ? th : 0), back, back - o * th), edge: 'back' }];
    if (sideA) edges.push({ ring: rect(t0 - th, t0, front, back), edge: 'a' });
    if (sideB) edges.push({ ring: rect(t1, t1 + th, front, back), edge: 'b' });
    const walls = edges.map((e) => e.ring);
    // bündige Seite ohne eigene Wand (raumbreite Loggia): schmaler Griff innen an der Kante, damit die Breite trotzdem ziehbar ist
    const grip = Math.min(0.2, (t1 - t0) / 4);
    if (!sideA) edges.push({ ring: rect(t0, t0 + grip, front, back), edge: 'a', grip: true });
    if (!sideB) edges.push({ ring: rect(t1 - grip, t1, front, back), edge: 'b', grip: true });
    // Vorderkante: nach außen ziehen → Auskragung (Nutzer 13.12.2026: „halb Loggia halb Balkon“)
    edges.push({ ring: rect(t0, t1, outer, outer - o * Math.min(0.2, (b.depth + pr) / 4)), edge: 'front', grip: true });
    const doors = balconyWindows(part, b).map((f) => ({
      gap: rect(f.t - f.width / 2, f.t + f.width / 2, back + o * 0.01, back - o * (th + 0.01)),
      glass: [B(f.t - f.width / 2, back - (o * th) / 2), B(f.t + f.width / 2, back - (o * th) / 2)] as [PtM, PtM],
      jambs: [f.t - f.width / 2, f.t + f.width / 2].map((t) => [B(t, back), B(t, back - o * th)] as [PtM, PtM]),
      windowId: f.id,
    }));
    const cuts: [PtM, PtM][] = [...(sideA ? [] : [t0]), ...(sideB ? [] : [t1])].map((t) => [B(t, front), B(t, back)]);
    const parapet = pr > 0.005 ? [B(t0, front), B(t0, outer), B(t1, outer), B(t1, front)] : [B(t0, front - o * 0.06), B(t1, front - o * 0.06)];
    out.push({ id: b.id, floor: rect(t0, t1, outer, back), cover: pr > 0.005 ? null : rect(t0, t1, front + o * 0.03, front), cuts, walls, edges, parapet, doors, at: B(b.t, (outer + back) / 2), areaM2: Math.round(b.width * (b.depth + pr) * 100) / 100 });
  }
  return out;
}

/** Loggien aller Teilstücke einer Variante (leer ohne Modell bzw. ohne eingezogene Loggia) */
export function variantLoggias(v: Pick<FpVariant, 'model'>): LoggiaDrawing[] {
  const m = v.model as FpModel[] | undefined;
  if (!Array.isArray(m) || !m.some((p) => p.balconies?.some((b) => b.recess))) return [];
  return (parseFpModel(v) ?? []).flatMap(loggiaDrawings);
}
