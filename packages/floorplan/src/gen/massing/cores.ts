/**
 * Kerne aus dem Volumen (RFC 026 §8, Leitplan W4): Zahl und Lage der Treppen-/Aufzugskerne je Baukörper schon in der
 * Massenstudie, über alle Geschosse gestapelt.
 *
 * Regeln (ANNAHMEN der Massenstudie, im Grundriss ersetzt durch die Kerne des gewählten Regelgeschosses):
 *  - Spännertyp nach Gebäudetiefe: bis 13,75 m Dreispänner (Büro-Standard 4 + 2 + 4 für Riegel), darüber Vierspänner;
 *    Punkthäuser ein Kern in der Mitte.
 *  - Wohnungsbreite = mittlere BGF je Wohnung / Gebäudetiefe; Abschnitt je Kern = Spänner · Breite + Kern.
 *  - Rettungsweg: jede Stelle ≤ 35 m Lauflänge bis zum notwendigen Treppenraum (§ 35 Abs. 2 SächsBO, Art. 33 Abs. 2
 *    BayBO); gemessen entlang der Gebäudeachse vom Gebäudeende bis zur Kernmitte + halbe Tiefe (Stichweg).
 *  - Aufzug ab der Büro-Option „Aufzug ab n Geschossen“ (Standard 4, Staffel zählt) bzw. gesetzlich über 13 m
 *    (§ 39 Abs. 4 SächsBO, Art. 37 Abs. 4 BayBO).
 *  - Lage an der Längsfassade, die am wenigsten Sonne bekommt (Nordseite), Kern 3,0 × 5,5 m, mit Aufzug 4,5 × 5,5 m.
 *  - Winkel/U/Blockrand: Kerne je Volumen, nicht in den Eckfeldern (Brandwand/Innenecke).
 */
import type { MassingBuilding, MassingCore, MassingFinding, PlanningLaw, SiteModel, XY } from '@/model';
import { stateLaw } from '@/core';
import { averageUnitM2, pointInRing, rotate, WF_PER_BGF } from '@/site';

export const CORE_W = 3.0;
export const CORE_W_LIFT = 4.5;
export const CORE_D = 5.5;
export const ESCAPE_MAX_M = 35;
export const LIFT_HEIGHT_M = 13;

export interface CoreOptions {
  liftFromStoreys?: number | null;
}

export interface CorePlan {
  cores: MassingCore[];
  /** größte Lauflänge bis zum nächsten Kern (m) */
  escapeMaxM: number;
  lift: boolean;
  spaenner: number;
  finding: MassingFinding;
}

export function coresFor(site: SiteModel, law: PlanningLaw, b: MassingBuilding, opt: CoreOptions = {}): CorePlan {
  const v0 = b.volumes[0]!;
  const storeysAll = v0.storeys + (v0.stackedSetbackM > 0 ? 1 : 0);
  const topFloorM = (storeysAll - 1) * v0.storeyHeightM;
  const liftFrom = opt.liftFromStoreys === undefined ? 4 : opt.liftFromStoreys;
  const lift = topFloorM > LIFT_HEIGHT_M || (liftFrom != null && storeysAll >= liftFrom);
  const cw = lift ? CORE_W_LIFT : CORE_W;
  const unitBgf = averageUnitM2() / WF_PER_BGF;
  const cores: MassingCore[] = [];
  let escapeMax = 0;
  let spaenner = 0;
  const vols = b.volumes;
  vols.forEach((v, vi) => {
    const fr = frame(v.footprint, v.axisDeg);
    const L = fr.L, D = fr.D;
    // Eckfelder (Überdeckung mit anderen Volumen desselben Gebäudes) bleiben frei
    const blocked: [number, number][] = [];
    vols.forEach((o, oi) => {
      if (oi === vi) return;
      const us = o.footprint.map((p) => toFrame(fr, p).u);
      const lo = Math.max(0, Math.min(...us)), hi = Math.min(L, Math.max(...us));
      const vsO = o.footprint.map((p) => toFrame(fr, p).v);
      if (hi - lo > 0.5 && Math.max(...vsO) > 0.5 && Math.min(...vsO) < D - 0.5) blocked.push([lo, hi]);
    });
    const freeLen = L - blocked.reduce((a, [lo, hi]) => a + (hi - lo), 0);
    if (freeLen < 8) return;
    const point = b.typology === 'punkt' && vols.length === 1;
    const s = point ? 4 : D <= 13.75 ? 3 : 4;
    spaenner = Math.max(spaenner, s);
    const w = Math.max(6, unitBgf / Math.max(8, D));
    const span = point ? Infinity : s * w + cw;
    let n = point ? 1 : Math.max(1, Math.round(freeLen / span));
    let pos: number[] = [];
    for (let iter = 0; iter < 6; iter++) {
      pos = place(n, L, blocked, cw);
      const esc = escapeOf(pos, L, blocked, D);
      if (esc <= ESCAPE_MAX_M || point) break;
      n++;
    }
    escapeMax = Math.max(escapeMax, point ? Math.hypot(L, D) / 2 : escapeOf(pos, L, blocked, D));
    // Kernseite: Längsfassade mit Außennormale am nächsten zu Nord
    const vSide = point ? (D - CORE_D) / 2 : northSide(fr, site.convergenceDeg) === 'hi' ? D - CORE_D : 0;
    // schräge/polygonale Flügel: Kern muss ganz im Baukörper liegen – sonst nach innen rücken bzw. andere Längsseite
    const inside = (ring: XY[]) => ring.every((p) => pointInRing(p, v.footprint) || nearRing(p, v.footprint, 0.05));
    for (const u of pos) {
      let placed: XY[] | null = null;
      const tries = [vSide, ...[0.5, 1, 1.5, 2, 3, 4, 5].map((d) => (vSide === 0 ? d : vSide - d)), vSide === 0 ? D - CORE_D : 0];
      for (const vv of tries) {
        if (vv < -0.01 || vv + CORE_D > D + 0.01) continue;
        const ring = [
          { u: u - cw / 2, v: vv }, { u: u + cw / 2, v: vv }, { u: u + cw / 2, v: vv + CORE_D }, { u: u - cw / 2, v: vv + CORE_D },
        ].map((q) => fromFrame(fr, q));
        if (inside(ring)) { placed = ring; break; }
      }
      if (placed) cores.push({ id: `${b.id}k${cores.length + 1}`, ring: placed, kind: lift ? 'stair+lift' : 'stair', source: 'masse' });
    }
  });
  const ref = stateLaw(site.state).texts.escapeDistance;
  const ok = escapeMax <= ESCAPE_MAX_M + 0.01;
  const finding: MassingFinding = {
    id: `MASS-KERNE-${b.id}`, ruleId: 'MASS-KERNE', ampel: ok ? 'gruen' : 'rot', elementIds: cores.map((c) => c.id),
    message_de: `${cores.length} Kern${cores.length === 1 ? '' : 'e'}${lift ? ' mit Aufzug' : ''} (${spaenner ? `${spaenner}-Spänner` : 'Punkthaus'}); Rettungsweg bis ${escapeMax.toFixed(1)} m ${ok ? '≤' : '>'} ${ESCAPE_MAX_M} m (${ref})${lift ? `; Aufzug ${topFloorM > LIFT_HEIGHT_M ? 'Pflicht (> 13 m)' : `ab ${liftFrom} Geschossen (Büro)`}` : ''}`,
  };
  void law;
  return { cores, escapeMaxM: Math.round(escapeMax * 10) / 10, lift, spaenner, finding };
}

/** Kernmitten gleichmäßig auf die freien Abschnitte verteilen (Rand ≥ halbe Kernbreite). */
function place(n: number, L: number, blocked: [number, number][], cw: number): number[] {
  const free: [number, number][] = [];
  let a = 0;
  for (const [lo, hi] of [...blocked].sort((x, y) => x[0] - y[0])) {
    if (lo > a) free.push([a, lo]);
    a = Math.max(a, hi);
  }
  if (a < L) free.push([a, L]);
  const total = free.reduce((s, [x, y]) => s + (y - x), 0);
  const out: number[] = [];
  for (let k = 0; k < n; k++) {
    let t = ((k + 0.5) / n) * total;
    for (const [x, y] of free) {
      if (t <= y - x) {
        out.push(Math.min(y - cw / 2, Math.max(x + cw / 2, x + t)));
        break;
      }
      t -= y - x;
    }
  }
  return out;
}

/** Größte Lauflänge entlang der Achse bis zur nächsten Kernmitte + Stichweg (halbe Tiefe). */
function escapeOf(pos: number[], L: number, _blocked: [number, number][], D: number): number {
  if (!pos.length) return Infinity;
  let worst = 0;
  for (let u = 0; u <= L; u += 0.5) worst = Math.max(worst, Math.min(...pos.map((p) => Math.abs(p - u))));
  return worst + D / 2;
}

interface Frame { o: XY; deg: number; L: number; D: number }
function frame(fp: readonly XY[], axisDeg: number): Frame {
  const loc = fp.map((p) => rotate(p, -axisDeg));
  const minX = Math.min(...loc.map((p) => p.x)), minY = Math.min(...loc.map((p) => p.y));
  const maxX = Math.max(...loc.map((p) => p.x)), maxY = Math.max(...loc.map((p) => p.y));
  return { o: { x: minX, y: minY }, deg: axisDeg, L: maxX - minX, D: maxY - minY };
}
const toFrame = (f: Frame, p: XY) => { const q = rotate(p, -f.deg); return { u: q.x - f.o.x, v: q.y - f.o.y }; };
const fromFrame = (f: Frame, q: { u: number; v: number }): XY => rotate({ x: q.u + f.o.x, y: q.v + f.o.y }, f.deg);

/** Längsseite (v = 0 'lo' bzw. v = D 'hi'), deren Außennormale am nächsten an Nord liegt. */
function northSide(f: Frame, convergenceDeg: number): 'lo' | 'hi' {
  // Normale der hi-Seite im Gitter: Achse + 90°; Azimut (im Uhrzeigersinn ab Gitternord) = 90 − Winkel
  const hiAng = f.deg + 90;
  const az = (((90 - hiAng + convergenceDeg) % 360) + 360) % 360;
  const dHi = Math.min(az, 360 - az);
  return dHi <= 90 ? 'hi' : 'lo';
}

function nearRing(p: XY, r: readonly XY[], tol: number): boolean {
  for (let i = 0; i < r.length; i++) {
    const a = r[i]!, b = r[(i + 1) % r.length]!;
    const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy || 1e-12;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
    if (Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy) <= tol) return true;
  }
  return false;
}
