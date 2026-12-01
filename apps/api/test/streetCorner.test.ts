// Hochpunkt an einer Straßenecke (Nutzer 28.11.2026): Ecken einer Zone aus den Straßennamen ihrer Kanten, Namensvergleich
// („Leipziger Str.“ = „Leipziger Straße“) und die Anzeige in get_scenario
import { describe, expect, it } from 'vitest';
import { sameStreet, streetCorners, summarize } from '../src/lib/agent/tools.js';

// Zone 60 × 40 m (gegen den Uhrzeigersinn): Süden Eisenbahnstraße (Kante 0), Osten Leipziger Straße (Kante 1), Norden Nachbar,
// Westen Nebenstraße – die Ecke Leipziger/Eisenbahn liegt im Südosten. Mit kurzer Fase an der Ecke (Kataster)
const zone = (rotation = 0) => ({
  id: 'z', type: 'zone',
  footprint: { type: 'polygon', polygon: [{ x: -30, y: -20 }, { x: 28, y: -20 }, { x: 30, y: -18 }, { x: 30, y: 20 }, { x: -30, y: 20 }] },
  transformation: { position: { x: 10, y: 5 }, rotation },
  properties: { type: 'generative-zone', streetHalfWidths: [8, 0, 8, 0, 6], streetNames: ['Eisenbahnstraße', null, 'Leipziger Straße', null, 'Nebenstraße'] },
});

describe('Straßenecken der Zone', () => {
  it('Namensvergleich: Abkürzung, ß, Groß/Klein', () => {
    expect(sameStreet('Leipziger Str.', 'Leipziger Straße')).toBe(true);
    expect(sameStreet('leipziger strasse', 'Leipziger Straße')).toBe(true);
    expect(sameStreet('Eisenbahnstr', 'Eisenbahnstraße')).toBe(true);
    expect(sameStreet('Leipziger Straße', 'Eisenbahnstraße')).toBe(false);
  });
  it('Ecke Leipziger/Eisenbahn: Südosten (auch über die Fase hinweg), Ecke Nebenstraße/Eisenbahn: Südwesten', () => {
    const cs = streetCorners(zone());
    const le = cs.find((c) => c.streets.includes('Leipziger Straße') && c.streets.includes('Eisenbahnstraße'))!;
    expect(le).toBeTruthy();
    expect(le.at.x).toBeGreaterThan(10 + 25);
    expect(le.at.y).toBeLessThan(5 - 15);
    const ne = cs.find((c) => c.streets.includes('Nebenstraße') && c.streets.includes('Eisenbahnstraße'))!;
    expect(ne.at).toEqual({ x: 10 - 30, y: 5 - 20 });
    // gegenüberliegende Straßen bilden keine Ecke
    expect(cs.some((c) => c.streets.includes('Leipziger Straße') && c.streets.includes('Nebenstraße'))).toBe(false);
  });
  it('gedrehte Zone (90°): die Ecke dreht mit', () => {
    const le = streetCorners(zone(90)).find((c) => c.streets.includes('Leipziger Straße') && c.streets.includes('Eisenbahnstraße'))!;
    // lokaler Südosten (30, −20) → um 90° gedreht (20, 30) + Lage; die Fase verschiebt den Eckpunkt um höchstens 2 m
    expect(Math.hypot(le.at.x - (10 + 20), le.at.y - (5 + 30))).toBeLessThanOrEqual(2.9);
  });
  it('get_scenario nennt die Ecken mit Lage zur Grundstücksmitte', () => {
    const s = summarize(zone(), { x: 10, y: 5 });
    expect((s.streetCorners as string[]).some((x) => /Eisenbahnstraße/.test(x) && /Leipziger Straße/.test(x) && /\(SE\)/.test(x))).toBe(true);
  });
});
