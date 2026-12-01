/**
 * Landesprofil MBO (Stufe 1 der Länderprofile, Nutzerentscheidung 17.11.2026): das Profil ist vollständig, belegt und
 * löst ohne Lücken auf; ein Land ohne eigenes Profil rechnet nach der MBO; SN und BY behalten ihre Texte und Werte.
 */
import { describe, expect, it } from 'vitest';
import { hasStateProfile, profileIdFor, stateLaw, stateProfileIds } from '@/core';
import { FALLBACK_STATE, LAND_IDS, type ParamKey, type StateId } from '@/model';
import { loadBundledData, loadStateProfiles } from './loader';
import { INFORMATIONAL_PROFILE_KEYS, PARAM_KEYS, PARAM_MAP, mappedProfileKeys } from './paramMap';
import { resolveProfile } from './profile';

const D = loadBundledData();
const SP = D.stateProfiles as unknown as Record<string, Record<string, { value: unknown; ref: string; url?: string; verified: boolean; level?: string; note?: string }>>;
const MBO = SP['MBO']!;
const basis = MBO['legalBasis']!.value as { assumptions: Record<string, string>; notApplicable: Record<string, string>; status: string };

describe('Profil MBO in state-profiles.json', () => {
  it('steht als Block in den Daten; ausgeliefert sind SN, BY, MBO und seit 29.11.2026 die übrigen 14 Länder', () => {
    expect(stateProfileIds()).toEqual(['SN', 'BY', 'MBO', 'BW', 'BE', 'BB', 'HB', 'HH', 'HE', 'MV', 'NI', 'NW', 'RP', 'SL', 'ST', 'SH', 'TH']);
    expect(FALLBACK_STATE).toBe('MBO');
    expect(hasStateProfile('MBO')).toBe(true);
  });

  it('hat jeden Parameter, den SN oder BY haben – als Wert oder als begründete Ausnahme', () => {
    const wanted = [...new Set([...Object.keys(SP['SN']!), ...Object.keys(SP['BY']!)])].sort();
    const missing = wanted.filter((k) => !(k in MBO) && !basis.notApplicable[k]);
    expect(missing).toEqual([]);
    // Ausnahmen sind begründet und nicht zugleich als Wert vorhanden
    for (const [k, why] of Object.entries(basis.notApplicable)) {
      expect(why.length, k).toBeGreaterThan(20);
      expect(k in MBO, k).toBe(false);
    }
    expect(Object.keys(basis.notApplicable).sort()).toEqual(['setbackBigCity', 'windowDeviation']);
  });

  it('nennt zu jedem Parameter eine Fundstelle der Mustervorschriften; Ungeprüftes trägt eine Notiz', () => {
    const unverified: string[] = [];
    for (const [k, p] of Object.entries(MBO)) {
      expect(p.ref.trim().length, `${k}.ref`).toBeGreaterThan(0);
      expect(p.ref, `${k}.ref nennt Landesrecht`).not.toMatch(/SächsBO|BayBO|GaStellV|SächsGarStellplVO/);
      if (!p.verified) {
        unverified.push(k);
        expect((p.note ?? '').length, `${k}.note`).toBeGreaterThan(20);
      }
    }
    // stairGeometryDIN18065 und din18040_2 bleiben gemeinsame Parameter (Normen, kein Musterrecht)
    expect(unverified).toEqual(['interiorStairwellGK4']);
    // Rechtswerte zitieren MBO, M-GarVO, MVV TB oder MHHR
    for (const k of ['setback', 'rescueWindow', 'barrierFreeRule', 'maxEscapeDistance', 'elevatorRequiredAbove']) expect(MBO[k]!.ref, k).toMatch(/MBO/);
    expect(MBO['parkingFahrgassen']!.ref).toMatch(/M-GarVO/);
    expect(MBO['din18040Adoption']!.ref).toMatch(/MVV TB/);
  });

  it('trägt die nachgeschlagenen Werte der MBO 09/2024', () => {
    const v = (k: string) => MBO[k]!.value as Record<string, unknown>;
    expect(v('setback')).toMatchObject({ factor: 0.4, min: 3, factorGE_GI: 0.2 });               // § 6 Abs. 5
    expect(v('minClearHeight')).toMatchObject({ height: 2.4, appliesToResidentialGK1_2: false }); // § 47 Abs. 1
    expect(v('atticClearHeight')).toMatchObject({ height: 2.2, minShareOfArea: 0.5 });
    expect(v('rescueWindow')).toMatchObject({ minClearWidth: 0.9, minClearHeight: 1.2, maxSillAboveFloor: 1.2 }); // § 37 Abs. 5
    expect(v('barrierFreeRule')).toMatchObject({ oneThirdIfElevator: false, washingMachineSpace: false });        // § 50 Abs. 1
    expect(v('playground')).toMatchObject({ statutory: true, triggerUnitsAbove: 3 });             // § 8 Abs. 2
    expect(MBO['openWalkwayDeadEnd15mApplies']!.value).toBe(false);                               // § 36 Abs. 3 S. 5
    expect(MBO['stairwellTopSmokeVentAlwaysIf']!.value).toBe('GK 5');                             // § 35 Abs. 8 S. 3
    expect(MBO['ladderRescueConcernsClause']!.value).toBe('Sonderbauten only');                   // § 33 Abs. 3 S. 2
    expect(MBO['hochhausAbove']!.value).toBe(22);
    expect(MBO['elevatorRequiredAbove']!.value).toBe(13);
    expect(v('maxEscapeDistance')['distance']).toBe(35);
    expect((v('parkingFahrgassen')['deg90'] as Record<string, number>)['w2.50']).toBe(5.5);      // § 5 Abs. 2 M-GarVO
  });

  it('weist Annahmen aus statt Werte zu erfinden (Stellplätze, Förderung, Satzungen)', () => {
    expect(MBO['parking']!.value).toMatchObject({ statutory: false, withoutStatute: null, assumedCarPerUnit: 1 });
    expect(basis.assumptions['parking']).toMatch(/ANNAHME/);
    expect(MBO['subsidy']!.value).toEqual({});
    expect(basis.assumptions['subsidy']).toMatch(/keine Förderregeln/);
    expect(MBO['municipal']!.value).toEqual({});
    expect(basis.status).toMatch(/kein geltendes Recht/);
  });

  it('kennt nur bekannte Schlüssel (kein „Unbekannter Profilschlüssel“)', () => {
    const known = new Set([...mappedProfileKeys(), ...INFORMATIONAL_PROFILE_KEYS]);
    expect(Object.keys(MBO).filter((k) => !known.has(k))).toEqual([]);
  });
});

describe('Profilauflösung nach MBO', () => {
  const p = resolveProfile(D.rules, D.stateProfiles, { state: 'MBO', funding: 'free', mode: 'standard' });

  it('löst ohne Lücken auf und nennt im Bericht, dass es kein Landesrecht ist, samt Annahmen', () => {
    expect(p.state).toBe('MBO');
    expect(p.gaps).toEqual([]);
    expect(p.warnings_de.filter((w) => /Unbekannter Profilschlüssel|unerwarteten Typ/.test(w))).toEqual([]);
    expect(p.warnings_de.some((w) => /Profil MBO: .*kein geltendes Recht/.test(w))).toBe(true);
    expect(p.warnings_de.some((w) => /ANNAHME im Profil MBO \(parking\)/.test(w))).toBe(true);
    expect(p.warnings_de.some((w) => /ANNAHME im Profil MBO \(subsidy\): keine Förderregeln/.test(w))).toBe(true);
  });

  it('zitiert in keinem Rechtsparameter SächsBO oder BayBO', () => {
    const law = PARAM_KEYS.filter((k) => PARAM_MAP[k].category === 'law');
    const foreign = law.filter((k) => /SächsBO|BayBO/.test((p.params as Record<ParamKey, { ref: string } | undefined>)[k]?.ref ?? ''));
    expect(foreign).toEqual([]);
    expect(p.params['law.deviationProcedure']?.ref).toBe('§ 67 MBO');
    expect(p.params['law.escape.maxDistance']?.ref).toBe('§ 35 Abs. 2 MBO');
    expect(p.params['law.escape.maxDistance']?.value).toBe(35);
    expect(p.params['funding.caps']?.value).toBeNull();
  });

  it('alle 16 Länder haben ein eigenes Profil; ein Land ohne Block rechnet nach der MBO und sagt es', () => {
    expect(LAND_IDS.filter((l) => !hasStateProfile(l))).toEqual([]);
    const sp = structuredClone(D.stateProfiles) as unknown as Record<string, unknown>;
    delete sp['BE'];
    const file = loadStateProfiles(sp);
    expect(profileIdFor('BE', file)).toBe('MBO');
    const q = resolveProfile(D.rules, file, { state: 'BE', funding: 'free', mode: 'standard' });
    expect(q.state).toBe('MBO');
    expect(q.hash).toBe(p.hash);
    expect(q.warnings_de[0]).toBe('Für BE liegt kein Landesprofil vor – gerechnet wird nach der Musterbauordnung (MBO).');
    expect(stateLaw('BE', file)).toMatchObject({ requested: 'BE', profile: 'MBO', fallback: true });
  });

  it('ein weiteres Land ist nur ein weiterer Block in den Daten', () => {
    const sp = structuredClone(D.stateProfiles) as unknown as Record<string, Record<string, unknown>>;
    for (const l of LAND_IDS) if (l !== 'SN' && l !== 'BY') delete sp[l];
    sp['BE'] = { ...structuredClone(sp['MBO']!), lawTexts: { value: { shortName: 'BauO Bln', escapeDistance: '§ 35 Abs. 2 BauO Bln' }, ref: '-', verified: true } };
    const file = loadStateProfiles(sp);
    expect(stateProfileIds(file)).toEqual(['SN', 'BY', 'MBO', 'BE']);
    const be = stateLaw('BE', file);
    expect(be).toMatchObject({ profile: 'BE', fallback: false });
    expect(be.texts.shortName).toBe('BauO Bln');
    expect(be.texts.escapeDistance).toBe('§ 35 Abs. 2 BauO Bln');
    expect(resolveProfile(D.rules, file, { state: 'BE', funding: 'free', mode: 'standard' }).state).toBe('BE');
  });
});

describe('SN und BY unverändert', () => {
  it('Fundstellentexte der Meldungen sind wortgleich mit den früher fest verdrahteten', () => {
    expect(stateLaw('SN').texts).toMatchObject({
      shortName: 'SächsBO', setbackDepth: '§ 6 Abs. 5 S. 1 SächsBO', setbackStreetCentre: '§ 6 Abs. 2 SächsBO', setbackBoundaryWall: '§ 6 Abs. 1 S. 3 SächsBO',
      deviation: '§ 67 SächsBO', escapeDistance: '§ 35 Abs. 2 SächsBO', playground: '§ 8 Abs. 2 SächsBO (> 3 WE)',
      secondStair: '§ 33 Abs. 1 SächsBO / Art. 31 Abs. 1 BayBO', safetyStairwell: '§ 33 Abs. 2 S. 3 SächsBO / Art. 31 Abs. 2 S. 3 BayBO',
      innerCornerFirewall: '§ 30 Abs. 6 SächsBO / Art. 28 Abs. 6 BayBO', openWalkwayDeadEnd: '§ 36 Abs. 3 S. 5 SächsBO',
      parkingRangeNote: 'VwVSächsBO: Richtzahl 1–2 je WE – gerechnet mit dem unteren Wert, die Bauaufsicht kann mehr fordern',
    });
    expect(stateLaw('BY').texts).toMatchObject({
      shortName: 'BayBO', setbackDepth: 'Art. 6 Abs. 5 S. 1 BayBO', setbackStreetCentre: 'Art. 6 Abs. 2 BayBO', setbackBoundaryWall: 'Art. 6 Abs. 1 S. 3 BayBO',
      deviation: 'Art. 63 BayBO', escapeDistance: 'Art. 33 Abs. 2 BayBO', playground: 'BayBO: nur mit Gemeindesatzung (> 5 WE)',
      secondStair: '§ 33 Abs. 1 SächsBO / Art. 31 Abs. 1 BayBO', safetyStairwell: '§ 33 Abs. 2 S. 3 SächsBO / Art. 31 Abs. 2 S. 3 BayBO',
      innerCornerFirewall: '§ 30 Abs. 6 SächsBO / Art. 28 Abs. 6 BayBO', openWalkwayDeadEnd: '', parkingRangeNote: '',
    });
  });

  it('Zahlen der früheren Weichen: Abstandsfläche, Spielplatz, Fahrgasse, Stichweg auf offenen Gängen', () => {
    expect(stateLaw('SN')).toMatchObject({ setback: { factor: 0.4, minM: 3 }, playgroundStatutory: true, aisle90M: 5.5, openWalkwayDeadEndM: 15, fallback: false });
    expect(stateLaw('BY')).toMatchObject({ setback: { factor: 0.4, minM: 3 }, playgroundStatutory: false, aisle90M: 6, openWalkwayDeadEndM: null, fallback: false });
    expect(stateLaw('MBO')).toMatchObject({ setback: { factor: 0.4, minM: 3 }, playgroundStatutory: true, aisle90M: 5.5, openWalkwayDeadEndM: null, fallback: false });
  });

  it('SN und BY wiederholen keine gemeinsamen Parameter (ihre Auflösung ist die bisherige)', () => {
    const common = new Set(Object.keys(SP['common']!).filter((k) => k !== 'lawTexts'));
    for (const s of ['SN', 'BY']) expect(Object.keys(SP[s]!).filter((k) => common.has(k)), s).toEqual([]);
    for (const s of ['SN', 'BY'] as StateId[]) {
      const r = resolveProfile(D.rules, D.stateProfiles, { state: s, funding: 'free', mode: 'standard' });
      expect(r.gaps).toEqual([]);
      expect(r.warnings_de).toEqual([]);
    }
  });
});
