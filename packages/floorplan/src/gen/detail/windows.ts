/**
 * S15 – Fenster (architektur-generator §4.14):
 *  - centres on the facade axis grid of the floor (1,25 m, 0,625 m mid-axes allowed), okta rough widths n·125 + 10
 *    from design.window.roughWidths, piers ≥ design.windowPier (corner ≥ design.window.cornerMin);
 *  - rough opening sum per room ≥ law.window.ratio · net area (1/8), target design.windowToFloorTarget for
 *    habitable rooms; kitchens ('preferred') get 1/8 when they touch a facade;
 *  - gallery side (Laubengang): sill ≥ law.laubengang.singleDirectionWindowSillMin, never a bedroom window (C-H7);
 *  - French door at the Freisitz of the attached room (sill 0);
 *  - rescue window per unit with the clear size from law.rescueWindow (SN 0,90 × 1,20 · BY 0,60 × 1,00 – never
 *    hard-coded), sill ≤ maxSillAboveFloor; sill above law.escape.routes.ladderRescueAboveSillHeight ⇒ aerial-ladder trace.
 */
import { isGalleryRecess } from '@/core';
import type { DetailedUnit, FacadeEdge, Id, Mm, ProfileView, Room, TraceStep, Typology, Window } from '@/model';
import { AXIS_GRID_MM, GRID_MM } from '@/model';
import { fmtM, makeId, mm, trace } from '@/core';
import { BEDROOM_TYPES, contactPoint, facadeContacts, wallThicknesses, type FacadeContact } from './util';

/** Rough → clear opening deduction (frame + sash) per dimension. ANNAHME BKG-H, 150 mm. */
export const WINDOW_FRAME_DEDUCTION: Mm = 150;
/** Cap of windows per room and contact (keeps facades calm). */
const MAX_WINDOWS_PER_CONTACT = 4;

export interface WindowOptions {
  /** wall id of a facade (default `wall:outer:<facadeId>`) */
  wallIdFor?: (f: FacadeEdge) => Id;
  /**
   * Fassadenraster (Dok. 94 §7 Schritt 1, ProjectOptions.facadeGrid): Fenster sitzen auf den Mitten eines Feldrasters je
   * Fassadenlinie statt auf der Achse nächst der Raummitte, Breiten nur aus der Formatfamilie. Braucht ein Raum mehr Licht,
   * bekommt er ein zweites Fenster im nächsten Feld statt eines breiteren. Passt in einen Raum kein Feld, gilt das Achsraster.
   */
  facadeGrid?: FacadeGridSpec & {
    /**
     * Raster je Fassadenseite (Nutzer 13.12.2026: „das übergeordnete Raster kann je Achse variieren“): Himmelsrichtung der Außennormalen
     * (N, E, S, W); null = auf dieser Seite kein Raster. Fehlt die Seite, gilt das Raster oben.
     */
    sides?: Partial<Record<'N' | 'E' | 'S' | 'W', FacadeGridSpec | null>>;
  };
}
export interface FacadeGridSpec { fieldMm: Mm; widthsMm: readonly Mm[] }

/** Himmelsrichtung einer Außennormalen (Azimut im Uhrzeigersinn ab Nord) */
export const gridSideOf = (az: number): 'N' | 'E' | 'S' | 'W' => (['N', 'E', 'S', 'W'] as const)[Math.round((((az % 360) + 360) % 360) / 90) % 4]!;
/** Raster der Fassade: das ihrer Seite, sonst das allgemeine; null ohne Raster */
export function gridOfFacade(g: WindowOptions['facadeGrid'] | undefined, az: number): { fieldMm: Mm; family: Mm[] } | null {
  if (!g) return null;
  const s = g.sides?.[gridSideOf(az)];
  const use = s !== undefined ? s : g.fieldMm > 0 ? g : null;
  return use && use.widthsMm.length ? { fieldMm: use.fieldMm, family: [...use.widthsMm].sort((a, b) => a - b) } : null;
}

/**
 * Feldmitten je Fassadenlinie (Dok. 94 P1): alle Fassadenkanten mit derselben Richtung und Flucht bilden eine Linie; das Raster
 * liegt symmetrisch auf ihr (Rest zu gleichen Teilen an den Enden, P9) und auf dem 125-mm-Raster. Gleiche Linie in allen
 * Wohnungen und Geschossen desselben Abschnitts – die Fenster stehen dadurch in einer Flucht.
 */
export function fieldCentres(facades: readonly FacadeEdge[], f: FacadeEdge, fieldMm: Mm): Mm[] {
  const horiz = f.seg.a.y === f.seg.b.y;
  const line = horiz ? f.seg.a.y : f.seg.a.x;
  let lo = Infinity, hi = -Infinity;
  for (const g of facades) {
    if ((g.seg.a.y === g.seg.b.y) !== horiz) continue;
    if (Math.abs((horiz ? g.seg.a.y : g.seg.a.x) - line) > 1) continue;
    const a = horiz ? g.seg.a.x : g.seg.a.y, b = horiz ? g.seg.b.x : g.seg.b.y;
    lo = Math.min(lo, a, b);
    hi = Math.max(hi, a, b);
  }
  if (!(hi > lo) || fieldMm < 500) return [];
  const n = Math.floor((hi - lo) / fieldMm);
  if (n < 1) return [];
  const off = lo + ((hi - lo) - n * fieldMm) / 2;
  return Array.from({ length: n }, (_, k) => Math.round((off + fieldMm * (k + 0.5)) / GRID_MM) * GRID_MM);
}

interface Placement { w: Window; contact: FacadeContact; lo: Mm; hi: Mm; room: Room }

/** Gallery side: facade tagged 'gallery' (real edge or the pseudo edge of a Laubengang circulation space). */
function isGallery(f: FacadeEdge, typology: Typology): boolean {
  void typology; // the tag decides for every typology (a Punkthaus may have a gallery stub too)
  return f.tags.includes('gallery');
}

function gridFor(f: FacadeEdge, axisGrid: Record<Id, Mm[]>): Mm[] {
  let base = axisGrid[f.id];
  if (!base) {
    const keys = Object.keys(axisGrid).sort();
    if (keys.length === 1) base = axisGrid[keys[0] as string];
  }
  if (!base || !base.length) return [];
  const out = new Set<Mm>(base);
  for (let i = 0; i + 1 < base.length; i++) {
    const a = base[i] as Mm;
    const b = base[i + 1] as Mm;
    if (b - a === 2 * AXIS_GRID_MM) out.add(a + AXIS_GRID_MM);
  }
  return [...out].sort((a, b) => a - b);
}

/** Largest symmetric rough width at position p inside [lo, hi] without touching existing windows (pier apart). */
function maxWidthAt(p: Mm, lo: Mm, hi: Mm, taken: readonly { lo: Mm; hi: Mm }[], pier: Mm): Mm {
  let m = 2 * Math.min(p - lo, hi - p);
  for (const t of taken) {
    if (p >= t.lo - pier && p <= t.hi + pier) return 0;
    if (p < t.lo) m = Math.min(m, 2 * (t.lo - pier - p));
    else m = Math.min(m, 2 * (p - t.hi - pier));
  }
  return Math.max(0, m);
}

/** Lowest sill when windows are lowered to reach the law minimum (mm) [ANNAHME BKG-H: Brüstung 0,50 m mit Geländer] */
const SILL_MIN_LOWERED: Mm = 500;

function pickWidth(widths: readonly Mm[], need: Mm, max: Mm, min: Mm = 0): Mm | null {
  const fit = widths.filter((w) => w <= max && w >= min);
  if (!fit.length) return null;
  return fit.find((w) => w >= need) ?? (fit[fit.length - 1] as Mm);
}

/** Windows of one unit (LOCAL); `u.rooms` and `u.freisitz` must be set. */
export function placeWindows(
  u: DetailedUnit, facades: readonly FacadeEdge[], axisGrid: Record<Id, Mm[]>, P: ProfileView, storeyFFL: Mm, typology: Typology,
  opts: WindowOptions = {},
): Window[] {
  void storeyFFL; // only for the rescue trace (rescueTraces)
  const T = wallThicknesses(P);
  const win = P.get('design.window');
  const ratio = P.get('law.window.ratio');
  const target = Math.max(ratio, P.tryGet('design.windowToFloorTarget') ?? ratio);
  const sill = mm(win.sill);
  const head = mm(win.head);
  const pier = mm(P.get('design.windowPier'));
  const corner = Math.max(pier, mm(win.cornerMin));
  // RFC 018 (03.11.2026): at an inner (reflex) corner the other wing's wall meets the facade at a right angle – the
  // ordinary pier suffices there; cornerMin is for outer corners (a Schlafen in the inner corner of G4 kept 1,135 m of
  // window on 2,175 m of facade: 2,03 m² < 2,17 m²)
  const reflexEnd = (c: FacadeContact, end: Mm): boolean => {
    const f = c.facade;
    const horiz = c.side === 'S' || c.side === 'N';
    const E = horiz ? { x: end, y: f.seg.a.y } : { x: f.seg.a.x, y: end };
    const out = c.side === 'N' ? { x: 0, y: 1 } : c.side === 'S' ? { x: 0, y: -1 } : c.side === 'E' ? { x: 1, y: 0 } : { x: -1, y: 0 };
    const near = (p: { x: number; y: number }) => Math.abs(p.x - E.x) + Math.abs(p.y - E.y) <= T.outer;
    return facades.some((g) => g.id !== f.id && ((near(g.seg.a) && (g.seg.b.x - E.x) * out.x + (g.seg.b.y - E.y) * out.y > T.outer)
      || (near(g.seg.b) && (g.seg.a.x - E.x) * out.x + (g.seg.a.y - E.y) * out.y > T.outer)));
  };
  const gallerySill = Math.max(sill, mm(P.tryGet('law.laubengang')?.singleDirectionWindowSillMin ?? win.sill));
  const widths = win.roughWidths.map((w) => mm(w)).sort((a, b) => a - b);
  const frenchMin = mm(win.frenchDoorMin);
  const wallIdFor = opts.wallIdFor ?? ((f: FacadeEdge) => `wall:outer:${f.id}`);
  const usable = facades.filter((f) => !f.tags.includes('noWindows'));
  const gridOf = (f: FacadeEdge) => gridOfFacade(opts.facadeGrid, f.outwardAzimuth);
  const anyGrid = usable.some((f) => gridOf(f) !== null);

  const placements: Placement[] = [];
  for (const room of u.rooms) {
    const spec = P.room(room.type);
    const required = spec.habitable === true || spec.needsDaylight === true;
    const preferred = spec.needsDaylight === 'preferred';
    if ((room.type === 'BAD' || room.type === 'WC') && !required && !preferred) {
      // review round 1: a bath / WC on the facade gets one (small, high) window instead of a blind facade strip
      const wc = room.axisRects.flatMap((r) => facadeContacts(r, usable, T.outer)).filter((c) => !isGallery(c.facade, typology))
        .sort((a, b) => (b.hi - b.lo) - (a.hi - a.lo) || (a.facade.id < b.facade.id ? -1 : 1) || a.lo - b.lo);
      const w0 = widths[0] ?? 885;
      for (const c of wc) {
        const f = c.facade;
        const segLo = Math.min(f.seg.a.x === f.seg.b.x ? f.seg.a.y : f.seg.a.x, f.seg.a.x === f.seg.b.x ? f.seg.b.y : f.seg.b.x);
        const segHi = Math.max(f.seg.a.x === f.seg.b.x ? f.seg.a.y : f.seg.a.x, f.seg.a.x === f.seg.b.x ? f.seg.b.y : f.seg.b.x);
        const lo = c.lo + (c.lo - segLo <= T.outer && !reflexEnd(c, segLo) ? corner : pier);
        const hi = c.hi - (segHi - c.hi <= T.outer && !reflexEnd(c, segHi) ? corner : pier);
        if (hi - lo < w0) continue;
        let p = Math.round((lo + hi) / 2 / GRID_MM) * GRID_MM;
        // Fassadenraster: das Badfenster auf dem Viertelfeld der Linie, das der Mitte am nächsten liegt
        const fg = gridOf(f);
        const fc = fg ? fieldCentres(usable, f, fg.fieldMm) : [];
        if (fg && fc.length) {
          const step = fg.fieldMm / 4;
          const q = Math.round(((fc[0] as Mm) + Math.round((p - (fc[0] as Mm)) / step) * step) / GRID_MM) * GRID_MM;
          if (q - w0 / 2 >= lo && q + w0 / 2 <= hi) p = q;
        }
        if (p - w0 / 2 < lo || p + w0 / 2 > hi) continue;
        const wSill = Math.max(sill, head - 1135);
        placements.push({
          w: {
            id: makeId('win', u.id, room.tag, 0), wallId: wallIdFor(f), roomId: room.id, center: contactPoint(c, p), roughWidth: w0,
            roughHeight: head - wSill, sill: wSill, azimuth: f.outwardAzimuth, isRescue: false, isFrenchDoor: false, onGallery: false,
          },
          contact: c, lo, hi, room,
        });
        break;
      }
      continue;
    }
    if (!required && !preferred) continue;
    const goal = (required ? target : ratio) * room.areaNet * 1e6; // mm²
    const bedroom = BEDROOM_TYPES.has(room.type);
    let contacts: FacadeContact[] = [];
    for (const r of room.axisRects) contacts.push(...facadeContacts(r, usable, T.outer));
    // RFC 023 (Nutzer 06.11.2026): the Zimmer at the gallery of the 4-Zi middle has its window on the gallery (schematic)
    if (bedroom && !isGalleryRecess(u.patternId ?? '', room.tag)) contacts = contacts.filter((c) => !isGallery(c.facade, typology));
    const fs = u.freisitz.find((f) => f.attachedRoomId === room.id);
    const fsContact = (c: FacadeContact): boolean => {
      if (!fs) return false;
      const along = c.side === 'S' || c.side === 'N' ? [fs.rect.x0, fs.rect.x1] : [fs.rect.y0, fs.rect.y1];
      const out = c.side === 'S' ? fs.rect.y1 <= c.line : c.side === 'N' ? fs.rect.y0 >= c.line : c.side === 'W' ? fs.rect.x1 <= c.line : fs.rect.x0 >= c.line;
      return out && Math.min(c.hi, along[1] as Mm) - Math.max(c.lo, along[0] as Mm) > 0;
    };
    contacts.sort((a, b) =>
      Number(fsContact(b)) - Number(fsContact(a)) ||
      Number(isGallery(a.facade, typology)) - Number(isGallery(b.facade, typology)) ||
      b.facade.orientationWeight - a.facade.orientationWeight || (b.hi - b.lo) - (a.hi - a.lo) ||
      (a.facade.id < b.facade.id ? -1 : a.facade.id > b.facade.id ? 1 : 0) || a.lo - b.lo);
    let achieved = 0;
    let frenchDone = false;
    for (const c of contacts) {
      // Fassadenraster: Aufenthaltsräume füllen auch ihre weiteren Fassaden (nicht die Galerie) – ein Fenster je Feld
      const fg = gridOf(c.facade);
      const family = fg ? fg.family : null;
      const fillMore = !!fg && required && !isGallery(c.facade, typology);
      if (achieved >= goal && !fillMore) break;
      const f = c.facade;
      const segLo = Math.min(f.seg.a.x === f.seg.b.x ? f.seg.a.y : f.seg.a.x, f.seg.a.x === f.seg.b.x ? f.seg.b.y : f.seg.b.x);
      const segHi = Math.max(f.seg.a.x === f.seg.b.x ? f.seg.a.y : f.seg.a.x, f.seg.a.x === f.seg.b.x ? f.seg.b.y : f.seg.b.x);
      const lo = c.lo + (c.lo - segLo <= T.outer && !reflexEnd(c, segLo) ? corner : pier);
      const hi = c.hi - (segHi - c.hi <= T.outer && !reflexEnd(c, segHi) ? corner : pier);
      if (hi - lo < (widths[0] ?? 885)) continue;
      const gallery = isGallery(f, typology);
      const isFrench = !frenchDone && !gallery && fsContact(c);
      const mid = (c.lo + c.hi) / 2;
      const prefer = isFrench && fs ? ((c.side === 'S' || c.side === 'N' ? fs.rect.x0 + fs.rect.x1 : fs.rect.y0 + fs.rect.y1) / 2) : mid;
      // Gleichmäßiges Fassadenraster (Nutzer 13.12.2026): eine Breite, ein Fenster in jedem Feld des Raums. Passt keine Feldmitte
      // (Trennwand auf der Achse) oder fehlt Licht, rückt das Fenster auf das halbe, dann das Viertelfeld – dieselbe Teilung der
      // Linie in allen Wohnungen und Geschossen, die Fenster bleiben also im Takt.
      const base = fg && family ? fieldCentres(usable, f, fg.fieldMm) : [];
      if (fg && family && base.length) {
        const W0 = family[0] as Mm;
        const taken: { lo: Mm; hi: Mm }[] = [];
        let count = 0;
        const entry = achieved >= goal;
        for (let tier = 0; tier < (entry ? 1 : 4); tier++) {
          // letzte Stufe: 125-mm-Raster, nur wenn der Raum sonst ohne Fenster bliebe (Breite bleibt die der Familie)
          if (tier === 3 && count > 0) break;
          const step = tier === 3 ? GRID_MM : fg.fieldMm / 2 ** tier;
          const pos: Mm[] = [];
          for (let p = (base[0] as Mm) - Math.ceil(((base[0] as Mm) - lo) / step) * step; p <= hi; p += step) {
            const q = Math.round(p / GRID_MM) * GRID_MM;
            if (q - W0 / 2 >= lo && q + W0 / 2 <= hi && !pos.includes(q)) pos.push(q);
          }
          pos.sort((a, b) => Math.abs(a - prefer) - Math.abs(b - prefer) || a - b);
          const fill = tier === 0 && required && !gallery;
          for (const p of pos) {
            if (count >= 2 * MAX_WINDOWS_PER_CONTACT) break;
            if (!fill && achieved >= goal) break;
            const french = isFrench && count === 0;
            const wSill = french ? 0 : gallery ? gallerySill : sill;
            const h = head - wSill;
            const w = french && W0 < frenchMin ? (family[family.length - 1] as Mm) : W0;
            if (maxWidthAt(p, lo, hi, taken, pier) < w) continue;
            const k = placements.filter((x) => x.room.id === room.id).length;
            placements.push({
              w: {
                id: makeId('win', u.id, room.tag, k), wallId: wallIdFor(f), roomId: room.id, center: contactPoint(c, p), roughWidth: w, roughHeight: h,
                sill: wSill, azimuth: f.outwardAzimuth, isRescue: false, isFrenchDoor: french, onGallery: gallery,
              },
              contact: c, lo, hi, room,
            });
            taken.push({ lo: p - w / 2, hi: p + w / 2 });
            achieved += w * h;
            count++;
            if (french) frenchDone = true;
          }
          if (achieved >= goal && count > 0) break;
        }
        continue;
      }
      // Fassadenraster: Feldmitten, in die ein Fenster der kleinsten Familienbreite passt; sonst das Achsraster
      const fields = fg && family ? fieldCentres(usable, f, fg.fieldMm).filter((p) => p - (family[0] as Mm) / 2 >= lo && p + (family[0] as Mm) / 2 <= hi) : [];
      const onField = fields.length > 0;
      let positions = onField ? fields : gridFor(f, axisGrid).filter((p) => p > lo && p < hi);
      if (!positions.length) positions = [Math.round(mid / GRID_MM) * GRID_MM];
      positions.sort((a, b) => Math.abs(a - prefer) - Math.abs(b - prefer) || a - b);
      const taken: { lo: Mm; hi: Mm }[] = [];
      let count = 0;
      for (const p of positions) {
        if (achieved >= goal || count >= MAX_WINDOWS_PER_CONTACT) break;
        const french = isFrench && count === 0;
        const wSill = french ? 0 : gallery ? gallerySill : sill;
        const h = head - wSill;
        const max = maxWidthAt(p, lo, hi, taken, pier);
        const need = Math.ceil((goal - achieved) / h);
        // auf dem Feld nur Breiten der Familie (zweites Fenster im nächsten Feld statt eines breiteren)
        const w = onField && family ? pickWidth(family, need, max, french ? Math.min(frenchMin, family[family.length - 1] as Mm) : 0) : pickWidth(widths, need, max, french ? frenchMin : 0);
        if (w === null) continue;
        const k = placements.filter((x) => x.room.id === room.id).length;
        const window: Window = {
          id: makeId('win', u.id, room.tag, k),
          wallId: wallIdFor(f),
          roomId: room.id,
          center: contactPoint(c, p),
          roughWidth: w,
          roughHeight: h,
          sill: wSill,
          azimuth: f.outwardAzimuth,
          isRescue: false,
          isFrenchDoor: french,
          onGallery: gallery,
        };
        placements.push({ w: window, contact: c, lo, hi, room });
        taken.push({ lo: p - w / 2, hi: p + w / 2 });
        achieved += w * h;
        count++;
        if (french) frenchDone = true;
      }
    }
    // law minimum (LBO-FENSTER) not reached on the axis grid: fill the remaining free facade length with okta windows
    // on the 125 mm grid (piers kept); only the law ratio, not the design target, is chased here.
    const lawGoal = ratio * room.areaNet * 1e6;
    // Fassadenraster: fehlt noch Licht, wachsen die Fenster des Raums an ihrer Stelle auf die nächste Katalogbreite (Mitte bleibt
    // auf dem Raster), bevor die Wand unten neu gepackt wird
    if (anyGrid && (required || (preferred && room.type === 'KUECHE')) && achieved < lawGoal) {
      for (const p of placements.filter((x) => x.room.id === room.id && gridOf(x.contact.facade))) {
        if (achieved >= lawGoal) break;
        const horiz = p.contact.side === 'S' || p.contact.side === 'N';
        const m = horiz ? p.w.center.x : p.w.center.y;
        const others = placements
          .filter((q) => q !== p && q.contact.facade.id === p.contact.facade.id && q.contact.line === p.contact.line)
          .map((q) => ({ c: horiz ? q.w.center.x : q.w.center.y, w: q.w.roughWidth }));
        const fits = (w: Mm) => m - w / 2 >= p.lo && m + w / 2 <= p.hi && others.every((o) => Math.abs(o.c - m) >= (o.w + w) / 2 + pier);
        const need = p.w.roughWidth + Math.ceil((lawGoal - achieved) / p.w.roughHeight);
        const ok = widths.filter((x) => x > p.w.roughWidth && fits(x));
        const w = ok.find((x) => x >= need) ?? ok[ok.length - 1];
        if (w === undefined) continue;
        achieved += (w - p.w.roughWidth) * p.w.roughHeight;
        p.w.roughWidth = w;
      }
    }
    // Fixer round 1 (Phase C): a Küche at the facade ('preferred' daylight) gets its window here too when the axis grid
    // leaves none (G1/SN: Küche with 1,8 m of south facade and no window)
    if ((required || (preferred && room.type === 'KUECHE')) && achieved < lawGoal) {
      for (const c of contacts) {
        if (achieved >= lawGoal) break;
        const f = c.facade;
        const gallery = isGallery(f, typology);
        const segLo = Math.min(f.seg.a.x === f.seg.b.x ? f.seg.a.y : f.seg.a.x, f.seg.a.x === f.seg.b.x ? f.seg.b.y : f.seg.b.x);
        const segHi = Math.max(f.seg.a.x === f.seg.b.x ? f.seg.a.y : f.seg.a.x, f.seg.a.x === f.seg.b.x ? f.seg.b.y : f.seg.b.x);
        const lo = c.lo + (c.lo - segLo <= T.outer && !reflexEnd(c, segLo) ? corner : pier);
        const hi = c.hi - (segHi - c.hi <= T.outer && !reflexEnd(c, segHi) ? corner : pier);
        const horiz = c.side === 'S' || c.side === 'N';
        // re-pack this room's plain windows on this contact from the low end (axis-grid centring fragments the wall)
        for (let i = placements.length - 1; i >= 0; i--) {
          const p = placements[i] as Placement;
          if (p.room.id !== room.id || p.contact !== c || p.w.isFrenchDoor) continue;
          achieved -= p.w.roughWidth * p.w.roughHeight;
          placements.splice(i, 1);
        }
        const occupied = placements
          .filter((p) => p.contact.facade.id === f.id && p.contact.line === c.line)
          .map((p) => {
            const m = horiz ? p.w.center.x : p.w.center.y;
            return { lo: m - p.w.roughWidth / 2 - pier, hi: m + p.w.roughWidth / 2 + pier };
          })
          .sort((a, b) => a.lo - b.lo);
        // free intervals of [lo, hi]
        const free: { lo: Mm; hi: Mm }[] = [];
        let cur = lo;
        for (const o of occupied) {
          if (o.lo > cur) free.push({ lo: cur, hi: Math.min(o.lo, hi) });
          cur = Math.max(cur, o.hi);
        }
        if (cur < hi) free.push({ lo: cur, hi });
        const wSill = gallery ? gallerySill : sill;
        const h = head - wSill;
        for (const iv of free) {
          let a = iv.lo;
          while (achieved < lawGoal && iv.hi - a >= (widths[0] ?? 885)) {
            const need = Math.ceil((lawGoal - achieved) / h);
            // more than the widest catalogue window: split the need evenly over the windows still to come – the widest
            // window first left too little wall for the second one (22,9-m² Schlafen on 3,875 m, round 2)
            const nLeft = Math.max(1, Math.ceil(need / (widths[widths.length - 1] ?? need)));
            // centre on the 125 grid inside [a, iv.hi]
            const w = pickWidth(widths, Math.ceil(need / nLeft), iv.hi - a - GRID_MM);
            if (w === null) break;
            const ctr = Math.ceil((a + w / 2) / GRID_MM) * GRID_MM;
            if (ctr + w / 2 > iv.hi) break;
            const k = placements.filter((x) => x.room.id === room.id).length;
            const window: Window = {
              id: makeId('win', u.id, room.tag, k),
              wallId: wallIdFor(f),
              roomId: room.id,
              center: contactPoint(c, ctr),
              roughWidth: w,
              roughHeight: h,
              sill: wSill,
              azimuth: f.outwardAzimuth,
              isRescue: false,
              isFrenchDoor: false,
              onGallery: gallery,
            };
            placements.push({ w: window, contact: c, lo, hi, room });
            achieved += w * h;
            a = ctr + w / 2 + pier;
          }
          if (achieved >= lawGoal) break;
        }
      }
    }
    // Fixer round 2: the facade is full and the law minimum is still missed by a few cm² (Schlafen 16,95 m² with
    // 2,09 m² < 2,12 m² in G4/BY): lower the sill of the room's plain windows in 50-mm steps (taller windows, the head
    // stays) – down to SILL_MIN_LOWERED (fall protection by a railing, as for a French window)
    if (required && achieved < lawGoal) {
      const own = placements.filter((p) => p.room.id === room.id && !p.w.isFrenchDoor && p.w.sill > SILL_MIN_LOWERED);
      const totalW = own.reduce((a, p) => a + p.w.roughWidth, 0);
      if (totalW > 0) {
        const dh = Math.ceil((lawGoal - achieved) / totalW / 50) * 50;
        for (const p of own) {
          const s1 = Math.max(SILL_MIN_LOWERED, p.w.sill - dh);
          const gain = p.w.sill - s1;
          p.w.sill = s1;
          p.w.roughHeight += gain;
          achieved += gain * p.w.roughWidth;
        }
      }
    }
    // RFC 018 (G4 with the Brandwand ≥ 5 m from the inner corner, 03.11.2026): a room whose only opening is the French
    // door (Schlafen 17,3 m², Balkontür 0,885 × 2,30 m = 2,03 m² < 2,17 m²) – the French door widens to the next
    // catalogue width that still fits between its neighbours (piers kept), centre unchanged
    if (required && achieved < lawGoal) {
      for (const p of placements.filter((x) => x.room.id === room.id && x.w.isFrenchDoor)) {
        if (achieved >= lawGoal) break;
        const horiz = p.contact.side === 'S' || p.contact.side === 'N';
        const m = horiz ? p.w.center.x : p.w.center.y;
        const others = placements
          .filter((q) => q !== p && q.contact.facade.id === p.contact.facade.id && q.contact.line === p.contact.line)
          .map((q) => ({ c: horiz ? q.w.center.x : q.w.center.y, w: q.w.roughWidth }));
        const fits = (w: Mm) => m - w / 2 >= p.lo && m + w / 2 <= p.hi && others.every((o) => Math.abs(o.c - m) >= (o.w + w) / 2 + pier);
        const need = p.w.roughWidth + Math.ceil((lawGoal - achieved) / p.w.roughHeight);
        const w = widths.find((x) => x >= need && fits(x));
        if (w === undefined) continue;
        achieved += (w - p.w.roughWidth) * p.w.roughHeight;
        p.w.roughWidth = w;
      }
    }
  }

  // rescue window (law.rescueWindow) – at least one per unit
  const rw = P.tryGet('law.rescueWindow');
  if (rw) {
    const needW = mm(rw.minClearWidth) + WINDOW_FRAME_DEDUCTION;
    const needH = mm(rw.minClearHeight) + WINDOW_FRAME_DEDUCTION;
    const maxSill = mm(rw.maxSillAboveFloor);
    const ok = (w: Window) => w.roughWidth >= needW && w.roughHeight >= needH && w.sill <= maxSill;
    const candidates = placements.filter((p) => p.room.habitable);
    for (const p of candidates) if (ok(p.w)) p.w.isRescue = true;
    if (!candidates.some((p) => p.w.isRescue)) {
      const order = [...candidates].sort((a, b) =>
        Number(a.w.onGallery) - Number(b.w.onGallery) || b.w.roughWidth * b.w.roughHeight - a.w.roughWidth * a.w.roughHeight || (a.w.id < b.w.id ? -1 : 1));
      for (const p of order) {
        const along = p.contact.side === 'S' || p.contact.side === 'N' ? p.w.center.x : p.w.center.y;
        const others = placements.filter((q) => q !== p && q.contact === p.contact).map((q) => {
          const c = q.contact.side === 'S' || q.contact.side === 'N' ? q.w.center.x : q.w.center.y;
          return { lo: c - q.w.roughWidth / 2, hi: c + q.w.roughWidth / 2 };
        });
        const max = maxWidthAt(along, p.lo, p.hi, others, pier);
        const w = pickWidth(widths, needW, max, needW);
        if (w === null) continue;
        let s = p.w.sill;
        if (head - s < needH) s = Math.max(0, head - needH);
        if (s > maxSill) continue;
        p.w.roughWidth = w;
        p.w.sill = s;
        p.w.roughHeight = head - s;
        p.w.isRescue = true;
        break;
      }
    }
  }
  return placements.map((p) => p.w);
}

/**
 * Decision traces of the rescue windows of a unit: missing rescue window, or sill above
 * law.escape.routes.ladderRescueAboveSillHeight ⇒ Hubrettungsfahrzeug nötig (§ 33 SächsBO / Art. 31 BayBO).
 */
export function rescueTraces(u: Pick<DetailedUnit, 'id' | 'windows'>, P: ProfileView, storeyFFL: Mm): TraceStep[] {
  const out: TraceStep[] = [];
  const rescue = u.windows.filter((w) => w.isRescue);
  const rw = P.tryGet('law.rescueWindow');
  if (!rw) return out;
  const size = `${fmtM(mm(rw.minClearWidth))} × ${fmtM(mm(rw.minClearHeight))}`;
  if (!rescue.length) {
    out.push(trace('detail', 'RESCUE_WINDOW_MISSING', `Kein Rettungsfenster mit lichtem Maß ${size} in ${u.id} unterzubringen`, ['A-15'], { unitId: u.id }));
    return out;
  }
  out.push(trace('detail', 'RESCUE_WINDOW', `Rettungsfenster ${size} (Profilwert) in ${u.id}: ${rescue.length} Fenster`, ['A-15'], { unitId: u.id, count: rescue.length }));
  const ladder = P.tryGet('law.escape.routes')?.ladderRescueAboveSillHeight;
  if (ladder !== undefined) {
    const highest = Math.min(...rescue.map((w) => storeyFFL + w.sill));
    if (highest > mm(ladder)) {
      out.push(trace('detail', 'RESCUE_AERIAL_LADDER',
        `Brüstung des Rettungsfensters ${fmtM(highest)} über Gelände > ${fmtM(mm(ladder))}: Hubrettungsfahrzeug der Feuerwehr erforderlich`,
        ['A-15'], { unitId: u.id, sillAboveGround: highest, aerialLadder: true }));
    }
  }
  return out;
}
