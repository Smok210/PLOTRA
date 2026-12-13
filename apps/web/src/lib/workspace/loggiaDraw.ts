// Eingezogene Loggien im Grundriss zeichnen (planBalcony.ts, Fassadenwerkzeug): über der Zeichnung des Plans. Die Loggia deckt die
// Fassadenwand und den Raum dahinter in ihrer Breite ab; gezeichnet werden Rück- und Seitenwände, die Brüstung in der Außenebene und
// die Türen (die Fenstertüren des Modells, an die Rückwand versetzt).
import { fpModelToBuilding, fpWallPoint, parseFpModel, type FpModel, type FpVariant, type PtM } from './floorPlanDto';
import { balconyWindows, isRecess, loggiaFloorArea, loggiaProject, loggiaQuad, loggiaSides, loggiaWall, offsetRing, wallOutside, type LoggiaPt } from '@plotra/planedit/planBalcony';

/** greifbare Teile einer eingezogenen Loggia */
export type LoggiaEdge = 'back' | 'a' | 'b' | 'front' | 'ca' | 'cb';

export interface LoggiaDrawing {
  id: string;
  /** Bodenfläche der Loggia samt der abgedeckten Fassadenwand (weiß) */
  floor: PtM[];
  /** neue Wände (Rückwand, Seitenwände): gefüllt wie Außenwände */
  walls: PtM[][];
  /** dieselben Wände mit ihrer Rolle (Editor: Rückwand → Tiefe, Seitenwand a/b → Breite, planBalcony loggiaResize; hintere Ecke
   *  ca/cb → schräg, loggiaCorner) */
  edges: { ring: PtM[]; edge: LoggiaEdge; /** nur Griff, keine Wand (bündige Seite, Vorderkante, Ecke) */ grip?: boolean }[];
  /** hintere Ecken (Griffpunkte zum Schrägstellen) */
  corners: { edge: 'ca' | 'cb'; at: PtM }[];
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
    // Wandkoordinaten: t längs der Fassadenwand, d Tiefe nach innen ab Außenkante (schräge Loggia: hintere Ecken versetzt)
    const P = ([t, d]: LoggiaPt): PtM => B(t, front - o * d);
    const Q = loggiaQuad(b);
    // Teil-Loggia: Vorderkante vor der Außenfläche (Auskragung wie ein Balkon)
    const pr = loggiaProject(b);
    const t0 = b.t - b.width / 2, t1 = b.t + b.width / 2;
    const [sideA, sideB] = loggiaSides(part, b);
    // Wände auf Gehrung: Rückwand und eigene Seitenwände um die Wandstärke nach außen versetzt
    const E = offsetRing(Q, [0, sideB ? th : 0, th, sideA ? th : 0]);
    const edges: LoggiaDrawing['edges'] = [{ ring: [Q[3]!, Q[2]!, E[2]!, E[3]!].map(P), edge: 'back' }];
    if (sideA) edges.push({ ring: [Q[0]!, Q[3]!, E[3]!, E[0]!].map(P), edge: 'a' });
    if (sideB) edges.push({ ring: [Q[1]!, Q[2]!, E[2]!, E[1]!].map(P), edge: 'b' });
    const walls = edges.map((e) => e.ring);
    // bündige Seite ohne eigene Wand (raumbreite Loggia): schmaler Griff innen an der Kante, damit die Breite trotzdem ziehbar ist
    const grip = Math.min(0.2, (t1 - t0) / 4);
    if (!sideA) { const G = offsetRing(Q, [0, 0, 0, -grip]); edges.push({ ring: [Q[0]!, Q[3]!, G[3]!, G[0]!].map(P), edge: 'a', grip: true }); }
    if (!sideB) { const G = offsetRing(Q, [0, -grip, 0, 0]); edges.push({ ring: [Q[1]!, Q[2]!, G[2]!, G[1]!].map(P), edge: 'b', grip: true }); }
    // Vorderkante: nach außen ziehen → Auskragung (Nutzer 13.12.2026: „halb Loggia halb Balkon“)
    const fg = Math.min(0.2, (b.depth + pr) / 4);
    edges.push({ ring: ([[t0, -pr], [t1, -pr], [t1, -pr + fg], [t0, -pr + fg]] as LoggiaPt[]).map(P), edge: 'front', grip: true });
    // hintere Ecken: ziehen macht die Loggia schräg (Nutzer 13.12.2026); über den Wänden, damit sie greifbar bleiben
    const cg = 0.22;
    const corners: LoggiaDrawing['corners'] = [{ edge: 'ca', at: P(Q[3]!) }, { edge: 'cb', at: P(Q[2]!) }];
    for (const [edge, c] of [['ca', Q[3]!], ['cb', Q[2]!]] as const) edges.push({ ring: ([[c[0] - cg, c[1] - cg], [c[0] + cg, c[1] - cg], [c[0] + cg, c[1] + cg], [c[0] - cg, c[1] + cg]] as LoggiaPt[]).map(P), edge, grip: true });
    // Türen in der (ggf. schrägen) Rückwand: an ihrer Lage längs der Fassade auf die Rückwand projiziert
    const bu: LoggiaPt = [Q[2]![0] - Q[3]![0], Q[2]![1] - Q[3]![1]];
    const bl = Math.hypot(bu[0], bu[1]) || 1;
    const u: LoggiaPt = [bu[0] / bl, bu[1] / bl], n: LoggiaPt = [-u[1], u[0]];
    const on = (t: number): LoggiaPt => { const k = Math.abs(bu[0]) > 1e-9 ? (t - Q[3]![0]) / bu[0] : 0.5; return [Q[3]![0] + bu[0] * k, Q[3]![1] + bu[1] * k]; };
    const mv = (p: LoggiaPt, a: number, c: number): LoggiaPt => [p[0] + u[0] * a + n[0] * c, p[1] + u[1] * a + n[1] * c];
    const doors = balconyWindows(part, b).map((f) => {
      const c = on(f.t), h = f.width / 2;
      return {
        gap: [mv(c, -h, -0.01), mv(c, h, -0.01), mv(c, h, th + 0.01), mv(c, -h, th + 0.01)].map(P),
        glass: [P(mv(c, -h, th / 2)), P(mv(c, h, th / 2))] as [PtM, PtM],
        jambs: [-h, h].map((a) => [P(mv(c, a, 0)), P(mv(c, a, th))] as [PtM, PtM]),
        windowId: f.id,
      };
    });
    const cuts: [PtM, PtM][] = [...(sideA ? [] : [[Q[0]!, Q[3]!]]), ...(sideB ? [] : [[Q[1]!, Q[2]!]])].map(([a, c]) => [P(a as LoggiaPt), P(c as LoggiaPt)]);
    const parapet = pr > 0.005 ? [B(t0, front), B(t0, front + o * pr), B(t1, front + o * pr), B(t1, front)] : [B(t0, front - o * 0.06), B(t1, front - o * 0.06)];
    const floor = pr > 0.005 ? ([[t0, -pr], [t1, -pr], Q[1]!, Q[2]!, Q[3]!, Q[0]!] as LoggiaPt[]).map(P) : Q.map(P);
    const mid: LoggiaPt = [(Q[0]![0] + Q[1]![0] + Q[2]![0] + Q[3]![0]) / 4, (-pr + (Q[2]![1] + Q[3]![1]) / 2) / 2];
    out.push({ id: b.id, floor, cover: pr > 0.005 ? null : [B(t0, front + o * 0.03), B(t1, front + o * 0.03), B(t1, front), B(t0, front)], cuts, walls, edges, corners, parapet, doors, at: P(mid), areaM2: Math.round(loggiaFloorArea(b) * 100) / 100 });
  }
  return out;
}

/** Loggien aller Teilstücke einer Variante (leer ohne Modell bzw. ohne eingezogene Loggia) */
export function variantLoggias(v: Pick<FpVariant, 'model'>): LoggiaDrawing[] {
  const m = v.model as FpModel[] | undefined;
  if (!Array.isArray(m) || !m.some((p) => p.balconies?.some((b) => b.recess))) return [];
  return (parseFpModel(v) ?? []).flatMap(loggiaDrawings);
}
