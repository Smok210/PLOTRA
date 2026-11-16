/**
 * Regelwerk Umweltfaktoren, Lärm aus Lärmkarten (rules/environment.noise.ts, Dok. 49 U1): Prüfungen im Regelbericht.
 * Alle Prüfungen werten nur Wohnungen/Räume mit Werten der Lärmkarte (FacadeEdge.noiseNightDbA / noiseDenDbA; L10 zusätzlich
 * noiseDbA = La); ohne sie gibt es keine Einträge – Eingaben nur mit Tags, Stufen oder einer von Hand gesetzten La bleiben wie vor
 * U1. Die Werte sind orientierend und ersetzen kein Schallgutachten.
 */
import type { FacadeEdge, Room, RuleInput } from '@/model';
import { L10_QUIET_LA_DB, L10_TRIGGER_LA_DB, L11_FREISITZ_LDEN_DB, L9_VENT_LNIGHT_DB } from '../environment.noise';
import { lpbOfDbA } from '../environment';
import { freisitzFacade } from './environment';
import type { CheckFn, RuleOutcome } from './types';
import { SLEEPING, isHabitable, sortedRooms, sortedUnits } from './util';

const ORIENT = ' (orientierend, ersetzt kein Schallgutachten)';

function facadeMap(ri: RuleInput): Map<string, FacadeEdge> {
  return new Map(ri.plate.facades.map((f) => [f.id, f]));
}

/** Fassaden eines Raums mit Fenstern (ohne Brandwand und Galerie) */
function windowFacades(r: Room, byId: ReadonlyMap<string, FacadeEdge>): FacadeEdge[] {
  const out: FacadeEdge[] = [];
  for (const id of r.facadeIds) {
    const f = byId.get(id);
    if (f && !f.tags.includes('noWindows') && !f.tags.includes('gallery')) out.push(f);
  }
  return out;
}

const db = (v: number) => `${Math.round(v)} dB(A)`;

/**
 * UMW-L9: Schlafraum, dessen leiseste Fenster-Fassade nachts über 45 dB(A) liegt – schallgedämmte Lüftung (VDI 2719).
 * Ein Eintrag je Schlafraum mit Nachtwert.
 */
export const umwL9: CheckFn = (ri) => {
  const byId = facadeMap(ri);
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) {
    for (const r of sortedRooms(u)) {
      if (!SLEEPING.has(r.type)) continue;
      const ns = windowFacades(r, byId).map((f) => f.noiseNightDbA).filter((v): v is number => typeof v === 'number');
      if (!ns.length) continue;
      const min = Math.min(...ns);
      out.push(min > L9_VENT_LNIGHT_DB
        ? { status: 'fail', message_de: `${r.label_de}: Lnight ${db(min)} > ${L9_VENT_LNIGHT_DB} dB(A) auch am leisesten Fenster – schallgedämmte Lüftungseinrichtung vorsehen${ORIENT}.`, elementIds: [r.id], measured: Math.round(min), required: L9_VENT_LNIGHT_DB, idSuffix: r.id }
        : { status: 'pass', message_de: `${r.label_de}: Lnight ${db(min)} ≤ ${L9_VENT_LNIGHT_DB} dB(A)${ORIENT}.`, elementIds: [r.id], measured: Math.round(min), idSuffix: r.id });
    }
  }
  return out;
};

/**
 * UMW-L10: Wohnung an einer Fassade mit La > 65 dB (LPB ≥ IV) braucht einen Schlafraum an einer Fassade mit La ≤ 60 dB. Ohne
 * Schlafraum (1-Zimmer-Wohnung) zählt der Wohn-/Schlafraum. Nur Wohnungen mit Pegelangabe an einer ihrer Fassaden.
 */
export const umwL10: CheckFn = (ri) => {
  const byId = facadeMap(ri);
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) {
    const rooms = sortedRooms(u);
    const all = new Map<string, FacadeEdge>();
    for (const r of rooms) for (const f of windowFacades(r, byId)) all.set(f.id, f);
    // nur mit Werten der Lärmkarte (Lnight/Lden an einer Fassade der Wohnung): eine von Hand gesetzte La (sideNoise ohne Lärmkarte,
    // wie vor U1) gibt keinen neuen Befund
    if (![...all.values()].some((f) => typeof f.noiseNightDbA === 'number' || typeof f.noiseDenDbA === 'number')) continue;
    const las = [...all.values()].map((f) => f.noiseDbA).filter((v): v is number => typeof v === 'number');
    if (!las.length) continue;
    const max = Math.max(...las);
    if (max <= L10_TRIGGER_LA_DB) continue;
    const sleep = rooms.filter((r) => SLEEPING.has(r.type));
    const cand = sleep.length ? sleep : rooms.filter((r) => isHabitable(u, r));
    const quietRoom = cand.find((r) => windowFacades(r, byId).some((f) => (typeof f.noiseDbA === 'number' ? f.noiseDbA <= L10_QUIET_LA_DB : f.noise === 'quiet')));
    const lvl = `La ${db(max)} (Lärmpegelbereich ${lpbOfDbA(max)})`;
    if (quietRoom) {
      out.push({ status: 'pass', message_de: `${u.unitType.replace('Zi', ' Zi')}: Fassade mit ${lvl}; ${quietRoom.label_de} an der ruhigen Seite (La ≤ ${L10_QUIET_LA_DB} dB)${ORIENT}.`, elementIds: [u.id, quietRoom.id], measured: Math.round(max), idSuffix: u.id });
    } else {
      out.push({
        status: 'fail',
        message_de: `${u.unitType.replace('Zi', ' Zi')}: Fassade mit ${lvl}, kein ${sleep.length ? 'Schlafraum' : 'Aufenthaltsraum'} an einer Fassade mit La ≤ ${L10_QUIET_LA_DB} dB – fensterunabhängige Lüftung und Schallschutzfenster nötig; durchgesteckte Wohnung bevorzugen${ORIENT}.`,
        elementIds: [u.id, ...cand.map((r) => r.id)], measured: Math.round(max), required: `Schlafraum an La ≤ ${L10_QUIET_LA_DB} dB`, idSuffix: u.id,
      });
    }
  }
  return out;
};

/** UMW-L11: Freisitz an einer Fassade mit Lden > 65 dB(A): Balkon nur verglast, sonst Loggia (Hinweis). */
export const umwL11: CheckFn = (ri) => {
  const out: RuleOutcome[] = [];
  for (const u of sortedUnits(ri)) {
    const fs = u.freisitz[0];
    if (!fs) continue;
    const f = freisitzFacade(fs.axisRect ?? fs.rect, ri.plate.facades);
    if (!f || typeof f.noiseDenDbA !== 'number') continue;
    const name = fs.kind === 'balcony' ? 'Balkon' : 'Loggia';
    if (f.noiseDenDbA <= L11_FREISITZ_LDEN_DB) {
      out.push({ status: 'pass', message_de: `${name} an Fassade mit Lden ${db(f.noiseDenDbA)} ≤ ${L11_FREISITZ_LDEN_DB} dB(A)${ORIENT}.`, elementIds: [fs.id], measured: Math.round(f.noiseDenDbA), idSuffix: u.id });
    } else if (fs.kind === 'balcony') {
      out.push({ status: 'fail', message_de: `Balkon an Fassade mit Lden ${db(f.noiseDenDbA)} > ${L11_FREISITZ_LDEN_DB} dB(A) – nur verglast (Wintergarten) oder als Loggia ausführen${ORIENT}.`, elementIds: [fs.id], measured: Math.round(f.noiseDenDbA), required: L11_FREISITZ_LDEN_DB, idSuffix: u.id });
    } else {
      out.push({ status: 'fail', message_de: `Loggia an Fassade mit Lden ${db(f.noiseDenDbA)} > ${L11_FREISITZ_LDEN_DB} dB(A) – verglasbar ausführen${ORIENT}.`, elementIds: [fs.id], measured: Math.round(f.noiseDenDbA), required: L11_FREISITZ_LDEN_DB, idSuffix: u.id, severityCap: 'info' });
    }
  }
  return out;
};

const documented: CheckFn = () => [];

export const NOISE_MAP_CHECKS: Readonly<Record<string, CheckFn>> = {
  'UMW-L6': documented,
  'UMW-L7': documented,
  'UMW-L8': documented,
  'UMW-L9': umwL9,
  'UMW-L10': umwL10,
  'UMW-L11': umwL11,
};
