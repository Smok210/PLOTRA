import type { GRule, PatternFamily, SizeSpec, SymbolId, UnitPattern, UnitTypeKey } from '@/model';
import { C1_WK, C2_HALLE, C2_KE_W, C2_WK, C3_HALLE, C3_HUB, C3_WK, C3_WK_AZ, C3_WK_FL, C4_WK, C4_WK_DZ } from './contracts';
import { LOGGIA_DEPTH_FIXED, S, STACK, anchor, room, split, voidRule } from './dsl';
import baukastenJson from './zonenBaukasten.json';

/**
 * Zonenbaukasten der Standardbibliothek (Nutzer 05.12.2026: „statt 62 mehrere Hundert Grundrisse“).
 *
 * Systematic floor plans from the three classic zone schemes of the German housing typology (Tagzone – Erschließungs-/
 * Installationszone – Nachtzone; Faller, Der Wohngrundriss; Schneider, Grundrissatlas):
 *  - 'D' durchgesteckt, Eingang seitlich: Mittelzone am Eingang (Diele mit Bad/Abstellraum, bei 4 Zi Diele + Flur + WC),
 *    Tagband an der Tagfassade, Nachtband an der Rückfassade;
 *  - 'E' einseitig am Flur (Dreispänner-Mitte, Mittelgang): Aufenthaltsräume an der Fassade, dahinter ein Nebenraumband
 *    mit Diele, Bad und Abstellraum zum Eingang;
 *  - 'L' L-Feld mit Kerbe am Kern (Dreispänner, Ecke): Aufenthaltsräume an der Fassade, wahlweise eine Spange mit der
 *    Diele dahinter, im Bein neben dem Kern die Kerbe des Podests, Diele, Nebenräume und die übrigen Zimmer;
 *  - 'R' durchgesteckt, Eingang von der Rückseite (Laubengang, Kopf): alle Aufenthaltsräume an der Tagfassade (zum Gang
 *    keine Fenster), dahinter das Nebenraumband mit Diele, Bad und Abstellraum.
 * Each scheme is enumerated over the room distribution between the bands, the room order inside a band (modulo
 * mirror – the splits are 'mirrorable'), the arrangement of the wet rooms (Reihe, Stapel, Sanitärkern, Tageslichtbad an der
 * Rückfassade) and the depth of the Mittelzone / Nebenraumband. Contracts are
 * the certified hub contracts of the hand library (C1_WK, C2_WK, C2_KE_W, C3_WK, C3_HUB, C4_WK, C4_WK_DZ).
 *
 * Only the candidates that pass the derivability bench and the field corpus of real sections enter the library
 * (zonenBaukasten.build.test.ts → zonenBaukasten.json, ids of the kept candidates): each derives in at least one
 * context with a quality-checked layout that no candidate kept before produced there. Own designs from the rule set –
 * no copied plans.
 */

/** Prior of the Baukasten patterns: behind the hand patterns (0 … 0,3) and their variants. */
export const BAUKASTEN_PRIOR = 0.6;

type Tok = 'WK' | 'W' | 'KE' | 'SL' | 'Z1' | 'Z2' | 'BA' | 'AB' | 'WC' | 'D' | 'FL' | 'K1' | 'VN' | 'LG' | 'KO' | 'HE';

const NAME: Record<Tok, string> = {
  WK: 'Wohnküche', W: 'Wohnen', KE: 'Kochen/Essen', SL: 'Schlafen', Z1: 'Zimmer', Z2: 'Zimmer', BA: 'Bad', AB: 'Abstellraum',
  WC: 'WC', D: 'Diele', FL: 'Flur', K1: 'Wohnraum mit Kochnische', VN: 'Kerbe', LG: 'Loggia', KO: 'Küche', HE: 'Esshalle',
};

const SIZE: Record<Tok, SizeSpec> = {
  WK: S.wohnen(), W: S.wohnen(), KE: S.kuecheEssen(), SL: S.schlafen(), Z1: S.zimmer(), Z2: S.zimmer(), BA: S.bad(), AB: S.abstell(),
  WC: S.wc(), D: S.diele(), FL: S.flur(), K1: S.wohnen(), VN: { min: 0.9, pref: 1.25, max: 3.6 },
  // Loggia-Spalte vor dem Wohnraum: 3–4,5 m breit (Referenzen: Loggia ≈ eine Raumbreite)
  LG: { min: 2.75, pref: 3.5, max: 4.5 },
  KO: S.kueche(),
  // Esshalle in der Mittelzone: Verteiler zu den Zimmern, mindestens ein Esstisch breit
  HE: { min: 2.6, pref: 3.6, grow: 1 },
};
const REST_MIN: Record<Tok, number> = { WK: 3.125, W: 3.125, KE: 2.625, SL: 2.875, Z1: 2.5, Z2: 2.5, BA: 1.875, AB: 0.75, WC: 1.375, D: 1.2, FL: 1.0, K1: 3.125, VN: 0.9, LG: 2.75, KO: 2.0, HE: 2.6 };
/** which child of a band takes the rest: the first living room, else Schlafen, else Diele/Flur, else the first */
const REST_RANK: Tok[] = ['K1', 'WK', 'W', 'HE', 'SL', 'D', 'FL', 'Z1', 'Z2', 'KE', 'KO', 'BA', 'AB', 'WC'];

function band(lhs: SymbolId, toks: Tok[], why: string): GRule {
  const restTok = REST_RANK.find((t) => toks.includes(t))!;
  const restIdx = toks.indexOf(restTok);
  return split(lhs, 'along', 'mirrorable', toks.map((t, i) => [t, i === restIdx ? S.rest(REST_MIN[t]) : SIZE[t]] as [SymbolId, SizeSpec]), why, ['C-S9', 'D-05']);
}

/** Room leaves of a contract variant (only the tags of the contract). */
function leaves(kitchen: 'WK' | 'W+KE' | 'K1', contract: UnitPattern['contract']): GRule[] {
  const out: GRule[] = [
    room('D', 'DIELE', 'd', 'Diele (C-H1)', ['C-H1']),
    room('DK', 'DIELE', 'd', 'Diele (Teil am Sanitärkern)', ['C-H1']),
    room('SL', 'SCHLAFEN', 's', 'Schlafen (D-05)', ['D-05']),
    room('Z1', 'ZIMMER', 'z1', 'Zimmer'),
    room('Z2', 'ZIMMER', 'z2', 'Zimmer'),
    room('BA', 'BAD', 'b', 'Bad am Schacht (C-H8)', ['C-H8']),
    room('AB', 'ABSTELL', 'a', 'Abstellraum (B-09)', ['B-09']),
    room('WC', 'WC', 'wc', 'separates WC (C-H9)', ['C-H9']),
    room('FL', 'FLUR', 'fl', 'Nachtflur'),
    room('KO', 'KUECHE', 'k', 'Küche offen zur Esshalle (D-07)', ['D-07']),
    room('HE', 'ESSEN', 'e', 'Esshalle: Verteiler zu Schlafen und Zimmern, offen zu Wohnen und Küche (C-H2: kein Wohnen–Schlafen)', ['C-H2', 'D-07']),
  ];
  if (kitchen === 'WK') out.push(room('WK', 'WOHNKUECHE', 'k+e+w', 'Wohnküche an der Fassade (C-S9)', ['C-S9']));
  if (kitchen === 'W+KE') out.push(room('W', 'WOHNEN', 'w', 'Wohnen an der Tagseite (C-S9)', ['C-S9']), room('KE', 'KUECHE', 'k+e', 'Kochen/Essen offen zum Wohnen (D-07)', ['D-07']));
  if (kitchen === 'K1') out.push(room('K1', 'WOHNEN', 'k+w', 'Wohn-Schlafraum mit Kochnische', ['C-S9']));
  // Loggia-Spalte (Token LG): Loggia an der Fassade, dahinter ein Teil des Wohnraums (L-förmiger Wohnraum)
  const lb = kitchen === 'WK' ? room('LB', 'WOHNKUECHE', 'k+e+w', 'Wohnküche hinter der Loggia (Teil des L)', ['C-S9'])
    : kitchen === 'W+KE' ? room('LB', 'WOHNEN', 'w', 'Wohnen hinter der Loggia (Teil des L)', ['C-S9'])
      : room('LB', 'WOHNEN', 'k+w', 'Wohnraum hinter der Loggia (Teil des L)', ['C-S9']);
  out.push(
    split('LG', 'across', 'fixed', [['LO', LOGGIA_DEPTH_FIXED], ['LB', S.rest(1.0)]], 'Loggia an der Fassade, Wohnraum dahinter (B-10)', ['B-10']),
    room('LO', 'FREISITZ', 'f', 'Loggia in der Gebäudeflucht, Fenstertür vom Wohnraum (B-10)', ['B-10']),
    lb,
  );
  const tags = new Set(contract.tags.map((t) => t.tag));
  return out.filter((r) => r.rhs.kind !== 'room' || tags.has(r.rhs.tag));
}

const ZI: Record<UnitTypeKey, string> = { '1Zi': '1 Zi', '2Zi': '2 Zi', '3Zi': '3 Zi', '4Zi': '4 Zi', '5Zi': '5 Zi' };
const names = (toks: Tok[]) => toks.map((t) => NAME[t]).join(' | ');
const code = (toks: Tok[]) => toks.map((t) => (t === 'KE' ? 'K' : t === 'WK' ? 'X' : t === 'K1' ? 'X' : t === 'VN' ? 'V' : t === 'LG' ? 'G' : t[0] === 'Z' ? `Z${t[1]}` : t)).join('');

/** Permutations of a list modulo reversal; living tokens W and KE stay neighbours (open edge k+e–w). */
function orders(toks: Tok[]): Tok[][] {
  const out: Tok[][] = [];
  const seen = new Set<string>();
  const rec = (cur: Tok[], rest: Tok[]) => {
    if (!rest.length) {
      const iw = cur.indexOf('W'), ik = cur.indexOf('KE');
      if (iw >= 0 && ik >= 0 && Math.abs(iw - ik) !== 1) return;
      const a = cur.join(','), b = [...cur].reverse().join(',');
      const k = a < b ? a : b;
      if (!seen.has(k)) { seen.add(k); out.push(a <= b ? cur : [...cur].reverse()); }
      return;
    }
    rest.forEach((t, i) => rec([...cur, t], [...rest.slice(0, i), ...rest.slice(i + 1)]));
  };
  rec([], toks);
  return out;
}

/**
 * Facade band orders with and without a loggia column (Nutzer 07.12.2026: „Grundrisse mit Loggien“): the loggia sits at
 * the facade directly beside the living room – the rest of its column behind it belongs to the living room (L). Each
 * order without loggia, then the orders with the loggia on either side of the living room (modulo mirror).
 */
function withLoggia(os: Tok[][]): Tok[][] {
  const out: Tok[][] = [];
  const seen = new Set<string>();
  const add = (o: Tok[]) => {
    const a = o.join(','), b = [...o].reverse().join(',');
    const k = a < b ? a : b;
    if (!seen.has(k)) { seen.add(k); out.push(o); }
  };
  for (const o of os) add(o);
  for (const o of os) {
    const li = o.findIndex((t) => t === 'WK' || t === 'W' || t === 'K1');
    if (li < 0) continue;
    add([...o.slice(0, li), 'LG', ...o.slice(li)]);
    add([...o.slice(0, li + 1), 'LG', ...o.slice(li + 1)]);
  }
  return out;
}

interface Cand { id: string; pattern: UnitPattern }

function pattern(id: string, ut: UnitTypeKey, family: PatternFamily, kinds: UnitPattern['slotKinds'], requires: string, rules0: GRule[], contract: UnitPattern['contract'], label: string): Cand {
  // Loggia-Regeln nur, wenn ein Band die Loggia-Spalte (LG) oder eine Spalte die Loggia selbst (LO) enthält
  const uses = (sym: string) => rules0.some((r) => r.lhs !== 'LG' && r.rhs.kind === 'split' && r.rhs.children.some((c) => c.sym === sym));
  const col = uses('LG');
  const loggia = col || uses('LO');
  const rules = rules0.filter((r) => (col || (r.lhs !== 'LG' && r.lhs !== 'LB')) && (loggia || r.lhs !== 'LO'));
  return {
    id,
    pattern: {
      id, label_de: label, family, unitTypes: [ut], typologies: [], slotKinds: kinds, modes: ['standard', 'BF', 'R'], requires, axiom: 'U', rules,
      contract, prior: BAUKASTEN_PRIOR, refs: ['C-H1', 'C-S9', 'D-05'],
      ...(loggia ? { freisitz: 'loggia' as const } : {}),
      source_de: 'BKG-H Zonenbaukasten (eigene Ableitung aus dem Regelwerk; Zonenschema Tag-/Installations-/Nachtzone nach Faller, Der Wohngrundriss)',
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// 'D' durchgesteckt, Eingang seitlich
// ---------------------------------------------------------------------------------------------------------------------

const SIDE_ENTRY = "ctx.dual && (ctx.entrySide == 'W' || ctx.entrySide == 'E')";

/** Depth of the Mittelzone: regular, narrow (Flurzone), wide (Dielenzimmer). */
const MID_H: [string, SizeSpec, string][] = [
  ['', S.midBand(), ''],
  ['s', { min: 1.4, pref: 1.8, max: 2.4 }, ' (schmale Mittelzone)'],
  ['b', { min: 2.2, pref: 2.8, max: 3.6 }, ' (breite Mittelzone)'],
];

/** Mittelzone (Diele + Nassräume), named; 'wet' are the rooms beside the Diele. */
function midSchemes(wet: Tok[], fourRoom: boolean): { key: string; de: string; rules: GRule[] }[] {
  const out: { key: string; de: string; rules: GRule[] }[] = [];
  if (fourRoom) {
    // Diele am Eingang, offen zum Flur; WC an der Diele (C-H9), Bad und Abstellraum am Flur
    const adj = (o: Tok[], x: Tok, y: Tok) => Math.abs(o.indexOf(x) - o.indexOf(y)) === 1;
    for (const o of orders(['D', 'FL', 'WC', ...wet])) {
      if (!adj(o, 'D', 'FL') || !adj(o, 'D', 'WC') || !wet.every((t) => adj(o, t, 'FL'))) continue;
      out.push({ key: `f${code(o)}`, de: `Mittelzone ${names(o)}`, rules: [band('MID', o, 'Mittelzone: Diele, Flur und Nassräume (C-H1, C-H8, C-H9)')] });
    }
    return out;
  }
  for (const o of orders(['D', ...wet])) out.push({ key: `r${code(o)}`, de: `Mittelzone als Reihe ${names(o)}`, rules: [band('MID', o, 'Mittelzone am Eingang (C-H1, C-H8)')] });
  if (wet.length === 2) {
    out.push({
      key: 's',
      de: `Diele, ${names(wet)} gestapelt`,
      rules: [
        split('MID', 'along', 'mirrorable', [['D', S.rest(1.4)], ['ST', { min: 1.2, pref: 2.2, max: 3.2 }]], 'Mittelzone: Diele und Nassraumstapel', ['C-H1', 'C-H8']),
        split('ST', 'across', 'mirrorable', [['BA', STACK.bad], ['AB', S.rest(0.8)]], 'Bad und Abstellraum gestapelt an der Diele', ['C-H8', 'B-09']),
      ],
    });
  }
  if (wet.length === 1) {
    out.push({
      key: 'k',
      de: 'Sanitärkern am Eingang, Diele L-förmig',
      rules: [
        split('MID', 'along', 'mirrorable', [['D', S.rest(1.5)], ['KC', { min: 1.875, pref: 2.375, max: 3.0 }]], 'Mittelzone: Diele und Sanitärkern', ['C-H1', 'C-H8']),
        split('KC', 'across', 'mirrorable', [['DK', { min: 1.25, pref: 1.5, max: 2.0 }], ['BA', S.rest(1.875)]], 'Sanitärkern: Bad am Schacht, Dielenteil daneben', ['C-H8', 'C-H1']),
      ],
    });
  }
  return out;
}

function durch(): Cand[] {
  const out: Cand[] = [];
  const axiom = (h: SizeSpec): GRule[] => [
    anchor('U', 'entry', 'MID', S.rest(0), h, ['RA', 'RB'], 'Mittelzone am Eingang: Diele als Verteiler (C-H1, D-01)', ['C-H1', 'D-01', 'A-12']),
    split('RA', 'along', 'fixed', [['DAY', S.rest(0)]], 'Teil an der Tagseite', ['C-S9'], { guard: "box.touches('S')", id: 'RA:front' }),
    split('RA', 'along', 'fixed', [['NIGHT', S.rest(0)]], 'Teil an der Rückseite', ['D-05'], { guard: "!box.touches('S')", id: 'RA:back' }),
    split('RB', 'along', 'fixed', [['DAY', S.rest(0)]], 'Teil an der Tagseite', ['C-S9'], { guard: "box.touches('S')", id: 'RB:front' }),
    split('RB', 'along', 'fixed', [['NIGHT', S.rest(0)]], 'Teil an der Rückseite', ['D-05'], { guard: "!box.touches('S')", id: 'RB:back' }),
  ];
  const plans: { ut: UnitTypeKey; kitchen: 'WK' | 'W+KE'; contract: UnitPattern['contract']; beds: Tok[] }[] = [
    { ut: '2Zi', kitchen: 'WK', contract: C2_WK, beds: ['SL'] },
    { ut: '2Zi', kitchen: 'W+KE', contract: C2_KE_W, beds: ['SL'] },
    { ut: '3Zi', kitchen: 'WK', contract: C3_WK, beds: ['SL', 'Z1'] },
    { ut: '3Zi', kitchen: 'W+KE', contract: C3_HUB, beds: ['SL', 'Z1'] },
    // Zimmer an der Wohnküche (Vorlagenvariante 'wohnflur', im Programm standardmäßig zugelassen; Nutzer 07.12.2026:
    // „Zimmer an der Wohnküche darf immer geplant werden“)
    { ut: '3Zi', kitchen: 'WK', contract: C3_WK_AZ, beds: ['SL', 'Z1'] },
    { ut: '4Zi', kitchen: 'WK', contract: C4_WK, beds: ['SL', 'Z1', 'Z2'] },
    { ut: '4Zi', kitchen: 'WK', contract: C4_WK_DZ, beds: ['SL', 'Z1', 'Z2'] },
  ];
  for (const pl of plans) {
    const four = pl.ut === '4Zi';
    const living: Tok[] = pl.kitchen === 'WK' ? ['WK'] : ['W', 'KE'];
    // rooms at the day facade beside the living room: none, or one bedroom (not Schlafen in 4 Zi: quiet side)
    const extras: Tok[][] = [[], ...pl.beds.filter((b) => !(four && b === 'SL') && !(pl.beds.length === 1 && b === 'SL' && pl.kitchen === 'W+KE')).map((b) => [b])];
    for (const ex of extras) {
      if (four && ex.length && ex[0] === 'Z2') continue; // Z1/Z2 are interchangeable
      const night0 = pl.beds.filter((b) => !ex.includes(b));
      if (!night0.length) continue;
      for (const abAt of ['night', 'mid', 'day'] as const) for (const bathNight of four ? [false] : [false, true]) {
        if (four && abAt === 'day') continue;
        // Bad an der Rückfassade (Tageslichtbad im Nachtband) or in the Mittelzone; Abstellraum in the Nachtband, beside the
        // Diele or in the Tagband next to the entry
        const night = [...night0, ...(abAt === 'night' ? ['AB' as Tok] : []), ...(bathNight ? ['BA' as Tok] : [])];
        const wet: Tok[] = [...(bathNight ? [] : ['BA' as Tok]), ...(abAt === 'mid' ? ['AB' as Tok] : [])];
        const day = [...living, ...ex, ...(abAt === 'day' ? ['AB' as Tok] : [])];
        const mids = wet.length ? midSchemes(wet, four) : [{ key: 'd', de: 'Mittelzone nur Diele', rules: [band('MID', ['D'], 'Mittelzone: Diele am Eingang (C-H1)')] }];
        for (const dayO of withLoggia(orders(day))) for (const nightO of orders(night)) {
          if (four && nightO.join() !== night.join() && orders(night).length > 6) continue;
          for (const mid of mids) for (const [hk, h, hde] of four ? MID_H.slice(0, 1) : MID_H) {
            const ctag = pl.contract === C4_WK_DZ ? 'DZ' : pl.contract === C3_WK_AZ ? 'A' : pl.kitchen === 'WK' ? 'X' : 'K';
            const id = `ZB-${pl.ut}-D${ctag}-${code(dayO)}-${code(nightO)}-${mid.key}${hk}`;
            const rules = [
              ...axiom(h),
              band('DAY', dayO, 'Tagband an der Tagfassade (C-S9)'),
              band('NIGHT', nightO, 'Nachtband an der Rückfassade (D-05)'),
              ...mid.rules,
              ...leaves(pl.kitchen, pl.contract),
            ];
            const label = `${ZI[pl.ut]} durchgesteckt, Eingang seitlich: Tagseite ${names(dayO)}, Rückseite ${names(nightO)}; ${mid.de}${hde}`;
            out.push(pattern(id, pl.ut, 'DIELE_MITTELZONE', ['dual', 'corner', 'head', 'L'], four ? `${SIDE_ENTRY} && ctx.width >= 8.5` : SIDE_ENTRY, rules, pl.contract, label));
          }
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// 'E' einseitig am Flur, 'R' durchgesteckt mit Eingang von der Rückseite
// ---------------------------------------------------------------------------------------------------------------------

/** Depth of the Nebenraumband (einseitig, Laubengang). */
const BACK_D: [string, SizeSpec][] = [
  ['n', { min: 1.5, pref: 1.875, max: 2.25 }],
  ['m', { min: 1.75, pref: 2.25, max: 2.75 }],
  ['t', { min: 2.0, pref: 2.5, max: 3.0 }],
];
const BACK_DE: Record<string, string> = { n: 'schmal', m: 'mittel', t: 'tief' };

function rueckband(): Cand[] {
  const out: Cand[] = [];
  const plans: { ut: UnitTypeKey; kitchen: 'WK' | 'W+KE' | 'K1'; contract: UnitPattern['contract']; beds: Tok[] }[] = [
    { ut: '1Zi', kitchen: 'K1', contract: C1_WK, beds: [] },
    { ut: '2Zi', kitchen: 'WK', contract: C2_WK, beds: ['SL'] },
    { ut: '2Zi', kitchen: 'W+KE', contract: C2_KE_W, beds: ['SL'] },
    { ut: '3Zi', kitchen: 'WK', contract: C3_WK, beds: ['SL', 'Z1'] },
    { ut: '3Zi', kitchen: 'W+KE', contract: C3_HUB, beds: ['SL', 'Z1'] },
  ];
  const living = (k: 'WK' | 'W+KE' | 'K1'): Tok[] => (k === 'WK' ? ['WK'] : k === 'K1' ? ['K1'] : ['W', 'KE']);
  for (const pl of plans) {
    const ctag = pl.kitchen === 'W+KE' ? 'K' : 'X';
    // 'E': all rooms at the facade, Nebenraumband (Diele, Bad, Abstellraum) at the corridor; two band depths
    for (const bathFront of [false, true]) for (const front of withLoggia(orders([...living(pl.kitchen), ...pl.beds, ...(bathFront ? ['BA' as Tok] : [])]))) for (const back of orders(bathFront ? ['D', 'AB'] : ['D', 'BA', 'AB'])) {
      for (const [dk, depth] of BACK_D) {
        const id = `ZB-${pl.ut}-E${ctag}-${code(front)}-${code(back)}-${dk}`;
        const rules: GRule[] = [
          split('U', 'across', 'fixed', [['FRONT', S.rest(3.4)], ['BACK', depth]], 'Aufenthaltsräume an der Fassade, Nebenraumband zum Flur (C-S9, C-H1)', ['C-S9', 'C-H1']),
          band('FRONT', front, 'Aufenthaltsräume an der Fassade (C-S9)'),
          band('BACK', back, 'Nebenraumband mit Diele am Wohnungseingang (C-H1, C-H8)'),
          ...leaves(pl.kitchen, pl.contract),
        ];
        const label = `${ZI[pl.ut]} einseitig am Flur: Fassade ${names(front)}; Nebenraumband ${names(back)} (${BACK_DE[dk]})`;
        out.push(pattern(id, pl.ut, 'EINSEITIG', ['single'], "!ctx.dual && ctx.entrySide == 'N'", rules, pl.contract, label));
      }
    }
    // 'R' (Laubengang, Kopf): all rooms at the day facade (no window to the gallery), Diele and wet rooms in the rear band
    for (const bathFront of [false, true]) for (const dayO of withLoggia(orders([...living(pl.kitchen), ...pl.beds, ...(bathFront ? ['BA' as Tok] : [])]))) for (const rearO of orders(bathFront ? ['D', 'AB'] : ['D', 'BA', 'AB'])) {
      for (const [dk, depth] of BACK_D) {
        const id = `ZB-${pl.ut}-R${ctag}-${code(dayO)}-${code(rearO)}-${dk}`;
        const rules: GRule[] = [
          split('U', 'across', 'fixed', [['DAY', S.rest(3.4)], ['REAR', depth]], 'Aufenthaltsräume an der Tagfassade, Nebenraumband am Eingang (Laubengang)', ['C-S9', 'C-H1']),
          band('DAY', dayO, 'Aufenthaltsräume an der Tagfassade (C-S9)'),
          band('REAR', rearO, 'Nebenraumband mit Diele am Eingang (C-H1, C-H8)'),
          ...leaves(pl.kitchen, pl.contract),
        ];
        const label = `${ZI[pl.ut]} durchgesteckt, Eingang von der Rückseite: Tagseite ${names(dayO)}; Nebenraumband ${names(rearO)} (${BACK_DE[dk]})`;
        out.push(pattern(id, pl.ut, 'LAUBENGANG', ['dual', 'corner', 'head'], "ctx.dual && ctx.entrySide == 'N'", rules, pl.contract, label));
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// 'L' L-Feld mit Kerbe am Kern
// ---------------------------------------------------------------------------------------------------------------------

/** Permutations (all, no mirror reduction: the notch fixes one end of the band). */
function perms(toks: Tok[]): Tok[][] {
  if (toks.length <= 1) return [toks];
  return toks.flatMap((t, i) => perms([...toks.slice(0, i), ...toks.slice(i + 1)]).map((r) => [t, ...r]));
}

/** Subsets of a list (in list order). */
function subsets<T>(xs: T[]): T[][] {
  return xs.reduce<T[][]>((acc, x) => [...acc, ...acc.map((a) => [...a, x])], [[]]);
}

function lFeld(): Cand[] {
  const out: Cand[] = [];
  const plans: { ut: UnitTypeKey; kitchen: 'WK' | 'W+KE'; contract: UnitPattern['contract']; beds: Tok[] }[] = [
    { ut: '2Zi', kitchen: 'WK', contract: C2_WK, beds: ['SL'] },
    { ut: '2Zi', kitchen: 'W+KE', contract: C2_KE_W, beds: ['SL'] },
    { ut: '3Zi', kitchen: 'WK', contract: C3_WK, beds: ['SL', 'Z1'] },
    { ut: '3Zi', kitchen: 'W+KE', contract: C3_HUB, beds: ['SL', 'Z1'] },
  ];
  const FRONT_D: [string, SizeSpec][] = [['', { min: 4.2, pref: 5.0, max: 6.0 }], ['t', { min: 5.0, pref: 6.0, max: 7.0 }]];
  for (const pl of plans) {
    const living: Tok[] = pl.kitchen === 'WK' ? ['WK'] : ['W', 'KE'];
    const ctag = pl.kitchen === 'WK' ? 'X' : 'K';
    for (const frontBeds of subsets(pl.beds)) {
      const legBeds = pl.beds.filter((b) => !frontBeds.includes(b));
      // Spange behind the facade rooms: none, Diele only, Diele with Bad or Abstellraum
      for (const sp of [[], ['D'], ['D', 'BA'], ['D', 'AB']] as Tok[][]) {
        const legRest = [...legBeds, ...(['D', 'BA', 'AB'] as Tok[]).filter((t) => !sp.includes(t))];
        for (const frontO of orders([...living, ...frontBeds])) for (const spO of sp.length ? orders(sp) : [[]]) for (const legO of perms(legRest)) {
          for (const [fk, fd] of FRONT_D) {
            const leg = ['VN', ...legO] as Tok[];
            const id = `ZB-${pl.ut}-L${ctag}-${code(frontO)}-${code(spO) || '0'}-${code(leg)}${fk}`;
            const rules: GRule[] = sp.length
              ? [
                  split('U', 'across', 'fixed', [['BAND', { min: fd.min! + 1.2, pref: fd.pref! + 1.4, max: fd.max! + 1.8 }], ['LEG', S.rest(2.8)]], 'Band an der Fassade, dahinter das Bein neben dem Kern', ['C-H1']),
                  split('BAND', 'across', 'fixed', [['FRONT', fd], ['SP', S.rest(1.2)]], 'Aufenthaltsräume an der Fassade, Spange dahinter', ['C-S9', 'C-H1']),
                  band('SP', spO, 'Spange: Diele bis an die Aufenthaltsräume (C-H1)'),
                ]
              : [split('U', 'across', 'fixed', [['FRONT', fd], ['LEG', S.rest(2.8)]], 'Aufenthaltsräume an der Fassade, dahinter das Bein neben dem Kern', ['C-S9', 'C-H1'])];
            rules.push(
              band('LEG', leg, 'Bein neben dem Kern: Kerbe des Podests, Diele am Eingang, Nebenräume, Zimmer an der Stirnfassade'),
              band('FRONT', frontO, 'Aufenthaltsräume an der Fassade (C-S9)'),
              voidRule('VN'),
              ...leaves(pl.kitchen, pl.contract),
            );
            const label = `${ZI[pl.ut]} im L-Feld am Kern: Fassade ${names(frontO)}${sp.length ? `; Spange ${names(spO)}` : ''}; Bein ${names(leg)}${fk ? ' (tiefes Band)' : ''}`;
            out.push(pattern(id, pl.ut, 'DIELE_MITTELZONE', ['L'], "ctx.kind == 'L' && ctx.voids == 1", rules, pl.contract, label));
          }
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// 'W' Durchwohnen: durchgesteckte Wohnküche über die ganze Tiefe (Nutzer 07.12.2026)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Width of the part beside the through living column (the living column takes the rest, min 3,6 m – Referenzen 3,6–5 m,
 * beobachtet bis 6,4 m): compact (rooms at their target size) or wide (the living column stays narrower).
 */
const WKC_W: [string, SizeSpec][] = [
  ['', { min: 4.5, pref: 6.0, max: 7.5 }],
  ['b', { min: 5.5, pref: 7.0, max: 8.5 }],
];

/**
 * The through column: Wohnküche from facade to facade; with the open plan W+KE the living part at the day facade and
 * kitchen/dining at the rear facade; optionally a loggia over the column width at the day facade.
 */
function throughColumns(kitchen: 'WK' | 'W+KE'): { key: string; de: string; rules: GRule[]; loggia: boolean }[] {
  const lo = room('LO', 'FREISITZ', 'f', 'Loggia vor dem Wohnraum über die Spaltenbreite (B-10)', ['B-10']);
  if (kitchen === 'WK') {
    return [
      { key: 'x', de: 'Wohnküche durchgesteckt', loggia: false, rules: [split('WKC', 'across', 'fixed', [['WK', S.rest(8.0)]], 'Wohnküche von Fassade zu Fassade (Durchwohnen)', ['C-S9'])] },
      { key: 'xg', de: 'Wohnküche durchgesteckt, Loggia an der Tagfassade', loggia: true, rules: [split('WKC', 'across', 'fixed', [['LO', LOGGIA_DEPTH_FIXED], ['WK', S.rest(6.0)]], 'Loggia an der Tagfassade, Wohnküche durchgesteckt dahinter', ['C-S9', 'B-10']), lo] },
    ];
  }
  return [
    { key: 'w', de: 'Wohnen an der Tagfassade, Kochen/Essen an der Rückfassade, durchgesteckt', loggia: false, rules: [split('WKC', 'across', 'fixed', [['W', S.rest(4.0)], ['KE', S.kuecheEssen()]], 'Wohnen zur Tagseite, Kochen/Essen zur Rückseite, offen durchgesteckt (D-07)', ['C-S9', 'D-07'])] },
    {
      key: 'wg',
      de: 'Loggia neben dem Wohnen an der Tagfassade, Kochen/Essen an der Rückfassade, durchgesteckt',
      loggia: true,
      rules: [
        split('WKC', 'across', 'fixed', [['LOB', LOGGIA_DEPTH_FIXED], ['W', S.rest(2.4)], ['KE', S.kuecheEssen()]], 'Band mit Loggia und Wohnen an der Tagfassade, Wohnen, Kochen/Essen zur Rückseite (D-07, B-10)', ['C-S9', 'D-07', 'B-10']),
        split('LOB', 'along', 'mirrorable', [['LO', { min: 2.25, pref: 2.75, max: 3.25 }], ['WA', S.rest(1.5)]], 'Loggia über einen Teil der Breite, daneben das Wohnen mit Fenster (B-10, C-S9)', ['B-10', 'C-S9']),
        room('WA', 'WOHNEN', 'w', 'Wohnen neben der Loggia an der Tagfassade (Teil des L)', ['C-S9']),
        lo,
      ],
    },
  ];
}

function durchwohnen(): Cand[] {
  const out: Cand[] = [];
  const plans: { ut: UnitTypeKey; kitchen: 'WK' | 'W+KE'; contract: UnitPattern['contract']; beds: Tok[] }[] = [
    { ut: '2Zi', kitchen: 'WK', contract: C2_WK, beds: ['SL'] },
    { ut: '2Zi', kitchen: 'W+KE', contract: C2_KE_W, beds: ['SL'] },
    { ut: '3Zi', kitchen: 'WK', contract: C3_WK, beds: ['SL', 'Z1'] },
    { ut: '3Zi', kitchen: 'W+KE', contract: C3_HUB, beds: ['SL', 'Z1'] },
    { ut: '3Zi', kitchen: 'WK', contract: C3_WK_AZ, beds: ['SL', 'Z1'] },
  ];
  /** Diele als Gang vom Eingang bis in den durchgesteckten Wohnraum: schmal, damit sie keine Restfläche wird */
  const DIELE_GANG: [string, SizeSpec][] = [['', { min: 1.3, pref: 1.6, max: 2.0 }], ['b', { min: 1.8, pref: 2.2, max: 2.6 }]];
  for (const pl of plans) {
    const ctag = pl.contract === C3_WK_AZ ? 'A' : pl.kitchen === 'WK' ? 'X' : 'K';
    // the part beside the through column: Diele from the entry to the living column in the middle, the bedrooms and wet
    // rooms at both facades along it (Bad and Abstellraum to the rear or beside a bedroom at the day facade)
    for (const dayBeds of subsets(pl.beds)) {
      const nightBeds = pl.beds.filter((b) => !dayBeds.includes(b));
      // Bad am Eingang neben der Diele (am Schacht der Eingangswand) oder an der Rückseite; keine Nassräume an der
      // Tagfassade (Entwurfsregel wetDay)
      for (const abDay of [false, true]) for (const bathMid of [true, false]) {
        const day: Tok[] = [...dayBeds, ...(abDay ? ['AB' as Tok] : [])];
        const night: Tok[] = [...nightBeds, ...(abDay ? [] : ['AB' as Tok]), ...(bathMid ? [] : ['BA' as Tok])];
        if (!day.some((t) => t === 'SL' || t === 'Z1') && !night.some((t) => t === 'SL' || t === 'Z1')) continue;
        if (!day.length || !night.length) continue;
        for (const dayO of orders(day)) for (const nightO of orders(night)) for (const col of throughColumns(pl.kitchen)) for (const [wk, w] of WKC_W) for (const [dk, dh0] of DIELE_GANG) {
          // Bad am Eingang: in der inneren Ecke der Tagseite an der Eingangswand, dort liegt der Schacht neben der
          // Wohnungstür; zur Fassade hin verlängert sich das erste Tagzimmer (L) – kein Nassraum an der Tagfassade
          const first = dayO[0]!;
          if (bathMid && first !== 'SL' && first !== 'Z1') continue;
          // Loggia über die ganze Spaltenbreite nur bei breiter Spalte (≥ 4,5 m), sonst verdunkelt sie den Wohnraum
          // (Recherche 07.12.2026, Jurykritik an eingezogenen Loggien vor dem ganzen Wohnraum)
          if (col.key === 'xg' && wk) continue;
          const id = `ZB-${pl.ut}-W${ctag}-${col.key}${wk}-${code(dayO)}-${code(nightO)}-${bathMid ? `e${dk}` : `g${dk}`}`;
          const front = (side: 'RA' | 'RB'): GRule =>
            bathMid
              ? split(side, 'along', 'fixed', [['BC', { min: 2.6, pref: 3.0, max: 3.6 }], ['DAY', S.rest(0)]], 'Tagseite: an der Eingangswand Bad hinter dem ersten Zimmer, daneben die Räume an der Tagfassade (C-H8, C-S9)', ['C-H8', 'C-S9'], { guard: "box.touches('S')", id: `${side}:front` })
              : split(side, 'along', 'fixed', [['DAY', S.rest(0)]], 'Teil an der Tagseite', ['C-S9'], { guard: "box.touches('S')", id: `${side}:front` });
          const rules: GRule[] = [
            split('U', 'along', 'mirrorable', [['R', w], ['WKC', S.rest(3.6)]], 'Durchgesteckter Wohnraum über die ganze Tiefe neben den Individualräumen (Durchwohnen)', ['C-S9', 'A-12']),
            anchor('R', 'entry', 'D', S.rest(0), dh0, ['RA', 'RB'], 'Diele als Gang vom Eingang bis in den durchgesteckten Wohnraum (C-H1)', ['C-H1', 'D-01']),
            ...(bathMid
              ? [
                  split('BC', 'across', 'fixed', [['BF', S.rest(1.2)], ['BA', STACK.bad]], 'Bad an der Diele und am Schacht der Eingangswand, zur Fassade das erste Zimmer (C-H8)', ['C-H8', 'C-H1']),
                  first === 'SL' ? room('BF', 'SCHLAFEN', 's', 'Schlafen an der Fassade vor dem Bad (Teil des L)', ['D-05']) : room('BF', 'ZIMMER', 'z1', 'Zimmer an der Fassade vor dem Bad (Teil des L)'),
                ]
              : []),
            front('RA'),
            split('RA', 'along', 'fixed', [['NIGHT', S.rest(0)]], 'Teil an der Rückseite', ['D-05'], { guard: "!box.touches('S')", id: 'RA:back' }),
            front('RB'),
            split('RB', 'along', 'fixed', [['NIGHT', S.rest(0)]], 'Teil an der Rückseite', ['D-05'], { guard: "!box.touches('S')", id: 'RB:back' }),
            band('DAY', dayO, 'Räume an der Tagfassade entlang der Diele (C-S9)'),
            band('NIGHT', nightO, 'Räume an der Rückfassade entlang der Diele (D-05, C-H8)'),
            ...col.rules,
            ...leaves(pl.kitchen, pl.contract).filter((r) => !(col.loggia && r.lhs === 'LO')),
          ];
          const label = `${ZI[pl.ut]} Durchwohnen: ${col.de}${wk ? ' (breit)' : ''}; ${bathMid ? 'Bad am Eingang, ' : ''}Diele als Gang vom Eingang in den Wohnraum${dk ? ' (breit)' : ''}; Tagseite ${names(dayO)}, Rückseite ${names(nightO)}`;
          out.push(pattern(id, pl.ut, 'DURCHWOHNEN', ['dual', 'corner', 'head', 'L'], `${SIDE_ENTRY} && ctx.width >= 7.5`, rules, pl.contract, label));
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// 'K' innenliegender Kern: Nassräume als Block in der Mitte, Wohnküche fließt um den Kern (Nutzer 07.12.2026)
// ---------------------------------------------------------------------------------------------------------------------

/** Core blocks in the middle zone (row along the zone, both rooms reach the zone's long sides). */
function coreRows(toks: Tok[]): { key: string; de: string; rules: GRule[] }[] {
  const out: { key: string; de: string; rules: GRule[] }[] = orders(toks).map((o) => ({ key: `r${code(o)}`, de: `Kern ${names(o)}`, rules: [band('CORE', o, 'Installationskern in der Mitte, frei von den Fassaden (C-H8)')] }));
  if (toks.length === 2) {
    out.push({
      key: 's',
      de: `Kern ${names(toks)} gestapelt`,
      rules: [split('CORE', 'across', 'mirrorable', [[toks[0]!, STACK.bad], [toks[1]!, S.rest(0.8)]], 'Kern: Nassräume gestapelt (C-H8)', ['C-H8', 'B-09'])],
    });
  }
  return out;
}

/**
 * Plans of the core family: 2 Zi without a Flur – the Diele reaches Schlafen and the stacked core, the Wohnküche wraps the
 * core; 3 Zi and 4 Zi with a Flur behind the core along the night band (C3_WK_FL, C4_WK) – Diele → Flur →
 * Individualräume, Wohnküche on the other side of the core. (Zimmer an der Wohnküche, C3_WK_AZ, is a template variant
 * the standard library does not certify.)
 */
function kern(): Cand[] {
  const out: Cand[] = [];
  const plans: { ut: UnitTypeKey; contract: UnitPattern['contract']; flur: boolean; day: Tok[][]; night: Tok[][]; core: Tok[] }[] = [
    { ut: '2Zi', contract: C2_WK, flur: false, day: [['WK']], night: [['SL']], core: ['BA', 'AB'] },
    // Zimmer an der Wohnküche: das Zimmer geht vom Wohnraum ab, der den Kern umfließt
    { ut: '3Zi', contract: C3_WK_AZ, flur: false, day: [['WK'], ['WK', 'Z1']], night: [['SL', 'Z1'], ['SL']], core: ['BA', 'AB'] },
    { ut: '3Zi', contract: C3_WK_FL, flur: true, day: [['WK']], night: [['SL', 'Z1']], core: ['BA', 'AB'] },
    { ut: '4Zi', contract: C4_WK, flur: true, day: [['WK']], night: [['SL', 'Z1', 'Z2']], core: ['WC', 'BA', 'AB'] },
  ];
  const wkm = room('WKM', 'WOHNKUECHE', 'k+e+w', 'Wohnküche neben dem Kern (Teil des L, Kochzeile an der Kernwand)', ['C-S9']);
  for (const pl of plans) {
    const four = pl.ut === '4Zi';
    for (const d0 of pl.day) for (const n0 of pl.night) {
      // every bedroom in exactly one band
      const beds = [...d0, ...n0].filter((t) => t !== 'WK');
      if (new Set(beds).size !== beds.length || beds.length !== Number(pl.ut[0]) - 1) continue;
      for (const dayO0 of orders(d0)) for (const dayO of withLoggia([dayO0])) for (const nightO of orders(n0)) for (const core of coreRows(pl.core)) for (const atWall of [false, true]) {
        for (const [hk, h] of [['', { min: 2.4, pref: 2.9, max: 3.6 }], ['t', { min: 3.0, pref: 3.5, max: 4.2 }]] as [string, SizeSpec][]) {
          const ctag = pl.flur ? 'F' : pl.contract === C3_WK_AZ ? 'A' : 'X';
          const id = `ZB-${pl.ut}-K${ctag}${atWall ? 'T' : ''}-${code(dayO)}-${code(nightO)}-${core.key}${hk}`;
          // freistehend: Diele | Kern | Wohnküche (die Wohnküche umfließt den Kern); angelehnt an die Treppenhauswand
          // (Recherche R3, Gmür & Geschwentner / Streich): am Eingang Diele und Nassraumreihe nebeneinander, beide an der
          // Wand mit dem Schacht, daneben die Wohnküche in der Mittelzone
          if (atWall && !core.key.startsWith('r')) continue;
          const midKids: [SymbolId, SizeSpec][] = atWall
            ? [['EC', { min: 2.2, pref: 3.0, max: 4.2 }], ['WKM', S.rest(2.4)]]
            : [['D', S.diele()], ['CORE', { min: 2.2, pref: 2.8, max: four ? 5.0 : 3.8 }], ['WKM', S.rest(2.4)]];
          const atWallRules: GRule[] = atWall
            ? [
                split('EC', 'across', 'mirrorable', [['D', S.rest(1.2)], ['CORE', { min: 1.6, pref: 2.2, max: 2.6 }]], 'Am Eingang: Diele und Nassraumreihe nebeneinander an der Wand mit dem Schacht (C-H1, C-H8)', ['C-H1', 'C-H8']),
              ]
            : [];
          const rules: GRule[] = [
            anchor('U', 'entry', 'MID', S.rest(0), h, ['RA', 'RB'], 'Mittelzone am Eingang mit dem Kern (C-H1, D-01)', ['C-H1', 'D-01', 'A-12']),
            split('RA', 'along', 'fixed', [['DAY', S.rest(0)]], 'Teil an der Tagseite', ['C-S9'], { guard: "box.touches('S')", id: 'RA:front' }),
            split('RA', 'along', 'fixed', [['NIGHT', S.rest(0)]], 'Teil an der Rückseite', ['D-05'], { guard: "!box.touches('S')", id: 'RA:back' }),
            split('RB', 'along', 'fixed', [['DAY', S.rest(0)]], 'Teil an der Tagseite', ['C-S9'], { guard: "box.touches('S')", id: 'RB:front' }),
            split('RB', 'along', 'fixed', [['NIGHT', S.rest(0)]], 'Teil an der Rückseite', ['D-05'], { guard: "!box.touches('S')", id: 'RB:back' }),
            split('MID', 'along', 'mirrorable', midKids, atWall ? 'Mittelzone: Diele am Eingang, Wohnküche, Installationskern an der Trennwand (C-H1, C-H8)' : 'Mittelzone: Diele am Eingang, Installationskern, die Wohnküche umfließt den Kern (C-H1, C-H8)', ['C-H1', 'C-H8']),
            ...atWallRules,
            ...core.rules,
            band('DAY', dayO, 'Wohnküche an der Tagfassade, über dem Kern bis in die Mittelzone (C-S9)'),
            ...(pl.flur
              ? [split('NIGHT', 'across', 'fixed', [['FL', S.flur()], ['NB', S.rest(2.8)]], 'Flur hinter dem Kern, Individualräume an der Rückfassade (D-05)', ['D-05', 'C-H1']), band('NB', nightO, 'Individualräume an der Rückfassade am Flur (D-05)')]
              : [band('NIGHT', nightO, 'Individualräume an der Rückfassade (D-05)')]),
            ...leaves('WK', pl.contract),
            wkm,
          ];
          const label = `${ZI[pl.ut]} mit innenliegendem Kern: ${core.de} ${atWall ? 'an der Treppenhauswand neben der Diele, die Wohnküche umfließt ihn' : 'frei zwischen Diele und Wohnküche, die Wohnküche umfließt ihn'}${pl.flur ? ', Flur dahinter zu den Individualräumen' : ''}; Tagseite ${names(dayO)}, Rückseite ${names(nightO)}${hk ? ' (tiefe Mittelzone)' : ''}`;
          out.push(pattern(id, pl.ut, 'RING', ['dual', 'corner', 'head', 'L'], four ? `${SIDE_ENTRY} && ctx.width >= 9.0` : `${SIDE_ENTRY} && ctx.width >= 7.0`, rules, pl.contract, label));
        }
      }
    }
  }
  return out;
}


/**
 * Wohnhalle (Nutzer 08.12.2026 „Wohnhalle first“; Swiss Dwellings v3: alle Zimmer vom Wohnraum, rund 8 % von 25.565
 * Wohnungen, meist Entrée offen zur Halle). In DE regelkonform über die Esshalle 'e' als Verteiler (C-H2 verbietet
 * Wohnen–Schlafen; Verträge C2/C3_HALLE, Vorlagenvariante 'wohnhalle'); die Halle ist immer offen zum Wohnen und über
 * dieses belichtet (engine/roomCost, engine/constraints).
 *
 * Feste Reihenfolge – der Musterrahmen legt den seitlichen Eingang immer nach W (x = 0), und der Generator stimmt die
 * Breiten verschiedener Bänder nicht aufeinander ab: Diele am Eingang, daneben die Esshalle als flacher Streifen über die
 * übrige Breite der Mittelzone, sodass jeder Raum der beiden Fassadenbänder hinter der Diele sicher an der Halle liegt;
 * an der Rückfassade das Bad genau über der Diele (Tageslichtbad), an der Tagfassade der Abstellraum unter der Diele.
 * Die Küche liegt offen an der Halle in einem der Bänder, nie direkt neben Bad oder Abstellraum. (4 Zi: WC und Bad
 * finden so nicht beide Platz an der Diele – nicht im Baukasten.)
 */
function halle(): Cand[] {
  const out: Cand[] = [];
  const axiom = (h: SizeSpec): GRule[] => [
    anchor('U', 'entry', 'MID', S.rest(0), h, ['RA', 'RB'], 'Mittelzone am Eingang: Diele und Esshalle (C-H1, D-01)', ['C-H1', 'D-01', 'A-12']),
    split('RA', 'along', 'fixed', [['DAY', S.rest(0)]], 'Teil an der Tagseite', ['C-S9'], { guard: "box.touches('S')", id: 'RA:front' }),
    split('RA', 'along', 'fixed', [['NIGHT', S.rest(0)]], 'Teil an der Rückseite', ['D-05'], { guard: "!box.touches('S')", id: 'RA:back' }),
    split('RB', 'along', 'fixed', [['DAY', S.rest(0)]], 'Teil an der Tagseite', ['C-S9'], { guard: "box.touches('S')", id: 'RB:front' }),
    split('RB', 'along', 'fixed', [['NIGHT', S.rest(0)]], 'Teil an der Rückseite', ['D-05'], { guard: "!box.touches('S')", id: 'RB:back' }),
  ];
  const fixedBand = (lhs: SymbolId, toks: Tok[], why: string): GRule => {
    const restTok = REST_RANK.find((t) => toks.includes(t))!;
    return split(lhs, 'along', 'fixed', toks.map((t) => [t, t === restTok ? S.rest(REST_MIN[t]) : SIZE[t]] as [SymbolId, SizeSpec]), why, ['C-S9', 'D-05']);
  };
  const perms = (xs: Tok[]): Tok[][] => (xs.length <= 1 ? [xs] : xs.flatMap((x, i) => perms([...xs.slice(0, i), ...xs.slice(i + 1)]).map((r) => [x, ...r])));
  // Hallenstreifen: flach, damit die Halle eine Esshalle bleibt (Fläche mit Zuschlag, roomCost)
  const H: [string, SizeSpec][] = [['', { min: 2.0, pref: 2.4, max: 3.0 }], ['t', { min: 2.6, pref: 3.0, max: 3.6 }]];
  const plans: { ut: UnitTypeKey; contract: UnitPattern['contract']; beds: Tok[] }[] = [
    { ut: '2Zi', contract: C2_HALLE, beds: ['SL'] },
    { ut: '3Zi', contract: C3_HALLE, beds: ['SL', 'Z1'] },
  ];
  for (const pl of plans) {
    // an der Tagfassade neben dem Wohnen: kein oder ein Individualraum
    for (const ex of [[], ...pl.beds.map((b) => [b])] as Tok[][]) {
      const nightBeds = pl.beds.filter((b) => !ex.includes(b));
      for (const ko of ['day', 'night'] as const) {
        const dayRest: Tok[] = ['W', ...ex, ...(ko === 'day' ? ['KO' as Tok] : [])];
        const nightRest: Tok[] = [...nightBeds, ...(ko === 'night' ? ['KO' as Tok] : [])];
        if (!nightRest.length) continue;
        // neben Abstellraum und Bad ein breiter Raum, damit die Küche sicher an der Halle liegt
        for (const d of perms(dayRest).filter((o) => o[0] !== 'KO')) for (const n of perms(nightRest).filter((o) => o[0] !== 'KO')) {
          const dayO: Tok[] = ['AB', ...d];
          const nightO: Tok[] = ['BA', ...n];
          for (const [hk, h] of H) {
            const id = `ZB-${pl.ut}-HF-${code(dayO)}-${code(nightO)}${hk}`;
            const rules: GRule[] = [
              ...axiom(h),
              split('MID', 'along', 'fixed', [['D', { min: 1.8, pref: 2.4, max: 3.0 }], ['HE', S.rest(2.6)]], 'Mittelzone: Diele am Eingang, daneben die Esshalle über die übrige Breite (C-H1)', ['C-H1']),
              fixedBand('DAY', dayO, 'Abstellraum an der Diele, Wohnen offen zur Halle an der Tagfassade (C-S9)'),
              fixedBand('NIGHT', nightO, 'Tageslichtbad über der Diele, Individualräume mit Tür zur Halle an der Rückfassade (D-05, C-H8)'),
              ...leaves('W+KE', pl.contract),
            ];
            const label = `${ZI[pl.ut]} Wohnhalle: Diele am Eingang offen in die Esshalle, Tageslichtbad über der Diele, Zimmer mit Tür zur Halle; Tagseite ${names(dayO)}, Rückseite ${names(nightO)}${hk ? ' (tiefe Halle)' : ''}`;
            out.push(pattern(id, pl.ut, 'HALLE', ['dual', 'corner', 'head', 'L'], `${SIDE_ENTRY} && ctx.width >= 7.5`, rules, pl.contract, label));
          }
        }
      }
    }
  }
  return out;
}

/** All candidates of the Baukasten (deterministic, sorted by id; ids unique). */
export function baukastenCandidates(): UnitPattern[] {
  const all = [...durch(), ...rueckband(), ...lFeld(), ...durchwohnen(), ...kern(), ...halle()];
  const byId = new Map(all.map((c) => [c.id, c.pattern]));
  return [...byId.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** The candidates kept by the committed bench run (zonenBaukasten.json). */
/**
 * Pattern of the Zonenbaukasten whose contract binds only to a template variant (Zimmer an der Wohnküche, C3_WK_AZ →
 * Vorlagenvariante 'wohnflur'/'arbeitszimmer'): part of WOHNFLUR_LIBRARY, active with the option „Vorlagenvarianten“
 * (default; Nutzer 07.12.2026: Zimmer an der Wohnküche darf immer geplant werden).
 */
export function baukastenNeedsVariant(p: UnitPattern): boolean {
  return p.contract === C3_WK_AZ || p.contract === C2_HALLE || p.contract === C3_HALLE;
}

export function baukastenPatterns(): UnitPattern[] {
  const kept = new Set((baukastenJson as { kept: string[] }).kept);
  if (!kept.size) return [];
  return baukastenCandidates().filter((p) => kept.has(p.id));
}
