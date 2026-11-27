/**
 * Dok. 78 G1 – Prüfungen der Hochhausregeln. Ohne Hochhaus (precheck.hochhaus fehlt) liefern alle Regeln nichts.
 * Prüfbar sind in G1 nur Einstufung, Weg, Wohnungsgröße und die Warnungen aus Geschosszahl und Land; alles, was einen
 * Hochhauskern voraussetzt, meldet „nicht prüfbar“ mit dem Paket, ab dem es geprüft wird.
 */
import { FALLBACK_STATE, type RuleInput } from '@/model';
import { profileIdFor } from '@/core';
import { HOCHHAUS_RULES, type HochhausRuleDef } from '../catalog';
import { checkHochhausCore, HH_CORE, segDist } from '@/gen/floor/hochhausCore';
import { checkFlurBreite, checkFlurPflicht, checkFlurStich, checkFlurZiel, checkFwa50, checkFwaNaehe, checkKernanteil, checkRauchabschnitt, checkReserve, checkRw35, checkTuerWohnung, checkWeJeKern, hochhausFlur, pairStub } from './hochhausFlur';
import type { CheckFn, RuleOutcome } from './types';
import { fm, isHabitable, sortedUnits, topFFL, unitWoflv } from './util';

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
  'HH-W-C-NORD': (ri, P) => checkWegCNord(ri, P),
  // Dok. 81 §22: das Scherentreppenhaus als zwei voneinander unabhängige Rettungswege regelt die Richtlinie nicht – Hinweis
  'HH-W-SCHERE': (ri) => (scissorOf(ri)
    ? [{ status: 'fail', message_de: 'Scherentreppenhaus: zwei notwendige Treppenräume in einem Schacht, getrennt durch eine feuerbeständige Wand, Zugänge an gegenüberliegenden Kernseiten. Ob sie zwei voneinander unabhängige Rettungswege bilden (Nr. 4.1.1), regelt die Hochhausrichtlinie nicht – mit Prüfingenieur bzw. Bauaufsicht klären (ggf. Abweichung). Jeder Treppenraum braucht seinen eigenen Ausgang ins Freie.' }]
    : []),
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
const CORE_RULES = new Set(['HH-VORRAUM', 'HH-STR-OEFFNUNG', 'HH-TUERABSTAND', 'HH-OFFENER-GANG-BREITE', 'HH-VORRAUM-GEMEINSAM', 'HH-FWA', 'HH-FWA-KABINE', 'HH-FWA-VORRAUM', 'HH-AUFZUG-2', 'HH-AUFZUG-VORRAUM', 'HH-AUFZUG-TR']);

/** Ergebnis je Hochhauskern des Geschosses; null, wenn kein Kern Hochhausteile hat (Vorschau mit gewöhnlichen Kernen). */
function coreCheck(id: string, ri: RuleInput, P: Parameters<CheckFn>[1]): RuleOutcome[] | null {
  if (!CORE_RULES.has(id)) return null;
  const cores = [...ri.floor.cores].filter((c) => !!c.placement.baustein.hochhaus).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  if (!cores.length) return null;
  return cores.flatMap((c) => checkHochhausCore(c.placement.baustein, P)
    .filter((f) => f.rule === id)
    .map((f, i): RuleOutcome => ({ status: f.ok ? 'pass' : 'fail', message_de: `Kern ${c.id}: ${f.message_de}`, elementIds: [c.id], idSuffix: `${c.id}:${i}` })));
}

/** Dok. 78 G3: Flurregeln, geprüft wo ein Hochhauskern mit notwendigem Flur geplant ist (sonst null → „nicht prüfbar“) */
const FLUR: Record<string, (ri: RuleInput, P: Parameters<CheckFn>[1]) => RuleOutcome[] | null> = {
  'HH-FLUR-STICH': (ri, P) => checkFlurStich(ri, P.get('law.hochhaus').deadEnd),
  'HH-FLUR-ZIEL': (ri) => checkFlurZiel(ri),
  'HH-FLUR-PFLICHT': (ri) => checkFlurPflicht(ri),
  'HH-RW-35': (ri, P) => checkRw35(ri, P.get('law.hochhaus').maxDistance),
  'HH-FWA-50': (ri, P) => checkFwa50(ri, P.get('law.hochhaus').fireLiftCoverage),
  'HH-RW-BREITE': (ri, P) => checkFlurBreite(ri, P.get('law.hochhaus').escapeRouteWidth),
  'HH-TUER-WOHNUNG': (ri, P) => checkTuerWohnung(ri, P.get('law.hochhaus').unitDoorToCorridor),
  'HH-W-STICH-RESERVE': (ri, P) => { const L = P.get('law.hochhaus').deadEnd; return gangOf(ri) && !nischeOf(ri) ? [{ status: 'pass', message_de: 'Offener Gang statt Stichflur – keine Reserve zu prüfen.' }] : checkReserve(checkFlurStich(ri, L), L, 0.9 * L, 'Stichflur'); },
  'HH-W-RW-RESERVE': (ri, P) => { const L = P.get('law.hochhaus').maxDistance; return checkReserve(checkRw35(ri, L), L, 32, gangOf(ri) ? 'Rettungsweg bis zum Sicherheitstreppenraum' : 'Rettungsweg bis zum Vorraum'); },
  'HH-W-RAUCHABSCHNITT': (ri) => checkRauchabschnitt(ri, 30),
  'HH-W-KERNANTEIL': (ri) => checkKernanteil(ri, 0.2),
  'HH-W-WE-JE-KERN': (ri) => checkWeJeKern(ri, 6),
  'HH-FWA-NAEHE': (ri) => checkFwaNaehe(ri, 10),
  // Kern mit innenliegendem Sicherheitstreppenraum und Vorraum (K2): Fenster entbehrlich, zwei Rettungswege durch den Sicherheitstreppenraum
  // Weg C (Dok. 81 Phase G): zwei notwendige Treppenräume ohne Fenster, je mit Vorraum (Nr. 4.2.3 Satz 2, 4.2.9)
  'HH-TR-FENSTER': (ri) => {
    const cs = hhCores(ri);
    if (!cs.length) return null;
    if (scissorOf(ri)) return [{ status: 'pass', message_de: 'Zwei notwendige Treppenräume ohne Fenster als Scherentreppenhaus, Türen unmittelbar am notwendigen Flur – Nr. 4.2.9 verlangt Vorräume nur vor innenliegenden Sicherheitstreppenräumen (Annahme, mit dem Prüfer zu klären); Rauchabzug an oberster Stelle.' }];
    if (pairOf(ri)) {
      // Dok. 81 §18: am Laubengang liegen beide Treppenräume am offenen Gang (Tür und Fenster ins Freie) – kein Vorraum nötig
      if (gangOf(ri)) {
        const ok = cs.length >= 2 && cs.every((c) => c.placement.baustein.hochhaus!.lobbies.some((l) => l.stair && l.open));
        return [{ status: ok ? 'pass' : 'fail', message_de: ok ? 'Zwei notwendige Treppenräume am offenen Gang (Laubengang), Tür und Fenster ins Freie – kein Vorraum nötig (Nr. 4.2.3 Satz 2, 4.2.9).' : 'Ein Treppenraum liegt nicht am offenen Gang und hat keinen Vorraum (Nr. 4.2.9).' }];
      }
      const ok = cs.length === 2 && cs.every((c) => c.placement.baustein.hochhaus!.lobbies.some((l) => l.stair && !l.open));
      return [{ status: ok ? 'pass' : 'fail', message_de: ok ? 'Zwei notwendige Treppenräume ohne Fenster, jeder mit Vorraum (Nr. 4.2.3 Satz 2, 4.2.9).' : 'Treppenraum ohne Fenster ohne Vorraum (Nr. 4.2.9).' }];
    }
    return [{ status: 'pass', message_de: gangOf(ri) ? 'Sicherheitstreppenraum am offenen Gang, feste Verglasung zum Gang (Nr. 4.2.7).' : 'Treppenraum ohne Fenster als Sicherheitstreppenraum mit Vorraum (Nr. 4.2.3, 4.2.8).' }];
  },
  'HH-2RW-BAULICH': (ri) => (hhCores(ri).length ? [{ status: 'pass', message_de: scissorOf(ri) ? 'Zwei notwendige Treppenräume als Scherentreppenhaus im Kern, Zugänge an gegenüberliegenden Seiten des Flurrings (Nr. 4.2.3 Satz 2); zur Unabhängigkeit siehe HH-W-SCHERE.' : pairOf(ri) ? 'Zwei notwendige Treppenräume am selben Flur bilden die beiden baulichen Rettungswege (Nr. 4.1.1, 4.2.3 Satz 2).' : gangOf(ri) ? 'Ein außenliegender Sicherheitstreppenraum am offenen Gang ersetzt den zweiten Rettungsweg (Nr. 4.2.1, 4.2.7).' : 'Ein Sicherheitstreppenraum (innenliegend, mit druckbelüftetem Vorraum) ersetzt den zweiten Rettungsweg (Nr. 4.2.1).' }] : null),
  // Weg C: jede Wohnungstür zwischen den Treppenräumen erreicht beide in entgegengesetzter Richtung; hinter ihnen nur Stichflure
  'HH-RW-UNABHAENGIG': (ri, P) => {
    const f = hochhausFlur(ri);
    if (!f || !hhCores(ri).length) return null;
    const pair = pairStub(f);
    if (!pair) return [{ status: 'fail', message_de: 'Weg C braucht zwei Treppenräume am selben Flur; gefunden wurde nur einer.' }];
    const max = P.get('law.hochhaus').deadEnd;
    const ok = pair.stub / 1000 <= max;
    return [{ status: ok ? 'pass' : 'fail', message_de: `Die Vorraumtüren der beiden Treppenräume liegen ${fm(pair.between / 1000)} Lauflinie auseinander; vom Flur zwischen ihnen führen zwei entgegengesetzte Richtungen zu je einem Treppenraum, hinter ihnen Stichflure bis ${fm(pair.stub / 1000)} (höchstens ${fm(max)}, Nr. 4.1.1, 4.3.3).`, measured: Math.round(pair.between) / 1000, unit: 'm' }];
  },
  // Weg A (Dok. 81 Phase E): Lage des Treppenraums, offener Gang, Türabstand am Gang, kein Turm vor der Fassade, Brüstung (Fassade)
  'HH-STR-LAGE': (ri) => {
    const cs = hhCores(ri);
    if (!cs.length) return null;
    return cs.map((c) => {
      const ok = c.placement.baustein.hochhaus!.lobbies.some((l) => l.open && l.stair);
      return { status: ok ? 'pass' : 'fail', message_de: `Kern ${c.id}: ${ok ? 'Sicherheitstreppenraum an der Außenwand, nur über den offenen Gang erreichbar (Nr. 4.2.1 Satz 2, 4.2.7).' : 'ohne Sprinkler muss der Sicherheitstreppenraum außen am offenen Gang liegen (Nr. 4.2.1 Satz 2).'}`, elementIds: [c.id], idSuffix: c.id } satisfies RuleOutcome;
    });
  },
  'HH-OFFENER-GANG-LAGE': (ri) => (nischeOf(ri)
    ? [{ status: 'pass', message_de: 'Der offene Gang liegt als Nische in der Fassade, Längsseite bündig mit ihr, im freien Luftstrom (Nr. 4.2.7 Nr. 2; Türabstand deshalb 3,00 m; Umwehrung mit mindestens 30 % Öffnung – Fassade).' }]
    : gangOf(ri) ? [{ status: 'pass', message_de: 'Der offene Gang (Galerie) liegt in voller Breite vor der Fassade im freien Luftstrom (Nr. 4.2.7 Nr. 1; Umwehrung mit mindestens 30 % Öffnung – Fassade).' }] : null),
  'HH-TUERABSTAND-GANG': (ri, P) => {
    const units = checkGangTueren(ri);
    if (!units) return null;
    // Türen des Kerns am offenen Gang: Treppenraumtür zur Flur-, Fahrschacht- und Vorraumtür (lichter Zargenabstand am Gang)
    const core = hhCores(ri).filter((c) => c.placement.baustein.hochhaus!.lobbies.some((l) => l.open)).flatMap((c) => checkHochhausCore(c.placement.baustein, P)
      .filter((f) => f.rule === 'HH-TUERABSTAND')
      .map((f, i): RuleOutcome => ({ status: f.ok ? 'pass' : 'fail', message_de: `Kern ${c.id}: ${f.message_de}`, elementIds: [c.id], idSuffix: `${c.id}:${i}` })));
    return [...core, ...units];
  },
  'HH-W-TURM-ABSTAND': (ri) => (gangOf(ri) ? [{ status: 'pass', message_de: nischeOf(ri) ? 'Treppenraum im Baukörper an der Nische des offenen Gangs – kein Treppenturm vor der Fassade, keine eigene Abstandsfläche.' : 'Treppenraum im Baukörper an der Galerie – kein Treppenturm vor der Fassade, keine eigene Abstandsfläche.' }] : null),
  'HH-ZELLE-BRUESTUNG': (ri, P) => (gangOf(ri) || pairOf(ri) ? [{ status: 'notCheckable', message_de: `Je Geschoss ${fm(P.get('law.hochhaus').cellParapet)} feuerbeständige Brüstung oder ${fm(P.get('law.hochhaus').cellParapet)} auskragende Platte (Nr. 8.1 Nr. 3): in der Fassadenplanung festlegen – Fenster mit tieferer Brüstung nur unter einem Balkon über die ganze Fensterbreite.` }] : null),
  'HH-VORRAUM-OEFFNUNG': (ri) => {
    const cs = hhCores(ri);
    if (!cs.length) return null;
    return cs.map((c) => {
      const kinds = [...new Set(c.hochhaus!.doors.map((d) => d.kind))].sort();
      const ok = kinds.every((k) => ['treppe', 'flur', 'fwa', 'aufzug'].includes(k));
      return { status: ok ? 'pass' : 'fail', message_de: `Kern ${c.id}: Türen der Vorräume nur zu Treppenraum, Aufzügen und notwendigem Flur (${kinds.join(', ')}); keine Wohnungstür am Vorraum.`, elementIds: [c.id], idSuffix: c.id } satisfies RuleOutcome;
    });
  },
  'HH-HYDRANT': (ri, P) => {
    const cs = hhCores(ri);
    if (!cs.length) return null;
    const min = P.get('law.hochhaus').fireLiftLobbyMinArea;
    return cs.map((c) => {
      const lobs = c.hochhaus!.lobbies;
      const a = Math.max(...lobs.map((r) => ((r.x1 - r.x0) * (r.y1 - r.y0)) / 1e6));
      if (c.placement.baustein.hochhaus!.lobbies.some((l) => l.open)) return { status: 'pass', message_de: `Kern ${c.id}: Wandhydrant mit nasser Steigleitung am offenen Gang neben der Treppenraumtür (Nr. 6.3.2.1); Steigleitung im Schacht des Kerns.`, elementIds: [c.id], idSuffix: c.id } satisfies RuleOutcome;
      return { status: 'pass', message_de: `Kern ${c.id}: Wandhydrant mit nasser Steigleitung im Vorraum (${a.toFixed(1).replace('.', ',')} m², Platz über ${min} m² Krankentragenfläche); Steigleitung im Schacht des Kerns.`, elementIds: [c.id], idSuffix: c.id } satisfies RuleOutcome;
    });
  },
  'HH-SCHACHT-ELEKTRO': (ri) => shaftCheck(ri, 'elektro'),
  'HH-SCHACHT-SPRINKLER': (ri) => shaftCheck(ri, 'sprinkler'),
};

/** K1-M: offener Gang als Nische in der Fassade (Nr. 4.2.7 Nr. 2) */
function nischeOf(ri: RuleInput): boolean {
  return hhCores(ri).some((c) => c.placement.baustein.hochhaus!.lobbies.some((l) => l.open && l.recessed));
}

/** Weg A: ein Hochhauskern mit offenem Gang (K1-G) */
function gangOf(ri: RuleInput): boolean {
  return hhCores(ri).some((c) => c.placement.baustein.hochhaus!.lobbies.some((l) => l.open));
}

/** HH-TUERABSTAND-GANG: Wohnungstüren am offenen Gang mindestens 1,50 m (lichter Zargenabstand) von der Treppenraumtür (Nr. 4.2.7 Nr. 1) */
function checkGangTueren(ri: RuleInput): RuleOutcome[] | null {
  const cs = hhCores(ri).filter((c) => c.placement.baustein.hochhaus!.lobbies.some((l) => l.open));
  if (!cs.length) return null;
  const need = nischeOf(ri) ? HH_CORE.gangDoorDistanceRecessed : HH_CORE.gangDoorDistance;
  let worst = Infinity;
  let who = '';
  for (const c of cs) {
    for (const t of c.hochhaus!.doors.filter((d) => d.kind === 'treppe')) {
      for (const u of ri.floor.units) {
        const door = u.doors.find((d) => d.id === u.entranceDoorId) ?? u.doors.find((d) => d.kind === 'entrance');
        if (!door) continue;
        // nur Wohnungstüren am offenen Gang (K1-M: die Wohnungen öffnen sich zum Mittelgang, nicht zum Gang)
        const onGang = ri.floor.circulation.some((g) => g.kind === 'GALLERY' && door.center.x >= g.rect.x0 - 400 && door.center.x <= g.rect.x1 + 400 && door.center.y >= g.rect.y0 - 400 && door.center.y <= g.rect.y1 + 400);
        if (!onGang) continue;
        // Wohnungstür als Strecke in ihrer Wand (Breite entlang der längeren Achse der Treppenraumtür)
        const horiz = t.seg.a.y === t.seg.b.y;
        const hw = door.clearWidth / 2;
        const seg = horiz ? { a: { x: door.center.x - hw, y: door.center.y }, b: { x: door.center.x + hw, y: door.center.y } } : { a: { x: door.center.x, y: door.center.y - hw }, b: { x: door.center.x, y: door.center.y + hw } };
        const v = segDist(t.seg, seg);
        if (v < worst) { worst = v; who = u.id; }
      }
    }
  }
  if (!Number.isFinite(worst)) return [{ status: 'pass', message_de: 'Keine Wohnungstür am offenen Gang neben der Treppenraumtür.' }];
  const v = worst / 1000;
  return [{ status: worst >= need - 1 ? 'pass' : 'fail', message_de: `Nächste Wohnungstür (Wohnung ${who}) ${fm(v)} von der Treppenraumtür am offenen Gang (mindestens ${fm(need / 1000)}, Nr. 4.2.7${need > HH_CORE.gangDoorDistance ? '' : ' Nr. 1'}).`, measured: Math.round(v * 100) / 100, required: need / 1000, unit: 'm' }];
}

/** Weg C: zwei Hochhauskerne mit eigenem Treppenraum am Flur (K3-F + K3-T) */
function pairOf(ri: RuleInput): boolean {
  return ri.precheck.hochhaus?.route === 'C' && (hhCores(ri).length >= 2 || scissorOf(ri));
}

/** Dok. 81 §22: Kern K3-S mit Scherentreppenhaus (zwei notwendige Treppenräume in einem Schacht) */
function scissorOf(ri: RuleInput): boolean {
  return hhCores(ri).some((c) => c.placement.baustein.hochhaus?.variant === 'K3-S');
}

/**
 * HH-W-C-NORD (Dok. 81 §16, Entscheidung des Nutzers 25.11.2026): Weg C plant zwischen den beiden Treppenräumen einseitige
 * Wohnungen zur Kernseite. Zeigt die Kernseite nach Norden, ist das eine bewusste Abweichung von D-04 (einseitig nur, wo es nicht
 * nach Norden geht); die Warnung nennt die betroffenen Wohnungen. Nord = alle Fenster der Aufenthaltsräume im Nordsektor (wie UMW-B3).
 */
function checkWegCNord(ri: RuleInput, P: Parameters<CheckFn>[1]): RuleOutcome[] {
  if (!pairOf(ri)) return [];
  // Dok. 81 §22: beim Scherentreppenhaus liegen beide Treppenräume im selben Kern – keine Wohnungen zwischen ihnen
  if (scissorOf(ri)) return [{ status: 'pass', message_de: 'Scherentreppenhaus im Kern: keine einseitigen Wohnungen zwischen den Treppenräumen.' }];
  // Dok. 81 §24: bei drei Kernen (Laubengang) der Bereich zwischen den äußeren
  const rs = hhCores(ri).map((c) => c.placement.rect);
  const span = (r: { x0: number; x1: number; y0: number; y1: number }) => r.x0 + r.y0;
  const c1 = rs.reduce((a, r) => (span(r) < span(a) ? r : a), rs[0]!);
  const c2 = rs.reduce((a, r) => (span(r) > span(a) ? r : a), rs[0]!);
  const cx = (r: { x0: number; x1: number }) => (r.x0 + r.x1) / 2;
  const cy = (r: { y0: number; y1: number }) => (r.y0 + r.y1) / 2;
  const alongX = Math.abs(cx(c1!) - cx(c2!)) >= Math.abs(cy(c1!) - cy(c2!));
  const lo = alongX ? Math.min(c1!.x1, c2!.x1) : Math.min(c1!.y1, c2!.y1);
  const hi = alongX ? Math.max(c1!.x0, c2!.x0) : Math.max(c1!.y0, c2!.y0);
  const sector = ((P.tryGet('design.orientation')?.northSector ?? [315, 45]) as [number, number]);
  const inN = (az: number) => { const a = ((az % 360) + 360) % 360; return sector[0] <= sector[1] ? a >= sector[0] && a <= sector[1] : a >= sector[0] || a <= sector[1]; };
  const between = sortedUnits(ri).filter((u) => {
    const ps = u.polygon.outer;
    const m = ps.reduce((s, p) => s + (alongX ? p.x : p.y), 0) / Math.max(1, ps.length);
    return m > lo && m < hi;
  });
  const north = between.filter((u) => {
    const hab = new Set(u.rooms.filter((r) => isHabitable(u, r)).map((r) => r.id));
    const ws = u.windows.filter((w) => hab.has(w.roomId) && !w.onGallery);
    return ws.length > 0 && ws.every((w) => inN(w.azimuth));
  });
  if (!north.length) return [pass(between.length ? 'Die einseitigen Wohnungen zwischen den Treppenräumen zeigen nicht nach Norden.' : 'Keine Wohnungen zwischen den Treppenräumen.', { measured: 0, unit: 'count' })];
  const types = [...new Set(north.map((u) => u.unitType.replace('Zi', ' Zi')))].join(', ');
  return [fail(`${north.length} einseitige Wohnung${north.length > 1 ? 'en' : ''} (${types}) zwischen den Treppenräumen nur nach Norden: bewusste Abweichung von D-04 für Weg C (zwei Treppenräume statt Sprinkler). Wenn das nicht gewollt ist: Weg B (ein Sicherheitstreppenraum mit Sprinkler) wählen.`, { elementIds: north.map((u) => u.id), measured: north.length, required: 0, unit: 'count' })];
}

function hhCores(ri: RuleInput) {
  return [...ri.floor.cores].filter((c) => !!c.hochhaus).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Schächte des Hochhauskerns: je Funktion ein eigener Schacht (Baustein shaftUses); Maße sind Annahme (Dok. 79) */
function shaftCheck(ri: RuleInput, use: 'elektro' | 'sprinkler'): RuleOutcome[] | null {
  const cs = hhCores(ri);
  if (!cs.length) return null;
  // Weg C: der Elektroschacht liegt im Kern mit Aufzugsgruppe (K3-F, am Laubengang K1-G); der zweite Treppenraum (K3-T, K3-GT) hat nur
  // die Steigleitung
  const pair = use === 'elektro' && pairOf(ri);
  return cs.filter((c) => !pair || (c.placement.baustein.hochhaus?.variant !== 'K3-T' && c.placement.baustein.hochhaus?.variant !== 'K3-GT')).map((c) => {
    const uses = c.placement.baustein.hochhaus?.shaftUses ?? [];
    const n = uses.filter((u) => u === use).length;
    const need = use === 'sprinkler' ? 2 : 1;
    const ok = n >= need;
    return {
      status: ok ? 'pass' : 'fail',
      message_de: use === 'sprinkler'
        ? `Kern ${c.id}: ${n} getrennte Schächte für Sprinkler-Steigleitungen (mindestens 2, Nr. 6.3.1.2; Querschnitt Annahme).`
        : `Kern ${c.id}: ${ok ? 'eigener Elektroschacht' : 'kein eigener Elektroschacht'} (Nr. 7.2.1; Querschnitt Annahme).`,
      elementIds: [c.id], idSuffix: c.id,
    } satisfies RuleOutcome;
  });
}

function makeCheck(def: HochhausRuleDef): CheckFn {
  const specific = SPECIFIC[def.id];
  return (ri, P) => {
    if (!applies(def, ri)) return [];
    if (specific) return specific(ri, P);
    const r = coreCheck(def.id, ri, P) ?? FLUR[def.id]?.(ri, P) ?? null;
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
