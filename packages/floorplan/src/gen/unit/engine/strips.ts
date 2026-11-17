/**
 * Netto-Streifen der Räume einer Ableitung (Nutzer 17.11.2026 „keine schmalen, langen Raumfortsätze in irgendeinem Raum“; Prüfregel
 * STREIFEN in host/dtoChecks): für die Muster-Ableitung (engine/derive, Kostenterm `strip`), die Auswahl je Wohnungsfeld
 * (unit/index) und die Stich-Kürzung (unit/stich). Gemessen wie die Zonen-Suche (zones.ts roomStripM2) mit core/netStripArea:
 * Aufenthaltsräume, Küche und Diele jeder Teil schmaler als 1,25 m netto, ein reiner Flur 1,20 m, Bad/WC/Abstellraum nur
 * Fortsätze eines breiteren Kerns; Diele und Flur, die aneinandergrenzen, als ein Raum (im ausgelieferten Plan „Diele“).
 */
import type { Rect, RoomType } from '@/model';
import { FLUR_STREIFEN_MIN_MM, netStripArea, STREIFEN_MIN_AREA_M2, STREIFEN_MIN_MM, STREIFEN_SERVICE_TYPES, ABSTELL_NISCHE_MAX_M2, type StripInset } from '@/core';
import { sharedLength } from '@/geom';
import { type FCtx } from './frame';
import { carvePieces } from './tree';
import type { UnitParams } from './params';

/** Wandanteil einer Randstrecke wie sideInset (Fassade 0, Galerie, Feldrand/Kerbe halbe Trennwand, sonst halbe Innenwand) */
export function stripInsetOf(f: FCtx, params: UnitParams): StripInset {
  const half = Math.ceil(params.wall / 2);
  return (s, c, lo, hi) => {
    let fac = 0;
    let gal = 0;
    for (const l of f.facades) {
      if (l.side !== s || l.c !== c) continue;
      const v = Math.max(0, Math.min(hi, l.hi) - Math.max(lo, l.lo));
      if (l.gallery) gal += v;
      else fac += v;
    }
    const len = hi - lo;
    if (fac * 2 >= len) return 0;
    if (gal * 2 >= len) return params.halfGallery;
    const onBox = s === 'S' ? c === f.box.y0 : s === 'N' ? c === f.box.y1 : s === 'W' ? c === f.box.x0 : c === f.box.x1;
    const onVoid = f.voids.some((v) => (s === 'S' && v.y1 === c) || (s === 'N' && v.y0 === c) ? v.x0 < hi && v.x1 > lo : (s === 'W' && v.x1 === c) || (s === 'E' && v.x0 === c) ? v.y0 < hi && v.y1 > lo : false);
    return onBox || onVoid ? params.halfParty : half;
  };
}

const STORE_TYPES: ReadonlySet<string> = new Set(['ABSTELL', 'HWR']);
const NO_STRIP: ReadonlySet<RoomType> = new Set(['FREISITZ', 'SCHACHT'] as RoomType[]);
const CIRC: ReadonlySet<RoomType> = new Set(['DIELE', 'FLUR'] as RoomType[]);

/** Streifenfläche (m²) eines Raums aus Achsrechtecken (Flächen bis STREIFEN_MIN_AREA_M2 zählen nicht) */
export function stripM2(type: RoomType, rects: readonly Rect[], ins: StripInset): number {
  const r = netStripArea(rects, ins, type === 'FLUR' ? FLUR_STREIFEN_MIN_MM : STREIFEN_MIN_MM);
  // Nebenräume: nur Fortsätze – ein Abstellraum ab ABSTELL_NISCHE_MAX_M2 aber auch als Ganzes (kein langer Schlauch)
  if (STREIFEN_SERVICE_TYPES.has(type) && r.core === 0 && !(STORE_TYPES.has(type) && r.thin / 1e6 >= ABSTELL_NISCHE_MAX_M2)) return 0;
  const a = r.thin / 1e6;
  return a > STREIFEN_MIN_AREA_M2 ? a : 0;
}

/**
 * Streifen je Raum einer Ableitung (m²): Schlüssel = Raum-Tag, Diele/Flur als Gruppe unter dem Schlüssel 'circ'. Rechtecke an
 * Kerben/Schächten werden zuvor um sie verkleinert (wie im Plan).
 */
export function roomStrips(rooms: readonly { tag: string; type: RoomType; rects: readonly Rect[] }[], f: FCtx, params: UnitParams): Map<string, number> {
  const ins = stripInsetOf(f, params);
  const carve = (rs: readonly Rect[]): Rect[] => (f.voids.length ? rs.flatMap((q) => carvePieces(q, f.voids)) : [...rs]);
  const out = new Map<string, number>();
  const circ: { type: RoomType; ps: Rect[] }[] = [];
  for (const r of rooms) {
    if (NO_STRIP.has(r.type) || r.tag === 'f') continue;
    const ps = carve(r.rects);
    if (!ps.length) continue;
    if (CIRC.has(r.type)) {
      circ.push({ type: r.type, ps });
      continue;
    }
    const a = stripM2(r.type, ps, ins);
    if (a > 0) out.set(r.tag, a);
  }
  // Diele und Flur: zusammenhängende Gruppen
  const groups: { diele: boolean; ps: Rect[] }[] = [];
  for (const c of circ) {
    const hit = groups.filter((g) => g.ps.some((q) => c.ps.some((p) => sharedLength(p, q) > 0)));
    const g = { diele: c.type === 'DIELE' || hit.some((h) => h.diele), ps: [...c.ps, ...hit.flatMap((h) => h.ps)] };
    for (const h of hit) groups.splice(groups.indexOf(h), 1);
    groups.push(g);
  }
  let circA = 0;
  for (const g of groups) circA += stripM2(g.diele ? 'DIELE' : 'FLUR', g.ps, ins);
  if (circA > 0) out.set('circ', circA);
  return out;
}

/** Summe der Streifen (m²) */
export function stripTotal(m: ReadonlyMap<string, number>): number {
  let s = 0;
  for (const v of m.values()) s += v;
  return s;
}

/** Nettofläche (m²) von Diele und Flur zusammen (EV-DIELE-MAX), mit denselben Wandanteilen wie die Streifenmessung */
export function circNetM2(rooms: readonly { tag: string; type: RoomType; rects: readonly Rect[] }[], f: FCtx, params: UnitParams): number {
  const ins = stripInsetOf(f, params);
  const carve = (rs: readonly Rect[]): Rect[] => (f.voids.length ? rs.flatMap((q) => carvePieces(q, f.voids)) : [...rs]);
  let a = 0;
  for (const r of rooms) {
    if (!CIRC.has(r.type)) continue;
    const n = netStripArea(carve(r.rects), ins, STREIFEN_MIN_MM);
    a += n.thin + n.core;
  }
  return a / 1e6;
}
