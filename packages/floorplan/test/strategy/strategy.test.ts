/**
 * Strategie-Engine (RFC 015, design/strategie-engine.md §13.1/§13.2): Katalog-Ladegate, Bedingungs-Compiler
 * (dreiwertig, Randzone), Situationserkennung auf eigenen Slots, Auswahl/Kombination, Operatoren (Organisation,
 * Spitzenstaffelung, Restzuordnung mit Invarianten), „Warum?“-Sätze. Nur eigene Geometrie, kein Schweizer Plan.
 * (Liegt unter test/, weil die Slot-Bausteine aus gen/unit/__tests__ kommen – gen/strategy ist L3.5.)
 */
import { describe, expect, it } from 'vitest';
import type { CertifiedInstance, GraphInstance, Polygon, RoomRect, UnitDerivation } from '@/model';
import { ctxLG, ctxPH, ctxZ2, ctxZ3 } from '../../src/gen/unit/__tests__/helpers';
import bundled from '../../src/data/derived/entwurfsstrategien.json';
import {
  acuteStaging, assignResiduals, buildRegistry, clausePhrase, evalClause, evalCondition, evidenceSentence, facadeContact, nearDelta, organisationOf,
  planStrategies, realisedBy, rejectedTrace, residualCost, residualZones, roundCount, slotSituation, strategyRegistry, strategyTrace, topologyHint,
  OPERATOR_VOCAB, TOPOLOGY_STRATEGIES, type CondNode, type ResidualZone,
} from '@/gen/strategy';

const REG = strategyRegistry();

describe('Katalog (bkgh-design-strategies/1, Projektion für den internen Testgenerator)', () => {
  it('lädt Katalog v2 vollständig; jede Strategie nutzt nur bekannte Merkmale und Operatoren', () => {
    expect(REG.version).toBeGreaterThanOrEqual(2);
    expect(REG.strategies.length).toBeGreaterThanOrEqual(50);
    expect(REG.refused).toEqual([]);
    // Fixer 1 (U1): ES-X09 (Küche nur über die Diele) ist entschärft und kein Vermeiden-Muster mehr
    expect(REG.antiPatterns.length).toBe(14);
    expect(REG.antiPatterns.map((a) => a.id)).not.toContain('ES-X09');
    expect(REG.byId.get('ES-TD01')?.operator.art).toBe('topologie');
  });

  it('Projektion ohne Studienbezug (Kritik Recht R5) und ohne Plan-Ids', () => {
    const text = JSON.stringify(bundled);
    for (const k of ['"studien"', '"studiertEinheiten"', '"qualitaet_de"', '"kritik"', '"bausteine"']) expect(text).not.toContain(k);
    expect(text).not.toMatch(/\b[0-9a-f]{32}\b/i);
    expect((bundled as { internalTest?: boolean }).internalTest).toBe(true);
  });

  it('Ladegate lehnt Einträge mit unbekanntem Operator, Merkmal oder Status ab – nicht den Katalog', () => {
    const raw = structuredClone(bundled) as { strategien: Record<string, unknown>[] };
    const a = raw.strategien[0] as { id: string; operator: { ops: string[] } };
    a.operator.ops = ['teleport'];
    const b = raw.strategien[1] as { id: string; bedingung: CondNode };
    b.bedingung = { all: [{ f: 'mondphase', op: 'eq', v: 1 }] };
    (raw.strategien[2] as { status: string }).status = 'abgelehnt';
    const reg = buildRegistry(raw);
    expect(reg.strategies.length).toBe(REG.strategies.length - 3);
    expect(reg.refused.map((r) => r.reason_de).join(' | ')).toMatch(/unbekannter Operator teleport.*unbekanntes Merkmal mondphase.*Status „abgelehnt“/);
  });

  it('Operator-Vokabular deckt jeden Katalog-Operator; umgesetzte Topologie-Strategien stehen im Katalog', () => {
    expect(OPERATOR_VOCAB.has('bandSplit')).toBe(true);
    for (const id of TOPOLOGY_STRATEGIES) expect(REG.byId.has(id), id).toBe(true);
    expect(TOPOLOGY_STRATEGIES.length).toBe(10);
  });
});

describe('Bedingungs-Compiler (§5.1, R11)', () => {
  const F = { depth_m: 10.8, frontage_m: 6.8, zimmer_de: 2, lage: 'durchgesteckt', head_slot: false, best_corner_weight: null };
  it('Randzone: Längen 10 % (≥ 0,25 m), Zählungen ohne „knapp“', () => {
    expect(nearDelta('depth_m', 11)).toBeCloseTo(1.1);
    expect(nearDelta('frontage_m', 1)).toBe(0.25);
    expect(nearDelta('min_facade_angle_deg', 10)).toBe(3);
    expect(nearDelta('zimmer_de', 3)).toBeNull();
    expect(evalClause({ f: 'depth_m', op: 'between', v: [11, 17.5] }, F).status).toBe('knapp');
    expect(evalClause({ f: 'frontage_m', op: 'ge', v: 7.5 }, F).status).toBe('knapp');
    expect(evalClause({ f: 'frontage_m', op: 'ge', v: 8.0 }, F).status).toBe('falsch');
    expect(evalClause({ f: 'zimmer_de', op: 'ge', v: 3 }, F).status).toBe('falsch');
    expect(evalClause({ f: 'best_corner_weight', op: 'ge', v: 0.5 }, F).status).toBe('unbekannt');
    expect(evalClause({ f: 'lage', op: 'in', v: ['Ecke', 'durchgesteckt'] }, F).status).toBe('wahr');
    expect(evalClause({ f: 'head_slot', op: 'is', v: true }, F).status).toBe('falsch');
  });
  it('dreiwertig: all/any mit falsch, knapp und unbekannt', () => {
    expect(evalCondition({ all: [{ f: 'lage', op: 'in', v: ['durchgesteckt'] }, { f: 'depth_m', op: 'ge', v: 10 }] }, F).status).toBe('voll');
    expect(evalCondition({ all: [{ f: 'lage', op: 'in', v: ['durchgesteckt'] }, { f: 'depth_m', op: 'ge', v: 11 }] }, F).status).toBe('eingeschraenkt');
    expect(evalCondition({ all: [{ f: 'zimmer_de', op: 'ge', v: 3 }, { f: 'depth_m', op: 'ge', v: 11 }] }, F).status).toBe('nicht');
    expect(evalCondition({ any: [{ f: 'zimmer_de', op: 'ge', v: 3 }, { f: 'best_corner_weight', op: 'ge', v: 0.5 }] }, F).status).toBe('eingeschraenkt');
    expect(evalCondition({ any: [{ f: 'zimmer_de', op: 'ge', v: 3 }, { f: 'depth_m', op: 'ge', v: 10 }] }, F).status).toBe('voll');
  });
  it('Ablehnungsgrund in Worten', () => {
    const r = evalCondition({ all: [{ f: 'frontage_m', op: 'ge', v: 8 }] }, F);
    expect(r.reason_de).toBe('Front 6,80 m < 8,00 m');
    expect(clausePhrase(evalClause({ f: 'depth_m', op: 'between', v: [11, 17.5] }, F))).toBe('Tiefe 10,80 m außerhalb 11,00 m–17,50 m (knapp)');
  });
});

describe('Situationserkennung (§4)', () => {
  it('Zweispänner durchgesteckt: Lage, Tiefe, Front, Fassadenpaar, Orientierung', () => {
    const s = slotSituation(ctxZ2('3Zi'));
    expect(s.familyKey).toBe('orthogonal|durchgesteckt');
    expect(s.features).toMatchObject({ lage: 'durchgesteckt', n_facade_sides: 2, facade_pair_angle_deg: 180, depth_m: 12.25, frontage_m: 10.75, zimmer_de: 3, access_typology: 'Zweispänner', day_facade_weight: 1, min_pair_weight: 0.4, n_acute_facade: 0, geometry_class: 'orthogonal', head_slot: false });
    expect(s.tags).toContain('tiefe:tief');
  });
  it('Punkthaus-Ecke: beste Ecke W/S, keine Kopflage', () => {
    const s = slotSituation(ctxPH('4Zi'));
    expect(s.features['lage']).toBe('Ecke');
    expect(s.bestCorner).toEqual({ sides: ['W', 'S'], weight: 0.8 });
    expect(s.features['best_corner_weight']).toBe(0.8);
  });
  it('Laubengang: Galerie wird nicht doppelt gezählt (FACADE + GALLERY auf demselben Intervall)', () => {
    const c = ctxLG('2Zi');
    const s = slotSituation(c);
    expect(s.features['facade_gallery_m']).toBe(7.5);
    expect(s.features['frontage_m']).toBe(7.5);
    expect(s.features['entrance_facade_dist_m']).toBe(0);
    expect(s.sides.find((x) => x.side === 'N')?.gallery).toBe(true);
  });
  it('Profil und Optionen fließen ein; ohne Angabe „nicht bestimmbar“', () => {
    const a = slotSituation(ctxZ3('2Zi'));
    expect(a.features['funding']).toBeNull();
    const b = slotSituation(ctxZ3('2Zi'), { funding: 'BY', noWalkThrough: 'muss', mode: 'standard', kitchenMode: 'geschlossen' });
    expect(b.features).toMatchObject({ funding: 'BY', no_walk_through: 'muss', bf_required: true, kitchen_mode: 'geschlossen', lage: 'einseitig' });
    expect(a.hash).not.toBe(b.hash);
  });
  it('deterministisch und unabhängig von der Slot-Id', () => {
    const c = ctxZ2('3Zi');
    expect(slotSituation({ ...c, slotId: 'x' }).hash).toBe(slotSituation({ ...c, slotId: 'y' }).hash);
  });
  it('Polygon-Slot: spitzer Fassadenwinkel und Restkeil (G7-artige Spitze)', () => {
    const c = ctxPH('3Zi', 10000, 10000);
    // true outline: the W facade leans outwards – 60° tip at the SW corner (wedge west of the rectilinear kernel)
    const outline: Polygon = { outer: [{ x: -5775, y: 0 }, { x: 10000, y: 0 }, { x: 10000, y: 10000 }, { x: 0, y: 10000 }] };
    const g = { outline, facadeEdges: [{ edge: 0, weight: 1 }, { edge: 3, weight: 0.6 }] };
    const s = slotSituation(c, { geometry: g });
    expect(s.features['n_acute_facade']).toBe(1);
    expect(s.features['min_facade_angle_deg']).toBeCloseTo(60, 0);
    expect(s.features['geometry_class']).toBe('polygonal');
    expect(s.residuals.length).toBe(1);
    const r = s.residuals[0] as ResidualZone;
    expect(r.tag).toBe('spitze'); // 60° at the facade tip, 30° where the wedge meets the kernel
    expect(r.side).toBe('W');
    expect(r.areaMm2 / 1e6).toBeCloseTo((5.775 * 10) / 2, 1);
    expect(r.facadeEdges).toEqual([0, 3]);
    const plan = planStrategies(s, REG, { mode: 'standard' });
    expect(plan.candidates.map((x) => x.strategyId)).toEqual(expect.arrayContaining(['ES-GE01', 'ES-GE05']));
    expect(plan.passes.map((x) => x.strategyId)).toEqual(expect.arrayContaining(['ES-GE01', 'ES-GE05']));
  });
});

describe('Auswahl und Kombination (§5)', () => {
  it('tiefer durchgesteckter Slot: TD01 anwendbar und expandiert; Ecke: EK01', () => {
    const p = planStrategies(slotSituation(ctxZ2('3Zi', 9000, 14000)), REG, { mode: 'standard' });
    expect(p.expand.map((c) => c.strategyId)).toContain('ES-TD01');
    expect(p.expand.length).toBeLessThanOrEqual(2);
    const e = planStrategies(slotSituation(ctxPH('4Zi')), REG, { mode: 'standard' });
    expect(e.expand.map((c) => c.strategyId)).toContain('ES-EK01');
    expect(e.rejected.find((r) => r.strategyId === 'ES-EK04')?.reason_de).toBe('Fassadenseiten 2 < 3');
  });
  it('Modus standard schließt Sonderlösungs-Strategien aus, sonderloesungen nimmt sie auf', () => {
    const sit = slotSituation(ctxZ2('4Zi', 12000, 15000));
    const std = planStrategies(sit, REG, { mode: 'standard' });
    const sl = planStrategies(sit, REG, { mode: 'sonderloesungen' });
    expect(std.candidates.some((c) => c.strategyId === 'ES-TB06')).toBe(false);
    expect(std.rejected.find((r) => r.strategyId === 'ES-TB06')?.reason_de).toBe('nur im Modus „Sonderlösungen“');
    expect(sl.candidates.some((c) => c.strategyId === 'ES-TB06')).toBe(true);
  });
  it('prior* = prior · fit; Expansion nach p_konform (K-04/K-12); stabil sortiert', () => {
    const p = planStrategies(slotSituation(ctxZ2('3Zi')), REG, { mode: 'sonderloesungen', k: 3 });
    for (const c of p.candidates) {
      const s = REG.byId.get(c.strategyId)!;
      expect(c.prior).toBeCloseTo(s.prior * (c.applicability === 'voll' ? 1 : 0.5), 3);
    }
    for (let i = 1; i < p.candidates.length; i++) expect(p.candidates[i - 1]!.prior).toBeGreaterThanOrEqual(p.candidates[i]!.prior);
    expect(p.expand.length).toBe(3);
    for (let i = 1; i < p.expand.length; i++) expect(p.expand[i - 1]!.pExp).toBeGreaterThanOrEqual(p.expand[i]!.pExp);
    expect(planStrategies(slotSituation(ctxZ2('3Zi')), REG, { mode: 'sonderloesungen', k: 3 })).toEqual(p);
  });
  it('anwendbare Strategien ohne Operator werden mit Grund geführt (geprüft, nicht gewählt)', () => {
    const p = planStrategies(slotSituation(ctxZ2('3Zi')), REG, { mode: 'standard' });
    expect(p.rejected.find((r) => r.strategyId === 'ES-FW02')?.reason_de).toMatch(/Operator noch nicht umgesetzt/);
    const t = rejectedTrace(p);
    expect(t?.code).toBe('STRATEGIE_GEPRUEFT');
    expect(t?.message_de).toMatch(/^Strategien geprüft, nicht gewählt: ES-/);
  });
});

const inst = (nodes: [string, string][], edges: [string, string][]): GraphInstance => ({
  id: 't', unitType: '3Zi', nodes: nodes.map(([id, type]) => ({ id, type: type as GraphInstance['nodes'][number]['type'], members: [id] })),
  accessEdges: edges.map(([a, b]) => ({ a, b, kind: a === 'ext' ? 'entrance' : 'door' })), shaftAdjacent: [], choices: {}, mergePattern: '', wlHash: '', graphSoft: 1,
});

describe('Operatoren (§6)', () => {
  it('Organisationsklassen (rules.json organisation): wohnflur > zentral > linear > dezentral', () => {
    const base: [string, string][] = [['ext', 'EXT'], ['d', 'DIELE'], ['w', 'WOHNEN'], ['k', 'KUECHE'], ['b', 'BAD'], ['s', 'SCHLAFEN'], ['z', 'ZIMMER']];
    expect(organisationOf(inst(base, [['ext', 'd'], ['d', 'w'], ['d', 'k'], ['d', 'b'], ['d', 's'], ['d', 'z']]))).toBe('zentral');
    const wf = inst([...base, ['fl', 'FLUR']], [['ext', 'd'], ['d', 'w'], ['d', 'k'], ['d', 'b'], ['w', 'fl'], ['fl', 's'], ['fl', 'z']]);
    expect(organisationOf(wf)).toBe('wohnflur');
    const lin = inst([...base, ['fl', 'FLUR']], [['ext', 'd'], ['d', 'w'], ['d', 'fl'], ['fl', 'k'], ['fl', 'b'], ['fl', 's'], ['fl', 'z']]);
    expect(organisationOf(lin)).toBe('linear');
  });

  it('acuteStaging (ES-GE05): d(w) = w / (2 tan(α/2)), monoton, Spitze nur Freisitz/Schacht/Abstell', () => {
    const st = acuteStaging(60);
    expect(st.map((x) => x.label)).toEqual(['TIP', 'WEDGE', 'KERN']);
    expect(st[0]!.toM).toBeCloseTo(Math.ceil((1.5 / (2 * Math.tan(Math.PI / 6))) * 8) / 8, 6);
    expect(st[1]!.toM!).toBeGreaterThan(st[0]!.toM!);
    expect(st[0]!.allowed).toEqual(['FREISITZ', 'SCHACHT', 'ABSTELL']);
    expect(st[1]!.allowed).not.toContain('SCHLAFEN');
    expect(acuteStaging(45)[0]!.toM!).toBeGreaterThan(acuteStaging(70)[0]!.toM!);
  });

  it('Restzuordnung (ES-GE01/GE06): jede Restzelle genau einmal, nie Schlafraum, Wachstum begrenzt, deterministisch', () => {
    const c = ctxPH('3Zi', 10000, 10000);
    // trapezoidal wedge west of the kernel: 13,5 m², ≈ 1,66 m deep, at the S facade
    const outline: Polygon = { outer: [{ x: -3000, y: 0 }, { x: 10000, y: 0 }, { x: 10000, y: 10000 }, { x: 0, y: 10000 }, { x: 0, y: 6000 }, { x: -3000, y: 3000 }] };
    const res = residualZones(c, { outline, facadeEdges: [{ edge: 0, weight: 1 }, { edge: 4, weight: 0.6 }, { edge: 5, weight: 0.6 }] });
    expect(res.length).toBe(1);
    const rooms: RoomRect[] = [
      { tag: 's', type: 'SCHLAFEN', rects: [{ x0: 0, y0: 6000, x1: 4000, y1: 10000 }] },
      { tag: 'w', type: 'WOHNEN', rects: [{ x0: 0, y0: 0, x1: 6000, y1: 6000 }] },
      { tag: 'k', type: 'KUECHE', rects: [{ x0: 6000, y0: 0, x1: 10000, y1: 4000 }] },
    ];
    const a = assignResiduals(res, rooms);
    expect(a.length).toBe(res.length);
    expect(new Set(a.map((x) => x.residualId)).size).toBe(res.length);
    for (const x of a) expect(x.target.kind === 'room' && (x.target.type === 'SCHLAFEN' || x.target.type === 'ZIMMER')).toBe(false);
    // wedge with facade weight 1 at the living room, 45° tip (no habitable room): outdoor (GE06)
    expect(a[0]!.target.kind).toBe('FREISITZ');
    expect(assignResiduals(res, rooms)).toEqual(a);
    expect(residualCost({ ...(res[0] as ResidualZone), minAngleDeg: 50 }, 'WOHNEN')).toBe(Number.POSITIVE_INFINITY);
    expect(residualCost(res[0] as ResidualZone, 'ZIMMER')).toBe(Number.POSITIVE_INFINITY);
  });

  it('Zonen-Hinweis TD01: Realisierungsprüfung auf einer Ableitung', () => {
    const c = ctxZ2('3Zi', 9000, 14000);
    const sit = slotSituation(c);
    const h = topologyHint('ES-TD01', sit, c)!;
    const room = (tag: string, type: RoomRect['type'], x0: number, y0: number, x1: number, y1: number): RoomRect => ({ tag, type, rects: [{ x0, y0, x1, y1 }] });
    const d = {
      rooms: [
        room('w', 'WOHNEN', 0, 0, 9000, 5000), room('d', 'DIELE', 3000, 5000, 9000, 8000), room('b', 'BAD', 0, 5000, 3000, 8000),
        room('s', 'SCHLAFEN', 0, 8000, 4500, 14000), room('z1', 'ZIMMER', 4500, 8000, 9000, 14000),
      ],
    } as unknown as UnitDerivation;
    expect(h.accept(d, undefined)).toEqual({ ok: true, why_de: expect.stringMatching(/Mittelband/) });
    const bad = { rooms: [...d.rooms.filter((r) => r.tag !== 'b' && r.tag !== 's'), room('b', 'BAD', 0, 8000, 4500, 14000), room('s', 'SCHLAFEN', 0, 5000, 3000, 8000)] } as unknown as UnitDerivation;
    expect(h.accept(bad, undefined).ok).toBe(false);
    expect(realisedBy(['ES-TD01'], sit, c, d, undefined).map((x) => x.strategyId)).toEqual(['ES-TD01']);
    expect(facadeContact(d.rooms[0]!, c).S).toBe(9000);
  });

  it('Zonen-Hinweis FW01: Flur an der Fassade oder zu lang wird verworfen (U3b)', () => {
    const c = ctxZ2('4Zi', 12000);
    const h = topologyHint('ES-FW01', slotSituation(c), c)!;
    const fl = (y1: number, x1: number): UnitDerivation => ({ rooms: [{ tag: 'fl', type: 'FLUR', rects: [{ x0: 4000, y0: 6000, x1, y1 }] }] }) as unknown as UnitDerivation;
    expect(h.accept(fl(7125, 8000), undefined).ok).toBe(true);
    const toFacade = { rooms: [{ tag: 'fl', type: 'FLUR', rects: [{ x0: 4000, y0: 0, x1: 5125, y1: 5000 }] }] } as unknown as UnitDerivation;
    expect(h.accept(toFacade, undefined)).toEqual({ ok: false, why_de: 'Flur bis an die Fassade gezogen' });
    expect(h.accept(fl(8000, 8000), undefined).ok).toBe(false);
    const ci = { ...inst([['ext', 'EXT'], ['d', 'DIELE'], ['fl', 'FLUR'], ['w', 'WOHNEN'], ['s', 'SCHLAFEN'], ['z', 'ZIMMER']], [['ext', 'd'], ['d', 'w'], ['d', 'fl'], ['fl', 's'], ['fl', 'z']]) } as unknown as CertifiedInstance;
    expect(h.instances(ci)).toBe(true);
  });
});

describe('„Warum?“ (§9, R13)', () => {
  it('Satzform, gerundete Zählwerte, Quelle kind strategy mit CC-BY-Namensnennung, keine Vorbild-Wörter', () => {
    expect(roundCount(858)).toBe('860');
    expect(roundCount(9165)).toBe('9.200');
    expect(roundCount(117)).toBe('120');
    expect(roundCount(31)).toBe('30');
    const p = planStrategies(slotSituation(ctxZ2('3Zi', 9000, 14000)), REG, { mode: 'standard' });
    const c = p.expand.find((x) => x.strategyId === 'ES-TD01')!;
    const t = strategyTrace(REG, c, { realised_de: 'Bad im Mittelband' });
    expect(t.code).toBe('STRATEGIE');
    expect(t.message_de).toMatch(/^Strategie Dreizonen-Querschichtung .*\(ES-TD01\): weil .*Tiefe 14,00 m.*Zug: .*Abwägung: keine Abweichung\. In den Vergleichsdaten bei rund 860 Wohnungen an 120 Standorten beobachtet\.$/);
    expect(t.source).toMatchObject({ kind: 'strategy', id: 'ES-TD01', licence: 'CC-BY-4.0' });
    expect(t.source?.attribution_de).toMatch(/CC BY 4\.0/);
    expect(t.message_de).not.toMatch(/Vorbild|Referenz|Schweizer (Beispiel|Plan)/);
    const sparse = { ...REG.byId.get('ES-TD01')!, evidenz: { nWhg: 8, nSites: 2 } };
    expect(evidenceSentence(sparse)).toBeNull();
  });
});
