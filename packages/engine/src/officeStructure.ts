/**
 * Zonenstruktur eines geknickten Büroflügels aus der Kontur (Nutzer 17.12.2026: „komplexere Baukörper, die nicht im rechten Winkel
 * verbunden sind, sauber trennen … Es sollte immer um die Breite der äußeren Zone eingerückt der Flur verlaufen. Erst die Struktur
 * aufbauen und dann die Räume abtrennen.“).
 *
 * Bisher plante jeder gerade Schenkel (Strip) seine Zonen für sich, im Knoten überlappten die Strips und der Knoten wurde für den
 * rechten Winkel nachgeflickt (officeKnotLanes) – an stumpfen und spitzen Knicken liefen Flure in Bürozonen, Kerne saßen im Flur, Räume
 * überlappten. Hier entsteht die Struktur zuerst und für den ganzen Flügel:
 *
 * 1. Fluchtlinien: jede Zonengrenze (Fassade, Arbeitszone/Flur, Flur/Mittelzone …) ist die Mittellinie im festen Querabstand y – also
 *    die Fassade um die Tiefe der äußeren Zone eingerückt. Zwei Schenkel treffen sich auf der Winkelhalbierenden des Knicks: alle
 *    Fluchtlinien schneiden sich dort (Gehrung), der Flur läuft ohne Versatz um den Knick.
 * 2. Zonen: je Schenkel und Zonenband ein Viereck zwischen zwei Fluchtlinien, an den Knicken auf der Winkelhalbierenden geschnitten
 *    (Trapez), an Giebeln rechtwinklig.
 * 3. Kerne (Treppenraum, Aufzug, WC) nach dem Rettungsweg längs der Flurachse, als Rechteck im geraden Teil eines Schenkels – in der
 *    Mittelzone, sonst als Kernbucht in der Arbeitszone der Innenseite (dunkle Hofseite); Stützen im Konstruktionsraster.
 * 4. Mieteinheiten ≤ 400 m² auf den geraden Teilen; die Räume teilt danach officeRooms.ts aus den Zonen ab (Achsraster je Fassade,
 *    das letzte Feld am Knick nimmt die Gehrung als Trapez auf).
 *
 * Alles gebäudelokal in Metern; y > 0 links der Laufrichtung.
 */
import type { OfficeZoneKind } from './office.js';

type V = { x: number; y: number };

export interface StructureBand {
  y0: number;
  y1: number;
  kind: OfficeZoneKind;
}

export interface StructureZone {
  quad: V[];
  kind: OfficeZoneKind;
  seg: number;
  unit: number;
  /** Flügelrichtung (Grad 0–180) */
  axis: number;
  /** Eckfeld eines Knicks */
  corner?: boolean;
  /** Gemeinschaftsraum in der spitzen Außenecke (Nutzer 17.12.2026: „Gemeinschaftsraum“) */
  common?: boolean;
  /** Nebenraum am Knick (Fünfeck) */
  knot?: boolean;
  /** Fläche innerhalb der Außenwände (m²) */
  area: number;
}

export interface StructureCore {
  quad: V[];
  seg: number;
  /** Lage längs der Flurachse (Bogenlänge der Mittellinie) */
  s0: number;
  s1: number;
  /** Eckkern (Nutzer 17.12.2026): Aufsatz über dem Kernrechteck bis an die einspringende Ecke, abgeschrägt an der ersten Zimmerwand des
   * zweiten Schenkels – Kernumriss ist ein Fünfeck ohne spitze Winkel in den Räumen daneben */
  annex?: V[];
}

export interface StructureUnit {
  /** Rettungsweg vom entferntesten Ende bis zum nächsten Kern (m), −1 ohne Kern */
  route: number;
  /** kein Kern in oder am Rand der Einheit (notwendiger Flur) */
  noCore: boolean;
}

export interface OfficeStructure {
  zones: StructureZone[];
  cores: StructureCore[];
  /** Stützenquadrate */
  columns: V[][];
  units: StructureUnit[];
  /** Schenkel: Ursprung, Richtung, Normale (links), Länge – für Teilungen längs der Zonen (Hotelzimmer) */
  frames: { o: V; e: V; n: V; L: number }[];
}

export interface StructureInput {
  centerline: readonly V[];
  /** Gebäudetiefe (Außenkante zu Außenkante) */
  width: number;
  outerWall: number;
  /** Zonenbänder quer (y von −w/2 bis w/2, äußere Bänder bis an die Fassade) */
  bands: readonly StructureBand[];
  startGable: boolean;
  endGable: boolean;
  /** Konstruktionsraster längs (m) */
  bay: number;
  /** Stützenquerschnitt (m) */
  column: number;
  /** Rettungsweg längs bis zum Kern (m): freie Enden höchstens so weit, Kerne höchstens doppelt so weit auseinander */
  reach: number;
  /** Kernabstand (Mitte zu Mitte) zwischen zwei Kernen höchstens (m); Vorgabe 2·reach. Zwischen zwei Treppenräumen ist der Flur keine
   *  Sackgasse: maßgeblich sind 35 m von jeder Stelle bis zum Treppenraum (MBO § 35), also rund 28 m längs je Seite */
  reachBetween?: number;
  /** Mieteinheiten längs einer Strecke (officeUnits) */
  units: (len: number, depth: number) => number[];
  /** Mittelzone, ab der ein Kern dort statt als Bucht liegt (m) */
  midCoreMin: number;
  /** Kernbreite quer in der Mittelzone (m), höchstens die Mittelzonenbreite */
  midCoreDepth: number;
  /** Eckfeld ab dieser Breite je Schenkel (Tiefe · tan(φ/2), m), sonst Gehrung bis an die Fassade */
  kiteMin: number;
  /** größter Knick (Drehung, Grad), den die Struktur plant */
  maxTurnDeg?: number;
  /** Eckfeld auch an der Außenseite (Eckraum mit zwei Fassaden, Büro); false: außen Gehrung bis an die Fassade (Hotel – das äußere
   * Eckfeld berührte den Flur nur in einem Punkt, ein Zimmer dort hätte keine Tür) */
  kiteOuter?: boolean;
  /** Flur läuft an Knicks ab dieser Drehung (Grad) gerade durch bis an die Fassade (nur Zweibund: ein Flurband). Nutzer 17.12.2026:
   * keine riesigen Eckeinheiten, Flur belichtet und belüftet, jeder Raum erschlossen; keine Innenwand auf der Winkelhalbierenden */
  throughMinDeg?: number;
  /** Treppenkern in der Innenecke ab dieser Drehung (Grad, nur an durchlaufenden Knicks). Nutzer 17.12.2026: Kern in die dunkle Innenecke,
   * Fassade frei für Räume mit Tageslicht; ein Rechteck (Kernbreite = bay, Tiefe = inneres Band), am Schenkel vor dem Knick ausgerichtet,
   * reicht bis an den Flur des zweiten Schenkels – kleinere Winkel: der Kern belegt etwas Innenfassade, größere: Restkeil wird Nebenraum */
  cornerCoreMinDeg?: number;
}

/** Dreieck als Viereck (Mittelpunkt der längsten Kante): die Leser der Raumprismen (boxQuads) erwarten vier Ecken */
function quad4(r: V[]): V[] {
  if (r.length !== 3) return r;
  let k = 0, best = -1;
  for (let i = 0; i < 3; i++) { const d = Math.hypot(r[(i + 1) % 3]!.x - r[i]!.x, r[(i + 1) % 3]!.y - r[i]!.y); if (d > best) { best = d; k = i; } }
  const a = r[k]!, b = r[(k + 1) % 3]!;
  return [...r.slice(0, k + 1), { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, ...r.slice(k + 1)];
}

/** Vieleck an der Halbebene a·x + b·y ≤ c abschneiden (Sutherland–Hodgman) */
function clipHalf(r: readonly V[], a: number, b: number, c: number): V[] {
  const out: V[] = [];
  for (let i = 0; i < r.length; i++) {
    const p = r[i]!, q = r[(i + 1) % r.length]!;
    const fp = a * p.x + b * p.y - c, fq = a * q.x + b * q.y - c;
    if (fp <= 1e-9) out.push(p);
    if ((fp < -1e-9 && fq > 1e-9) || (fp > 1e-9 && fq < -1e-9)) {
      const u = fp / (fp - fq);
      out.push({ x: p.x + (q.x - p.x) * u, y: p.y + (q.y - p.y) * u });
    }
  }
  return out.filter((p, i) => Math.hypot(p.x - out[(i + 1) % out.length]!.x, p.y - out[(i + 1) % out.length]!.y) > 1e-4);
}

const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y });
const len = (a: V): number => Math.hypot(a.x, a.y);
const add = (a: V, b: V): V => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: V, s: number): V => ({ x: a.x * s, y: a.y * s });
const unit = (a: V): V => { const l = Math.hypot(a.x, a.y) || 1; return { x: a.x / l, y: a.y / l }; };

export function ringArea(r: readonly V[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!, b = r[(i + 1) % r.length]!;
    s += a.x * b.y - b.x * a.y;
  }
  return Math.abs(s) / 2;
}

/** Flurseite des Gemeinschaftsraums in der spitzen Ecke (m): Platz für Tür und Garderobe */
const TIP_DOOR = 3.6;

export function officeStructure(inp: StructureInput): OfficeStructure | null {
  const cl = inp.centerline;
  const m = cl.length - 1;
  if (m < 1) return null;
  const w = inp.width;
  const segs = Array.from({ length: m }, (_, i) => {
    const d = sub(cl[i + 1]!, cl[i]!);
    const L = len(d);
    const e = { x: d.x / (L || 1), y: d.y / (L || 1) };
    return { o: cl[i]!, e, n: { x: -e.y, y: e.x }, L };
  });
  if (segs.some((s) => s.L < 1e-3)) return null;
  // Gehrung am Knick j (zwischen Schenkel j−1 und j): tan(φ/2), φ = Drehung (links positiv)
  const k = Array.from({ length: m + 1 }, (_, j) => {
    if (j === 0 || j === m) return 0;
    const a = segs[j - 1]!.e, b = segs[j]!.e;
    const phi = Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y);
    return Math.tan(phi / 2);
  });
  const maxTurn = ((inp.maxTurnDeg ?? 150) * Math.PI) / 180;
  if (k.some((t) => Math.abs(2 * Math.atan(t)) > maxTurn + 1e-9)) return null;
  // Durchlaufender Flur am Knick j: der Flur von Schenkel j−1 läuft gerade bis an die Außenfassade von Schenkel j (Fenster am Flurende),
  // Schenkel j beginnt an der inneren Flurkante; die innere Ecke wird ein eigenes Feld (Nebenraum). Alle Grenzen liegen auf Fluchten
  // der Fassaden bzw. des Flurs, keine auf der Winkelhalbierenden.
  const corrBands = inp.bands.filter((b) => b.kind === 'Corridor').sort((p, q) => p.y0 - q.y0);
  const phi = k.map((t) => 2 * Math.atan(t));
  const thr = phi.map((f, j) => corrBands.length > 0 && j > 0 && j < m && inp.throughMinDeg !== undefined && Math.abs(f) >= (inp.throughMinDeg * Math.PI) / 180 - 1e-9);
  const sgn = (j: number) => (phi[j]! > 0 ? 1 : -1);
  // Innenkante des äußeren (yco) und des inneren Flurs (yci) am Knick j; Dreibund: dazwischen Mittelzone und zweiter Flur
  const yco = (j: number) => (sgn(j) > 0 ? corrBands[0]!.y1 : corrBands[corrBands.length - 1]!.y0);
  const yci = (j: number) => (sgn(j) > 0 ? corrBands[corrBands.length - 1]!.y1 : corrBands[0]!.y0);
  // 0: außen bis einschließlich äußerem Flur, 1: bis einschließlich innerem Flur, 2: jenseits des inneren Flurs
  const part = (j: number, b: StructureBand) =>
    sgn(j) > 0 ? (b.y1 <= yco(j) + 1e-6 ? 0 : b.y1 <= yci(j) + 1e-6 ? 1 : 2) : b.y0 >= yco(j) - 1e-6 ? 0 : b.y0 >= yci(j) - 1e-6 ? 1 : 2;
  // Lage längs Schenkel j−1, an der seine Linie y = a die Linie y' = b von Schenkel j schneidet (bzw. längs Schenkel j)
  const XI = (j: number, a: number, b: number) => segs[j - 1]!.L + (a * Math.cos(phi[j]!) - b) / Math.sin(phi[j]!);
  const XJ = (j: number, b: number, a: number) => (a - b * Math.cos(phi[j]!)) / Math.sin(phi[j]!);
  // Eckkern am Knick j (Lage längs Schenkel j−1): rechte Kante am Flur des Schenkels j, Breite bay
  // Unter 90° (Nutzer 17.12.2026, Skizze: „keine dreieckigen Räume oder Räume mit spitzen Innenwinkeln“): der Kern ist ein Fünfeck – Rechteck
  // vom Flur bis zur Höhe yq, darüber ein Aufsatz bis an die einspringende Ecke, abgeschrägt an der ersten Zimmerwand des zweiten Schenkels
  // (rechtwinklig zu ihm durch die Ecke). Die Zimmer des zweiten Schenkels beginnen an dieser Wand (Rechtecke), der Keil zwischen Kern und
  // Flur des zweiten Schenkels gehört zum Flur. Gilt mit und ohne durchlaufenden Flur.
  const cc: ({ xl: number; xr: number; vx: number; y0: number; y1: number; yb0: number; yb1: number; annex?: V[]; pent: boolean; wallX?: number } | null)[] = phi.map((f, j) => {
    if (j <= 0 || j >= m || !corrBands.length || inp.cornerCoreMinDeg === undefined || Math.abs(f) < (inp.cornerCoreMinDeg * Math.PI) / 180 - 1e-9) return null;
    const pent = Math.abs(f) < (89.5 * Math.PI) / 180;
    if (!pent && !thr[j]) return null;
    const yin = (sgn(j) * w) / 2, yc = yci(j);
    // Kern neben der Ecke (Nutzer 17.12.2026 nach den Referenzen Dudler/Kleihues: Kerne nie in den Knick): Rechteck im inneren Band des
    // Schenkels vor dem Knick, rechte Kante rechtwinklig durch die einspringende Ecke V; das innere Band des zweiten Schenkels beginnt
    // rechtwinklig an V (wallX); dazwischen bleibt der Flurplatz am Knick (an der Innenfassade belichtet)
    void pent;
    const vx = XI(j, yin, yin), xr = vx;
    let xl = vx - inp.bay;
    // sehr spitzer Knick am ersten Schenkel (150°: die Innenecke liegt kurz hinter dem Giebel): der Kern reicht bis an den Giebel statt
    // eines schmalen Reststreifens; sonst braucht der Schenkel davor einen geraden Teil
    if (xl < 4 && j === 1 && inp.startGable && vx >= inp.bay - 1e-6 && vx <= inp.bay + 4) xl = 0;
    if (xl < 4 && xl !== 0) return null;
    return { xl, xr, vx, y0: Math.min(yc, yin), y1: Math.max(yc, yin), yb0: Math.min(yc, yin), yb1: Math.max(yc, yin), pent: false, wallX: XJ(j, yin, yin) };
  });
  // Kernzahl nach dem Rettungsweg (Nutzer 17.12.2026: „nur so viele Kerne wie nötig“): freie Enden ≤ reach, zwischen Kernen ≤ reachBetween.
  // Ein Eckkern bleibt, wenn er keinen Kern extra kostet (die dunkle Innenecke ist der beste Platz für den Kern); kostet er einen, entfällt
  // er und die Kerne verteilen sich gleichmäßig. Ab 130° Knick bleibt er immer (die Spitze braucht ihn).
  const rE = inp.reach, rB = inp.reachBetween ?? 2 * inp.reach;
  const offA: number[] = [];
  segs.reduce((acc, s0, i) => ((offA[i] = acc), acc + s0.L), 0);
  const a0A = inp.startGable ? inp.outerWall : 0, b0A = offA[m - 1]! + segs[m - 1]!.L - (inp.endGable ? inp.outerWall : 0);
  const endNeed = (g: number) => (g <= rE + 1e-6 ? 0 : Math.ceil((g - rE) / rB - 1e-9));
  const midNeed = (g: number) => Math.max(0, Math.ceil(g / rB - 1e-9) - 1);
  const coreCount = (fixed: number[]): number => {
    const L = b0A - a0A;
    if (!fixed.length) return L <= 2 * rE + 1e-6 ? 1 : 1 + Math.ceil((L - 2 * rE) / rB - 1e-9);
    const f = [...fixed].sort((p, q) => p - q);
    let n = f.length + endNeed(f[0]! - a0A) + endNeed(b0A - f[f.length - 1]!);
    for (let r = 1; r < f.length; r++) n += midNeed(f[r]! - f[r - 1]!);
    return n;
  };
  const ccS = (j: number) => offA[j - 1]! + (cc[j]!.xl + cc[j]!.xr) / 2;
  for (let guard = 0; guard < m; guard++) {
    const opt = cc.map((c, j) => (c && Math.abs(phi[j]!) < (130 * Math.PI) / 180 - 1e-9 ? j : -1)).filter((j) => j > 0);
    if (!opt.length) break;
    const cur = coreCount(cc.flatMap((c, j) => (c ? [ccS(j)] : [])));
    // den Eckkern weglassen, der die meisten Kerne spart
    let best = { j: -1, n: cur };
    for (const j of opt) {
      const n = coreCount(cc.flatMap((c, jj) => (c && jj !== j ? [ccS(jj)] : [])));
      if (n < best.n) best = { j, n };
    }
    if (best.j < 0) break;
    cc[best.j] = null;
  }
  // Außenecke bei durchlaufendem Flur unter 90° (Nutzer 17.12.2026, Skizze 66°): die Zimmer beider Schenkel enden rechtwinklig – das letzte
  // Zimmer vor dem Knick an der Außenecke (mit Zwickel bis zur Wand rechtwinklig zur zweiten Fassade), die Zimmer danach an einer Wand
  // rechtwinklig zum zweiten Schenkel; die Keile dazwischen weiten das Flurende bis an die Fassade
  const outerFix = (j: number) => thr[j] && Math.abs(phi[j]!) < (89.5 * Math.PI) / 180;
  // spitzer Knick: die Zimmer des zweiten Schenkels über dem durchlaufenden Flur beginnen rechtwinklig an der Ecke Q2 (Flurkante × Flurkante),
  // der Keil bis zur Fassade wird Flurende
  const outerAcute = (j: number) => thr[j] && Math.abs(phi[j]!) > (90.5 * Math.PI) / 180;
  const ycOut = (j: number) => (sgn(j) > 0 ? corrBands[0]!.y0 : corrBands[corrBands.length - 1]!.y1);
  const outerWork = (j: number, b: StructureBand) => b.kind === 'Work' && part(j, b) === 0 && (sgn(j) > 0 ? b.y1 <= ycOut(j) + 1e-6 : b.y0 >= ycOut(j) - 1e-6);
  const xG = (j: number) => {
    const yo = (-sgn(j) * w) / 2, G = { x: XI(j, yco(j), yo), y: yco(j) };
    const a = segs[j - 1]!, bb = segs[j]!;
    const W = { x: a.o.x + a.e.x * G.x + a.n.x * G.y, y: a.o.y + a.e.y * G.x + a.n.y * G.y };
    return (W.x - bb.o.x) * bb.e.x + (W.y - bb.o.y) * bb.e.y;
  };
  // spitze Außenecke: die Zimmer des ersten Schenkels enden rechtwinklig eine Raumbreite vor der Stelle, an der der Flur die Fassade des
  // zweiten Schenkels trifft; der Rest bis in die Spitze ist der Gemeinschaftsraum – mit einer ganzen Raumbreite am Flur (Tür)
  const tipX = (j: number) => XI(j, ycOut(j), (-sgn(j) * w) / 2) - TIP_DOOR;
  const xQ2 = (j: number) => {
    const a = segs[j - 1]!, bb = segs[j]!, y2 = yco(j), x2 = XI(j, y2, ycOut(j));
    const W = { x: a.o.x + a.e.x * x2 + a.n.x * y2, y: a.o.y + a.e.y * x2 + a.n.y * y2 };
    return (W.x - bb.o.x) * bb.e.x + (W.y - bb.o.y) * bb.e.y;
  };
  // Schenkel i: Anfang bei x = y·k_i (Knick) bzw. 0 (Giebel/Fuge), Ende bei x = L − y·k_{i+1}
  const xs = (i: number, y: number): number => y * k[i]!;
  const xe = (i: number, y: number): number => segs[i]!.L - y * k[i + 1]!;
  // Anfang/Ende eines Bandes (an durchlaufenden Knicks je Band verschieden); inset: Fassadenseite um die Wandstärke eingerückt
  const endX = (i: number, y: number, b: StructureBand | null, inset = false): number => {
    const j = i + 1;
    if (b && cc[j] && part(j, b) === 2) return cc[j]!.xl;
    if (b && j < m && outerFix(j) && outerWork(j, b)) return XI(j, (-sgn(j) * w) / 2, (-sgn(j) * w) / 2);
    if (b && j < m && outerAcute(j) && outerWork(j, b)) return tipX(j);
    if (!b || !thr[j]) return xe(i, y);
    const s = sgn(j), pt = part(j, b);
    const target = pt === 2 ? (s * w) / 2 : pt === 1 ? yci(j) : (-s * w) / 2 + (inset ? s * inp.outerWall : 0);
    // Eckkern: das innere Band endet an seiner linken Kante, wo er über die Fassadenflucht des zweiten Schenkels hinausreicht
    // und sonst rechtwinklig an der einspringenden Ecke (nicht schräg auf der Fassadenflucht des zweiten Schenkels)
    return pt === 2 && cc[j] ? Math.min(cc[j]!.xl, Math.max(cc[j]!.vx, XI(j, y, target))) : XI(j, y, target);
  };
  const startX = (i: number, y: number, b: StructureBand | null): number => {
    // Fünfeckkern: das innere Band des zweiten Schenkels beginnt rechtwinklig an der einspringenden Ecke
    if (b && cc[i]?.pent && part(i, b) === 2) return XJ(i, (sgn(i) * w) / 2, (sgn(i) * w) / 2);
    if (b && i > 0 && outerFix(i) && outerWork(i, b)) return xG(i);
    if (b && cc[i]?.wallX !== undefined && part(i, b) === 2) return cc[i]!.wallX!;
    if (b && i > 0 && outerAcute(i) && outerWork(i, b)) return xQ2(i);
    if (!b || !thr[i]) return xs(i, y);
    return XJ(i, y, part(i, b) === 2 ? (sgn(i) * w) / 2 : yco(i));
  };
  const bandAt = (y: number) => inp.bands.find((b) => y >= b.y0 - 1e-6 && y <= b.y1 + 1e-6) ?? null;
  const P = (i: number, x: number, y: number): V => {
    const s = segs[i]!;
    return { x: s.o.x + s.e.x * x + s.n.x * y, y: s.o.y + s.e.y * x + s.n.y * y };
  };
  // gerader (rechteckiger) Teil je Schenkel: dort dürfen Einheitsgrenzen und Kerne liegen
  const rect = segs.map((_, i) => ({
    lo: Math.max(...inp.bands.flatMap((b) => [startX(i, b.y0, b), startX(i, b.y1, b)])),
    hi: Math.min(...inp.bands.flatMap((b) => [endX(i, b.y0, b), endX(i, b.y1, b)])),
  }));
  if (rect.some((r) => r.hi - r.lo < -1e-6)) return null;
  // Lage längs der Flurachse (y = 0): Bogenlänge der Mittellinie
  const off: number[] = [];
  segs.reduce((acc, s, i) => ((off[i] = acc), acc + s.L), 0);
  const S = off[m - 1]! + segs[m - 1]!.L;
  const axisDeg = (i: number): number => ((((Math.atan2(segs[i]!.e.y, segs[i]!.e.x) * 180) / Math.PI) % 180) + 180) % 180;

  // --- Kerne nach dem Rettungsweg (Bogenlänge): freie Giebelenden ≤ reach, Kerne ≤ reachBetween auseinander
  const t = inp.outerWall;
  const a0 = inp.startGable ? t : 0, b0 = S - (inp.endGable ? t : 0);
  // Eckkerne stehen fest; weitere Kerne nur, wo der Rettungsweg sie verlangt (freie Enden ≤ reach, Abstand ≤ reachBetween)
  const fixedS = cc.flatMap((c, j) => (c ? [off[j - 1]! + (c.xl + c.xr) / 2] : [])).sort((p, q) => p - q);
  const want = !fixedS.length
    ? (() => {
        const n = coreCount([]);
        if (n === 1) return [(a0 + b0) / 2];
        // Endkerne so weit innen wie erlaubt, dazwischen gleichmäßig
        const e = Math.min(rE, (b0 - a0) / (2 * n));
        return Array.from({ length: n }, (_, q) => a0 + e + ((b0 - a0 - 2 * e) * q) / (n - 1));
      })()
    : (() => {
        const out: number[] = [];
        // freies Ende: Kerne gleichmäßig, der äußerste höchstens reach vom Ende
        const endCores = (from: number, to: number) => {
          const g = Math.abs(to - from), nE = endNeed(g), dir = Math.sign(to - from);
          if (!nE) return;
          const e = Math.min(rE, g / (2 * nE + 1));
          const step = (g - e) / nE;
          for (let q = 1; q <= nE; q++) out.push(from + dir * Math.min(g - e, step * q));
        };
        endCores(fixedS[0]!, a0);
        for (let r = 1; r < fixedS.length; r++) {
          const g = fixedS[r]! - fixedS[r - 1]!, nn = midNeed(g);
          for (let q = 1; q <= nn; q++) out.push(fixedS[r - 1]! + (q * g) / (nn + 1));
        }
        endCores(fixedS[fixedS.length - 1]!, b0);
        return out;
      })();
  // Kernlage quer: Mittelzone (breit genug), sonst Bucht in der Arbeitszone der Innenseite (Drehsinn der Knicke)
  const mid = inp.bands.find((b) => b.kind === 'Middle' && b.y1 - b.y0 >= inp.midCoreMin - 1e-6);
  const turnSum = k.reduce((acc, t) => acc + Math.sign(t), 0);
  const side = turnSum > 0 ? 1 : -1;
  const work = side > 0 ? inp.bands[inp.bands.length - 1]! : inp.bands[0]!;
  // schmale Reste neben dem Kern (< 3 m je Seite) sind keine Räume: dann über die ganze Mittelzone (wie officeSkeletonOf)
  const mw = mid ? mid.y1 - mid.y0 : 0;
  const cd = mid ? ((mw - Math.min(inp.midCoreDepth, mw)) / 2 < 3 ? mw : Math.min(inp.midCoreDepth, mw)) : 0;
  const cy0 = mid ? (mid.y0 + mid.y1) / 2 - cd / 2 : work.y0;
  const cy1 = mid ? (mid.y0 + mid.y1) / 2 + cd / 2 : work.y1;
  const B = inp.bay;
  const cores: { seg: number; x0: number; x1: number }[] = [];
  for (const s of want) {
    // Schenkel mit Platz für ein Kernfeld, am nächsten an s
    let best: { seg: number; x: number; d: number } | null = null;
    for (let i = 0; i < m; i++) {
      // Knick ohne Eckkern (unter 45°): Kern mindestens 4 m (ein Zimmer) vom Knick weg – sonst bleibt zwischen Kern und Gehrung ein Keil
      const kgap = (j: number) => (j > 0 && j < m && !cc[j] ? 4 : 0);
      // nach einem Eckkern (neben der Ecke im Schenkel davor): weitere Kerne mindestens zwei Achsen hinter dem Knickraum, nicht Kern an Kern
      const ccGap = i > 0 && cc[i] ? 2 * B : 0;
      const hi0 = rect[i]!.hi - (i === m - 1 && inp.endGable ? t : 0) - kgap(i + 1) - B / 2;
      // Eckkern am Ende dieses Schenkels (neben der nächsten Ecke): weitere Kerne mindestens eine Achse davor, nie Kern an Kern
      const ccEnd = cc[i + 1] ? cc[i + 1]!.xl - B - B / 2 : Infinity;
      const hi = Math.min(hi0, ccEnd);
      const lo0 = rect[i]!.lo + (i === 0 && inp.startGable ? t : 0) + kgap(i) + B / 2;
      // kurzer Schenkel (150°) oder Rest am Ende unter 3 m: ohne Abstand, sonst fehlte der Kern bzw. bliebe ein schmaler Streifen
      const lo = lo0 + ccGap <= hi - 3 + 1e-6 || Math.abs(lo0 + ccGap - hi) < 1e-6 ? lo0 + ccGap : lo0;
      if (hi < lo - 1e-6) continue;
      // auf das Konstruktionsraster ab dem geraden Teil
      const base = rect[i]!.lo + (i === 0 && inp.startGable ? t : 0);
      let x = base + Math.round((s - off[i]! - base - B / 2) / B) * B + B / 2;
      // Endkern (≤ reach vom Giebel): auf dem Raster nie nach außen, sonst wird der Stichflur länger als erlaubt
      if (s - a0 <= rE + 1e-6 && off[i]! + x > s + 1e-6) x -= B;
      if (b0 - s <= rE + 1e-6 && off[i]! + x < s - 1e-6) x += B;
      x = Math.min(Math.max(x, lo), hi);
      // kein Reststreifen unter 3 m zwischen Kern und Giebel bzw. geradem Ende (sonst eine 2-m-Zelle): Kern abrücken, Rest ≥ 3 m
      if (hi - x > 1e-6 && hi - x < 3 && hi - 3 >= lo) x = hi - 3;
      else if (x - lo > 1e-6 && x - lo < 3 && lo + 3 <= hi) x = lo + 3;
      // nie Kern an Kern: mindestens eine Achse zwischen zwei Kernen
      if (cores.some((c) => c.seg === i && x > c.x0 - B - B / 2 - 1e-6 && x < c.x1 + B + B / 2 + 1e-6)) continue;
      const d = Math.abs(off[i]! + x - s);
      if (!best || d < best.d) best = { seg: i, x, d };
    }
    if (best) cores.push({ seg: best.seg, x0: best.x - B / 2, x1: best.x + B / 2 });
  }
  const coreIv = [
    ...cores.map((c) => [off[c.seg]! + c.x0, off[c.seg]! + c.x1] as const),
    ...cc.flatMap((c, j) => (c ? [[off[j - 1]! + c.xl, off[j - 1]! + c.xr] as const] : [])),
  ];

  // --- Mieteinheiten je Schenkel auf dem geraden Teil (Grenzen nie in der Gehrung)
  const depth = w - 2 * t;
  const cuts: number[][] = segs.map((sg, i) => {
    const lo = rect[i]!.lo, hi = rect[i]!.hi;
    const xa = i === 0 ? 0 : startX(i, 0, bandAt(0)), xb = i === m - 1 ? sg.L : endX(i, 0, bandAt(0));
    const out = [xa];
    let x = xa;
    for (const u of inp.units(xb - xa, depth)) {
      x += u;
      if (x >= xb - 1e-6) continue;
      let c = Math.min(Math.max(x, lo), hi);
      // nie durch einen Kern: an seine nähere Kante (sonst zwei Flurtüren am Kern, eine davon vor dem Aufzug)
      const k = cores.find((q) => q.seg === i && c > q.x0 - 0.5 && c < q.x1 + 0.5);
      if (k) c = c - k.x0 < k.x1 - c ? k.x0 : k.x1;
      // kein Streifen unter 3 m zwischen Grenze und geradem Ende (Eckkern neben der Ecke: sonst eine 2,30-m-Zelle vor dem Kern)
      if (c < hi - 1e-6 && hi - c < 3 && i < m - 1) c = hi - 3;
      if (c > lo + 1e-6 && c - lo < 3 && i > 0) c = lo + 3;
      if (cores.some((q) => q.seg === i && c > q.x0 + 0.5 && c < q.x1 - 0.5)) continue;
      if (c > out[out.length - 1]! + 1) out.push(c);
    }
    out.push(xb);
    return out;
  });
  const units: StructureUnit[] = [];
  const zones: StructureZone[] = [];
  const coreQuads: StructureCore[] = [];
  const kites: { quad: V[]; kind: OfficeZoneKind; seg: number; j: number; area: number; common?: boolean; knot?: boolean }[] = [];
  const quad = (i: number, x0: number | null, x1: number | null, y0: number, y1: number, b: StructureBand | null = null): V[] => {
    const lo = (y: number) => (x0 === null ? startX(i, y, b) : x0);
    const hi = (y: number) => (x1 === null ? endX(i, y, b) : x1);
    return [P(i, lo(y0), y0), P(i, hi(y0), y0), P(i, hi(y1), y1), P(i, lo(y1), y1)];
  };
  // dasselbe Viereck innerhalb der Außenwände (Fläche): Fassaden und Giebel um die Wandstärke eingerückt
  const innerQuad = (i: number, x0: number | null, x1: number | null, y0: number, y1: number, b: StructureBand | null = null): V[] => {
    const c0 = Math.max(y0, -w / 2 + t), c1 = Math.min(y1, w / 2 - t);
    const lo = (y: number) => Math.max(x0 === null ? startX(i, y, b) : x0, i === 0 && inp.startGable ? t : -Infinity);
    const hi = (y: number) => Math.min(x1 === null ? endX(i, y, b, true) : x1, i === m - 1 && inp.endGable ? segs[i]!.L - t : Infinity);
    return [P(i, lo(c0), c0), P(i, hi(c0), c0), P(i, hi(c1), c1), P(i, lo(c1), c1)];
  };
  // Eckfelder (große Knicke): die Arbeitszonen an der Fassade enden rechtwinklig zu ihrem Schenkel dort, wo ihre nähere Ecke liegt;
  // dazwischen liegt das Eckfeld – außen ein Eckraum mit zwei Fassaden, innen ein Nebenraum ohne Fassade (sonst zerfiel die Ecke an der
  // Winkelhalbierenden in zwei Dreiecke bzw. einen Keil)
  const outerBand = (b: StructureBand) => b === inp.bands[0] || b === inp.bands[inp.bands.length - 1];
  const yF = (b: StructureBand) => (b === inp.bands[0] || !outerBand(b) ? b.y0 : b.y1);
  const yB = (b: StructureBand) => (b === inp.bands[0] || !outerBand(b) ? b.y1 : b.y0);
  // auch die Mittelzone (Dreibund): sonst trennte eine schräge Wand auf der Winkelhalbierenden die Mittelzonen beider Schenkel
  const kite = (j: number, b: StructureBand) => {
    if (j <= 0 || j >= m || thr[j] || !((outerBand(b) && b.kind === 'Work') || (!outerBand(b) && b.kind === 'Middle'))) return null;
    if (cc[j] && part(j, b) === 2) return null;
    const d = Math.abs(yF(b) - yB(b));
    if (d * Math.abs(k[j]!) < inp.kiteMin) return null;
    const i = j - 1;
    if (inp.kiteOuter === false && outerBand(b) && xe(i, yF(b)) > xe(i, yB(b))) return null;
    return { xr: Math.min(xe(i, yF(b)), xe(i, yB(b))), xs: Math.max(xs(j, yF(b)), xs(j, yB(b))) };
  };
  for (let j = 1; j < m; j++)
    for (const b of inp.bands) {
      const q = kite(j, b);
      if (!q) continue;
      const i = j - 1;
      const raw = [P(i, q.xr, yF(b)), P(i, xe(i, yF(b)), yF(b)), P(j, q.xs, yF(b)), P(j, q.xs, yB(b)), P(i, xe(i, yB(b)), yB(b)), P(i, q.xr, yB(b))];
      const ring = raw.filter((p, r) => len(sub(p, raw[(r + 1) % raw.length]!)) > 1e-3);
      if (ring.length !== 4 || ringArea(ring) < 0.5) continue;
      // Fläche innen: Fassadenseite um die Wandstärke eingerückt
      const yf = outerBand(b) ? yF(b) - Math.sign(yF(b)) * t : yF(b);
      const inner = [P(i, q.xr, yf), P(i, xe(i, yf), yf), P(j, q.xs, yf), P(j, q.xs, yB(b)), P(i, xe(i, yB(b)), yB(b)), P(i, q.xr, yB(b))];
      // Eckraum außen (Fassade länger als die Flurkante), Nebenraum innen
      const outside = xe(i, yF(b)) > xe(i, yB(b));
      kites.push({ quad: ring, kind: outerBand(b) && outside ? 'Work' : 'Middle', seg: i, j, area: ringArea(inner) });
    }
  segs.forEach((sg, i) => {
    const cs = cuts[i]!;
    for (let u = 0; u + 1 < cs.length; u++) {
      const ux0 = cs[u]!, ux1 = cs[u + 1]!;
      if (ux1 - ux0 < 0.3) continue;
      const first = u === 0, last = u + 2 === cs.length;
      const ui = units.length;
      const s0 = off[i]! + ux0, s1 = off[i]! + ux1;
      const distTo = (s: number) => Math.min(...coreIv.map(([c0, c1]) => (s < c0 ? c0 - s : s > c1 ? s - c1 : 0)));
      units.push({
        route: coreIv.length ? Math.max(distTo(s0), distTo(s1)) : -1,
        noCore: !coreIv.some(([c0, c1]) => c1 >= s0 - 0.2 && c0 <= s1 + 0.2),
      });
      for (const b of inp.bands) {
        // Kerne in diesem Band und dieser Einheit ausschneiden (Kernrechteck über y cy0…cy1)
        const hit = cores.filter((c) => c.seg === i && c.x0 < ux1 - 1e-3 && c.x1 > ux0 + 1e-3 && cy0 < b.y1 - 1e-3 && cy1 > b.y0 + 1e-3).sort((p, q) => p.x0 - q.x0);
        let x: number | null = first ? kite(i, b)?.xs ?? null : ux0;
        const end: number | null = last ? kite(i + 1, b)?.xr ?? null : ux1;
        const push = (x0: number | null, x1: number | null, y0: number, y1: number) => {
          const q = quad(i, x0, x1, y0, y1, b);
          if (ringArea(q) > 0.05) zones.push({ quad: q, kind: b.kind, seg: i, unit: ui, axis: axisDeg(i), area: ringArea(innerQuad(i, x0, x1, y0, y1, b)) });
        };
        for (const c of hit) {
          const c0 = Math.max(c.x0, ux0), c1 = Math.min(c.x1, ux1);
          push(x, c0, b.y0, b.y1);
          // Streifen neben einem Kern, der schmaler ist als das Band
          if (cy0 - b.y0 > 0.05) push(c0, c1, b.y0, cy0);
          if (b.y1 - cy1 > 0.05) push(c0, c1, cy1, b.y1);
          x = c1;
        }
        push(x, end, b.y0, b.y1);
      }
    }
  });
  for (let j = 1; j < m; j++) {
    if (!thr[j] && !cc[j]) continue;
    const yin = (sgn(j) * w) / 2, yc = yci(j), i = j - 1;
    const I = (a: number, b: number) => P(i, XI(j, a, b), a);
    const ring = [I(yc, yin), I(yin, yin), I(yin, yc), I(yc, yc)];
    if (ringArea(ring) < 0.5) continue;
    // Rechteck-Schnitte rechtwinklig zum Schenkel i (Lage längs x in Schenkel i)
    const e = segs[i]!.e, ex = (x: number) => e.x * segs[i]!.o.x + e.y * segs[i]!.o.y + x;
    if (outerFix(j)) {
      const yo = (-sgn(j) * w) / 2, y1 = ycOut(j), y2 = yco(j);
      const vx0 = XI(j, yo, yo);
      const S1 = P(i, vx0, y1), V0 = P(i, vx0, yo), F1 = P(i, XI(j, y1, yo), y1);
      const sj = segs[j]!, xS = (S1.x - sj.o.x) * sj.e.x + (S1.y - sj.o.y) * sj.e.y;
      const foot = P(j, xS, yo);
      const G = P(i, XI(j, y2, yo), y2), Q2 = P(i, XI(j, y2, y1), y2), Q3 = P(j, xG(j), y1);
      const add3 = (r: V[], kind: OfficeZoneKind) => { const q = r.filter((p, k) => len(sub(p, r[(k + 1) % r.length]!)) > 1e-3); if (q.length >= 3 && ringArea(q) > 0.3) kites.push({ quad: quad4(q), kind, seg: i, j, area: ringArea(q) }); };
      // Zwickel des letzten Zimmers (Eckfeld, hängt am Zimmer), Keile unter und über dem Flur: Flurende
      add3([V0, foot, S1], 'Work');
      add3([S1, F1, foot], 'Corridor');
      add3([Q2, Q3, G], 'Corridor');
    }
    if (outerAcute(j)) {
      const yo = (-sgn(j) * w) / 2, y2 = yco(j), y1 = ycOut(j), xt = tipX(j);
      const tip = [P(i, xt, y1), P(i, XI(j, y1, yo), y1), P(i, XI(j, yo, yo), yo), P(i, xt, yo)].filter((p, k, a) => len(sub(p, a[(k + 1) % a.length]!)) > 1e-3);
      if (tip.length >= 3) {
        const yf = yo + sgn(j) * t, inner = [P(i, xt, y1), P(i, XI(j, y1, yo), y1), P(i, XI(j, yf, yo + sgn(j) * t), yf), P(i, xt, yf)];
        kites.push({ quad: quad4(tip), kind: 'Work', seg: i, j, area: ringArea(inner), common: true });
      }
      const G = P(i, XI(j, y2, yo), y2), Q2 = P(i, XI(j, y2, ycOut(j)), y2), Fq = P(j, xQ2(j), yo);
      const q = [Q2, G, Fq].filter((p, k) => len(sub(p, [Q2, G, Fq][(k + 1) % 3]!)) > 1e-3);
      if (q.length === 3 && ringArea(q) > 0.3) kites.push({ quad: quad4(q), kind: 'Corridor', seg: i, j, area: ringArea(q) });
    }
    const c = cc[j];
    if (c) {
      // Flurplatz am Knick zwischen Kern (rechtwinklig durch V auf Schenkel i) und erster Wand des zweiten Schenkels (rechtwinklig durch V)
      const V = P(i, c.vx, yin), K1 = P(i, c.vx, yc), G = I(yc, yc), K2 = P(j, c.wallX!, yc);
      // gegen den Uhrzeigersinn (Fassadenprüfung der Zonen sieht nach rechts außen)
      const ccwR = (r: V[]) => (r.reduce((acc, p, u) => acc + p.x * r[(u + 1) % r.length]!.y - r[(u + 1) % r.length]!.x * p.y, 0) < 0 ? [...r].reverse() : r);
      const knot = ccwR([K1, G, K2, V].filter((p, r, a) => len(sub(p, a[(r + 1) % a.length]!)) > 1e-3));
      if (knot.length < 3 || ringArea(knot) <= 0.3) continue;
      // stumpfe Knicke bzw. bis 32 m²: Flurplatz vor dem Kern. Spitzer Knick: der Platz berührt die Fassade nur in V (dunkel) – Nebenraum
      // (Lager, Etagenoffice, Technik) mit gekappter Flurecke: die 180°−φ-Ecke am Flurknie wird Flur, alle Raumecken ≥ 90°
      const A0 = ringArea(knot), d1 = len(sub(K1, G)), d2 = len(sub(K2, G));
      // rechter Winkel (80…90,5°): Viereck mit Ecken um 90° – ab 12 m² dunkler Nebenraum (Registratur, Technik), keine Kappung
      const phiDeg = (Math.abs(phi[j]!) * 180) / Math.PI;
      // (bis 35 m²: Büro 13,5 m; tiefe Hotel-/Wohnheimflügel behalten den Flurplatz – kein Nebenraum über 40 m²)
      if (phiDeg >= 80 && phiDeg <= 90.5 && A0 >= 12 && A0 <= 35 && Math.min(d1, d2) >= 2.4) {
        kites.push({ quad: quad4(knot), kind: 'Middle', seg: i, j, area: A0, knot: true });
        continue;
      }
      if (A0 <= 32 || phiDeg <= 90.5) {
        kites.push({ quad: quad4(knot), kind: 'Corridor', seg: i, j, area: A0 });
        continue;
      }
      const sinG = Math.sin(Math.PI - Math.abs(phi[j]!));
      // Kappung 2,40 m je Flurkante (Wendefläche am Flurknie), Kanten am Kern/an der Wand ≥ 1,5 m
      void sinG;
      const sc = Math.min(2.4, d1 - 1.5, d2 - 1.5);
      const Ap = add(G, mul(unit(sub(K1, G)), sc)), Bp = add(G, mul(unit(sub(K2, G)), sc));
      const room = ccwR([K1, Ap, Bp, K2, V]), wedge = ccwR([Ap, G, Bp]);
      kites.push({ quad: room, kind: 'Middle', seg: i, j, area: ringArea(room), knot: true });
      kites.push({ quad: quad4(wedge), kind: 'Corridor', seg: i, j, area: ringArea(wedge) });
      continue;
    }
    // innere Ecke: Nebenraum ohne Fassade (berührt die Fassade nur in der einspringenden Ecke). Über 30 m² zwei Räume (Nutzer 17.12.2026:
    // große Räume an Ecken nur für Gemeinschaftsräume) – Wand parallel zum zweiten Schenkel, beide Hälften am durchlaufenden Flur
    if (ringArea(ring) > 30) {
      // Trennwand rechtwinklig zum Schenkel (nicht parallel zum zweiten Schenkel: schräg zur Flurwand)
      const xsR = ring.map((p) => p.x * e.x + p.y * e.y), xm = (Math.min(...xsR) + Math.max(...xsR)) / 2;
      for (const q of [clipHalf(ring, e.x, e.y, xm), clipHalf(ring, -e.x, -e.y, -xm)]) if (q.length >= 3 && ringArea(q) > 0.3) kites.push({ quad: q, kind: 'Middle', seg: i, j, area: ringArea(q) });
    } else kites.push({ quad: ring, kind: 'Middle', seg: i, j, area: ringArea(ring) });
  }
  // schmale Reststücke am Eckfeld (z. B. Dreieck zwischen Kern und schräger Bandgrenze, < 2,5 m gerader Teil) gehören zum Eckfeld –
  // sonst bliebe ein Zwickel ohne Raum
  const near = (p: V, q: V) => Math.hypot(p.x - q.x, p.y - q.y) < 1e-3;
  for (const kq of kites) {
    for (let guard = 0; guard < 4; guard++) {
      const idx = zones.findIndex((z) => {
        if (z.kind === 'Corridor' || (z.seg !== kq.seg && z.seg !== kq.seg + 1)) return false;
        const pts = z.quad.filter((p, r) => !near(p, z.quad[(r + 1) % z.quad.length]!));
        const sh = pts.filter((p) => kq.quad.some((q) => near(p, q))).length;
        if (sh < 2) return false;
        // gerader Teil: kleinste Breite längs des Schenkels
        const f = segs[z.seg]!;
        const xsL = pts.map((p) => (p.x - f.o.x) * f.e.x + (p.y - f.o.y) * f.e.y);
        const ysL = pts.map((p) => (p.x - f.o.x) * f.n.x + (p.y - f.o.y) * f.n.y);
        const y0 = Math.min(...ysL), y1 = Math.max(...ysL);
        const at = (yy: number) => xsL.filter((_, r) => Math.abs(ysL[r]! - yy) < 1e-3);
        const w0 = Math.max(...at(y0)) - Math.min(...at(y0)), w1 = Math.max(...at(y1)) - Math.min(...at(y1));
        return Math.min(w0, w1) < 2.5;
      });
      if (idx < 0) break;
      const z = zones[idx]!;
      const ccw = (r: V[]) => (r.reduce((acc, p, u) => acc + p.x * r[(u + 1) % r.length]!.y - r[(u + 1) % r.length]!.x * p.y, 0) < 0 ? [...r].reverse() : r);
      const A = ccw(kq.quad), Bq = ccw(z.quad.filter((p, r) => !near(p, z.quad[(r + 1) % z.quad.length]!)));
      // gemeinsame Kante a→b in A (in Bq als b→a): A bis a, dann Bq von a herum bis b, dann A ab b
      let merged: V[] | null = null;
      for (let r = 0; r < A.length && !merged; r++) {
        const a = A[r]!, b = A[(r + 1) % A.length]!;
        const ib = Bq.findIndex((p) => near(p, b));
        if (ib < 0 || !near(Bq[(ib + 1) % Bq.length]!, a)) continue;
        const out: V[] = [];
        for (let u = 0; u <= r; u++) out.push(A[u]!);
        for (let u = 2; u < Bq.length; u++) out.push(Bq[(ib + u) % Bq.length]!);
        for (let u = r + 1; u < A.length; u++) out.push(A[u]!);
        merged = out;
      }
      if (!merged) break;
      // kollineare Punkte entfernen
      const clean = merged.filter((p, r) => {
        const a = merged![(r + merged!.length - 1) % merged!.length]!, c = merged![(r + 1) % merged!.length]!;
        return Math.abs((p.x - a.x) * (c.y - p.y) - (p.y - a.y) * (c.x - p.x)) > 1e-4;
      });
      kq.quad = clean;
      kq.area += z.area;
      zones.splice(idx, 1);
    }
  }
  for (const q of kites) {
    // Einheit: die kleinere der beiden angrenzenden (letzte des Schenkels vor dem Knick, erste danach) – Mieteinheit ≤ 400 m²
    const uA = zones.filter((z) => z.seg === q.seg).reduce((a, z) => Math.max(a, z.unit), 0);
    const uB = zones.filter((z) => z.seg === q.seg + 1).reduce((a, z) => Math.min(a, z.unit), Infinity);
    const areaOf = (u: number) => zones.filter((z) => z.unit === u).reduce((a, z) => a + z.area, 0);
    const ui = Number.isFinite(uB) && areaOf(uB) < areaOf(uA) ? uB : uA;
    zones.push({ quad: q.quad, kind: q.kind, seg: q.seg, unit: ui, axis: axisDeg(q.seg), corner: true, area: q.area, ...(q.common ? { common: true } : {}), ...(q.knot ? { knot: true } : {}) });
  }
  for (const c of cores) {
    // Kernbucht bis an die Fassade (Sichtrechteck wie coreVisRect)
    const y0 = mid ? cy0 : side > 0 ? cy0 : -w / 2;
    const y1 = mid ? cy1 : side > 0 ? w / 2 : cy1;
    coreQuads.push({ quad: quad(c.seg, c.x0, c.x1, y0, y1), seg: c.seg, s0: off[c.seg]! + c.x0, s1: off[c.seg]! + c.x1 });
  }
  cc.forEach((c, j) => {
    if (c) coreQuads.push({ quad: quad(j - 1, c.xl, c.xr, c.y0, c.y1), seg: j - 1, s0: off[j - 1]! + c.xl, s1: off[j - 1]! + c.xr, ...(c.annex ? { annex: c.annex } : {}) });
  });

  // --- Stützen: Reihen an den Fassaden und den Grenzen der Arbeitszonen, Achsen im Konstruktionsraster; auf der Winkelhalbierenden je
  // Reihe eine Stütze (Gehrung)
  const h = inp.column / 2;
  const rows = [-w / 2 + t + h, w / 2 - t - h];
  for (let b = 1; b < inp.bands.length; b++) {
    const lo = inp.bands[b - 1]!, hi = inp.bands[b]!;
    if (lo.kind === 'Work' && hi.kind !== 'Work') rows.push(lo.y1 - h);
    else if (lo.kind !== 'Work' && hi.kind === 'Work') rows.push(hi.y0 + h);
  }
  const columns: V[][] = [];
  const inCore = (i: number, x: number, y: number) => !!cc[i + 1] && x > cc[i + 1]!.xl - 0.2 && y > cc[i + 1]!.yb0 - 0.2 && y < cc[i + 1]!.yb1 + 0.2 || cores.some((c) => c.seg === i && x > c.x0 - 0.2 && x < c.x1 + 0.2 && y > Math.min(cy0, side > 0 ? cy0 : -w / 2) - 0.2 && y < Math.max(cy1, side > 0 ? w / 2 : cy1) + 0.2);
  const col = (i: number, x: number, y: number) => {
    const c = P(i, x, y), e = segs[i]!.e, nn = segs[i]!.n;
    columns.push([[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => ({ x: c.x + (e.x * a! + nn.x * b!) * h, y: c.y + (e.y * a! + nn.y * b!) * h })));
  };
  segs.forEach((sg, i) => {
    const xa = rect[i]!.lo + (i === 0 && inp.startGable ? t + h : 0);
    const xb = rect[i]!.hi - (i === m - 1 && inp.endGable ? t + h : 0);
    if (xb - xa < 1) return;
    const ax: number[] = [];
    for (let x = xa; x <= xb + 1e-6; x += B) ax.push(x);
    if (xb - ax[ax.length - 1]! > 1) { if (xb - ax[ax.length - 1]! < 3 && ax.length > 1) ax[ax.length - 1] = xb; else ax.push(xb); }
    for (const x of ax)
      for (const y of rows) {
        // nicht in der Gehrung (dort steht die Stütze auf der Winkelhalbierenden)
        if (x < startX(i, y, bandAt(y)) + h - 1e-6 || x > endX(i, y, bandAt(y)) - h + 1e-6) continue;
        if (!inCore(i, x, y)) col(i, x, y);
      }
    if (i + 1 < m && !thr[i + 1])
      for (const y of rows) {
        const x = xe(i, y);
        // nur wenn das Raster nicht ohnehin dicht daneben steht
        if (ax.some((q) => Math.abs(q - x) < 2)) continue;
        if (!inCore(i, x, y) && !inCore(i + 1, xs(i + 1, y), y)) col(i, x, y);
      }
  });
  return { zones, cores: coreQuads, columns, units, frames: segs };
}

/**
 * Plant die Struktur einen offenen Lauf als eine Platte? Knicke höchstens `maxTurnDeg`, jeder Schenkel behält einen geraden
 * (rechteckigen) Teil, Schenkel mindestens `minLeg` lang (Hotel/Wohnheim: ein Lauf mit Knick wird dann nicht mehr in rechtwinklige
 * Abschnitte zerlegt, Nutzer 17.12.2026).
 */
export function structurePlannable(pts: readonly V[], width: number, maxTurnDeg = 150.5, minLeg = 8): boolean {
  const m = pts.length - 1;
  if (m < 2) return false;
  const e = Array.from({ length: m }, (_, i) => { const d = sub(pts[i + 1]!, pts[i]!), L = len(d); return { x: d.x / (L || 1), y: d.y / (L || 1), L }; });
  if (e.some((s) => s.L < minLeg)) return false;
  const k = Array.from({ length: m + 1 }, (_, j) => {
    if (j === 0 || j === m) return 0;
    const a = e[j - 1]!, b = e[j]!;
    return Math.tan(Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y) / 2);
  });
  if (k.some((t) => Math.abs(2 * Math.atan(t)) > (maxTurnDeg * Math.PI) / 180 + 1e-9)) return false;
  return e.every((s, i) => s.L - (width / 2) * (Math.abs(k[i]!) + Math.abs(k[i + 1]!)) > 1);
}
