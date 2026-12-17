/**
 * Kernmuster im Skelettbau (Dok. 121 „Kernmuster“, Nutzer 14.12.2026): Belegung eines Bürokerns mit Normmaßen.
 *
 * Maße (Nutzer 14.12.2026: „korrekte Aufzugsmaße, Brandschutz, Schächte und Bewegungsflächen“):
 * - Treppenraum (notwendiger Treppenraum, MBO § 35): Wände 25 cm Stahlbeton (feuerbeständig/F90, Bauart Brandwand nicht gefordert),
 *   Tür T30-RS (dicht- und selbstschließend) zum Vorraum; Lauf 1,20 m (ASR A2.3 bis 200 Personen), Auge 10 cm, Podest ≥ Laufbreite
 *   1,20 m, Steigung 17 / Auftritt 27 cm (DIN 18065), 3,75 m Geschoss → 22 Steigungen, 2 × 11, Lauflänge 10 × 27 = 2,70 m;
 *   Treppenraum licht 2,50 × 5,10 m.
 * - Aufzug: Fahrkorb 1,10 × 2,10 m (DIN EN 81-70 Typ 3, krankentragengeeignet nach MBO § 39 Abs. 4), Schacht licht 1,80 × 2,60 m,
 *   Schachtwände 20 cm feuerbeständig, Tür 0,90 m; davor Bewegungsfläche 1,50 × 1,50 m (DIN 18040-1, 4.3.5).
 * - Installationsschacht (Lüftung, Steigleitungen) als eigener Schacht mit 20-cm-Wand, Abschottung je Geschoss.
 * - WC: barrierefreies WC licht 2,20 × 2,15 m mit 1,50 × 1,50 m Bewegungsfläche (DIN 18040-1, 5.3.3); WC-Anlagen Damen/Herren nach
 *   ASR A4.1 im zweiten Kernfeld.
 * Kerntypen:
 * - Durchgangskern (licht ≥ 5,10 m quer): Treppenraum quer | Vorraum quer durch den Kern (Türen zu beiden Seiten) | Aufzüge | Schacht.
 *   Ein Kernfeld: ein Aufzug + barrierefreies WC; zwei Felder: zwei Aufzüge, im zweiten Feld Sanitärvorraum, WC D, WC H, Putzraum.
 * - Randkern (schmaler): Treppenraum längs und Aufzug an der Rückseite, Vorraum an der Vorderseite; Bewegungsfläche vor dem Aufzug
 *   zusammen mit dem Flur.
 * - Eckkern (Blockrand, inneres Eckfeld ≈ 6 × 6 m, Dok. 121 Referenz 14.12.2026): Treppenraum quer an einer Seite, daneben Vorraum an
 *   der Vorderseite und dahinter der Aufzug; Türen am Vorraum nach vorn und zur Stirnseite (beide Flure der Ecke).
 * - Sanitärkern (Blockrand-Ecke ohne Treppe): Vorraum an der Vorderseite, dahinter WC D | WC H | Schacht.
 * Die Türen zum Kern liegen nur am Vorraum (`doorSpans`).
 */
import type { V } from './officeRooms.js';

export type OfficeCoreItemKind = 'basis' | 'treppe' | 'podest' | 'aufzug' | 'vorraum' | 'wc' | 'schacht' | 'putz' | 'wand' | 'tuer' | 'bewegung';
export interface OfficeCoreItem {
  kind: OfficeCoreItemKind;
  /** leer bei reinen Linien (Türen, Bewegungsfläche) */
  ring: V[];
  label?: string;
  /** Linien in der Fläche: Stufen, Lauflinie, Aufzugskreuz */
  lines?: V[][];
}
export interface OfficeCoreFit {
  /** Durchgangskern (Vorraum quer) oder Randkern (Vorraum an der Vorderseite) */
  pattern: 'durchgang' | 'rand' | 'eck' | 'sanitaer' | 'hochhaus';
  items: OfficeCoreItem[];
  /** Kanten des Kernumrisses, an denen Treppenhaustüren liegen dürfen (am Vorraum) */
  doorSpans: [V, V][];
}

const FIELD = 8.1;
const RUN_W = 1.2;
const EYE = 0.1;
const STAIR_W = 2 * RUN_W + EYE; // 2,50
const LANDING = 1.2;
const TREAD = 0.27;
const TREADS = 10; // je Lauf (11 Steigungen à 17 cm) – kompakte und Hochhauskerne
const STAIR_L = 2 * LANDING + TREADS * TREAD; // 5,10
/**
 * Büro-Regelkerne (Nutzer 16.12.2026: „das Podest zum Vorraum zu schmal“ – die Tür reichte über das 1,20-m-Podest auf die erste
 * Stufe): 9 Auftritte je Lauf (10 Steigungen ≤ 18,75 cm bei 3,75 m Geschoss, Schrittmaß ≤ 65 cm, DIN 18065), das Podest an der Tür
 * nimmt den Gewinn auf (1,47 m) – der Treppenraum bleibt 5,10 m lang, die Kerngrößen unverändert
 */
const TREADS_DOOR = 9;
const LANDING_DOOR = STAIR_L - LANDING - TREADS_DOOR * TREAD;
/** Abstand der Treppenraumtür von der Ecke (Anschlag) – die Tür liegt ganz auf dem Podest */
const DOOR_EDGE = 0.15;
const FW = 0.25; // Treppenraumwand feuerbeständig
const IW = 0.2; // Schacht- und Kerninnenwand
const SHAFT_W = 1.8, SHAFT_D = 2.6; // Aufzugsschacht licht
const CAR_W = 1.1, CAR_D = 2.1; // Fahrkorb
const LIFT_DOOR = 0.9;
const MOVE = 1.5; // Bewegungsfläche
const VOR = 1.6; // Vorraum ≥ Bewegungsfläche
const STAIR_DOOR = 1.0;
const WC_BF_W = 2.2;
/** halbe Kernaußenwand (CORE_WALL 25 cm in officeRooms): Belegung im lichten Maß */
const WALL = 0.125;
/** Mindestbreite des Durchgangskerns (Achsmaß): Treppenraum quer + Kernwände */
export const CORE_THROUGH_MIN = STAIR_L + 2 * WALL; // 5,35

const sub = (a: V, b: V): V => ({ x: a.x - b.x, y: a.y - b.y });
const len = (a: V) => Math.hypot(a.x, a.y);
const add = (a: V, b: V): V => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: V, k: number): V => ({ x: a.x * k, y: a.y * k });
const dot = (a: V, b: V) => a.x * b.x + a.y * b.y;
const r4 = (x: number) => Math.round(x * 1e4) / 1e4;

/**
 * Belegung eines Kerns (Viereck). `front`: Längsseite zum Flur bzw. zur größten Fläche – 0 = Seite c0→c1 bzw. die erste lange Seite,
 * 1 = die gegenüberliegende (nur für den Randkern von Bedeutung).
 */
/**
 * `podestBack` (Variante B, Nutzer 17.12.2026 „Podest im Winkel“): hinter dem Zwischenpodest liegt der Anbau des Eckkerns – statt des
 * Schachtstreifens verlängert sich das Podest bis an die Rückseite (offen, ohne Wand), der Anbau setzt es fort.
 */
export function officeCoreFit(core: readonly V[], front: 0 | 1 = 0, turned = false, opts: { sanitary?: boolean; podestBack?: boolean } = {}): OfficeCoreFit | null {
  if (core.length !== 4) return null;
  const [c0, c1, c2, c3] = core as [V, V, V, V];
  const a = len(sub(c1, c0)), b = len(sub(c2, c1));
  if (Math.min(a, b) < 3 || (Math.max(a, b) < 7 && !opts.sanitary && Math.min(a, b) < CORE_THROUGH_MIN)) return null;
  // Rahmen: u längs (lange Seite), v quer; v = 0 ist die Seite `front`
  // `turned`: Aufrufer hat die Ecken um eins gedreht und will die erste Seite als Längsrichtung, auch wenn sie etwas kürzer ist
  const long0 = turned || a >= b;
  const o0 = long0 ? c0 : c1, uEnd = long0 ? c1 : c2, vEnd = long0 ? c3 : c0;
  const L = long0 ? a : b, W = long0 ? b : a;
  const U = { x: (uEnd.x - o0.x) / L, y: (uEnd.y - o0.y) / L };
  let V0 = { x: (vEnd.x - o0.x) / W, y: (vEnd.y - o0.y) / W };
  let o = o0;
  if (front === 1) {
    o = { x: o0.x + V0.x * W, y: o0.y + V0.y * W };
    V0 = { x: -V0.x, y: -V0.y };
  }
  const P = (u: number, v: number): V => ({ x: r4(o.x + U.x * u + V0.x * v), y: r4(o.y + U.y * u + V0.y * v) });
  const rect = (u0: number, u1: number, v0: number, v1: number): V[] => [P(u0, v0), P(u1, v0), P(u1, v1), P(u0, v1)];
  const items: OfficeCoreItem[] = [];
  const doorSpans: [V, V][] = [];
  const t = WALL;
  const u1 = L - t, v1 = W - t; // lichte Grenzen
  const w = v1 - t; // lichte Breite quer
  items.push({ kind: 'basis', ring: rect(t, u1, t, v1) });
  const nf = Math.max(1, Math.round(L / FIELD));
  const Lf = L / nf;
  const small = L < 7;

  /** Wand längs u (v fest) mit Öffnungen [von, bis] */
  const wallU = (ua: number, ub: number, va: number, vb: number, gaps: [number, number][] = []) => {
    let cur = ua;
    for (const [g0, g1] of [...gaps].sort((x, y) => x[0] - y[0])) {
      if (g0 - cur > 0.02) items.push({ kind: 'wand', ring: rect(cur, g0, va, vb) });
      cur = Math.max(cur, g1);
    }
    if (ub - cur > 0.02) items.push({ kind: 'wand', ring: rect(cur, ub, va, vb) });
  };
  /** Wand längs v (u fest) mit Öffnungen */
  const wallV = (ua: number, ub: number, va: number, vb: number, gaps: [number, number][] = []) => {
    let cur = va;
    for (const [g0, g1] of [...gaps].sort((x, y) => x[0] - y[0])) {
      if (g0 - cur > 0.02) items.push({ kind: 'wand', ring: rect(ua, ub, cur, g0) });
      cur = Math.max(cur, g1);
    }
    if (vb - cur > 0.02) items.push({ kind: 'wand', ring: rect(ua, ub, cur, vb) });
  };
  /** Drehflügeltür als Linien: Blatt aufgeschlagen + Viertelkreis; Angel (uh, vh), Öffnung längs (du, dv), Aufschlag (su, sv) */
  const door = (uh: number, vh: number, du: number, dv: number, su: number, sv: number, wd: number) => {
    const arc: V[] = [];
    for (let k = 0; k <= 8; k++) {
      const ph = (k / 8) * (Math.PI / 2);
      arc.push(P(uh + wd * (Math.cos(ph) * du + Math.sin(ph) * su), vh + wd * (Math.cos(ph) * dv + Math.sin(ph) * sv)));
    }
    items.push({ kind: 'tuer', ring: [], lines: [[P(uh, vh), P(uh + su * wd, vh + sv * wd)], arc] });
  };
  /** Aufzug: Schacht (u0..u0+du, v0..v0+dv), Tür auf der Seite `doorSide` */
  const lift = (r: V[], car: V[]) => {
    items.push({ kind: 'aufzug', ring: r, label: 'A', lines: [car.concat([car[0]!]), [car[0]!, car[2]!], [car[1]!, car[3]!]] });
  };
  const move = (u0: number, v0: number) => items.push({ kind: 'bewegung', ring: [], lines: [rect(u0, u0 + MOVE, v0, v0 + MOVE).concat([P(u0, v0)])] });
  /** zweiläufige Treppe; `across`: Läufe quer zum Kern (v), sonst längs (u); Stufen an beiden Läufen */
  const stair = (ua: number, ub: number, va: number, vb: number, across: boolean) => {
    const lines: V[][] = [];
    if (across) {
      const s0 = va + LANDING_DOOR, s1 = s0 + TREADS_DOOR * TREAD;
      const mid = (ua + ub) / 2;
      items.push({ kind: 'treppe', ring: rect(ua, ub, va, vb), label: 'TR' });
      items.push({ kind: 'podest', ring: rect(mid - EYE / 2, mid + EYE / 2, s0, s1) });
      for (let k = 0; k <= TREADS_DOOR; k++) lines.push([P(ua, s0 + k * TREAD), P(mid - EYE / 2, s0 + k * TREAD)], [P(mid + EYE / 2, s0 + k * TREAD), P(ub, s0 + k * TREAD)]);
      const q0 = (ua + mid) / 2, q1 = (mid + ub) / 2;
      lines.push([P(q0, s0 + 0.15), P(q0, s1 + LANDING / 2), P(q1, s1 + LANDING / 2), P(q1, s0 + 0.3)]);
    } else {
      const s0 = ua + LANDING_DOOR, s1 = s0 + TREADS_DOOR * TREAD;
      const mid = (va + vb) / 2;
      items.push({ kind: 'treppe', ring: rect(ua, ub, va, vb), label: 'TR' });
      items.push({ kind: 'podest', ring: rect(s0, s1, mid - EYE / 2, mid + EYE / 2) });
      for (let k = 0; k <= TREADS_DOOR; k++) lines.push([P(s0 + k * TREAD, va), P(s0 + k * TREAD, mid - EYE / 2)], [P(s0 + k * TREAD, mid + EYE / 2), P(s0 + k * TREAD, vb)]);
      const q0 = (va + mid) / 2, q1 = (mid + vb) / 2;
      lines.push([P(s0 + 0.15, q0), P(s1 + LANDING / 2, q0), P(s1 + LANDING / 2, q1), P(s0 + 0.3, q1)]);
    }
    items[items.length - 1]!.lines = lines;
  };
  /** Sanitärfeld (zweites Kernfeld): Wand, Vorraum quer mit Türen zu beiden Seiten, WC D | WC H, Putzraum + Schacht am Ende */
  const sanitary = (fa: number, fb: number, rand: boolean, vv: number) => {
    if (rand) {
      // Randkern: WCs an der Rückseite hinter dem durchgehenden Vorraum
      wallU(fa, fb, vv, vv + IW, [[fa + 0.3, fa + 1.2], [(fa + fb) / 2 + 0.3, (fa + fb) / 2 + 1.2]]);
      const mid = (fa + fb) / 2;
      wallV(mid - IW / 2, mid + IW / 2, vv + IW, v1);
      items.push({ kind: 'wc', ring: rect(fa, mid - IW / 2, vv + IW, v1), label: 'WC D' }, { kind: 'wc', ring: rect(mid + IW / 2, fb, vv + IW, v1), label: 'WC H' });
      return;
    }
    wallV(fa, fa + IW, t, v1);
    const va0 = fa + IW, va1 = va0 + VOR;
    items.push({ kind: 'vorraum', ring: rect(va0, va1, t, v1) });
    doorSpans.push([P(va0, 0), P(va1, 0)], [P(va0, W), P(va1, W)]);
    const vm = (t + v1) / 2;
    wallV(va1, va1 + IW, t, v1, [[t + 0.4, t + 1.3], [vm + 0.4, vm + 1.3]]);
    const ws = va1 + IW, we = Math.max(ws + 2, fb - 1.4 - IW);
    wallU(ws, fb, vm - IW / 2, vm + IW / 2);
    items.push({ kind: 'wc', ring: rect(ws, we, t, vm - IW / 2), label: 'WC D' }, { kind: 'wc', ring: rect(ws, we, vm + IW / 2, v1), label: 'WC H' });
    if (fb - we > 1) {
      wallV(we, we + IW, t, v1);
      items.push({ kind: 'putz', ring: rect(we + IW, fb, t, vm - IW / 2), label: 'P' }, { kind: 'schacht', ring: rect(we + IW, fb, vm + IW / 2, v1), label: 'S' });
    }
    door(va1, t + 0.4, 0, 1, 1, 0, 0.9);
    door(va1, vm + 0.4, 0, 1, 1, 0, 0.9);
  };

  if (opts.sanitary) {
    // Sanitärkern: Vorraum vorn über die ganze Länge, dahinter WC D | WC H | Schacht
    if (W - 2 * t < VOR + IW + 1.5 || L - 2 * t < 4) return null;
    items.push({ kind: 'vorraum', ring: rect(t, u1, t, t + VOR) });
    const vb = t + VOR + IW;
    const se = u1 - 1.2, sw = se - IW;
    const mid = (t + sw) / 2;
    wallU(t, u1, t + VOR, vb, [[t + 0.3, t + 1.2], [mid + IW / 2 + 0.3, mid + IW / 2 + 1.2]]);
    wallV(mid - IW / 2, mid + IW / 2, vb, v1);
    wallV(sw, se, vb, v1);
    items.push({ kind: 'wc', ring: rect(t, mid - IW / 2, vb, v1), label: 'WC D' }, { kind: 'wc', ring: rect(mid + IW / 2, sw, vb, v1), label: 'WC H' }, { kind: 'schacht', ring: rect(se, u1, vb, v1), label: 'S' });
    door(t + 0.3, t + VOR, 1, 0, 0, 1, 0.9);
    door(mid + IW / 2 + 0.3, t + VOR, 1, 0, 0, 1, 0.9);
    doorSpans.push([P(0, 0), P(L, 0)], [P(0, 0), P(0, t + VOR)], [P(L, 0), P(L, t + VOR)]);
    return { pattern: 'sanitaer', items, doorSpans };
  }
  if (small) {
    // Eckkern: Treppenraum quer | T30-RS | Vorraum vorn, Aufzug dahinter, Schacht daneben
    if (w < STAIR_L - 1e-6 || L - 2 * t < STAIR_W + FW + SHAFT_W) return null;
    stair(t, t + STAIR_W, t, t + STAIR_L, true);
    if (opts.podestBack) items.push({ kind: 'treppe', ring: rect(t, t + STAIR_W, t + STAIR_L, W), label: '' });
    else if (w - STAIR_L > 0.3) items.push({ kind: 'schacht', ring: rect(t, t + STAIR_W, t + STAIR_L + IW, v1), label: 'S' }), wallU(t, t + STAIR_W, t + STAIR_L, t + STAIR_L + IW);
    const ua = t + STAIR_W;
    const vd = t + DOOR_EDGE;
    wallV(ua, ua + FW, t, v1, [[vd, vd + STAIR_DOOR]]);
    door(ua + FW, vd, 0, 1, 1, 0, STAIR_DOOR);
    const ub = ua + FW;
    items.push({ kind: 'vorraum', ring: rect(ub, u1, t, t + VOR) });
    const vl = t + VOR + IW;
    wallU(ub, u1, t + VOR, vl, [[ub + (SHAFT_W - LIFT_DOOR) / 2, ub + (SHAFT_W + LIFT_DOOR) / 2]]);
    const vlEnd = Math.min(v1, vl + SHAFT_D);
    lift(rect(ub, ub + SHAFT_W, vl, vlEnd), rect(ub + (SHAFT_W - CAR_W) / 2, ub + (SHAFT_W + CAR_W) / 2, vl + 0.15, vl + 0.15 + CAR_D));
    move(ub + (SHAFT_W - MOVE) / 2, t);
    if (u1 - (ub + SHAFT_W) > IW + 0.4) {
      wallV(ub + SHAFT_W, ub + SHAFT_W + IW, vl, v1);
      items.push({ kind: 'schacht', ring: rect(ub + SHAFT_W + IW, u1, vl, v1), label: 'S' });
    }
    if (v1 - vlEnd > IW + 0.4) {
      wallU(ub, ub + SHAFT_W, vlEnd, vlEnd + IW);
      items.push({ kind: 'schacht', ring: rect(ub, ub + SHAFT_W, vlEnd + IW, v1), label: 'S' });
    }
    doorSpans.push([P(ub, 0), P(L, 0)], [P(L, 0), P(L, t + VOR)]);
    return { pattern: 'eck', items, doorSpans };
  }
  if (w >= STAIR_L - 1e-6) {
    // Durchgangskern, Feld 1 längs: Treppenraum | Treppenraumwand (T30-RS) | Vorraum | Schachtwand | Aufzüge (+ bf-WC) | Schacht
    let u = t;
    stair(u, u + STAIR_W, t, t + STAIR_L, true);
    if (opts.podestBack) items.push({ kind: 'treppe', ring: rect(u, u + STAIR_W, t + STAIR_L, W), label: '' });
    else if (w - STAIR_L > 0.3) items.push({ kind: 'schacht', ring: rect(u, u + STAIR_W, t + STAIR_L + IW, v1), label: 'S' }), wallU(u, u + STAIR_W, t + STAIR_L, t + STAIR_L + IW);
    u += STAIR_W;
    const vd = t + DOOR_EDGE; // Tür ganz auf dem unteren Podest
    wallV(u, u + FW, t, v1, [[vd, vd + STAIR_DOOR]]);
    door(u + FW, vd, 0, 1, 1, 0, STAIR_DOOR);
    u += FW;
    items.push({ kind: 'vorraum', ring: rect(u, u + VOR, t, v1) });
    doorSpans.push([P(u, 0), P(u + VOR, 0)], [P(u, W), P(u + VOR, W)]);
    const vorU = u;
    u += VOR;
    const twoLifts = nf >= 2 && w >= 2 * SHAFT_W + IW;
    const liftV: number[] = twoLifts ? [t, t + SHAFT_W + IW] : [t];
    const gaps: [number, number][] = liftV.map((v) => [v + (SHAFT_W - LIFT_DOOR) / 2, v + (SHAFT_W + LIFT_DOOR) / 2]);
    const bf = !twoLifts && w - SHAFT_W - IW >= WC_BF_W;
    const vBf = t + SHAFT_W + IW;
    if (bf) gaps.push([vBf + 0.2, vBf + 1.1]);
    wallV(u, u + IW, t, v1, gaps);
    u += IW;
    for (const v of liftV) {
      lift(rect(u, u + SHAFT_D, v, v + SHAFT_W), rect(u + 0.15, u + 0.15 + CAR_D, v + (SHAFT_W - CAR_W) / 2, v + (SHAFT_W + CAR_W) / 2));
      move(vorU + (VOR - MOVE) / 2, v + (SHAFT_W - MOVE) / 2 < t ? t : v + (SHAFT_W - MOVE) / 2);
    }
    for (let k = 1; k < liftV.length; k++) wallU(u, u + SHAFT_D, liftV[k]! - IW, liftV[k]!);
    const lastV = liftV[liftV.length - 1]! + SHAFT_W;
    if (bf) {
      wallU(u, u + SHAFT_D, lastV, lastV + IW);
      items.push({ kind: 'wc', ring: rect(u, Math.min(u + SHAFT_D, Lf - t), vBf, v1), label: 'WC bf' });
      door(u, vBf + 0.2, 0, 1, 1, 0, 0.9);
    } else if (v1 - lastV > 0.5) {
      wallU(u, u + SHAFT_D, lastV, lastV + IW);
      items.push({ kind: 'schacht', ring: rect(u, u + SHAFT_D, lastV + IW, v1), label: 'S' });
    }
    u += SHAFT_D;
    const fEnd = nf >= 2 ? Lf : u1;
    if (fEnd - u > IW + 0.3) {
      wallV(u, u + IW, t, v1);
      items.push({ kind: 'schacht', ring: rect(u + IW, fEnd - (nf >= 2 ? IW / 2 : 0), t, v1), label: 'S' });
    }
    for (let k = 1; k < nf; k++) sanitary(k * Lf, k === nf - 1 ? u1 : (k + 1) * Lf, false, 0);
    return { pattern: 'durchgang', items, doorSpans };
  }
  // Randkern: Vorraum an der Vorderseite (v = 0), Treppenraum längs und Aufzug an der Rückseite
  const vv = v1 - SHAFT_D - IW; // Vorderkante der Rückwand
  if (vv - t < 1.1 || L - 2 * t < STAIR_L + FW + SHAFT_W) return null;
  items.push({ kind: 'vorraum', ring: rect(t, u1, t, vv) });
  const f1 = nf >= 2 ? Lf : u1;
  // Treppenraum hinter feuerbeständiger Wand mit T30-RS-Tür, daneben der Aufzug
  const du = t + DOOR_EDGE;
  wallU(t, t + STAIR_L, vv, vv + FW, [[du, du + STAIR_DOOR]]);
  door(du, vv, 1, 0, 0, -1, STAIR_DOOR);
  stair(t, t + STAIR_L, vv + FW, v1, false);
  let u = t + STAIR_L;
  wallV(u, u + FW, vv, v1);
  u += FW;
  const lu = u;
  wallU(lu, lu + SHAFT_W, vv, vv + IW, [[lu + (SHAFT_W - LIFT_DOOR) / 2, lu + (SHAFT_W + LIFT_DOOR) / 2]]);
  lift(rect(lu, lu + SHAFT_W, vv + IW, v1), rect(lu + (SHAFT_W - CAR_W) / 2, lu + (SHAFT_W + CAR_W) / 2, vv + IW + 0.15, vv + IW + 0.15 + CAR_D));
  move(lu + (SHAFT_W - MOVE) / 2, Math.max(t, vv - MOVE));
  u += SHAFT_W;
  if (f1 - u > IW + 0.3) {
    wallV(u, u + IW, vv, v1);
    wallU(u + IW, f1, vv, vv + IW);
    items.push({ kind: 'schacht', ring: rect(u + IW, f1, vv + IW, v1), label: 'S' });
  }
  for (let k = 1; k < nf; k++) {
    const fa = k * Lf, fb = k === nf - 1 ? u1 : (k + 1) * Lf;
    wallV(fa - IW / 2, fa + IW / 2, vv, v1);
    sanitary(fa + IW / 2, fb, true, vv);
  }
  doorSpans.push([P(0, 0), P(L, 0)]);
  return { pattern: 'rand', items, doorSpans };
}

/**
 * Kompakter Kern (Hotel/Wohnheim aus dem Wohnungsgenerator, 16.12.2026): Treppenraum zweiläufig längs, Aufzug am Ende fern der Tür,
 * wenn die Länge reicht (Schacht licht 1,80 × 2,60 m, Wand 20 cm). Die Tür vom Flur führt auf das Podest. null bei zu kleinem Kern
 * (licht < 2,40 m quer oder < 4,50 m längs) oder nicht rechtwinklig.
 */
export function compactCoreFit(core: readonly V[], door: V): OfficeCoreFit | null {
  if (core.length !== 4) return null;
  const [c0, c1, c2, c3] = core as [V, V, V, V];
  const a = len(sub(c1, c0)), b = len(sub(c2, c1));
  const long0 = a >= b;
  const o = long0 ? c0 : c1, uEnd = long0 ? c1 : c2, vEnd = long0 ? c3 : c0;
  const L = long0 ? a : b, W = long0 ? b : a;
  const U = { x: (uEnd.x - o.x) / L, y: (uEnd.y - o.y) / L };
  const Vv = { x: (vEnd.x - o.x) / W, y: (vEnd.y - o.y) / W };
  if (Math.abs(U.x * Vv.x + U.y * Vv.y) > 0.02) return null;
  const t = WALL, u1 = L - t, v1 = W - t;
  const w = v1 - t, l = u1 - t;
  if (w < 2.4 || l < 4.5) return null;
  const P = (u: number, v: number): V => ({ x: r4(o.x + U.x * u + Vv.x * v), y: r4(o.y + U.y * u + Vv.y * v) });
  const rect = (ua: number, ub: number, va: number, vb: number): V[] => [P(ua, va), P(ub, va), P(ub, vb), P(ua, vb)];
  const du = (door.x - o.x) * U.x + (door.y - o.y) * U.y;
  const dv = (door.x - o.x) * Vv.x + (door.y - o.y) * Vv.y;
  const items: OfficeCoreItem[] = [{ kind: 'basis', ring: rect(t, u1, t, v1) }];
  const rw0 = RUN_W, sw = STAIR_W;
  if (w >= sw + IW + SHAFT_W && l >= 2 * LANDING + 6 * TREAD) {
    // zwei Streifen: Treppenraum hinten (fern der Tür), vorn Vorraum mit Bewegungsfläche und Aufzug am Ende fern der Tür
    const front = dv < W / 2 ? 0 : 1;
    const V0 = (v: number) => (front === 0 ? v : W - v);
    const R = (ua: number, ub: number, va: number, vb: number) => rect(ua, ub, Math.min(V0(va), V0(vb)), Math.max(V0(va), V0(vb)));
    const PV = (u: number, v: number) => P(u, V0(v));
    const vs0 = v1 - sw, vw0 = vs0 - IW; // Treppe [vs0, v1], Wand [vw0, vs0], Vorraum [t, vw0]
    const wallAt = items.length; // Wand zwischen Vorraum und Treppenraum: wird unten mit der Öffnung der Treppenraumtür eingesetzt
    const liftAtEnd = du < L / 2;
    if (vw0 - t >= SHAFT_W && l - SHAFT_D - IW >= MOVE) {
      // Vorraum nur so lang wie nötig (Bewegungsfläche + Treppenraumtür, Nutzer 15.12.2026: „Aufzugsvorraum zu groß“): der Rest hinter dem
      // Aufzug wird Installationsschacht (braucht keinen Zugang)
      const VOR_MAX = 2.6;
      const spare = l - SHAFT_D - IW - VOR_MAX;
      const ab = spare >= IW + 0.6 ? spare : 0; // Schacht samt Wand
      const la = liftAtEnd ? u1 - SHAFT_D - ab : t + ab, lb = la + SHAFT_D;
      if (ab) {
        items.push({ kind: 'wand', ring: liftAtEnd ? R(lb, lb + IW, t, vw0) : R(la - IW, la, t, vw0) });
        items.push({ kind: 'schacht', ring: liftAtEnd ? R(lb + IW, u1, t, vw0) : R(t, la - IW, t, vw0), label: 'S' });
      }
      const vm = (t + vw0) / 2;
      const cu = (la + lb) / 2;
      const car = [PV(cu - CAR_D / 2, vm - CAR_W / 2), PV(cu + CAR_D / 2, vm - CAR_W / 2), PV(cu + CAR_D / 2, vm + CAR_W / 2), PV(cu - CAR_D / 2, vm + CAR_W / 2)];
      items.push({ kind: 'aufzug', ring: R(la, lb, vm - SHAFT_W / 2, vm + SHAFT_W / 2), label: 'A', lines: [car.concat([car[0]!]), [car[0]!, car[2]!], [car[1]!, car[3]!]] });
      items.push({ kind: 'wand', ring: liftAtEnd ? R(la - IW, la, t, vw0) : R(lb, lb + IW, t, vw0) });
      const va = liftAtEnd ? t : lb + IW, vb = liftAtEnd ? la - IW : u1;
      items.push({ kind: 'vorraum', ring: R(va, vb, t, vw0) });
      const m0 = liftAtEnd ? vb - MOVE : va;
      items.push({ kind: 'bewegung', ring: [], lines: [[PV(m0, t), PV(m0 + MOVE, t), PV(m0 + MOVE, t + Math.min(MOVE, vw0 - t)), PV(m0, t + Math.min(MOVE, vw0 - t)), PV(m0, t)]] });
    } else items.push({ kind: 'vorraum', ring: R(t, u1, t, vw0) });
    // Treppe längs im hinteren Streifen, T30-RS-Tür in der Wand zum Vorraum nahe der Flurtür
    const n = Math.max(6, Math.min(TREADS, Math.floor((l - 2 * LANDING) / TREAD)));
    const s0 = t + Math.max(LANDING, (l - n * TREAD) / 2), s1 = s0 + n * TREAD;
    const mid = vs0 + sw / 2;
    const lines: V[][] = [];
    for (let k = 0; k <= n; k++) lines.push([PV(s0 + k * TREAD, vs0), PV(s0 + k * TREAD, mid - EYE / 2)], [PV(s0 + k * TREAD, mid + EYE / 2), PV(s0 + k * TREAD, v1)]);
    const q0 = (vs0 + mid) / 2, q1 = (mid + v1) / 2;
    lines.push([PV(s0 + 0.15, q0), PV(s1 + LANDING / 2, q0), PV(s1 + LANDING / 2, q1), PV(s0 + 0.3, q1)]);
    items.push({ kind: 'treppe', ring: R(t, u1, vs0, v1), label: 'TR', lines });
    items.push({ kind: 'podest', ring: R(s0, s1, mid - EYE / 2, mid + EYE / 2) });
    // Tür auf das Podest an dem Ende, an dem die Flurtür liegt (Kern neben dem Flur, Flurtür bei u = L: sonst lag die Tür hinter dem Aufzug)
    const lo = t + 0.1 + STAIR_DOOR / 2, hi = u1 - 0.1 - STAIR_DOOR / 2;
    const dd = du <= L / 2
      ? Math.min(Math.max(du, lo), s0 - 0.05 - STAIR_DOOR / 2 > lo ? s0 - 0.05 - STAIR_DOOR / 2 : hi)
      : Math.max(Math.min(du, hi), s1 + 0.05 + STAIR_DOOR / 2 < hi ? s1 + 0.05 + STAIR_DOOR / 2 : lo);
    const h = dd - STAIR_DOOR / 2;
    // Nutzer 15.12.2026 („Türen kollidieren mit einer Wand“): die Wand bekommt die Öffnung der T30-RS-Tür
    const wl: OfficeCoreItem[] = [];
    if (h - t > 0.02) wl.push({ kind: 'wand', ring: R(t, h, vw0, vs0) });
    if (u1 - (h + STAIR_DOOR) > 0.02) wl.push({ kind: 'wand', ring: R(h + STAIR_DOOR, u1, vw0, vs0) });
    items.splice(wallAt, 0, ...wl);
    const arc: V[] = [];
    for (let k = 0; k <= 8; k++) { const ph = (k / 8) * (Math.PI / 2); arc.push(PV(h + STAIR_DOOR * Math.cos(ph), vs0 + STAIR_DOOR * Math.sin(ph))); }
    items.push({ kind: 'tuer', ring: [], lines: [[PV(h, vs0), PV(h, vs0 + STAIR_DOOR)], arc] });
    // Türen vom Flur nur am Vorraum: Vorderseite und die Stirnseiten auf Vorraumbreite
    return { pattern: 'rand', items, doorSpans: [[PV(0, 0), PV(L, 0)], [PV(0, 0), PV(0, vw0)], [PV(L, 0), PV(L, vw0)]] };
  }
  void rw0;
  // Aufzug am Ende fern der Tür, wenn danach noch ein Treppenraum von 4,50 m bleibt
  const liftL = SHAFT_D + IW;
  const lift = l - liftL >= 4.5 && w >= SHAFT_W;
  const liftAtEnd = du < L / 2;
  let sa = t, sb = u1;
  if (lift) {
    const la = liftAtEnd ? u1 - SHAFT_D : t, lb = liftAtEnd ? u1 : t + SHAFT_D;
    const vm = (t + v1) / 2;
    const r = rect(la, lb, vm - SHAFT_W / 2, vm + SHAFT_W / 2);
    const cu = (la + lb) / 2, cw = CAR_D / 2, ch = CAR_W / 2;
    const car = [P(cu - cw, vm - ch), P(cu + cw, vm - ch), P(cu + cw, vm + ch), P(cu - cw, vm + ch)];
    items.push({ kind: 'aufzug', ring: r, label: 'A', lines: [car.concat([car[0]!]), [car[0]!, car[2]!], [car[1]!, car[3]!]] });
    if (liftAtEnd) { items.push({ kind: 'wand', ring: rect(la - IW, la, t, v1) }); sb = la - IW; }
    else { items.push({ kind: 'wand', ring: rect(lb, lb + IW, t, v1) }); sa = lb + IW; }
  }
  // Treppe: zwei Läufe längs, Antritt am Podest bei der Tür; Lauflänge nach dem verfügbaren Raum (≤ 10 Auftritte)
  const len0 = sb - sa;
  const n = Math.max(6, Math.min(TREADS, Math.floor((len0 - 2 * LANDING) / TREAD)));
  const run = n * TREAD;
  const nearDoor = Math.abs(du - sa) <= Math.abs(du - sb);
  const s0 = nearDoor ? sa + Math.max(LANDING, (len0 - run) / 2) : sb - Math.max(LANDING, (len0 - run) / 2) - run, s1 = s0 + run;
  const rw = Math.min(RUN_W, (w - EYE) / 2);
  const mid = (t + v1) / 2;
  const lines: V[][] = [];
  for (let k = 0; k <= n; k++) lines.push([P(s0 + k * TREAD, mid - EYE / 2 - rw), P(s0 + k * TREAD, mid - EYE / 2)], [P(s0 + k * TREAD, mid + EYE / 2), P(s0 + k * TREAD, mid + EYE / 2 + rw)]);
  const q0 = mid - EYE / 2 - rw / 2, q1 = mid + EYE / 2 + rw / 2;
  const turnU = nearDoor ? s1 + LANDING / 2 : s0 - LANDING / 2, startU = nearDoor ? s0 + 0.15 : s1 - 0.15;
  lines.push([P(startU, q0), P(turnU, q0), P(turnU, q1), P(nearDoor ? s0 + 0.3 : s1 - 0.3, q1)]);
  items.push({ kind: 'treppe', ring: rect(sa, sb, t, v1), label: 'TR', lines });
  items.push({ kind: 'podest', ring: rect(s0, s1, mid - EYE / 2, mid + EYE / 2) });
  return { pattern: 'rand', items, doorSpans: [[P(0, 0), P(L, 0)], [P(0, W), P(L, W)], [P(0, 0), P(0, W)], [P(L, 0), P(L, W)]] };
}

/** Mindestmaße des Hochhauskerns (Achsmaß, mit Kernwänden): längs der Flurseite und Tiefe */
export const HH_CORE_L = 6.8, HH_CORE_W = 6.05;
/** flacher Hochhauskern (schmales Zimmerband, z. B. Schaft eines T): Treppe längs, daneben zwei Aufzüge, davor durchgehender Vorraum */
export const HH_CORE_L_FLACH = 9.6, HH_CORE_W_FLACH = 4.9;
/** Vorraum des Sicherheitstreppenraums / Feuerwehraufzugs: Tiefe (Abstand Flurtür – Schachttüren ≥ 3 m, MHHR 6.1.1.4) */
const HH_VOR_D = 3.0;

/**
 * Hochhauskern für Hotel/Wohnheim/Büro (Nutzer 15.12.2026: „Für Häuser oberhalb der Hochhausgrenze sollten ebenfalls Kerne entwickelt
 * werden“; Dok. 123 §4, MHHR 04/2008 i. d. F. 02/2012):
 * - innenliegender Sicherheitstreppenraum (MHHR 4.2.1/4.2.3, bis 60 m einer genügt): Treppenraum quer an der fernen Stirn, Zugang nur
 *   über den Vorraum (T30-RS), Druckbelüftung (Kennzeichnung);
 * - Vorraum ≥ 6 m² für Sicherheitstreppenraum und Feuerwehraufzug zugleich (MHHR 6.1.3), an der Flurseite, Flurtür T30-RS; Tiefe 3,00 m
 *   → Abstand Flurtür – Schachttüren ≥ 3 m (MHHR 6.1.1.4);
 * - hinter dem Vorraum Feuerwehraufzug (Fahrkorb 1,10 × 2,10 m, krankentragengeeignet, MHHR 6.1.1.6) und ein zweiter Aufzug,
 *   Schächte licht 1,80 × 2,60 m, Wände 20 cm;
 * - Rest an der Stirn der Flurtür und hinter den Aufzügen: Installationsschacht.
 * `door`: Lage der Flurtür (bestimmt die Flurseite und die Stirn des Treppenraums: die ferne). null, wenn der Kern zu klein ist
 * (< 6,80 × 6,05 m) oder nicht rechtwinklig.
 */
/**
 * Zentralkern K8 aus zwei Hälften Seite an Seite (gemeinsame Langseite): die Sicherheitstreppenräume liegen diagonal (je Hälfte am
 * anderen Ende), damit die beiden Rettungswege weit auseinander liegen. Liefert den Endpunkt (Mitte der Stirn), an den der Treppenraum
 * der Hälfte `c` soll, sonst null.
 */
export function pairedStairEnd(c: readonly V[], all: readonly (readonly V[])[]): V | null {
  if (c.length !== 4) return null;
  const E = [0, 1, 2, 3].map((k) => [c[k]!, c[(k + 1) % 4]!] as const);
  const lens = E.map(([p, q]) => len(sub(q, p)));
  const Lmax = Math.max(...lens);
  if (Lmax - Math.min(...lens) < 0.5) return null;
  const k0 = lens.indexOf(Lmax);
  let U = mul(sub(E[k0]![1], E[k0]![0]), 1 / Lmax);
  if (U.x < -0.01 || (Math.abs(U.x) <= 0.01 && U.y < 0)) U = mul(U, -1);
  const cen = (r: readonly V[]): V => ({ x: r.reduce((t, p) => t + p.x, 0) / r.length, y: r.reduce((t, p) => t + p.y, 0) / r.length });
  const mc = cen(c);
  const N = { x: -U.y, y: U.x };
  const W = Math.min(...lens);
  const other = all.find((d) => d !== c && d.length === 4 && (() => {
    const md = cen(d), dv = sub(md, mc);
    return Math.abs(dot(dv, U)) < 0.5 && Math.abs(Math.abs(dot(dv, N)) - W) < 0.5;
  })());
  if (!other) return null;
  const sign = dot(sub(cen(other), mc), N) > 0 ? 1 : -1;
  return add(mc, mul(U, (sign * Lmax) / 2));
}

export function hochhausCoreFit(core: readonly V[], door: V, opts: { sanitary?: boolean; service?: boolean; lifts?: number } = {}): OfficeCoreFit | null {
  if (core.length !== 4) return null;
  // Rahmen: v = 0 ist die Kante, an der die Flurtür liegt
  let best = -1, bd = Infinity;
  for (let k = 0; k < 4; k++) {
    const a = core[k]!, b = core[(k + 1) % 4]!;
    const d = sub(b, a), L = len(d) || 1;
    const tt = Math.max(0, Math.min(1, ((door.x - a.x) * d.x + (door.y - a.y) * d.y) / (L * L)));
    const dist = len(sub(door, { x: a.x + d.x * tt, y: a.y + d.y * tt }));
    if (dist < bd) { bd = dist; best = k; }
  }
  let o = core[best]!, e = core[(best + 1) % 4]!;
  const L = len(sub(e, o));
  let U = { x: (e.x - o.x) / L, y: (e.y - o.y) / L };
  const c2 = core[(best + 2) % 4]!;
  let Vn = { x: -U.y, y: U.x };
  if ((c2.x - o.x) * Vn.x + (c2.y - o.y) * Vn.y < 0) Vn = { x: -Vn.x, y: -Vn.y };
  const W = (c2.x - o.x) * Vn.x + (c2.y - o.y) * Vn.y;
  if (Math.abs((core[(best + 3) % 4]!.x - o.x) * U.x + (core[(best + 3) % 4]!.y - o.y) * U.y) > 0.05) return null; // nicht rechtwinklig
  if (L < HH_CORE_L - 1e-6 || W < HH_CORE_W_FLACH - 1e-6) return null;
  if (W < HH_CORE_W - 1e-6) return L >= HH_CORE_L_FLACH - 1e-6 ? hochhausFlach(o, e, U, Vn, L, W, door, !!opts.sanitary) : null;
  // Treppenraum an der Stirn fern der Flurtür: liegt die Tür in der ersten Hälfte, Rahmen spiegeln
  const du0 = (door.x - o.x) * U.x + (door.y - o.y) * U.y;
  if (du0 < L / 2) { o = e; U = { x: -U.x, y: -U.y }; e = core[best]!; }
  const P = (u: number, v: number): V => ({ x: r4(o.x + U.x * u + Vn.x * v), y: r4(o.y + U.y * u + Vn.y * v) });
  const rect = (ua: number, ub: number, va: number, vb: number): V[] => [P(ua, va), P(ub, va), P(ub, vb), P(ua, vb)];
  const t = WALL, u1 = L - t, v1 = W - t;
  const items: OfficeCoreItem[] = [{ kind: 'basis', ring: rect(t, u1, t, v1) }];
  // Sicherheitstreppenraum quer (Läufe längs v), Podest an der Flurseite
  const sa = t, sb = t + STAIR_W, s0 = t + LANDING, s1 = s0 + TREADS * TREAD;
  const mid = (sa + sb) / 2;
  const lines: V[][] = [];
  for (let k = 0; k <= TREADS; k++) lines.push([P(sa, s0 + k * TREAD), P(mid - EYE / 2, s0 + k * TREAD)], [P(mid + EYE / 2, s0 + k * TREAD), P(sb, s0 + k * TREAD)]);
  const q0 = (sa + mid) / 2, q1 = (mid + sb) / 2;
  lines.push([P(q1, s0 + 0.15), P(q1, s1 + LANDING / 2), P(q0, s1 + LANDING / 2), P(q0, s0 + 0.3)]);
  items.push({ kind: 'treppe', ring: rect(sa, sb, t, v1), label: 'STR', lines });
  items.push({ kind: 'podest', ring: rect(mid - EYE / 2, mid + EYE / 2, s0, s1) });
  // Treppenraumwand F90 mit T30-RS-Tür zum Vorraum (auf dem Podest an der Flurseite)
  const wa = sb, wb = sb + FW;
  const d0 = t + 0.15, d1 = d0 + STAIR_DOOR;
  items.push({ kind: 'wand', ring: rect(wa, wb, d1, v1) });
  const arc: V[] = [];
  for (let k = 0; k <= 8; k++) { const ph = (k / 8) * (Math.PI / 2); arc.push(P(wa - STAIR_DOOR * Math.sin(ph), d0 + STAIR_DOOR * Math.cos(ph))); }
  items.push({ kind: 'tuer', ring: [], lines: [[P(wa, d0), P(wa - STAIR_DOOR, d0)], [P(wa, d1), ...arc.slice(1)]] });
  // Vorraum an der Flurseite, dahinter zwei Aufzüge (Feuerwehraufzug zuerst, am Treppenraum)
  // Aufzugsgruppe (Zentralkern K8, sehr hohe Türme): weitere Aufzüge neben FA + A, solange der Rest die WC-Anlage bzw. das
  // Etagenoffice trägt
  const restNeed = opts.sanitary ? 4.4 + IW : opts.service ? 4.2 + IW : 0;
  let nL = 2;
  while (nL < Math.max(2, Math.min(4, opts.lifts ?? 2)) && u1 - (wb + (nL + 1) * SHAFT_W + nL * IW) >= restNeed) nL++;
  const va = wb, vbU = Math.min(u1, va + nL * SHAFT_W + (nL - 1) * IW);
  const vD = t + HH_VOR_D;
  items.push({ kind: 'vorraum', ring: rect(va, vbU, t, vD), label: 'Vorraum FA/STR' });
  const ls = vD + IW, le = ls + SHAFT_D;
  const gaps: [number, number][] = [];
  const shafts: [number, number, string][] = Array.from({ length: nL }, (_, k) => [va + k * (SHAFT_W + IW), va + k * (SHAFT_W + IW) + SHAFT_W, k === 0 ? 'FA' : 'A'] as [number, number, string]);
  for (const [a, b, lab] of shafts) {
    const cu = (a + b) / 2;
    gaps.push([cu - LIFT_DOOR / 2, cu + LIFT_DOOR / 2]);
    const car = [P(cu - CAR_W / 2, ls + 0.15), P(cu + CAR_W / 2, ls + 0.15), P(cu + CAR_W / 2, ls + 0.15 + CAR_D), P(cu - CAR_W / 2, ls + 0.15 + CAR_D)];
    items.push({ kind: 'aufzug', ring: rect(a, b, ls, le), label: lab, lines: [car.concat([car[0]!]), [car[0]!, car[2]!], [car[1]!, car[3]!]] });
    items.push({ kind: 'bewegung', ring: [], lines: [[P(cu - MOVE / 2, vD - MOVE), P(cu + MOVE / 2, vD - MOVE), P(cu + MOVE / 2, vD), P(cu - MOVE / 2, vD), P(cu - MOVE / 2, vD - MOVE)]] });
  }
  // Wand Vorraum/Schächte mit Schachttüren, Wand zwischen den Schächten
  let cur = va;
  for (const [g0, g1] of gaps) { if (g0 - cur > 0.02) items.push({ kind: 'wand', ring: rect(cur, g0, vD, ls) }); cur = g1; }
  if (vbU - cur > 0.02) items.push({ kind: 'wand', ring: rect(cur, vbU, vD, ls) });
  for (let k = 1; k < nL; k++) items.push({ kind: 'wand', ring: rect(va + k * SHAFT_W + (k - 1) * IW, va + k * (SHAFT_W + IW), ls, le) });
  // hinter den Aufzügen bis zur Rückwand und an der Stirn der Flurtür: Installationsschacht
  // Hotel/Wohnheim mit tiefem Kern (Turm 40 × 40, Kernhälfte ≈ 11 m tief): hinter den Aufzügen ein Lager, erreichbar vom Etagenoffice
  // (unabhängige Prüfung 16.12.2026: dort lag eine 50-m²-Schachtfläche)
  const backStore = !!opts.service && !opts.sanitary && v1 - le - IW >= 2.4 && u1 - vbU - IW >= 4.2;
  if (v1 - le > IW + 0.4) {
    items.push({ kind: 'wand', ring: rect(va, vbU, le, le + IW) });
    if (backStore) {
      items.push({ kind: 'schacht', ring: rect(va, va + 1.2, le + IW, v1), label: 'S' });
      items.push({ kind: 'wand', ring: rect(va + 1.2, va + 1.2 + IW, le + IW, v1) });
      items.push({ kind: 'putz', ring: rect(va + 1.2 + IW, vbU, le + IW, v1), label: 'Lager' });
    } else items.push({ kind: 'schacht', ring: rect(va, vbU, le + IW, v1), label: 'S' });
  }
  const spans: [V, V][] = [[P(va, 0), P(vbU, 0)]];
  let rest0 = vbU;
  // Büro: WC-Anlage mit eigenem Vorraum im Rest (nicht über den Vorraum des Feuerwehraufzugs, MHHR 6.1.3)
  if (opts.sanitary && u1 - vbU - IW >= 4.4) {
    const w0 = vbU + IW, w1 = u1 - w0 > 7.2 ? w0 + 6.0 : u1;
    items.push({ kind: 'wand', ring: rect(vbU, w0, t, v1) });
    const lv = t + 1.8;
    items.push({ kind: 'vorraum', ring: rect(w0, w1, t, lv), label: 'Vorraum WC' });
    const mid2 = (w0 + w1) / 2;
    items.push({ kind: 'wand', ring: rect(w0, Math.max(w0, mid2 - 0.45 - IW / 2 - 0.9), lv, lv + IW) });
    items.push({ kind: 'wand', ring: rect(mid2 - IW / 2 - 0.45, mid2 + IW / 2 + 0.45, lv, lv + IW) });
    items.push({ kind: 'wand', ring: rect(Math.min(w1, mid2 + 0.45 + IW / 2 + 0.9), w1, lv, lv + IW) });
    items.push({ kind: 'wand', ring: rect(mid2 - IW / 2, mid2 + IW / 2, lv + IW, v1) });
    items.push({ kind: 'wc', ring: rect(w0, mid2 - IW / 2, lv + IW, v1), label: 'WC D' }, { kind: 'wc', ring: rect(mid2 + IW / 2, w1, lv + IW, v1), label: 'WC H' });
    spans.push([P(w0 + 0.1, 0), P(w1 - 0.1, 0)]);
    rest0 = w1 - IW;
  }
  if (opts.service && !opts.sanitary && u1 - rest0 - IW >= 4.2) {
    // Hotel/Wohnheim: Rest als Etagenoffice (Wäsche, Reinigung) mit Tür zum Flur, am Ende ein Installationsschacht 1,20 m
    const sEnd = u1 - 1.2, r0 = rest0 + IW;
    // tiefer Kern: Etagenoffice vorn (5 m), dahinter Wäsche; Türen Etagenoffice → Wäsche und → Lager hinter den Aufzügen
    const deep = v1 - t > 7.6;
    const ve = deep ? t + 5.0 : v1;
    const door = (u0: number, v0: number, alongU: boolean) => {
      const arc: V[] = [];
      for (let k = 0; k <= 8; k++) { const ph = (k / 8) * (Math.PI / 2); arc.push(alongU ? P(u0 + 0.9 * Math.cos(ph), v0 + 0.9 * Math.sin(ph)) : P(u0 - 0.9 * Math.sin(ph), v0 + 0.9 * Math.cos(ph))); }
      items.push({ kind: 'tuer', ring: [], lines: alongU ? [[P(u0, v0), P(u0, v0 + 0.9)], arc] : [[P(u0, v0), P(u0 - 0.9, v0)], arc] });
    };
    if (backStore) {
      // Wand zum Lager mit Tür (am Etagenoffice-Ende des Lagers)
      const dv0 = Math.max(le + IW + 0.15, ve - 1.1);
      items.push({ kind: 'wand', ring: rect(rest0, r0, t, dv0) }, { kind: 'wand', ring: rect(rest0, r0, dv0 + 0.9, v1) });
      door(r0, dv0, false);
    } else items.push({ kind: 'wand', ring: rect(rest0, r0, t, v1) });
    items.push({ kind: 'putz', ring: rect(r0, sEnd - IW, t, ve), label: 'Etagenoffice' });
    if (deep) {
      const du = r0 + 0.3;
      items.push({ kind: 'wand', ring: rect(r0, du, ve, ve + IW) }, { kind: 'wand', ring: rect(du + 0.9, sEnd - IW, ve, ve + IW) });
      door(du, ve + IW, true);
      items.push({ kind: 'putz', ring: rect(r0, sEnd - IW, ve + IW, v1), label: 'Wäsche' });
    }
    items.push({ kind: 'wand', ring: rect(sEnd - IW, sEnd, t, v1) });
    items.push({ kind: 'schacht', ring: rect(sEnd, u1, t, v1), label: 'S' });
    const h0 = r0 + 0.3, h1 = h0 + 0.9;
    const arc: V[] = [];
    for (let k = 0; k <= 8; k++) { const ph = (k / 8) * (Math.PI / 2); arc.push(P(h0 + 0.9 * Math.cos(ph), t + 0.9 * Math.sin(ph))); }
    // wie die Treppenraumtür: erste Linie vom Band (offenes Blatt), zweite von der Gegenzarge als Bogen
    items.push({ kind: 'tuer', ring: [], lines: [[P(h0, t), P(h0, t + 0.9)], arc] });
    spans.push([P(r0 + 0.1, 0), P(sEnd - IW - 0.1, 0)]);
  } else if (u1 - rest0 > IW + 0.4) {
    items.push({ kind: 'wand', ring: rect(rest0, rest0 + IW, t, v1) });
    items.push({ kind: 'schacht', ring: rect(rest0 + IW, u1, t, v1), label: 'S' });
  }
  return { pattern: 'hochhaus', items, doorSpans: spans };
}

/**
 * Flacher Hochhauskern (Zimmerband < 6 m tief): an der Rückseite Sicherheitstreppenraum längs (Läufe parallel zum Flur), daneben
 * Feuerwehraufzug und Aufzug; davor über die ganze Länge der Vorraum (≥ 1,80 m tief, ≥ 6 m²). Flurtür am Treppenende, Schachttüren am
 * anderen Ende (≥ 3 m Abstand, MHHR 6.1.1.4), Treppenraumtür vom Vorraum auf das Podest.
 */
function hochhausFlach(o0: V, e0: V, U0: V, Vn: V, L: number, W: number, door: V, sanitary: boolean): OfficeCoreFit | null {
  let o = o0, U = U0;
  // Treppe am Ende der Flurtür (kurzer Weg Flur → Vorraum → Treppenraum), Aufzüge am anderen Ende
  const du0 = (door.x - o.x) * U.x + (door.y - o.y) * U.y;
  if (du0 > L / 2) { o = e0; U = { x: -U.x, y: -U.y }; }
  const P = (u: number, v: number): V => ({ x: r4(o.x + U.x * u + Vn.x * v), y: r4(o.y + U.y * u + Vn.y * v) });
  const rect = (ua: number, ub: number, va: number, vb: number): V[] => [P(ua, va), P(ub, va), P(ub, vb), P(ua, vb)];
  const t = WALL, u1 = L - t, v1 = W - t;
  const back = Math.max(STAIR_W, SHAFT_D);
  const vr1 = v1 - back - FW; // Vorraum v ∈ [t, vr1]
  if (vr1 - t < 1.8 - 1e-6) return null;
  const items: OfficeCoreItem[] = [{ kind: 'basis', ring: rect(t, u1, t, v1) }];
  // Treppenraum längs an der Rückseite: Podest am Anfang (u klein), Läufe längs u
  const sa = v1 - back, sb = v1;
  const s0 = t + LANDING, s1 = s0 + TREADS * TREAD;
  const su1 = s1 + LANDING;
  const mid = (sa + sb) / 2;
  const lines: V[][] = [];
  for (let k = 0; k <= TREADS; k++) lines.push([P(s0 + k * TREAD, sa), P(s0 + k * TREAD, mid - EYE / 2)], [P(s0 + k * TREAD, mid + EYE / 2), P(s0 + k * TREAD, sb)]);
  const q0 = (sa + mid) / 2, q1 = (mid + sb) / 2;
  lines.push([P(s0 + 0.15, q0), P(s1 + LANDING / 2, q0), P(s1 + LANDING / 2, q1), P(s0 + 0.3, q1)]);
  items.push({ kind: 'treppe', ring: rect(t, su1, sa, sb), label: 'STR', lines });
  items.push({ kind: 'podest', ring: rect(s0, s1, mid - EYE / 2, mid + EYE / 2) });
  // Wand Vorraum | Treppenraum mit Tür am Podest (u ∈ [t+0.15, …])
  const d0 = t + 0.15, d1 = d0 + STAIR_DOOR;
  items.push({ kind: 'wand', ring: rect(d1, su1, vr1, sa) });
  const arc: V[] = [];
  for (let k = 0; k <= 8; k++) { const ph = (k / 8) * (Math.PI / 2); arc.push(P(d0 + STAIR_DOOR * Math.cos(ph), vr1 - STAIR_DOOR * Math.sin(ph))); }
  items.push({ kind: 'tuer', ring: [], lines: [[P(d0, vr1), P(d0, vr1 - STAIR_DOOR)], [P(d1, vr1), ...arc.slice(1)]] });
  // Wand Treppenraum | Aufzüge, dann zwei Schächte an der Rückseite
  items.push({ kind: 'wand', ring: rect(su1, su1 + FW, vr1, v1) });
  const a0 = su1 + FW;
  if (a0 + 2 * SHAFT_W + IW > u1 + 1e-6) return null;
  const la = v1 - SHAFT_D; // Schachtvorderkante
  const gaps: [number, number][] = [];
  const shafts: [number, number, string][] = [[a0, a0 + SHAFT_W, 'FA'], [a0 + SHAFT_W + IW, a0 + 2 * SHAFT_W + IW, 'A']];
  for (const [a, b, lab] of shafts) {
    const cu = (a + b) / 2;
    gaps.push([cu - LIFT_DOOR / 2, cu + LIFT_DOOR / 2]);
    const car = [P(cu - CAR_W / 2, v1 - 0.15 - CAR_D), P(cu + CAR_W / 2, v1 - 0.15 - CAR_D), P(cu + CAR_W / 2, v1 - 0.15), P(cu - CAR_W / 2, v1 - 0.15)];
    items.push({ kind: 'aufzug', ring: rect(a, b, la, v1), label: lab, lines: [car.concat([car[0]!]), [car[0]!, car[2]!], [car[1]!, car[3]!]] });
    items.push({ kind: 'bewegung', ring: [], lines: [[P(cu - MOVE / 2, la - IW - MOVE), P(cu + MOVE / 2, la - IW - MOVE), P(cu + MOVE / 2, la - IW), P(cu - MOVE / 2, la - IW), P(cu - MOVE / 2, la - IW - MOVE)]] });
  }
  const sEnd = a0 + 2 * SHAFT_W + IW;
  let cur = a0;
  for (const [g0, g1] of gaps) { if (g0 - cur > 0.02) items.push({ kind: 'wand', ring: rect(cur, g0, la - IW, la) }); cur = g1; }
  if (sEnd - cur > 0.02) items.push({ kind: 'wand', ring: rect(cur, sEnd, la - IW, la) });
  items.push({ kind: 'wand', ring: rect(a0 + SHAFT_W, a0 + SHAFT_W + IW, la, v1) });
  // Vorraum vorn über die ganze Länge bis zum Ende der Schächte; Rest an der Stirn: Installationsschacht
  const vEnd = u1 - sEnd > IW + 0.4 ? sEnd : u1;
  const spans: [V, V][] = [[P(t, 0), P(Math.min(a0, t + 3), 0)]];
  // Büro (zweites Achsfeld): WC-Anlage mit eigenem Vorraum hinter einer Wand – nicht über den Vorraum des Feuerwehraufzugs (MHHR 6.1.3:
  // Vorraum nur zu Flur, Treppenraum und Aufzug); Flurtür in den WC-Vorraum, WC D | WC H an der Rückseite, Rest Putzraum/Schacht
  let sanEnd = vEnd;
  if (sanitary && u1 - (sEnd + IW) >= 4.4) {
    const w0 = sEnd + IW, w1 = u1;
    items.push({ kind: 'wand', ring: rect(sEnd, w0, t, v1) });
    const lobbyD = Math.min(vr1 - t, 1.8);
    const lv = t + lobbyD;
    items.push({ kind: 'vorraum', ring: rect(w0, w1, t, lv), label: 'Vorraum WC' });
    const mid2 = (w0 + w1) / 2;
    items.push({ kind: 'wand', ring: rect(w0, Math.max(w0, mid2 - 0.45 - IW / 2 - 0.9), lv, lv + IW) });
    items.push({ kind: 'wand', ring: rect(mid2 - IW / 2 - 0.45, mid2 + IW / 2 + 0.45, lv, lv + IW) });
    items.push({ kind: 'wand', ring: rect(Math.min(w1, mid2 + 0.45 + IW / 2 + 0.9), w1, lv, lv + IW) });
    items.push({ kind: 'wand', ring: rect(mid2 - IW / 2, mid2 + IW / 2, lv + IW, v1) });
    items.push({ kind: 'wc', ring: rect(w0, mid2 - IW / 2, lv + IW, v1), label: 'WC D' }, { kind: 'wc', ring: rect(mid2 + IW / 2, w1, lv + IW, v1), label: 'WC H' });
    spans.push([P(w0 + 0.1, 0), P(w1 - 0.1, 0)]);
    sanEnd = u1;
  }
  // Vorraum reicht unter den Schächten bis an ihre Türwand
  items.push({ kind: 'vorraum', ring: [P(t, t), P(vEnd, t), P(vEnd, la - IW), P(a0, la - IW), P(a0, vr1), P(t, vr1)], label: 'Vorraum FA/STR' });
  if (vEnd < u1 && sanEnd < u1) {
    items.push({ kind: 'wand', ring: rect(sEnd, sEnd + IW, t, v1) });
    items.push({ kind: 'schacht', ring: rect(sEnd + IW, u1, t, v1), label: 'S' });
  }
  return { pattern: 'hochhaus', items, doorSpans: spans };
}

/** Strecke (m), auf der eine Treppenraumfläche des Kernmusters an den Anbau stößt */
export function stairOnAnnex(fit: OfficeCoreFit, annex: readonly V[]): number {
  let best = 0;
  for (const it of fit.items) {
    if (it.kind !== 'treppe' || it.ring.length < 3) continue;
    for (let k = 0; k < it.ring.length; k++) {
      const a0 = it.ring[k]!, b0 = it.ring[(k + 1) % it.ring.length]!, dx = b0.x - a0.x, dy = b0.y - a0.y, L = Math.hypot(dx, dy);
      if (L < 0.5) continue;
      const ux = dx / L, uy = dy / L;
      for (let j = 0; j < annex.length; j++) {
        const p = annex[j]!, q = annex[(j + 1) % annex.length]!;
        const off = (r: V) => Math.abs(ux * (r.y - a0.y) - uy * (r.x - a0.x));
        if (off(p) > 0.3 || off(q) > 0.3) continue;
        const sp = ux * (p.x - a0.x) + uy * (p.y - a0.y), sq = ux * (q.x - a0.x) + uy * (q.y - a0.y);
        best = Math.max(best, Math.min(L, Math.max(sp, sq)) - Math.max(0, Math.min(sp, sq)));
      }
    }
  }
  return best;
}

/**
 * Variante B am Eckkern mit Anbau (Nutzer 17.12.2026, „Podest im Winkel“): Lage des Kernmusters, bei der der Treppenraum mit dem
 * verlängerten Zwischenpodest an den Anbau stößt – die Läufe bleiben gerade, das Podest nimmt mit dem Anbau den Winkel auf. Alle vier
 * Drehungen und beide Seiten; `accept` prüft die Türen wie die übliche Wahl.
 */
export function podestFitToward(core: readonly V[], annex: readonly V[], accept: (f: OfficeCoreFit) => boolean, opts: { sanitary?: boolean } = {}): OfficeCoreFit | null {
  if (core.length !== 4) return null;
  let best: OfficeCoreFit | null = null, bestL = 1.2;
  for (let k = 0; k < 4; k++)
    for (const front of [0, 1] as const) {
      const c = [0, 1, 2, 3].map((i) => core[(i + k) % 4]!);
      const f = officeCoreFit(c, front, k % 2 === 1, { ...opts, podestBack: true });
      if (!f || !accept(f)) continue;
      const l = stairOnAnnex(f, annex);
      if (l > bestL + 0.05) { best = f; bestL = l; }
    }
  return best;
}
