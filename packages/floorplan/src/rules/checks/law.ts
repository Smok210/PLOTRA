/**
 * Bauordnung checks (category law, basis statute) – module-contracts §5, architektur-generator §4.16/§6.4.
 * All state differences come from the profile (SN/BY values in state-profiles.json), never from code.
 */
import { barrierFreeCount, barrierFreeRuleText, liftIsRequired, liftRuleText, blindCornerWalls, fireWallCuts, lArms, mm, plateAxisLength, resolveProjectOptions, stairAccess, stateLaw, wheelchairCount } from '@/core';
import { pointInPolygon } from '@/geom';
import type { CirculationSpace, CoreLayout, ProfileView, RuleInput } from '@/model';
import type { CheckFn, RuleOutcome } from './types';
import { longestSection, smokeDoorAt, smokeDoorsBesideCore } from '@/gen/floor/hochhausCore';
import { LIFT_DOOR_MM, LIFT_TURN_MM, hhLiftFronts, liftDoorOf } from '../../gen/detail/liftDoor';
import {
  CIRCULATION, KITCHEN, SLEEPING, fm, fm2, gkApplies, gkNumber, gkOf, isHabitable, liftPresent,
  r4, rectGap, roomHasType, roomTypes, sortedRooms, sortedUnits, storeyFFL, toMeter, topFFL,
  unitAccess, unitHasType, unitsPerStorey, windowAreaM2, windowsOfRoom,
} from './util';

/** ANNAHME BKG-H: lichte Flügelöffnung ≈ Rohbaumaß − 120 mm je Richtung (Blendrahmen + Flügelrahmen). */
export const RESCUE_FRAME_DEDUCTION_MM = 120;

const pass = (message_de: string, extra: Partial<RuleOutcome> = {}): RuleOutcome => ({ status: 'pass', message_de, ...extra });
const fail = (message_de: string, extra: Partial<RuleOutcome> = {}): RuleOutcome => ({ status: 'fail', message_de, ...extra });

// ---------------------------------------------------------------------------------------------------------------------
// barrier-free count (exported via evaluate.ts)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Required number of barrier-free units: SN § 50 SächsBO = units of one storey (if > 2 units);
 * BY Art. 48 Abs. 1 S. 2 BayBO = max(units of one storey, ⌈n/3⌉) in buildings that MUST have lifts
 * (oneThirdIfElevator; Aufzugspflicht = FFB oberstes Geschoss > law.elevator.requiredAbove). A voluntary lift does
 * not trigger the one-third rule – pass liftRequired(), not liftPresent().
 */
export function barrierFreeUnitsRequired(P: ProfileView, unitsPerStoreyArr: number[], liftIsRequired: boolean, gk?: string): number {
  return barrierFreeCount(P.get('law.barrierFree'), unitsPerStoreyArr, liftIsRequired, gk);
}

/** Aufzugspflicht (§ 39 Abs. 4 SächsBO / Art. 37 Abs. 4 BayBO): FFB oberstes Geschoss > law.elevator.requiredAbove. */
export function liftRequired(ri: RuleInput, P: ProfileView): boolean {
  return liftIsRequired(P, ri.input.building.storeys, topFFL(ri));
}

// ---------------------------------------------------------------------------------------------------------------------
// rooms / units
// ---------------------------------------------------------------------------------------------------------------------

const fenster: CheckFn = (ri, P) => {
  const ratio = P.get('law.window.ratio');
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) for (const room of sortedRooms(u)) {
    if (!isHabitable(u, room)) continue;
    const area = windowsOfRoom(u, room.id).reduce((a, w) => a + windowAreaM2(w), 0);
    const req = ratio * room.areaNet;
    const measured = room.areaNet > 0 ? r4(area / room.areaNet) : 0;
    const msg = `${room.label_de}: Fensterfläche (Rohbaumaß) ${fm2(area)}, erforderlich ${fm2(req)} (1/${Math.round(1 / ratio)} von ${fm2(room.areaNet)}).`;
    out.push({ status: area + 1e-9 >= req ? 'pass' : 'fail', message_de: msg, elementIds: [room.id], measured, required: ratio, unit: 'ratio', idSuffix: room.id });
  }
  return out;
};

const aufenthaltFassade: CheckFn = (ri) => {
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) for (const room of sortedRooms(u)) {
    if (!isHabitable(u, room)) continue;
    out.push(room.facadeLength > 0
      ? pass(`${room.label_de} liegt mit ${fm(room.facadeLength / 1000)} an der Fassade.`, { elementIds: [room.id], measured: toMeter(room.facadeLength), unit: 'm', idSuffix: room.id })
      : fail(`${room.label_de} hat keinen Fassadenanteil – Aufenthaltsraum ohne Fenster ins Freie.`, { elementIds: [room.id], measured: 0, unit: 'm', idSuffix: room.id }));
  }
  return out;
};

const kueche: CheckFn = (ri, P) => {
  const req = P.get('law.kitchenRequired');
  const what = typeof req['type'] === 'string' ? req['type'] : 'Küche oder Kochnische';
  return sortedUnits(ri).map((u) => unitHasType(u, KITCHEN)
    ? pass(`Wohnung hat ${what}.`, { elementIds: [u.id], idSuffix: u.id })
    : fail(`Wohnung ohne ${what}.`, { elementIds: [u.id], idSuffix: u.id }));
};

const badWc: CheckFn = (ri, P) => {
  const req = P.get('law.bathRequired');
  const wcInBath = req['toiletMayBeInBath'] !== false;
  return sortedUnits(ri).map((u) => {
    const bath = unitHasType(u, new Set(['BAD']));
    const wc = unitHasType(u, new Set(['WC'])) || (wcInBath && bath);
    if (bath && wc) return pass('Bad mit Badewanne oder Dusche und Toilette vorhanden.', { elementIds: [u.id], idSuffix: u.id });
    const missing = [!bath ? 'Bad' : '', !wc ? 'Toilette' : ''].filter(Boolean).join(' und ');
    return fail(`Wohnung ohne ${missing}.`, { elementIds: [u.id], idSuffix: u.id });
  });
};

const fensterloseKueche: CheckFn = (ri, P) => {
  const v = P.get('law.windowlessKitchen');
  const ref = P.prov('law.windowlessKitchen').ref;
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) for (const room of sortedRooms(u)) {
    if (!roomHasType(u, room, new Set(['KUECHE', 'KOCHNISCHE']))) continue;
    if (windowsOfRoom(u, room.id).length) continue;
    out.push(fail(`${room.label_de} ohne Fenster: ${v.requires} erforderlich (${ref}).`, { elementIds: [room.id], idSuffix: room.id }));
  }
  if (!out.length) out.push(pass('Alle Küchen haben ein Fenster.'));
  return out;
};

const abstell: CheckFn = (ri, P) => {
  const s = P.get('law.storage');
  const gk = gkOf(ri, P);
  if (s['perUnitStorageRoom'] === false || !gkApplies(s['appliesTo'], gk)) {
    return [pass(`Abstellraum je Wohnung nicht gefordert (${gk}).`)];
  }
  // RFC 011 (D1): a storage room outside the unit (Kellerabteil, project option cellarM2) satisfies the statute
  // (no m², no location rule in § 48 Abs. 2 SächsBO / Art. 46 Abs. 2 BayBO)
  const cellar = resolveProjectOptions(ri.input.options).storage.cellarM2;
  return sortedUnits(ri).map((u) => {
    const a = u.rooms.filter((r) => r.type === 'ABSTELL');
    const area = a.reduce((x, r) => x + r.areaNet, 0);
    if (a.length) return pass(`Abstellraum in der Wohnung (${fm2(area)}).`, { elementIds: a.map((r) => r.id), measured: r4(area), unit: 'm2', idSuffix: u.id });
    if (cellar > 0) return pass(`Abstellraum außerhalb der Wohnung angegeben (Keller ${fm2(cellar)}).`, { elementIds: [u.id], measured: r4(cellar), unit: 'm2', idSuffix: u.id });
    return fail('Kein Abstellraum in der Wohnung – Abstellraum außerhalb (z. B. Keller) nachweisen.', { elementIds: [u.id], idSuffix: u.id });
  });
};

const lichteHoehe: CheckFn = (ri, P) => {
  const ch = P.get('law.clearHeight');
  const b = ri.input.building;
  const clear = b.storeyHeight - b.slabThickness;
  const gk = gkOf(ri, P);
  if ((gk === 'GK2' || gk === 'GK1') && ch['appliesToResidentialGK1_2'] === false) {
    return [pass(`Mindesthöhe ${fm(ch.height)} gilt nicht für Wohngebäude der ${gk}.`, { measured: toMeter(clear), required: ch.height, unit: 'm' })];
  }
  const ok = clear >= mm(ch.height);
  return [{
    status: ok ? 'pass' : 'fail',
    message_de: `Lichte Raumhöhe ${fm(clear / 1000)} (Geschosshöhe ${fm(b.storeyHeight / 1000)} − Decke ${fm(b.slabThickness / 1000)}) ${ok ? '≥' : '<'} ${fm(ch.height)}.`,
    measured: toMeter(clear), required: ch.height, unit: 'm',
  }];
};

// ---------------------------------------------------------------------------------------------------------------------
// escape routes
// ---------------------------------------------------------------------------------------------------------------------

const rettungsweg35: CheckFn = (ri, P) => {
  const max = P.get('law.escape.maxDistance');
  if (!ri.escape.length) {
    return ri.floor.units.length ? [{ status: 'notCheckable', message_de: 'Keine Laufwegmessung vorhanden – Rettungsweglänge nicht prüfbar.' }] : [];
  }
  return [...ri.escape].sort((a, b) => (a.unitId < b.unitId ? -1 : a.unitId > b.unitId ? 1 : a.roomId < b.roomId ? -1 : 1)).map((e) => {
    const ok = e.distance <= mm(max);
    return {
      status: ok ? 'pass' : 'fail',
      message_de: `Längster Rettungsweg ${fm(e.distance / 1000)} ${ok ? '≤' : '>'} ${fm(max)} (Laufweg bis Treppenraum).`,
      elementIds: [e.unitId, e.roomId], measured: toMeter(e.distance), required: max, unit: 'm', idSuffix: e.unitId,
    } satisfies RuleOutcome;
  });
};

/** RFC 024: SächsBO § 36 Abs. 3 S. 5/6 – 15 m with one escape direction to a Sicherheitstreppenraum also on open galleries;
 *  BayBO Art. 34 Abs. 3 S. 5 and MBO § 36 Abs. 3 S. 5 exempt open galleries (Gesetzestext geprüft 06.11.2026 / 17.11.2026).
 *  From the Landesprofil (openWalkwayDeadEnd15mApplies, notwendigerFlur.deadEndToSafetyStairMax) via core/stateLaw. */
const openGalleryStubMm = (state: string): number | null => {
  const m = stateLaw(state).openWalkwayDeadEndM;
  return m === null ? null : Math.round(m * 1000);
};

/**
 * RFC 024 L3 (Nutzer 06.11.2026: „2. Rettungsweg muss baulich gelöst werden … Spänner können Sicherheitstreppenräume
 * erhalten“): per unit the first of (1) two notwendige Treppen on its circulation, (2) a Sicherheitstreppenraum reached over
 * open air (Laubengang as Schleuse, open stair; SN: ≤ 15 m on the gallery with one escape direction), (3) a
 * Sicherheitstreppenraum with Druckbelüftung (enclosed stair; no finding, cost in s_erschl).
 */
function zweiterRettungswegBaulich(ri: RuleInput): RuleOutcome[] {
  const inside = (p: { x: number; y: number }) => pointInPolygon(p, ri.floor.outline);
  const stub = openGalleryStubMm(ri.input.state);
  const lt = stateLaw(ri.input.state).texts;
  return sortedUnits(ri).map((u) => {
    const door = u.doors.find((d) => d.id === u.entranceDoorId)?.center;
    const a = stairAccess(door, ri.floor.circulation, ri.floor.cores, inside);
    const ex = { elementIds: [u.id], idSuffix: u.id };
    if (a.stairs >= 2) return pass(`Zweiter Rettungsweg baulich über eine zweite notwendige Treppe (${a.stairs} Treppen an der Erschließung, ${lt.secondStair}).`, { ...ex, measured: a.stairs, required: 2 });
    if (a.stairs === 1 && a.viaOpenAir) {
      if (stub !== null && a.distToStair > stub) {
        return fail(`Sicherheitstreppenraum über den offenen Gang: Weg mit nur einer Fluchtrichtung ${fm(a.distToStair / 1000)} > ${fm(stub / 1000)} (${lt.openWalkwayDeadEnd} gilt auch für offene Gänge) – zweite Treppe nötig.`, { ...ex, measured: toMeter(a.distToStair), required: stub / 1000, unit: 'm' });
      }
      return pass(`Zweiter Rettungsweg entbehrlich: außenliegender Sicherheitstreppenraum über den offenen Gang als Schleuse (${lt.safetyStairwell})${stub !== null ? `, Weg ${fm(a.distToStair / 1000)} ≤ ${fm(stub / 1000)}` : ''}.`, { ...ex, measured: toMeter(a.distToStair), unit: 'm' });
    }
    if (a.stairs === 1) return pass('Zweiter Rettungsweg entbehrlich: Sicherheitstreppenraum mit Druckbelüftung (Vorraum, Überdruckanlage; Mehrkosten in der Wirtschaftlichkeit).', { ...ex, measured: 1, required: 1 });
    return fail('Zweiter Rettungsweg baulich gefordert: keine notwendige Treppe an der Erschließung der Wohnungstür gefunden.', { ...ex, measured: 0, required: 1 });
  });
}

const zweiterRettungsweg: CheckFn = (ri, P) => {
  if (resolveProjectOptions(ri.input.options).secondEscape === 'baulich') return zweiterRettungswegBaulich(ri);
  const rw = P.get('law.rescueWindow');
  const routes = P.get('law.escape.routes');
  const ref = P.prov('law.rescueWindow').ref;
  const ffl = storeyFFL(ri);
  const reqW = mm(rw.minClearWidth);
  const reqH = mm(rw.minClearHeight);
  const maxSill = mm(rw.maxSillAboveFloor);
  const ladder = mm(routes.ladderRescueAboveSillHeight ?? 8);
  const required = `${fm(rw.minClearWidth)} × ${fm(rw.minClearHeight)}`;
  return sortedUnits(ri).map((u) => {
    const cands = [...u.windows].filter((w) => w.isRescue || u.rooms.some((r) => r.id === w.roomId && isHabitable(u, r)))
      .sort((a, b) => (a.id < b.id ? -1 : 1));
    const ok = cands.filter((w) => w.roughWidth - RESCUE_FRAME_DEDUCTION_MM >= reqW && w.roughHeight - RESCUE_FRAME_DEDUCTION_MM >= reqH && w.sill <= maxSill);
    const best = ok[0] ?? cands.slice().sort((a, b) => b.roughWidth * b.roughHeight - a.roughWidth * a.roughHeight || (a.id < b.id ? -1 : 1))[0];
    const measured = best ? `${fm((best.roughWidth - RESCUE_FRAME_DEDUCTION_MM) / 1000)} × ${fm((best.roughHeight - RESCUE_FRAME_DEDUCTION_MM) / 1000)}` : '–';
    if (!ok.length || !best) {
      return fail(`Kein Rettungsfenster mit lichter Öffnung ≥ ${required} und Brüstung ≤ ${fm(rw.maxSillAboveFloor)} (${ref}); lichte Öffnung ≈ Rohbaumaß − 0,12 m (Annahme).`,
        { elementIds: [u.id], measured, required, idSuffix: u.id });
    }
    const sillAboveGround = ffl + best.sill;
    const ladderNote = sillAboveGround > ladder
      ? ` Brüstung ${fm(sillAboveGround / 1000)} über Gelände > ${fm(ladder / 1000)}: Hubrettungsfahrzeug der Feuerwehr erforderlich (siehe LBO-ANLEITERN).`
      : '';
    return pass(`Zweiter Rettungsweg über Rettungsfenster (lichte Öffnung ≈ ${measured} ≥ ${required}, ${ref}).${ladderNote}`,
      { elementIds: [u.id, best.id], measured, required, idSuffix: u.id });
  });
};

/**
 * LBO-ANLEITERN (WARNUNG, research §12): the second escape route over a rescue window with its sill more than
 * law.escape.routes.ladderRescueAboveSillHeight (8 m) above ground needs a Hubrettungsfahrzeug of the local fire
 * brigade. SN § 33 Abs. 3 S. 2 SächsBO: Bedenken-Klausel for ALL buildings; BY Art. 31 Abs. 3 S. 2 BayBO: only for
 * Sonderbauten – the difference comes from state.ladderRescueConcernsClause (supplement of law.escape.routes).
 */
const anleitern: CheckFn = (ri, P) => {
  // Dok. 81 §19: im Hochhaus sind beide Rettungswege baulich (Hochhausrichtlinie Nr. 4.1.1) – kein Anleitern über Rettungsfenster
  if (hhFloor(ri)) return [pass('Hochhaus: beide Rettungswege sind baulich (siehe HH-2RW-BAULICH); ein zweiter Rettungsweg über Rettungsfenster und Hubrettungsfahrzeug ist nicht vorgesehen.')];
  const routes = P.get('law.escape.routes');
  const ladderM = typeof routes.ladderRescueAboveSillHeight === 'number' ? routes.ladderRescueAboveSillHeight : 8;
  const ladder = mm(ladderM);
  const rw = P.tryGet('law.rescueWindow');
  const ffl = storeyFFL(ri);
  // highest rescue sill of the storey: the rescue windows (else all windows of Aufenthaltsräume) of every unit
  let sill = -1;
  const ids: string[] = [];
  for (const u of sortedUnits(ri)) {
    const ws = u.windows.filter((w) => w.isRescue || u.rooms.some((r) => r.id === w.roomId && isHabitable(u, r)));
    if (!ws.length) continue;
    const s0 = Math.min(...ws.map((w) => w.sill));
    if (ffl + s0 > sill) sill = ffl + s0;
    ids.push(u.id);
  }
  if (sill < 0) sill = ffl + (rw ? Math.min(mm(rw.maxSillAboveFloor), 900) : 900);
  const clause = typeof routes['ladderRescueConcernsClause'] === 'string' ? routes['ladderRescueConcernsClause'] : '';
  const clauseRef = typeof routes['ladderRescueConcernsRef'] === 'string' && routes['ladderRescueConcernsRef'] ? routes['ladderRescueConcernsRef'] : P.prov('law.escape.routes').ref;
  const base = { measured: toMeter(sill), required: ladderM, unit: 'm' as const, elementIds: ids.sort() };
  if (sill <= ladder) {
    return [pass(`Brüstung der Rettungsfenster ${fm(sill / 1000)} über Gelände ≤ ${fm(ladderM)}: Anleitern mit tragbaren Leitern.`, base)];
  }
  const all = /all/i.test(clause);
  const sonder = /sonderbau/i.test(clause);
  const clauseText = all
    ? `Bedenken-Klausel gilt für alle Gebäude (${clauseRef}): ohne Hubrettungsfahrzeug ist der zweite Rettungsweg über Rettungsfenster unzulässig`
    : sonder
      ? `Bedenken-Klausel gilt nur für Sonderbauten (${clauseRef}); trotzdem Verfügbarkeit des Hubrettungsfahrzeugs klären`
      : `Bedenken-Klausel: ${clause || 'im Profil nicht angegeben'}`;
  return [fail(`Brüstung der Rettungsfenster ${fm(sill / 1000)} über Gelände > ${fm(ladderM)}: Drehleiter/Hubrettungsfahrzeug der Gemeinde bestätigen und Aufstellflächen planen. ${clauseText}.`, base)];
};

/** LBO-HOCHHAUS-RESERVE (WARNUNG, research §1): FFB oberstes Geschoss im Band (Hochhausgrenze − 1 m, Hochhausgrenze]. */
const hochhausReserve: CheckFn = (ri, P) => {
  const lim = P.get('law.hochhausAbove');
  const h = topFFL(ri);
  const lo = lim - 1;
  const base = { measured: toMeter(h), required: lim, unit: 'm' as const };
  if (h > mm(lim)) return [pass(`FFB oberstes Geschoss ${fm(h / 1000)} > ${fm(lim)}: Hochhaus (siehe LBO-HOCHHAUS).`, base)];
  if (h > mm(lo)) {
    return [fail(`FFB oberstes Geschoss ${fm(h / 1000)} liegt weniger als 1,00 m unter der Hochhausgrenze ${fm(lim)} (Warnband ${fm(lo)}–${fm(lim)}, eigene Toleranz wegen Geländemittel): Höhenreserve prüfen.`, base)];
  }
  return [pass(`FFB oberstes Geschoss ${fm(h / 1000)} ≤ ${fm(lo)}: ausreichender Abstand zur Hochhausgrenze ${fm(lim)}.`, base)];
};

/**
 * LBO-LICHTE-HOEHE-KOMFORT (WARNUNG, research §2, eigene Annahme): SN minClearHeight.ownWarnBelow (deutliche Warnung
 * unter 2,30 m, z. B. nach einer Abweichung nach § 67) · BY ownComfortWarnGK1_2Below (GK 1/2 ohne Mindesthöhe).
 */
const lichteHoeheKomfort: CheckFn = (ri, P) => {
  const ch = P.get('law.clearHeight');
  const b = ri.input.building;
  const clear = b.storeyHeight - b.slabThickness;
  const own = typeof ch['ownWarnBelow'] === 'number' ? ch['ownWarnBelow'] : null;
  const comfort = typeof ch['ownComfortWarnGK1_2Below'] === 'number' ? ch['ownComfortWarnGK1_2Below'] : null;
  const gk = gkOf(ri, P);
  const small = gk === 'GK1' || gk === 'GK2';
  const thr = own ?? (comfort !== null && small ? comfort : null);
  const base = { measured: toMeter(clear), unit: 'm' as const };
  if (thr === null) {
    return [pass(comfort !== null ? `Komfortgrenze nur für Wohngebäude GK 1/2 – hier ${gk}, Mindesthöhe ${fm(ch.height)} maßgebend.` : 'Keine eigene Warnschwelle für die lichte Höhe im Profil.', base)];
  }
  const ok = clear >= mm(thr);
  return [{
    status: ok ? 'pass' : 'fail',
    message_de: ok
      ? `Lichte Raumhöhe ${fm(clear / 1000)} ≥ ${fm(thr)} (eigene Warnschwelle).`
      : `Lichte Raumhöhe ${fm(clear / 1000)} < ${fm(thr)} (eigene Warnschwelle${own === null ? `, ${gk} ohne gesetzliche Mindesthöhe` : ''}): Aufenthaltsqualität und WoFlV-Anrechnung prüfen.`,
    ...base, required: thr,
  }];
};

// ---------------------------------------------------------------------------------------------------------------------
// stairs and cores
// ---------------------------------------------------------------------------------------------------------------------

/** RFC 024: cores with a stair (a lift tower 'liftOutside' is no escape route). */
function stairCores(ri: RuleInput): CoreLayout[] {
  return ri.floor.cores.filter((c) => c.placement.baustein.kind !== 'liftOutside');
}

function sortedCores(ri: RuleInput): CoreLayout[] {
  // RFC 024: a lift tower without stair is no Treppe/Treppenraum
  return [...ri.floor.cores].filter((c) => c.placement.baustein.kind !== 'liftOutside').sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * LBO-TREPPE-LAUF – nutzbare Laufbreite only (TB A 4.2.1, verified ⇒ stays HART). The DIN 18065 geometry
 * (Steigung/Auftritt, verified=false ⇒ WARNUNG) is the separate rule LBO-TREPPE-STEIGUNG, so that the unverified
 * parameter does not demote the verified width (review round 1).
 */
const treppeLauf: CheckFn = (ri, P) => {
  const minW = P.get('law.stair.minFlightWidth');
  return sortedCores(ri).map((c) => {
    const ok = c.flightWidth >= mm(minW);
    return {
      status: ok ? 'pass' : 'fail',
      message_de: `Treppe ${c.id}: Laufbreite ${fm(c.flightWidth / 1000)} ${ok ? '≥' : '<'} ${fm(minW)}.`,
      elementIds: [c.id], measured: toMeter(c.flightWidth), required: minW, unit: 'm', idSuffix: c.id,
    } satisfies RuleOutcome;
  });
};

/** LBO-TREPPE-STEIGUNG – Steigung, Auftritt und Schrittmaß nach DIN 18065 Tab. 1 (WARNUNG, Werte ungeprüft). */
const treppeSteigung: CheckFn = (ri, P) => {
  const geo = P.get('law.stair.geometry');
  const core = P.tryGet('design.core');
  return sortedCores(ri).map((c) => {
    const problems: string[] = [];
    const risers = c.placement.baustein.risers;
    if (risers <= 0) {
      return { status: 'notCheckable', message_de: `Treppe ${c.id}: Steigungszahl unbekannt – Steigungsverhältnis nicht prüfbar.`, elementIds: [c.id], idSuffix: c.id } satisfies RuleOutcome;
    }
    const s = ri.input.building.storeyHeight / risers / 1000;
    const treadsPerFlight = Math.max(1, Math.ceil(risers / 2) - 1);
    const a = core ? core.stairRunLength / treadsPerFlight : (geo.tread[0] + geo.tread[1]) / 2;
    const formula = 2 * s + a;
    const geomText = `Steigung ${fm(s, 3)}, Auftritt ${fm(a, 3)}, 2s+a = ${fm(formula, 3)}`;
    if (s < geo.riser[0] - 1e-9 || s > geo.riser[1] + 1e-9) problems.push(`Steigung ${fm(s, 3)} außerhalb ${fm(geo.riser[0])}–${fm(geo.riser[1])}`);
    if (a < geo.tread[0] - 1e-9 || a > geo.tread[1] + 1e-9) problems.push(`Auftritt ${fm(a, 3)} außerhalb ${fm(geo.tread[0])}–${fm(geo.tread[1])}`);
    if (formula < geo.stepFormula2sPlusA[0] - 1e-9 || formula > geo.stepFormula2sPlusA[1] + 1e-9) problems.push(`Schrittmaß 2s+a = ${fm(formula, 3)} außerhalb ${fm(geo.stepFormula2sPlusA[0])}–${fm(geo.stepFormula2sPlusA[1])}`);
    return problems.length
      ? fail(`Treppe ${c.id}: ${problems.join('; ')}. ${geomText}.`, { elementIds: [c.id], measured: r4(formula), required: `${fm(geo.stepFormula2sPlusA[0])}–${fm(geo.stepFormula2sPlusA[1])}`, unit: 'm', idSuffix: c.id })
      : pass(`Treppe ${c.id}: ${geomText}.`, { elementIds: [c.id], measured: r4(formula), unit: 'm', idSuffix: c.id });
  });
};

/** 'GK 5' ⇒ gk ≥ 5; 'height > 13 m' ⇒ topFFL > 13 m; unknown text ⇒ false. */
function topVentAlways(cond: string, ri: RuleInput, P: ProfileView): boolean {
  const g = /GK\s*(\d)/.exec(cond);
  if (g) return gkNumber(gkOf(ri, P)) >= Number(g[1]);
  const h = /height\s*>\s*([\d.]+)/.exec(cond);
  if (h) return topFFL(ri) > mm(Number(h[1]));
  return false;
}

const treppenraumLicht: CheckFn = (ri, P) => {
  const l = P.get('law.stairwell.lighting');
  const cond = P.get('law.stairwell.topSmokeVentAlwaysIf');
  const ventAlways = topVentAlways(cond, ri, P);
  return sortedCores(ri).map((c) => {
    // an open Außentreppe has no Treppenraum (§ 35 Abs. 1 S. 3 SächsBO / Art. 32 Abs. 1 S. 3 BayBO)
    if (c.placement.baustein.kind === 'stairOutside' || c.placement.baustein.kind === 'stairOutside1') return pass(`Treppe ${c.id}: offene Außentreppe – kein Treppenraum, Belichtung und Rauchableitung entfallen.`, { elementIds: [c.id], idSuffix: c.id });
    const winArea = c.window ? windowAreaM2(c.window) : 0;
    const hasWindow = winArea + 1e-9 >= l.windowFreeAreaPerAboveGroundStorey;
    const parts: string[] = [];
    let ok = true;
    if (hasWindow) parts.push(`Fenster ${fm2(winArea)} je Geschoss ≥ ${fm2(l.windowFreeAreaPerAboveGroundStorey)}`);
    else if (c.smokeVent) parts.push(`innenliegend mit Rauchabzug ≥ ${fm2(l.topSmokeVentMinArea)} an oberster Stelle`);
    else {
      ok = false;
      parts.push(`weder Fenster ≥ ${fm2(l.windowFreeAreaPerAboveGroundStorey)} je Geschoss noch Rauchabzug ≥ ${fm2(l.topSmokeVentMinArea)}`);
    }
    if (ventAlways && !c.smokeVent) {
      ok = false;
      parts.push(`Rauchabzug an oberster Stelle immer erforderlich (${cond})`);
    }
    return { status: ok ? 'pass' : 'fail', message_de: `Treppenraum ${c.id}: ${parts.join('; ')}.`, elementIds: [c.id], measured: r4(winArea), required: l.windowFreeAreaPerAboveGroundStorey, unit: 'm2', idSuffix: c.id } satisfies RuleOutcome;
  });
};

/**
 * LBO-TREPPENRAUM-INNEN (WARNUNG, research §16): a stairwell without the window area of law.stairwell.lighting is
 * „innenliegend“: Sicherheitsbeleuchtung if FFB oberstes Geschoss > emergencyLightingIfWindowlessAndHeightAbove (13 m),
 * besondere Vorkehrungen for Nur-Rauchabzug in GK 4/5, and – where the state profile has an administrative rule
 * (SN Nr. 35.3.2.2.1 VwVSächsBO, supplement interiorStairwellGK4; BY null ⇒ not checked) – in GK 4 access only via a
 * Vorraum or a notwendiger Flur ≤ 15 m with a T30-RS door.
 */
/** Dok. 81 §19: Regelgeschoss eines Hochhauses mit Hochhauskernen – Treppenräume und Rettungswege regelt die Hochhausrichtlinie */
const hhFloor = (ri: RuleInput): boolean => !!ri.precheck.hochhaus?.built && ri.floor.cores.some((c) => !!c.hochhaus);

const treppenraumInnen: CheckFn = (ri, P) => {
  // Dok. 81 §19: im Hochhaus regelt die Hochhausrichtlinie Lage, Vorraum und Zugang der Treppenräume (HH-TR-FENSTER, HH-TR-30)
  if (hhFloor(ri)) {
    return sortedCores(ri).map((c) => pass(`Treppenraum ${c.id}: Hochhaus – Lage, Vorraum bzw. offener Gang und Zugang regelt die Hochhausrichtlinie (siehe HH-TR-FENSTER, HH-TR-30); die Regel der Bauordnung für innenliegende Treppenräume gilt hier nicht.`, { elementIds: [c.id], idSuffix: c.id }));
  }
  const l = P.get('law.stairwell.lighting');
  const gk = gkOf(ri, P);
  const gkN = gkNumber(gk);
  const h = topFFL(ri);
  const emer = typeof l['emergencyLightingIfWindowlessAndHeightAbove'] === 'number' ? l['emergencyLightingIfWindowlessAndHeightAbove'] : null;
  const vwv = l['interiorStairwellGK4'] && typeof l['interiorStairwellGK4'] === 'object' ? l['interiorStairwellGK4'] as Record<string, unknown> : null;
  const vwvRef = typeof l['interiorStairwellGK4Ref'] === 'string' ? l['interiorStairwellGK4Ref'] : '';
  const circ = new Map(ri.floor.circulation.map((c) => [c.id, c]));
  return sortedCores(ri).map((c) => {
    const winArea = c.window ? windowAreaM2(c.window) : 0;
    if (winArea + 1e-9 >= l.windowFreeAreaPerAboveGroundStorey) {
      return pass(`Treppenraum ${c.id} liegt an der Außenwand (Fenster ${fm2(winArea)} je Geschoss).`, { elementIds: [c.id], measured: r4(winArea), unit: 'm2', idSuffix: c.id });
    }
    const parts: string[] = ['innenliegender Treppenraum ohne Fenster – Belichtung und Rauchableitung nur über Rauchabzug'];
    if (emer !== null && h > mm(emer)) parts.push(`Sicherheitsbeleuchtung erforderlich (fensterlos, FFB oberstes Geschoss ${fm(h / 1000)} > ${fm(emer)})`);
    if (gkN >= 4) parts.push(`nur Rauchabzug in ${gk.replace('GK', 'GK ')}: besondere Vorkehrungen nachweisen (z. B. Druckbelüftung, Vorraum)`);
    if (vwv && gkN === 4) {
      // unit entrance doors that open directly onto the landing of this core (no Vorraum / notwendiger Flur)
      const direct = sortedUnits(ri).filter((u) => {
        const door = u.doors.find((d) => d.id === u.entranceDoorId) ?? u.doors.find((d) => d.kind === 'entrance');
        if (!door) return false;
        const roomIds = new Set(u.rooms.map((r) => r.id));
        const outside = door.between.find((x) => !roomIds.has(x)) ?? '';
        const sp = circ.get(outside);
        return !sp ? outside === c.id || rectGap(c.landing, { x0: door.center.x, y0: door.center.y, x1: door.center.x, y1: door.center.y }) <= 400 : false;
      });
      const access = typeof vwv['accessVia'] === 'string' ? vwv['accessVia'] : 'Vorraum oder notwendiger Flur';
      const door = typeof vwv['doorStairwell'] === 'string' ? vwv['doorStairwell'] : 'T30 + rauchdicht';
      parts.push(direct.length
        ? `${direct.length} Wohnungstür(en) öffnen direkt in den Treppenraum – in GK 4 Zugang nur über ${access}, Tür ${door} (${vwvRef})`
        : `GK 4: Zugang über ${access}, Tür Treppenraum ${door} nachweisen (${vwvRef})`);
    }
    return fail(`Treppenraum ${c.id}: ${parts.join('; ')}.`, { elementIds: [c.id], measured: r4(winArea), required: l.windowFreeAreaPerAboveGroundStorey, unit: 'm2', idSuffix: c.id });
  });
};

function circulationById(ri: RuleInput): Map<string, CirculationSpace> {
  return new Map(ri.floor.circulation.map((c) => [c.id, c]));
}

const podestVorTuer: CheckFn = (ri, P) => {
  const lb = P.get('law.landingBeforeDoor');
  const circ = circulationById(ri);
  const coreLandings = new Map(ri.floor.cores.map((c) => [c.id, c.landing]));
  return sortedUnits(ri).map((u) => {
    const door = u.doors.find((d) => d.id === u.entranceDoorId) ?? u.doors.find((d) => d.kind === 'entrance');
    if (!door) return fail('Keine Wohnungseingangstür gefunden.', { elementIds: [u.id], idSuffix: u.id });
    const roomIds = new Set(u.rooms.map((r) => r.id));
    const outside = door.between.find((x) => !roomIds.has(x)) ?? '';
    const space = circ.get(outside);
    const rect = space?.rect ?? coreLandings.get(outside);
    const reqDepth = lb.minDepth != null ? mm(lb.minDepth) : door.clearWidth; // generatorDefault: ≥ Türblattbreite
    const reqText = lb.minDepth != null ? fm(lb.minDepth) : `${fm(door.clearWidth / 1000)} (Türbreite, Annahme)`;
    if (!rect) {
      return fail(`Vor der Wohnungstür liegt kein Podest/Flur${lb.required ? '' : ' (gute Praxis)'}.`, { elementIds: [u.id, door.id], required: toMeter(reqDepth), unit: 'm', idSuffix: u.id });
    }
    const depth = Math.min(rect.x1 - rect.x0, rect.y1 - rect.y0);
    const ok = depth >= reqDepth;
    const kind = space?.kind === 'GALLERY' ? 'Laubengang' : space?.kind === 'CORRIDOR' ? 'Flur' : 'Podest';
    return {
      status: ok ? 'pass' : 'fail',
      message_de: `${kind} vor der Wohnungstür ${fm(depth / 1000)} tief ${ok ? '≥' : '<'} ${reqText}${lb.required ? '' : ' – keine Pflicht, gute Praxis'}.`,
      elementIds: [u.id, door.id], measured: toMeter(depth), required: toMeter(reqDepth), unit: 'm', idSuffix: u.id,
    } satisfies RuleOutcome;
  });
};

const aufzug: CheckFn = (ri, P) => {
  const above = P.get('law.elevator.requiredAbove');
  const car = P.get('law.elevator.car');
  const h = topFFL(ri);
  const required = liftRequired(ri, P);
  const why = liftRuleText(P, ri.input.building.storeys, h);
  // the lift tower without stair (liftOutside, RFC 024) is no Treppenraum but it is a lift (07.11.2026: it was missing here)
  const lifts = [...ri.floor.cores].filter((c) => c.liftRect !== undefined).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  // Aufzugstür 0,90 m und Bewegungsfläche Ø 1,50 m davor (Nutzer 26.11.2026, DIN 18040-2 4.3.3)
  // ohne Podest am Schacht (Aufzugsturm außerhalb, RFC 024): keine Aussage
  const front = lifts.flatMap((c): RuleOutcome[] => {
    const ld = liftDoorOf(c);
    if (c.hochhaus) {
      return hhLiftFronts(c).map((f): RuleOutcome => {
        const ok = f.free >= LIFT_TURN_MM && f.width >= LIFT_DOOR_MM;
        return { status: ok ? 'pass' : 'fail', message_de: `Aufzug ${c.id} (${f.id}): Tür ${fm(f.width / 1000)}, im Vorraum ${fm(f.free / 1000)} frei ${ok ? '≥' : '<'} Bewegungsfläche Ø ${fm(LIFT_TURN_MM / 1000)}.`, elementIds: [c.id], measured: toMeter(f.free), required: LIFT_TURN_MM / 1000, unit: 'm', idSuffix: `${c.id}:${f.id}`, ...(required ? {} : { severityCap: 'info' as const }) };
      });
    }
    if (!ld) return [];
    const free = Math.min(ld.depth, ld.width);
    const ok = free >= LIFT_TURN_MM;
    return [{
      status: ok ? 'pass' : 'fail',
      message_de: `Aufzug ${c.id}: Tür ${fm(LIFT_DOOR_MM / 1000)}, vor der Tür ${fm(ld.depth / 1000)} × ${fm(ld.width / 1000)} frei ${ok ? '≥' : '<'} Bewegungsfläche Ø ${fm(LIFT_TURN_MM / 1000)}.`,
      elementIds: [c.id], measured: toMeter(free), required: LIFT_TURN_MM / 1000, unit: 'm', idSuffix: `${c.id}:tuer`,
      ...(required ? {} : { severityCap: 'info' as const }),
    }];
  });
  if (!required) {
    return [pass(`${why}: kein Aufzug erforderlich${lifts.length ? ' (Aufzug vorhanden)' : ''}.`, { measured: toMeter(h), required: above, unit: 'm' }), ...front];
  }
  if (!lifts.length) {
    return [fail(`${why}: Aufzug erforderlich, keiner geplant.`, { measured: toMeter(h), required: above, unit: 'm' })];
  }
  const [sw, sl] = [...car.stretcher].sort((a, b) => a - b) as [number, number];
  return [...lifts.map((c): RuleOutcome => {
    const lc = c.placement.baustein.liftCar;
    if (!lc) return { status: 'notCheckable', message_de: `Aufzug ${c.id}: Fahrkorbmaß unbekannt.`, elementIds: [c.id], idSuffix: c.id } satisfies RuleOutcome;
    const [w, l] = [...lc].sort((a, b) => a - b) as [number, number];
    const ok = w >= mm(sw) && l >= mm(sl);
    return {
      status: ok ? 'pass' : 'fail',
      message_de: `Aufzug ${c.id}: Fahrkorb ${fm(w / 1000)} × ${fm(l / 1000)} ${ok ? '≥' : '<'} Krankentragenmaß ${fm(sw)} × ${fm(sl)}.`,
      elementIds: [c.id], measured: `${fm(w / 1000)} × ${fm(l / 1000)}`, required: `${fm(sw)} × ${fm(sl)}`, idSuffix: c.id,
    } satisfies RuleOutcome;
  }), ...front];
};

const wohnungstuer: CheckFn = (ri, P) => {
  const minW = P.get('law.unitEntryDoor.withElevator');
  // § 39 Abs. 4 / Art. 37 Abs. 4: only in buildings that MUST have lifts (a voluntary lift does not trigger it)
  const applies = liftRequired(ri, P);
  if (!applies) {
    return [pass(`${liftRuleText(P, ri.input.building.storeys, topFFL(ri))}: keine Aufzugspflicht – Mindestbreite der Wohnungstür nach Bauordnung nicht gefordert${liftPresent(ri) ? ' (freiwilliger Aufzug)' : ''}.`)];
  }
  return sortedUnits(ri).map((u) => {
    const door = u.doors.find((d) => d.id === u.entranceDoorId) ?? u.doors.find((d) => d.kind === 'entrance');
    if (!door) return fail('Keine Wohnungseingangstür gefunden.', { elementIds: [u.id], idSuffix: u.id });
    const ok = door.clearWidth >= mm(minW);
    return {
      status: ok ? 'pass' : 'fail',
      message_de: `Wohnungstür lichte Breite ${fm(door.clearWidth / 1000)} ${ok ? '≥' : '<'} ${fm(minW)} (Aufzug).`,
      elementIds: [u.id, door.id], measured: toMeter(door.clearWidth), required: minW, unit: 'm', idSuffix: u.id,
    } satisfies RuleOutcome;
  });
};

// ---------------------------------------------------------------------------------------------------------------------
// corridors and open walkways
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Sicherheitstreppenraum? § 36 Abs. 3 S. 5 SächsBO / Art. 34 Abs. 3 BayBO (MBO wording) limit to 15 m only
 * "notwendige Flure mit nur einer Fluchtrichtung, die zu einem Sicherheitstreppenraum führen". The generator only
 * plans notwendige Treppenräume (CoreBaustein has no safety-stair kind), so no attached core qualifies; ordinary
 * dead ends are covered by LBO-RETTUNGSWEG-35. TODO(architektur-generator §4.16 Hochhaus/Sicherheitstreppenraum):
 * read the kind from the baustein once safety stairwells are modelled.
 */
export function isSafetyStairwell(core: CoreLayout): boolean {
  return /sicherheit|safety/i.test(core.placement.baustein.kind);
}

/** Length and dead-end length (mm) of a linear circulation space measured to the nearest attached core. */
export function attachedCores(space: CirculationSpace, cores: CoreLayout[]): CoreLayout[] {
  const attached = cores.filter((c) => rectGap(c.placement.rect, space.rect) <= 400);
  return attached.length ? attached : cores.filter((c) => c.id === space.coreId);
}

export function linearDeadEnd(space: CirculationSpace, cores: CoreLayout[]): { length: number; deadEnd: number } {
  const r = space.rect;
  const horiz = r.x1 - r.x0 >= r.y1 - r.y0;
  const lo = horiz ? r.x0 : r.y0;
  const hi = horiz ? r.x1 : r.y1;
  const attached = attachedCores(space, cores);
  if (!attached.length) return { length: hi - lo, deadEnd: hi - lo };
  const iv = attached.map((c) => (horiz ? [c.placement.rect.x0, c.placement.rect.x1] : [c.placement.rect.y0, c.placement.rect.y1]) as [number, number]);
  const minLo = Math.min(...iv.map((x) => x[0]));
  const maxHi = Math.max(...iv.map((x) => x[1]));
  return { length: hi - lo, deadEnd: Math.max(0, minLo - lo, hi - maxHi) };
}

/** Weg C: Längen der beiden Rauchabschnitte des Mittelgangs (mm), getrennt durch die Rauchschutztür; null ohne Treppenpaar */
export function smokeSections(ri: RuleInput): [number, number] | null {
  const sp = ri.floor.circulation.filter((x) => x.kind === 'CORRIDOR').sort((a, b) => (b.rect.x1 - b.rect.x0 + b.rect.y1 - b.rect.y0) - (a.rect.x1 - a.rect.x0 + a.rect.y1 - a.rect.y0))[0];
  if (!sp) return null;
  const door = smokeDoorAt(sp, ri.floor.cores);
  if (door === null) return null;
  const r = sp.rect;
  const horiz = r.x1 - r.x0 >= r.y1 - r.y0;
  const lo = horiz ? r.x0 : r.y0;
  const hi = horiz ? r.x1 : r.y1;
  return [door - lo, hi - door];
}

const notwFlur: CheckFn = (ri, P) => {
  const c = P.get('law.corridor');
  const corridors = ri.floor.circulation.filter((x) => x.kind === 'CORRIDOR').sort((a, b) => (a.id < b.id ? -1 : 1));
  if (!corridors.length) return [pass('Kein notwendiger Flur im Geschoss.')];
  const gk = gkOf(ri, P);
  if (c['requiredOnlyGK3to5Shared'] === true && gkNumber(gk) < 3) return [pass(`Notwendiger Flur in ${gk} nicht gefordert.`)];
  const ref = P.prov('law.corridor').ref;
  return corridors.map((sp) => {
    const { length, deadEnd } = linearDeadEnd(sp, stairCores(ri));
    const safety = attachedCores(sp, stairCores(ri)).some(isSafetyStairwell);
    const probs: string[] = [];
    // RP § 35 LBauO kennt keine 15-m-Grenze zum Sicherheitstreppenraum: null = keine Grenze
    const stichMax: number | null = typeof c.deadEndToSafetyStairMax === 'number' ? c.deadEndToSafetyStairMax : null;
    if (safety && stichMax !== null && deadEnd > mm(stichMax)) probs.push(`Stichflur zum Sicherheitstreppenraum ${fm(deadEnd / 1000)} > ${fm(c.deadEndToSafetyStairMax)}`);
    // Weg C: die Rauchschutztür zwischen den Treppenräumen teilt den Flur
    const door = smokeDoorAt(sp, ri.floor.cores);
    const r = sp.rect;
    const horiz = r.x1 - r.x0 >= r.y1 - r.y0;
    // ein Treppenkern am Flur: Rauchschutztüren beiderseits des Kerns, sobald der Flur länger als ein Rauchabschnitt ist
    const beside = door === null && length > mm(c.smokeCompartmentMax) ? smokeDoorsBesideCore(sp, ri.floor.cores) : [];
    const section = door === null ? (beside.length ? longestSection(sp, beside) : length) : Math.max(door - (horiz ? r.x0 : r.y0), (horiz ? r.x1 : r.y1) - door);
    if (section > mm(c.smokeCompartmentMax)) probs.push(`Rauchabschnitt ${fm(section / 1000)} > ${fm(c.smokeCompartmentMax)} (Rauchschutztür erforderlich)`);
    const stich = safety
      ? (stichMax === null ? `Stich zum Sicherheitstreppenraum ${fm(deadEnd / 1000)} – keine Stichlängengrenze (${ref})` : `Stich zum Sicherheitstreppenraum ${fm(deadEnd / 1000)} ≤ ${fm(stichMax)}`)
      : `Stich ${fm(deadEnd / 1000)} – die 15-m-Grenze gilt nur für Flure zu einem Sicherheitstreppenraum (${ref}), maßgebend ist die Rettungsweglänge`;
    return probs.length
      ? fail(`Flur ${sp.id}: ${probs.join('; ')}.`, { elementIds: [sp.id], measured: toMeter(safety ? deadEnd : length), required: safety ? c.deadEndToSafetyStairMax : c.smokeCompartmentMax, unit: 'm', idSuffix: sp.id })
      : pass(`Flur ${sp.id}: ${stich}; ${door === null ? (beside.length ? `Länge ${fm(length / 1000)}, Rauchschutztüren beiderseits des Treppenkerns, Rauchabschnitt höchstens` : 'Länge') : `Länge ${fm(length / 1000)}, Rauchschutztür zwischen den Treppenräumen, Rauchabschnitt höchstens`} ${fm(section / 1000)} ≤ ${fm(c.smokeCompartmentMax)}.`, { elementIds: [sp.id], measured: toMeter(deadEnd), unit: 'm', idSuffix: sp.id });
  });
};

const laubengangStich: CheckFn = (ri, P) => {
  const applies = P.get('law.openWalkwayDeadEnd15m');
  const c = P.get('law.corridor');
  const ref = P.prov('law.openWalkwayDeadEnd15m').ref;
  const galleries = ri.floor.circulation.filter((x) => x.kind === 'GALLERY').sort((a, b) => (a.id < b.id ? -1 : 1));
  if (!galleries.length) return [pass('Kein offener Gang im Geschoss.')];
  const max = c.deadEndToSafetyStairMax;
  return galleries.map((g) => {
    const { deadEnd } = linearDeadEnd(g, stairCores(ri));
    if (!attachedCores(g, stairCores(ri)).some(isSafetyStairwell)) {
      return pass(`Offener Gang ${g.id}: Stich ${fm(deadEnd / 1000)} zu einem notwendigen Treppenraum – die 15-m-Grenze gilt nur für Gänge zu einem Sicherheitstreppenraum (${P.prov('law.corridor').ref}); maßgebend ist die Rettungsweglänge.`, { elementIds: [g.id], measured: toMeter(deadEnd), unit: 'm', idSuffix: g.id });
    }
    if (!applies || typeof max !== 'number') {
      return pass(`Offener Gang ${g.id}: Stich ${fm(deadEnd / 1000)} – Stichlängenbegrenzung gilt hier nicht (${ref}).`, { elementIds: [g.id], measured: toMeter(deadEnd), unit: 'm', idSuffix: g.id });
    }
    const ok = deadEnd <= mm(max);
    return {
      status: ok ? 'pass' : 'fail',
      message_de: `Offener Gang ${g.id}: Stich bis zum Treppenraum ${fm(deadEnd / 1000)} ${ok ? '≤' : '>'} ${fm(max)} (${ref}).`,
      elementIds: [g.id], measured: toMeter(deadEnd), required: max, unit: 'm', idSuffix: g.id,
    } satisfies RuleOutcome;
  });
};

const laubengangBruestung: CheckFn = (ri, P) => {
  const lg = P.get('law.laubengang');
  const min = mm(lg.singleDirectionWindowSillMin);
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) for (const w of [...u.windows].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (!w.onGallery) continue;
    const ok = w.sill >= min;
    out.push({
      status: ok ? 'pass' : 'fail',
      message_de: `Fenster zum Laubengang: Brüstung ${fm(w.sill / 1000)} ${ok ? '≥' : '<'} ${fm(lg.singleDirectionWindowSillMin)}.`,
      elementIds: [w.roomId, w.id], measured: toMeter(w.sill), required: lg.singleDirectionWindowSillMin, unit: 'm', idSuffix: w.id,
    });
  }
  if (!out.length) out.push(pass('Keine Fenster zu einem offenen Gang.'));
  return out;
};

// ---------------------------------------------------------------------------------------------------------------------
// building level
// ---------------------------------------------------------------------------------------------------------------------

const barrierefrei: CheckFn = (ri, P) => {
  const r = P.get('law.barrierFree');
  const ups = unitsPerStorey(ri);
  const lift = liftPresent(ri);
  const liftReq = liftRequired(ri, P);
  const n = barrierFreeUnitsRequired(P, ups, liftReq, gkOf(ri, P));
  const ref = P.prov('law.barrierFree').ref;
  const storeyMax = ups.length ? Math.max(...ups) : 0;
  const total = ups.reduce((a, b) => a + b, 0);
  const storeys = Math.max(1, ri.input.building.storeys);
  const bfHere = ri.floor.units.filter((u) => u.mode !== 'standard');
  const out: RuleOutcome[] = [];
  const rule = barrierFreeRuleText(r, ups, liftReq);
  if (n === 0) {
    out.push(pass(`Höchstens ${total} Wohnungen: keine barrierefreien Wohnungen gefordert (${ref}).`, { measured: bfHere.length, required: 0, unit: 'count', idSuffix: 'anzahl' }));
  } else {
    // provided by the generated storey: with a lift on every storey (the Regelgeschoss repeats), without a lift only
    // if this storey is the step-free one – counted as one storey
    const provided = bfHere.length * (lift ? storeys : 1);
    // capacity of the other storeys: with a lift every other storey can be planned barrier-free, without a lift only
    // the step-free EG (one storey)
    const otherCapacity = lift ? storeyMax * (storeys - 1) : (bfHere.length ? 0 : storeyMax);
    const missing = n - provided;
    if (provided >= n) {
      out.push(pass(`${n} barrierefreie Wohnungen erforderlich (${rule}, ${ref}); ${provided} im Modus ${ri.input.mode} geplant.`, { measured: provided, required: n, unit: 'count', idSuffix: 'anzahl' }));
    } else if (missing <= otherCapacity) {
      // only one storey is generated: the shortfall must be planned on other storeys – not provable here
      out.push({
        status: 'notCheckable',
        message_de: `${n} barrierefreie Wohnungen erforderlich (${rule}, ${ref}); im Regelgeschoss ${bfHere.length} geplant (${provided} gesamt) – es fehlen ${missing}, die in weiteren Geschossen (${lift ? 'am Aufzug' : 'stufenlos erreichbares EG'}) barrierefrei nachzuweisen sind.`,
        measured: provided, required: n, unit: 'count', idSuffix: 'anzahl',
      });
    } else {
      out.push(fail(`${n} barrierefreie Wohnungen erforderlich (${rule}, ${ref}); geplant ${provided}, auch mit ${lift ? 'allen weiteren Geschossen am Aufzug' : 'dem stufenlos erreichbaren EG'} höchstens ${provided + otherCapacity} – Modus „barrierefrei“ für das Regelgeschoss wählen${lift ? '' : ' oder einen Aufzug vorsehen'}.`, { measured: provided, required: n, unit: 'count', idSuffix: 'anzahl' }));
    }
  }
  // SL § 50 Abs. 1 S. 4 LBO: rollstuhlgerechte Wohnungen (Modus R)
  const nR = wheelchairCount(r, total, liftReq);
  if (nR > 0) {
    const rHere = ri.floor.units.filter((u) => u.mode === 'R').length * (lift ? storeys : 1);
    out.push(rHere >= nR
      ? pass(`${nR} rollstuhlgerechte Wohnung(en) erforderlich (${ref}); ${rHere} im Modus R geplant.`, { measured: rHere, required: nR, unit: 'count', idSuffix: 'rollstuhl' })
      : { status: 'notCheckable', message_de: `${nR} rollstuhlgerechte Wohnung(en) erforderlich (${ref}); im Regelgeschoss ${rHere} im Modus R – in weiteren Geschossen nachzuweisen, oder Option „Rollstuhlgerechte Wohnungen mitplanen“ wählen.`, measured: rHere, required: nR, unit: 'count', idSuffix: 'rollstuhl' });
  }
  if (r.washingMachineSpace && n > 0) {
    if (!bfHere.length) {
      out.push(pass('In barrierefreien Wohnungen ist ein Raum mit Waschmaschinenanschluss nachzuweisen (im Regelgeschoss keine BF-Wohnung).', { idSuffix: 'waschmaschine' }));
    } else {
      for (const u of [...bfHere].sort((a, b) => (a.id < b.id ? -1 : 1))) {
        const probe = u.probes.find((p) => p.kind === 'washingMachine');
        const ok = probe ? probe.pass : false;
        out.push({
          status: ok ? 'pass' : 'fail',
          message_de: ok ? 'Waschmaschinenplatz in der barrierefreien Wohnung vorhanden.' : 'Barrierefreie Wohnung ohne nachgewiesenen Waschmaschinenplatz.',
          elementIds: probe ? [u.id, probe.roomId] : [u.id], idSuffix: `waschmaschine:${u.id}`,
        });
      }
    }
  }
  return out;
};

const hochhaus: CheckFn = (ri, P) => {
  const lim = P.get('law.hochhausAbove');
  const h = topFFL(ri);
  const ok = h <= mm(lim);
  const near = ok && h > mm(lim - 1);
  // Dok. 78 G1: in der Hochhaus-Vorschau prüfen die Regeln HH-* – die Grenze selbst ist dann kein Verstoß des Grundrisses
  if (!ok && ri.precheck.hochhaus?.built) {
    return [pass(`FFB oberstes Geschoss ${fm(h / 1000)} > ${fm(lim)}: Hochhaus, geplant nach der Hochhausrichtlinie (siehe Regeln HH-*).`, { measured: toMeter(h), required: lim, unit: 'm' })];
  }
  if (!ok && ri.precheck.hochhaus?.preview) {
    return [{
      status: 'notCheckable',
      message_de: `FFB oberstes Geschoss ${fm(h / 1000)} > ${fm(lim)}: Hochhaus – Vorschau mit dem Kern eines Gebäudes unter der Grenze (siehe Regeln HH-*).`,
      measured: toMeter(h), required: lim, unit: 'm',
    }];
  }
  return [{
    status: ok ? 'pass' : 'fail',
    message_de: ok
      ? `FFB oberstes Geschoss ${fm(h / 1000)} ≤ ${fm(lim)}: kein Hochhaus${near ? ' (Warnband – siehe LBO-HOCHHAUS-RESERVE)' : ''}.`
      : `FFB oberstes Geschoss ${fm(h / 1000)} > ${fm(lim)}: Hochhaus – außerhalb des Generatorumfangs.`,
    measured: toMeter(h), required: lim, unit: 'm',
  }];
};

const gebaeudeklasseCheck: CheckFn = (ri, P) => {
  const gk = gkOf(ri, P);
  const pre = ri.precheck.gk;
  const ok = gk === pre;
  return [{
    status: ok ? 'pass' : 'fail',
    message_de: ok
      ? `Gebäudeklasse ${gk.replace('GK', '')} (FFB oberstes Geschoss ${fm(topFFL(ri) / 1000)}).`
      : `Gebäudeklasse nachgerechnet ${gk}, Vorprüfung ${pre} – bitte prüfen.`,
    measured: gk, required: pre,
  }];
};

const trennwand: CheckFn = (ri, P) => {
  const t = P.get('law.trennwaende');
  const gk = gkOf(ri, P);
  const normal = (t['normalStorey'] ?? {}) as Record<string, string>;
  const cls = normal[gk];
  const party = ri.floor.walls.filter((w) => w.kind === 'party').map((w) => w.id).sort();
  if (!cls) return [pass(`Für ${gk} keine Feuerwiderstandsanforderung an Wohnungstrennwände im Profil.`, { elementIds: party })];
  return [pass(`Wohnungstrennwände ${gk}: ${cls} (Hinweis für die Ausführungsplanung).`, { elementIds: party, required: cls })];
};

const rauchmelder: CheckFn = (ri, P) => {
  const sd = P.get('law.smokeDetectors');
  const corrToHabitable = typeof sd['corridors'] === 'string' && /Aufenthalts/i.test(sd['corridors']);
  return sortedUnits(ri).map((u) => {
    const acc = unitAccess(ri, u);
    let sleeping = u.rooms.filter((r) => roomHasType(u, r, SLEEPING)).map((r) => r.id);
    if (!sleeping.length) {
      // 1-Zimmer-Wohnung: people sleep in the main living room (§ 47 Abs. 4 SächsBO / Art. 46 Abs. 4 BayBO)
      const main = u.rooms.filter((r) => roomTypes(u, r).has('WOHNEN') || roomTypes(u, r).has('WOHNKUECHE'))
        .sort((a, b) => b.areaNet - a.areaNet || (a.id < b.id ? -1 : 1))[0];
      if (main) sleeping = [main.id];
    }
    const target = new Set(corrToHabitable ? u.rooms.filter((r) => isHabitable(u, r)).map((r) => r.id) : sleeping);
    const corr = u.rooms.filter((r) => roomHasType(u, r, CIRCULATION) && !roomTypes(u, r).has('WOHNEN') && (acc.adj.get(r.id) ?? []).some((nb) => target.has(nb))).map((r) => r.id);
    const ids = [...sleeping, ...corr].sort();
    return pass(`${ids.length} Rauchwarnmelder: ${sleeping.length} Schlafräume, ${corr.length} Flure/Dielen.`, { elementIds: ids, measured: ids.length, unit: 'count', idSuffix: u.id });
  });
};

/**
 * RFC 018 §1 – § 30 Abs. 2 Nr. 2, Abs. 6 SächsBO / Art. 28 Abs. 2, 6 BayBO / § 30 MBO: ein Winkelbau (L, eine Innenecke)
 * mit mehr als `innerFirewallMaxSpacing` (40 m) Achslänge braucht eine innere Brandwand. Gesucht wird eine Wand quer zu
 * einem Arm, die das Geschoss vollständig teilt: keine Wohnung, kein Kern, kein Gang darüber, keine Tür darin, auf jeder
 * Seite ein Treppenhaus, beide Abschnitte ≤ 40 m. Sie liegt ≥ `innerCornerMinDistance` (5 m) von der Innenecke entfernt,
 * oder eine der beiden Eckwände ist auf 5 m ab der Ecke fensterlos (dann öffnungslos und feuerbeständig auszuführen).
 * Achslänge = Summe der Armlängen + Gelenkbreite [ANNAHME BKG-H]. T/U-Formen und schiefe Winkel: nicht geprüft (Hinweis).
 */
const brandwandEcke: CheckFn = (ri, P) => {
  const bw = P.get('law.brandwand');
  const ref = P.prov('law.brandwand').ref;
  const plate = ri.plate;
  if (!plate.joints.length) return [pass('Kein Gebäudewinkel – Brandwand an der Innenecke nicht einschlägig.')];
  const total = plateAxisLength(plate);
  const maxSpacing = mm(bw.innerFirewallMaxSpacing);
  if (total <= maxSpacing) return [pass(`Achslänge ≈ ${fm(total / 1000)} ≤ ${fm(bw.innerFirewallMaxSpacing)} – keine innere Brandwand nötig (${ref}).`, { measured: toMeter(total), required: bw.innerFirewallMaxSpacing, unit: 'm' })];
  if (!lArms(plate)) {
    return [pass(`Achslänge ≈ ${fm(total / 1000)} > ${fm(bw.innerFirewallMaxSpacing)}: Brandwandlage bei T-/U-Formen oder schiefen Winkeln nicht automatisch geprüft (${ref}) – bitte von Hand prüfen.`, { measured: toMeter(total), unit: 'm' })];
  }
  const minDist = mm(bw.innerCornerMinDistance);
  const units = sortedUnits(ri);
  const cuts = fireWallCuts(
    plate,
    units.map((u) => u.rooms.flatMap((rm) => rm.axisRects)),
    ri.floor.cores.map((c) => [c.stairRect, c.landing, ...(c.liftRect ? [c.liftRect] : [])]),
    ri.floor.circulation.map((sp) => sp.rect),
    units.flatMap((u) => u.doors.map((d) => d.center)),
    maxSpacing,
  );
  const best = cuts[0];
  if (best && best.d >= minDist - 50) {
    return [pass(`Brandwand in ${best.armId} bei ${best.axis} = ${fm(best.pos / 1000)} möglich: ${fm(best.d / 1000)} ≥ ${fm(bw.innerCornerMinDistance)} von der Innenecke, Abschnitte ≤ ${fm(bw.innerFirewallMaxSpacing)} (${ref}).`, { measured: toMeter(best.d), required: bw.innerCornerMinDistance, unit: 'm' })];
  }
  const windows = [...units.flatMap((u) => u.windows.map((w) => w.center)), ...ri.floor.cores.flatMap((c) => (c.window ? [c.window.center] : []))];
  const blind = blindCornerWalls(plate, windows, minDist);
  if (best && blind.length) {
    return [pass(`Brandwand in ${best.armId} nur ${fm(best.d / 1000)} von der Innenecke; die Außenwand des ${blind[0] === 'x' ? 'waagrechten' : 'senkrechten'} Arms ist auf ${fm(bw.innerCornerMinDistance)} ab der Ecke fensterlos – öffnungslos und feuerbeständig auszuführen (${ref}).`, { measured: toMeter(best.d), required: bw.innerCornerMinDistance, unit: 'm' })];
  }
  return [fail(best
    ? `Brandwand an der Innenecke: mögliche Lage nur ${fm(best.d / 1000)} < ${fm(bw.innerCornerMinDistance)} von der Ecke, und beide Eckwände haben Fenster auf den ersten ${fm(bw.innerCornerMinDistance)} (${ref}).`
    : `Achslänge ≈ ${fm(total / 1000)} > ${fm(bw.innerFirewallMaxSpacing)}: keine durchgehende Trennwand ohne Wohnung, Kern oder Tür, die das Geschoss in Abschnitte ≤ ${fm(bw.innerFirewallMaxSpacing)} mit je einem Treppenhaus teilt (${ref}).`,
  { measured: toMeter(best?.d ?? 0), required: bw.innerCornerMinDistance, unit: 'm' })];
};

export const LAW_CHECKS: Readonly<Record<string, CheckFn>> = {
  'LBO-FENSTER': fenster,
  'LBO-AUFENTHALT-FASSADE': aufenthaltFassade,
  'LBO-KUECHE': kueche,
  'LBO-BAD-WC': badWc,
  'LBO-FENSTERLOSE-KUECHE': fensterloseKueche,
  'LBO-ABSTELL': abstell,
  'LBO-LICHTE-HOEHE': lichteHoehe,
  'LBO-LICHTE-HOEHE-KOMFORT': lichteHoeheKomfort,
  'LBO-BRANDWAND-ECKE': brandwandEcke,
  'LBO-RETTUNGSWEG-35': rettungsweg35,
  'LBO-2RW': zweiterRettungsweg,
  'LBO-ANLEITERN': anleitern,
  'LBO-TREPPE-LAUF': treppeLauf,
  'LBO-TREPPE-STEIGUNG': treppeSteigung,
  'LBO-TREPPENRAUM-LICHT': treppenraumLicht,
  'LBO-TREPPENRAUM-INNEN': treppenraumInnen,
  'LBO-PODEST-VOR-TUER': podestVorTuer,
  'LBO-AUFZUG': aufzug,
  'LBO-WOHNUNGSTUER': wohnungstuer,
  'LBO-NOTW-FLUR': notwFlur,
  'LBO-LAUBENGANG-STICH': laubengangStich,
  'LBO-LAUBENGANG-BRUESTUNG': laubengangBruestung,
  'LBO-BARRIEREFREI': barrierefrei,
  'LBO-HOCHHAUS': hochhaus,
  'LBO-HOCHHAUS-RESERVE': hochhausReserve,
  'LBO-GK': gebaeudeklasseCheck,
  'LBO-TRENNWAND': trennwand,
  'LBO-RAUCHMELDER': rauchmelder,
};
