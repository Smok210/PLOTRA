/**
 * Dok. 78 G1 – Prüfungen der Hochhausregeln. Ohne Hochhaus (precheck.hochhaus fehlt) liefern alle Regeln nichts.
 * Prüfbar sind in G1 nur Einstufung, Weg, Wohnungsgröße und die Warnungen aus Geschosszahl und Land; alles, was einen
 * Hochhauskern voraussetzt, meldet „nicht prüfbar“ mit dem Paket, ab dem es geprüft wird.
 */
import { FALLBACK_STATE, type RuleInput } from '@/model';
import { profileIdFor } from '@/core';
import { HOCHHAUS_RULES, type HochhausRuleDef } from '../catalog';
import { checkHochhausCore } from '@/gen/floor/hochhausCore';
import type { CheckFn, RuleOutcome } from './types';
import { fm, sortedUnits, topFFL, unitWoflv } from './util';

const ROUTE_DE: Record<string, string> = { A: 'baulich, ohne Sprinkler', B: 'mit Sprinkler', C: 'zwei Treppenräume', D: 'über 60 m' };
const TIER_DE: Record<string, string> = { bis30: 'über 22 bis 30 m', bis60: 'über 30 bis 60 m', ueber60: 'über 60 m' };
/** Verhältnis Wohnfläche zu Brutto-Grundfläche einer Wohnung für HH-ZELLE-NE [ANNAHME BKG-H] */
export const WOFLV_PER_BGF = 0.8;

const pass = (message_de: string, o: Partial<RuleOutcome> = {}): RuleOutcome => ({ status: 'pass', message_de, ...o });
const fail = (message_de: string, o: Partial<RuleOutcome> = {}): RuleOutcome => ({ status: 'fail', message_de, ...o });

const SPECIFIC: Record<string, CheckFn> = {
  'HH-STUFE': (ri) => {
    const h = ri.precheck.hochhaus!;
    return [pass(`Hochhaus, Stufe ${TIER_DE[h.tier]} (oberster Fußboden ${fm(h.topFFL / 1000)}).`, { measured: h.topFFL / 1000, unit: 'm' })];
  },
  'HH-WEG-ZULAESSIG': (ri) => {
    const h = ri.precheck.hochhaus!;
    if (!h.route) return [fail('Kein zulässiger Brandschutzweg in dieser Stufe.')];
    if (h.requested !== 'auto' && h.requested !== h.route) {
      return [pass(`Gewünschter Weg „${ROUTE_DE[h.requested]}“ ist hier nicht zulässig; geplant wird „${ROUTE_DE[h.route]}“.`)];
    }
    return [pass(`Brandschutzweg „${ROUTE_DE[h.route]}“ ist in dieser Stufe zulässig.`)];
  },
  'HH-TR-30': (ri) => {
    const h = ri.precheck.hochhaus!;
    return h.tier === 'bis30' ? [pass('Zwei Treppenräume: oberster Fußboden bis 30 m.')] : [fail('Zwei gewöhnliche Treppenräume sind nur bis 30 m zulässig.')];
  },
  'HH-ZELLE-NE': (ri, P) => {
    const max = P.get('law.hochhaus').cellMaxUnitArea;
    return sortedUnits(ri).map((u) => {
      const bgf = unitWoflv(u) / WOFLV_PER_BGF;
      const ok = bgf <= max;
      return (ok ? pass : fail)(
        `Wohnung ${u.id}: rund ${Math.round(bgf)} m² Brutto-Grundfläche (geschätzt aus der Wohnfläche) ${ok ? '≤' : '>'} ${max} m².`,
        { elementIds: [u.id], measured: Math.round(bgf), required: max, unit: 'm2', idSuffix: u.id },
      );
    });
  },
  'HH-W-RESERVE': () => [], // in der Vorprüfung gemeldet (precheck.ts)
  'HH-W-GESTAFFELT': () => [], // je Gebäude, meldet der Server
  'HH-W-AUFZUG-ZAHL': (ri) => {
    const n = ri.input.building.storeys;
    return n > 15
      ? [fail(`${n} Geschosse: zwei Aufzüge können knapp sein (eigene Annahme ab 15 Geschossen; Verkehrsberechnung offen).`, { measured: n, required: 15 })]
      : [pass(`${n} Geschosse: zwei Aufzüge genügen voraussichtlich.`, { measured: n, required: 15 })];
  },
  'HH-W-GANG-WIND': (ri) => {
    const h = topFFL(ri);
    return h > 30_000
      ? [fail(`Offener Gang bis ${fm(h / 1000)} Höhe: Wind und Regen am Zugang zur Treppe beachten.`)]
      : [pass('Offener Gang unter 30 m.')];
  },
  'HH-W-BRANDSCHUTZBEAUFTRAGTER': (ri) => {
    const h = ri.precheck.hochhaus!;
    const frei = h.tier === 'bis30' && h.route !== 'B';
    return [frei
      ? pass('Bis 30 m ohne Druckbelüftung: kein Brandschutzbeauftragter nötig (Nr. 9.3.2).')
      : fail('Betreiber muss einen Brandschutzbeauftragten bestellen (Nr. 9.3.2).')];
  },
  'HH-W-ABWEICHUNG-LAND': (ri) => {
    const st = ri.input.state;
    return profileIdFor(st) !== FALLBACK_STATE
      ? [pass(`Hochhausrichtlinie des Landes ${st} ausgewertet.`)]
      : [fail(`Für ${st} ist keine eigene Hochhausrichtlinie ausgewertet; gerechnet wird mit der Muster-Richtlinie.`)];
  },
};

function applies(def: HochhausRuleDef, ri: RuleInput): boolean {
  const h = ri.precheck.hochhaus;
  if (!h || !h.route) return false;
  return def.routes.includes(h.route);
}

/** Kernregeln der Stufe K, die checkHochhausCore prüft (Dok. 78 G2) */
const CORE_RULES = new Set(['HH-VORRAUM', 'HH-STR-OEFFNUNG', 'HH-TUERABSTAND', 'HH-VORRAUM-GEMEINSAM', 'HH-FWA', 'HH-FWA-KABINE', 'HH-FWA-VORRAUM', 'HH-AUFZUG-2', 'HH-AUFZUG-VORRAUM', 'HH-AUFZUG-TR']);

/** Ergebnis je Hochhauskern des Geschosses; null, wenn kein Kern Hochhausteile hat (Vorschau mit gewöhnlichen Kernen). */
function coreCheck(id: string, ri: RuleInput, P: Parameters<CheckFn>[1]): RuleOutcome[] | null {
  if (!CORE_RULES.has(id)) return null;
  const cores = [...ri.floor.cores].filter((c) => !!c.placement.baustein.hochhaus).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (!cores.length) return null;
  return cores.flatMap((c) => checkHochhausCore(c.placement.baustein, P)
    .filter((f) => f.rule === id)
    .map((f, i): RuleOutcome => ({ status: f.ok ? 'pass' : 'fail', message_de: `Kern ${c.id}: ${f.message_de}`, elementIds: [c.id], idSuffix: `${c.id}:${i}` })));
}

function makeCheck(def: HochhausRuleDef): CheckFn {
  const specific = SPECIFIC[def.id];
  return (ri, P) => {
    if (!applies(def, ri)) return [];
    if (specific) return specific(ri, P);
    const r = coreCheck(def.id, ri, P);
    if (r) return r;
    return [{
      status: 'notCheckable',
      message_de: `Vorschau ohne Hochhauskern: prüfbar ab Paket ${def.paket} (Dok. 78).`,
    }];
  };
}

export const HOCHHAUS_CHECKS: Readonly<Record<string, CheckFn>> = Object.freeze(
  Object.fromEntries(HOCHHAUS_RULES.map((d) => [d.id, makeCheck(d)])),
);
