/**
 * Raumprogramm (Dok. 121 §15 N4): drei Programme (Büro, Kita, Verwaltung) ≥ 95 % der Zeilen ohne Nachfrage erkannt; Summen;
 * Bearbeiten (zusammenlegen, teilen, Kanten); Organigramm mit 300 Räumen ohne Überlappung in kurzer Zeit.
 */
import { describe, expect, it } from 'vitest';
import {
  classifyRoom,
  layoutGraph,
  mergeRooms,
  parseNumber,
  parseProgramTable,
  programArea,
  programGraph,
  programSums,
  setEdge,
  splitRoom,
  suggestEdges,
  updateRoom,
} from '../src/program.js';
import { BUERO, KITA, VERWALTUNG, bigProgramTable } from './fixtures/raumprogramme.js';

describe('Zahlen und Raumarten', () => {
  it('liest deutsche und englische Zahlen', () => {
    expect(parseNumber('12,5')).toBe(12.5);
    expect(parseNumber('1.962,5')).toBe(1962.5);
    expect(parseNumber('1,234.5')).toBe(1234.5);
    expect(parseNumber('1.181')).toBe(1181);
    expect(parseNumber('120 m²')).toBe(120);
    expect(parseNumber('ca. 20 qm')).toBe(20);
    expect(parseNumber('')).toBeNull();
    expect(parseNumber('EG')).toBeNull();
  });
  it('ordnet Raumarten zu', () => {
    expect(classifyRoom('Einzelbüro Sachbearbeitung')).toBe('BUERO');
    expect(classifyRoom('Besprechungsraum 8 P.')).toBe('BESPRECHUNG');
    expect(classifyRoom('WC Besucher D/H')).toBe('SANITAER');
    expect(classifyRoom('Wickel- und Sanitärraum Krippe')).toBe('SANITAER');
    expect(classifyRoom('Gruppenraum Kindergarten')).toBe('GRUPPENRAUM');
    expect(classifyRoom('Schlafraum Krippe')).toBe('SCHLAFRAUM');
    expect(classifyRoom('Serverraum')).toBe('TECHNIK');
    expect(classifyRoom('Teeküche')).toBe('TEEKUECHE');
    expect(classifyRoom('Kinderrestaurant')).toBe('SPEISEN');
    expect(classifyRoom('Verteilerküche')).toBe('KUECHE');
  });
});

describe('Import der drei Programme', () => {
  it('Büro: Kopf in Zeile 4, Bereichsüberschriften, Zwischensummen übersprungen', () => {
    const { program, report } = parseProgramTable(BUERO);
    expect(report.headerRow).toBe(3);
    expect(report.recognition).toBeGreaterThanOrEqual(0.95);
    expect(report.bereiche).toBe(8);
    expect(program.rooms.length).toBe(40);
    expect(programArea(program)).toBeCloseTo(1962.5, 1);
    expect(program.nutzung).toBe('office');
    // Nachbarschaften aus der Bemerkung: „direkt an 3.01“ = muss, „Nähe 2.01“ = soll, „nicht am Foyer“ = nicht
    const byName = (n: string) => program.rooms.find((r) => r.name.startsWith(n))!.id;
    const edge = (a: string, b: string) => program.edges.find((e) => (e.a === byName(a) && e.b === byName(b)) || (e.a === byName(b) && e.b === byName(a)));
    expect(edge('Sekretariat GF', 'Büro Geschäftsführer')?.staerke).toBe('muss');
    expect(edge('Catering-Office', 'Konferenzraum groß')?.staerke).toBe('soll');
    expect(edge('Serverraum', 'Foyer')?.staerke).toBe('nicht');
  });

  it('Kita: Bereich als Spalte, Tageslicht ja/nein, „2 x 15“, Nutzung Gemeinbedarf', () => {
    const { program, report } = parseProgramTable(KITA);
    expect(report.recognition).toBeGreaterThanOrEqual(0.95);
    expect(report.bereiche).toBe(5);
    expect(program.rooms.length).toBe(29);
    const lager = program.rooms.find((r) => r.name === 'Lager Außenspielgeräte')!;
    expect(lager.anzahl).toBe(2);
    expect(lager.flaecheM2).toBe(15);
    expect(program.rooms.find((r) => r.name === 'Abstellraum Krippe')!.tageslicht).toBe(false);
    expect(program.nutzung).toBe('civic');
    expect(programArea(program)).toBeCloseTo(924, 0);
  });

  it('Verwaltung: zweizeiliger Kopf, „m²“ in der Zelle, Buchstaben-Bereiche', () => {
    const { program, report } = parseProgramTable(VERWALTUNG);
    expect(report.recognition).toBeGreaterThanOrEqual(0.95);
    expect(report.columns.anzahl).toBe(3);
    expect(report.bereiche).toBe(5);
    expect(program.rooms.find((r) => r.name === 'Einzelbüro Sachbearbeitung')!.anzahl).toBe(48);
    expect(program.rooms.find((r) => r.name === 'Wartezone Bürgeramt')!.geschoss).toBe('EG');
    const sums = programSums(program);
    expect(sums.rooms).toBeGreaterThan(150);
    expect(sums.bgf).toBeGreaterThan(sums.nuf);
  });
});

describe('Bearbeiten', () => {
  const base = parseProgramTable(BUERO).program;
  it('zusammenlegen summiert die Fläche, Kanten bleiben', () => {
    const a = base.rooms.find((r) => r.name === 'Büro Geschäftsführer')!;
    const b = base.rooms.find((r) => r.name === 'Sekretariat GF')!;
    const m = mergeRooms(base, [a.id, b.id])!;
    expect(programArea(m.program)).toBeCloseTo(programArea(base), 6);
    expect(m.program.rooms.length).toBe(base.rooms.length - 1);
    expect(m.program.edges.some((e) => e.a === e.b)).toBe(false);
  });
  it('teilen hält die Fläche', () => {
    const r = base.rooms.find((x) => x.name.startsWith('Konferenzraum groß'))!;
    const s = splitRoom(base, r.id)!;
    expect(programArea(s.program)).toBeCloseTo(programArea(base), 6);
    expect(s.program.rooms.length).toBe(base.rooms.length + 1);
  });
  it('Kanten setzen, ändern, löschen; Vorschläge gestrichelt', () => {
    const [a, b] = base.rooms;
    let p = setEdge(base, a!.id, b!.id, 'muss');
    expect(p.edges.filter((e) => (e.a === a!.id && e.b === b!.id) || (e.a === b!.id && e.b === a!.id))).toHaveLength(1);
    p = setEdge(p, b!.id, a!.id, null);
    expect(p.edges.some((e) => (e.a === a!.id && e.b === b!.id) || (e.a === b!.id && e.b === a!.id))).toBe(false);
    const s = suggestEdges(parseProgramTable(KITA).program);
    expect(s.edges.filter((e) => e.vorschlag).length).toBeGreaterThan(3);
  });
  it('eine geprüfte Zeile ist nicht mehr unklar', () => {
    const { program } = parseProgramTable([['Raum', 'Fläche'], ['Besprechung', ''], ['Büro', 12]]);
    const r = program.rooms.find((x) => x.unklar)!;
    expect(updateRoom(program, r.id, { flaecheM2: 20 }).rooms.find((x) => x.id === r.id)!.unklar).toBeUndefined();
  });
});

describe('Organigramm', () => {
  it('300 Räume: Layout ohne Überlappung in kurzer Zeit', () => {
    const { program } = parseProgramTable(bigProgramTable());
    expect(program.rooms.length).toBe(300);
    const open = new Set(program.rooms.map((r) => r.bereich));
    const g = programGraph(suggestEdges(program), open);
    const t0 = performance.now();
    const nodes = layoutGraph(g.nodes, g.edges);
    const ms = performance.now() - t0;
    expect(ms).toBeLessThan(1500);
    let overlaps = 0;
    for (let i = 0; i < nodes.length; i++)
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i]!;
        const b = nodes[j]!;
        if (Math.hypot(a.x - b.x, a.y - b.y) < a.r + b.r - 0.05) overlaps++;
      }
    expect(overlaps).toBe(0);
  });
  it('geschlossene Bereiche fassen Kanten zusammen; angeheftete Knoten bleiben', () => {
    const p = suggestEdges(parseProgramTable(BUERO).program);
    const g = programGraph({ ...p, pos: { 'b:Konferenz': { x: 10, y: 20, pin: true } } });
    expect(g.nodes.every((n) => n.kind === 'bereich')).toBe(true);
    const out = layoutGraph(g.nodes, g.edges);
    const k = out.find((n) => n.id === 'b:Konferenz')!;
    expect([k.x, k.y]).toEqual([10, 20]);
  });
});
