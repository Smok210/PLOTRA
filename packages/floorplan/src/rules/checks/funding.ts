/**
 * Förderung checks (category funding) – SN FRL gMW / BY WFB 2023 / rules.json caps (module-contracts §5/§6).
 */
import type { FundingCapsExt } from '@/core';
import type { ProfileView } from '@/model';
import type { CheckFn, RuleOutcome } from './types';
import { fm2, fundingCapFor, r4, roomCount, roomHasType, sortedRooms, sortedUnits, unitHasType, unitWoflv } from './util';

/** Municipality outside the Gebietskulisse of the funding programme (SN FRL gMW) ⇒ the caps are not binding. */
export function outsideFundingArea(P: ProfileView): { outside: boolean; list: string[] | null; municipality: string | null } {
  const caps = P.tryGet('funding.caps') as FundingCapsExt | null | undefined;
  const list = caps?.eligibleMunicipalities ?? null;
  const municipality = P.data.municipality?.trim() || null;
  const norm = (x: string) => x.trim().toLocaleLowerCase('de-DE');
  const outside = list !== null && municipality !== null && !list.some((m) => norm(m) === norm(municipality));
  return { outside, list, municipality };
}

const foeFlaeche: CheckFn = (ri, P) => {
  const caps = P.get('funding.caps') as FundingCapsExt | null;
  const tol = P.get('funding.bandTolerance');
  if (!caps) return [{ status: 'pass', message_de: 'Freie Finanzierung: kein Förderdeckel.' }];
  const ref = P.prov('funding.caps').ref;
  const area = outsideFundingArea(P);
  const bonus = caps.wheelchairBonus
    ? caps.wheelchairBonusAssumed
      ? ` inkl. +${fm2(caps.wheelchairBonus)} Rollstuhl-Mehrfläche (ANNAHME BKG-H: „im erforderlichen Umfang“)`
      : ` inkl. +${fm2(caps.wheelchairBonus)} für R-Wohnungen`
    : '';
  return sortedUnits(ri).map((u): RuleOutcome => {
    const rooms = roomCount(u.unitType);
    const cap = fundingCapFor(caps, rooms, u.persons);
    const woflv = r4(unitWoflv(u, !caps.freisitzOnTopOfCap));
    const base = { elementIds: [u.id], measured: woflv, unit: 'm2' as const, idSuffix: u.id };
    if (caps.minArea !== undefined && woflv < caps.minArea) {
      return { status: 'fail', message_de: `Wohnfläche ${fm2(woflv)} unter der Mindestfläche ${fm2(caps.minArea)} (${ref}).`, ...base, required: caps.minArea };
    }
    if (cap === null) {
      return { status: 'pass', message_de: `Für ${rooms} Zimmer / ${u.persons} Personen ist kein Förderdeckel festgelegt (${ref}).`, ...base };
    }
    const fs = caps.freisitzOnTopOfCap ? ' (Freisitz außerhalb des Deckels)' : '';
    if (area.outside) {
      // FRL gMW only in its Gebietskulisse (FOE-GEBIET warns): the cap is a guide value, not binding
      return { status: 'pass', message_de: `Förderdeckel nicht bindend – ${area.municipality} liegt nicht in der Gebietskulisse; Richtwert ${fm2(cap)}${bonus}, geplant ${fm2(woflv)}${fs}.`, ...base, required: cap };
    }
    if (woflv <= cap) {
      return { status: 'pass', message_de: `Wohnfläche ${fm2(woflv)} ≤ Förderdeckel ${fm2(cap)}${bonus} für ${u.persons} Personen${fs}.`, ...base, required: cap };
    }
    // the Höchstfläche is a cap without tolerance (SN FRL gMW Ziff. IV Nr. 1; BY WFB 2023 Nr. 12, exceptions only
    // via Nr. 64): every excess fails. funding.bandTolerance is only the generator's design band, never a pass.
    const over = woflv - cap;
    const inBand = woflv <= cap * (1 + tol);
    return {
      status: 'fail',
      message_de: `Wohnfläche ${fm2(woflv)} über dem Förderdeckel ${fm2(cap)}${bonus} für ${u.persons} Personen (+${fm2(over)})${fs}${inBand ? ` – innerhalb des Entwurfsbands (${Math.round(tol * 100)} %), Abweichung nur mit Zustimmung der Förderstelle` : ''} (${ref}).`,
      ...base, required: cap,
    };
  });
};

const foeRaumMin: CheckFn = (ri, P) => {
  const rm = P.get('funding.roomMin');
  if (!rm) return [{ status: 'pass', message_de: 'Förderprofil ohne Raummindestgrößen.' }];
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) for (const room of sortedRooms(u)) {
    let min: number | null = null;
    let label = '';
    if (roomHasType(u, room, new Set(['SCHLAFEN']))) {
      min = rm.twoPersons;
      label = '2-Personen-Raum';
    } else if (roomHasType(u, room, new Set(['ZIMMER', 'SCHALTZIMMER']))) {
      min = rm.onePerson;
      label = '1-Personen-Raum';
    }
    if (min === null) continue;
    const lim = min * (1 - rm.tolerance);
    const ok = room.areaNet + 1e-9 >= lim;
    out.push({
      status: ok ? 'pass' : 'fail',
      message_de: `${room.label_de} (${label}): ${fm2(room.areaNet)} ${ok ? '≥' : '<'} ${fm2(min)}${rm.tolerance ? ` − ${Math.round(rm.tolerance * 100)} % Toleranz` : ''}.`,
      elementIds: [room.id], measured: r4(room.areaNet), required: min, unit: 'm2', idSuffix: room.id,
    });
  }
  if (!out.length) out.push({ status: 'pass', message_de: 'Keine Individualräume im Geschoss.' });
  return out;
};

const foe2Wc: CheckFn = (ri, P) => {
  const from = P.get('funding.secondWcFromRooms');
  if (from === null) return [{ status: 'pass', message_de: 'Förderprofil ohne Vorgabe zum separaten WC.' }];
  return sortedUnits(ri).map((u): RuleOutcome => {
    const rooms = roomCount(u.unitType);
    if (rooms < from) return { status: 'pass', message_de: `${rooms} Zimmer: separates WC erst ab ${from} Zimmern gefordert.`, elementIds: [u.id], idSuffix: u.id };
    const ok = unitHasType(u, new Set(['WC']));
    return {
      status: ok ? 'pass' : 'fail',
      message_de: ok ? `Separates WC vorhanden (ab ${from} Zimmern gefordert).` : `${rooms} Zimmer ohne separates WC (Förderung: ab ${from} Zimmern).`,
      elementIds: [u.id], measured: rooms, required: from, unit: 'count', idSuffix: u.id,
    };
  });
};

/** FOE-GEBIET: SN FRL gMW only in the Gebietskulisse (state-profiles eligibleMunicipalities, research §28). */
const foeGebiet: CheckFn = (_ri, P) => {
  const caps = P.get('funding.caps') as FundingCapsExt | null;
  if (!caps) return [{ status: 'pass', message_de: 'Freie Finanzierung: keine Gebietskulisse.' }];
  const { outside, list, municipality } = outsideFundingArea(P);
  if (list === null) return [{ status: 'pass', message_de: 'Förderprogramm ohne Gebietskulisse (landesweit).' }];
  const names = list.join(', ');
  if (municipality === null) {
    return [{ status: 'notCheckable', message_de: `Gemeinde nicht angegeben – Gebietskulisse der Förderung (${names}) nicht prüfbar.`, required: names }];
  }
  return [outside
    ? { status: 'fail', message_de: `Gemeinde ${municipality} nicht in der Gebietskulisse der Förderung (${names}): Förderdeckel nicht bindend, Förderfähigkeit klären.`, measured: municipality, required: names }
    : { status: 'pass', message_de: `Gemeinde ${municipality} liegt in der Gebietskulisse der Förderung.`, measured: municipality, required: names }];
};

/** FOE-BF-ALLE: BY WFB 2023 – every new unit barrier-free (DIN 18040-2), i.e. no unit planned in mode 'standard'. */
const foeBfAlle: CheckFn = (ri, P) => {
  const caps = P.get('funding.caps') as FundingCapsExt | null;
  if (!caps?.barrierFreeAllUnitsNewBuild) return [{ status: 'pass', message_de: 'Förderprofil ohne Pflicht zur Barrierefreiheit aller Wohnungen.' }];
  const std = sortedUnits(ri).filter((u) => u.mode === 'standard');
  const n = ri.floor.units.length;
  return [std.length
    ? { status: 'fail', message_de: `Förderung: alle Neubauwohnungen barrierefrei nach DIN 18040-2 (${P.prov('funding.caps').ref}); ${std.length} von ${n} Wohnungen im Modus „Standard“ – Modus „barrierefrei“ wählen.`, elementIds: std.map((u) => u.id), measured: n - std.length, required: n, unit: 'count' }
    : { status: 'pass', message_de: `Alle ${n} Wohnungen barrierefrei geplant (Förderung: DIN 18040-2 für alle Neubauwohnungen).`, measured: n, required: n, unit: 'count' }];
};

export const FUNDING_CHECKS: Readonly<Record<string, CheckFn>> = {
  'FOE-FLAECHE': foeFlaeche,
  'FOE-RAUM-MIN': foeRaumMin,
  'FOE-2WC': foe2Wc,
  'FOE-GEBIET': foeGebiet,
  'FOE-BF-ALLE': foeBfAlle,
};
