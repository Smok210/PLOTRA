// Fassaden im Grundriss-Editor: Wände an der Galerie (Laubengang) und Fassaden ohne Fenster (Brandwand) aus dem Bauteilmodell
// (model.walls[].facade, ab DTO-Revision 34) und das Rettungsfenster je Wohnung. Regeln wie der Generator
// (packages/floorplan/src/gen/detail/windows.ts placeWindows):
//  - an der Galerie nie ein Schlafraumfenster (C-H7), Brüstung dort mindestens law.laubengang.singleDirectionWindowSillMin;
//  - in Fassaden mit 'noWindows' keine Fenster;
//  - je Wohnung mindestens ein Rettungsfenster in einem Aufenthaltsraum: Rohbaumaß ≥ lichtes Maß aus law.rescueWindow +
//    WINDOW_FRAME_DEDUCTION, Brüstung ≤ maxSillAboveFloor.
// Die Werte sind gespiegelt (der Generator gehört nicht ins Web-Bündel); test/windowRule.test.ts prüft sie gegen seine Quellen.
//
// Altpläne ohne `facade`: wie bisher – jede Außenwand darf Fenster tragen, beim Ergänzen nach der Generatorregel gilt eine Außenwand
// ohne Öffnungen weiter als Brandwand (planOpening.ts placeNewWindow, planAdjust.ts hasOpenings).
//
// Reine Funktionen ohne Zustand, wie planOpening.ts. Eingehängt: planOpening.ts (placeNewWindow, window.add, window.set),
// planAdjust.ts (Fensterergänzung) und planEdit.ts checkPlanEdit (checkFacades).

import type { FpModel, FpModelWall, FpModelWindow } from './floorPlanDto.js';
import type { PlanOp } from './planEditTypes.js';
import { HABITABLE } from './planOpening.js';

/** Brüstung der Fenster zur Galerie (law.laubengang.singleDirectionWindowSillMin): Regelwert der Landesprofile */
export const GALLERY_SILL_M = 0.9;
/** Länder mit anderer Galeriebrüstung (Landesprofile 29.11.2026); ohne Land im Editor der Regelwert – die Prüfung des Generators gilt */
export const GALLERY_SILL_BY_STATE: Readonly<Record<string, number>> = { BW: 1.2 };
export const gallerySill = (state?: string | null): number => (state && GALLERY_SILL_BY_STATE[state]) || GALLERY_SILL_M;
/** Schlafräume: nie ein Fenster zur Galerie (gen/detail/util.ts BEDROOM_TYPES) */
export const SLEEP_ROOMS: ReadonlySet<string> = new Set(['SCHLAFEN', 'ZIMMER', 'SCHALTZIMMER']);
/** Abzug Rohbaumaß → lichtes Maß je Richtung (windows.ts WINDOW_FRAME_DEDUCTION, 150 mm) */
export const WINDOW_FRAME_DEDUCTION_M = 0.15;
/** Rettungsfenster nach Landesprofil (state-profiles.json rescueWindow): lichte Breite und Höhe, größte Brüstung (m) */
export interface RescueWindowLaw { minClearWidth: number; minClearHeight: number; maxSillAboveFloor: number }
export const RESCUE_WINDOW: Readonly<Record<string, RescueWindowLaw>> = {
  BB: { minClearWidth: 0.9, minClearHeight: 1.2, maxSillAboveFloor: 1.2 },
  BE: { minClearWidth: 0.9, minClearHeight: 1.2, maxSillAboveFloor: 1.2 },
  BW: { minClearWidth: 0.9, minClearHeight: 1.2, maxSillAboveFloor: 1.2 },
  BY: { minClearWidth: 0.6, minClearHeight: 1.0, maxSillAboveFloor: 1.2 },
  HB: { minClearWidth: 0.9, minClearHeight: 1.2, maxSillAboveFloor: 1.2 },
  HE: { minClearWidth: 0.9, minClearHeight: 1.2, maxSillAboveFloor: 1.2 },
  HH: { minClearWidth: 0.9, minClearHeight: 1.2, maxSillAboveFloor: 1.2 },
  MBO: { minClearWidth: 0.9, minClearHeight: 1.2, maxSillAboveFloor: 1.2 },
  MV: { minClearWidth: 0.9, minClearHeight: 1.2, maxSillAboveFloor: 1.2 },
  NI: { minClearWidth: 0.9, minClearHeight: 1.2, maxSillAboveFloor: 1.2 },
  NW: { minClearWidth: 0.9, minClearHeight: 1.2, maxSillAboveFloor: 1.2 },
  RP: { minClearWidth: 0.9, minClearHeight: 1.2, maxSillAboveFloor: 1.2 },
  SH: { minClearWidth: 0.9, minClearHeight: 1.2, maxSillAboveFloor: 1.2 },
  SL: { minClearWidth: 0.9, minClearHeight: 1.2, maxSillAboveFloor: 1.2 },
  SN: { minClearWidth: 0.9, minClearHeight: 1.2, maxSillAboveFloor: 1.2 },
  ST: { minClearWidth: 0.9, minClearHeight: 1.2, maxSillAboveFloor: 1.2 },
  TH: { minClearWidth: 0.9, minClearHeight: 1.2, maxSillAboveFloor: 1.2 }
};
/** Rettungsfenster des Landes; unbekannt bzw. ohne Angabe die MBO (wie der Generator für Länder ohne eigenes Profil) */
export const rescueLaw = (state?: string | null): RescueWindowLaw => (state && RESCUE_WINDOW[state]) || RESCUE_WINDOW.MBO!;

export type FacadeIssueCode = 'FENSTER-GALERIE' | 'RAUM-RETTUNGSFENSTER';
export interface FacadeIssue { id: string; code: FacadeIssueCode; message_de: string }

const EPS = 1e-6;

/** Wand an der Galerie (Laubengang) */
export const isGalleryWall = (w: Pick<FpModelWall, 'facade'>): boolean => w.facade === 'galerie';
/**
 * Wand, die Fenster tragen darf: Außenwand samt Wand zur Galerie (ab DTO 35; DTO 34 normalisiert parseFpModel), nie eine Fassade ohne Fenster.
 * Altpläne: jede Außenwand (wie bisher).
 */
export const windowWall = (w: FpModelWall): boolean => w.thickness > 0 && w.facade !== 'nowindows' && (w.kind === 'aussen' || w.facade === 'galerie');
/** Raumart eines Modellraums */
const typeOf = (part: FpModel, roomId: string | null | undefined): string | null => (roomId ? part.rooms.find((r) => r.id === roomId)?.type ?? null : null);
/** Darf der Raum auf dieser Wand ein Fenster bekommen (Ergänzen): Fensterwand, Schlafraum nicht zur Galerie */
export const windowAllowed = (part: FpModel, w: FpModelWall, roomId: string | null | undefined): boolean =>
  windowWall(w) && !(isGalleryWall(w) && SLEEP_ROOMS.has(typeOf(part, roomId) ?? ''));
/** Brüstung auf der Wand: an der Galerie mindestens GALLERY_SILL_M */
export const facadeSill = (w: Pick<FpModelWall, 'facade'>, sill: number, state?: string | null): number => (isGalleryWall(w) ? Math.max(sill, gallerySill(state)) : sill);
/** Fenstereinstellung auf der Wand zulässig: an der Galerie keine Fenstertür und keine Brüstung unter GALLERY_SILL_M */
export const sillAllowed = (w: Pick<FpModelWall, 'facade'>, sill: number, frenchDoor: boolean, state?: string | null): boolean => !isGalleryWall(w) || (!frenchDoor && sill >= gallerySill(state) - EPS);

/** Fenster erfüllt die Rettungsmaße (Rohbaumaß, Brüstung) */
export const isRescueWindow = (f: Pick<FpModelWindow, 'width' | 'height' | 'sill'>, law: RescueWindowLaw): boolean =>
  f.width >= law.minClearWidth + WINDOW_FRAME_DEDUCTION_M - EPS && f.height >= law.minClearHeight + WINDOW_FRAME_DEDUCTION_M - EPS && f.sill <= law.maxSillAboveFloor + EPS;

/** Rettungsfenster je Wohnung: Fenster der Aufenthaltsräume mit den Rettungsmaßen (Wohnung → Fenster) */
/** Aufenthaltsräume mit Rettungsfenster (MBO § 33: zweiter Rettungsweg je Nutzungseinheit) – im Büro auch Besprechung, Kombizone, Foyer
 * und Gruppenraum (Büro-Punkthaus 16.12.2026: aus „Bürofläche“ wurde „Besprechung“, die Prüfung meldete ein fehlendes Rettungsfenster) */
const OFFICE_RESCUE_ROOMS: ReadonlySet<string> = new Set(['BESPRECHUNG', 'KOMBIZONE', 'FOYER', 'GRUPPENRAUM', 'SPEISEN']);
export function rescueWindows(part: FpModel, law: RescueWindowLaw): Map<string, FpModelWindow[]> {
  const out = new Map<string, FpModelWindow[]>();
  const rooms = new Map(part.rooms.map((r) => [r.id, r]));
  for (const r of part.rooms) if (r.unitId && !out.has(r.unitId)) out.set(r.unitId, []);
  for (const f of part.windows) {
    const r = f.roomId ? rooms.get(f.roomId) : undefined;
    if (!r?.unitId || !(HABITABLE.has(r.type) || OFFICE_RESCUE_ROOMS.has(r.type)) || !isRescueWindow(f, law)) continue;
    out.get(r.unitId)!.push(f);
  }
  return out;
}

/**
 * Prüfungen der Fassaden nach einer Bearbeitung:
 *  - FENSTER-GALERIE: ein bearbeitetes Fenster (bzw. ein Fenster eines umgewidmeten Raums) eines Schlafraums liegt an der Galerie –
 *    nur, wenn es das in der Ausgangsfassung nicht schon so gab (der Generator setzt es an der Galerie-Nische des 4-Zi-Mittelfelds);
 *  - RAUM-RETTUNGSFENSTER: eine Wohnung hatte in der Ausgangsfassung ein Rettungsfenster und hat jetzt keins mehr (entfernt,
 *    verkleinert, Brüstung angehoben, Raum umgewidmet). Kennung: Raum des ersten bisherigen Rettungsfensters.
 * Befunde, die `known` schon enthält (gleiche Kennung und Art), entfallen.
 */
export function checkFacades(
  res: { parts: FpModel[] | null; baseParts?: readonly FpModel[] | null },
  ops: readonly PlanOp[],
  opts: { state?: string | null } = {},
  known: readonly { id: string; code: string }[] = []
): FacadeIssue[] {
  const parts = res.parts;
  if (!parts) return [];
  const out: FacadeIssue[] = [];
  const push = (i: FacadeIssue) => { if (!known.some((k) => k.id === i.id && k.code === i.code) && !out.some((k) => k.id === i.id && k.code === i.code)) out.push(i); };
  const windows = new Set(ops.filter((o) => o.op === 'window.move' || o.op === 'window.resize' || o.op === 'window.add' || o.op === 'window.set').map((o) => o.id));
  const retyped = new Set(ops.filter((o) => (o.op === 'room.rename' || o.op === 'room.set') && o.type !== undefined).map((o) => o.id));
  const base = res.baseParts && res.baseParts.length === parts.length ? res.baseParts : null;
  const law = rescueLaw(opts.state);
  parts.forEach((part, i) => {
    const before = base?.[i] ?? null;
    // Schlafraumfenster zur Galerie
    if (windows.size || retyped.size) {
      const walls = new Map(part.walls.map((w) => [w.id, w]));
      const sleepAtGallery = (p: FpModel, f: FpModelWindow): boolean => {
        const w = p === part ? walls.get(f.wallId) : p.walls.find((x) => x.id === f.wallId);
        return !!w && isGalleryWall(w) && SLEEP_ROOMS.has(typeOf(p, f.roomId) ?? '');
      };
      for (const f of part.windows) {
        if (!windows.has(f.id) && !(f.roomId && retyped.has(f.roomId))) continue;
        if (!sleepAtGallery(part, f)) continue;
        const was = before?.windows.find((x) => x.id === f.id);
        if (was && before && sleepAtGallery(before, was)) continue;
        push({ id: f.id, code: 'FENSTER-GALERIE', message_de: 'Das Fenster eines Schlafraums liegt am Laubengang.' });
      }
    }
    // Rettungsfenster je Wohnung
    if (!before) return;
    const had = rescueWindows(before, law);
    const now = rescueWindows(part, law);
    for (const [unit, fs] of had) {
      if (!fs.length || (now.get(unit)?.length ?? 0) > 0) continue;
      const room = fs.map((f) => f.roomId).find((r): r is string => !!r && part.rooms.some((x) => x.id === r));
      if (room) push({ id: room, code: 'RAUM-RETTUNGSFENSTER', message_de: 'Die Wohnung hat kein Rettungsfenster in der nötigen Größe mehr.' });
    }
  });
  return out;
}
