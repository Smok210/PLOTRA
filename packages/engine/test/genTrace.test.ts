// Generator-Suche sichtbar (Nutzer 28.11.2026): `trace` liefert die geprüften Anordnungen, `pickForm` wählt eine davon.
import { describe, expect, it } from 'vitest';
import { generateOnParcel } from '../src/index.js';
import { makeZone, rect } from './helpers.js';

const base = { targetFloorAreaRatio: 1.6, averageNumberOfFloorsMin: 4, averageNumberOfFloorsMax: 6 } as any;

describe('Spur der Generator-Suche', () => {
  for (const setbacks of [false, true]) {
    it(`liefert die geprüften Anordnungen, genau eine gewählt, die engere Wahl mit Rang (Abstandsflächen ${setbacks ? 'an' : 'aus'})`, () => {
      const req = { generativeZone: makeZone(rect(80, 60)), inputs: { ...base, setbackRules: { enabled: setbacks } }, plotraObjects: [], seed: 7 };
      const plain = generateOnParcel(req);
      const traced = generateOnParcel({ ...req, trace: true });
      // die Spur ändert das Ergebnis nicht
      expect(traced.plotraObjects.filter((o) => o.type === 'building').map((o) => o.id)).toEqual(plain.plotraObjects.filter((o) => o.type === 'building').map((o) => o.id));
      expect(plain.trace).toBeUndefined();
      const t = traced.trace![0];
      expect(t.tested).toBeGreaterThanOrEqual(t.entries.length);
      expect(t.entries.length).toBeGreaterThan(3);
      expect(t.entries.length).toBeLessThanOrEqual(120);
      expect(t.entries.filter((e) => e.chosen)).toHaveLength(1);
      const ranks = t.entries.filter((e) => e.rank !== undefined).map((e) => e.rank).sort();
      expect(ranks[0]).toBe(0);
      // Baukörper in Szenariokoordinaten mit Höhe; reine Daten
      const e = t.entries[0];
      expect(e.buildings[0].quads[0].length).toBeGreaterThanOrEqual(3);
      expect(e.buildings[0].height).toBeGreaterThan(5);
      expect(JSON.parse(JSON.stringify(t))).toEqual(t);
    });
  }

  it('pickForm erzeugt genau die gewählte Alternative der engeren Wahl', () => {
    const req = { generativeZone: makeZone(rect(80, 60)), inputs: { ...base, setbackRules: { enabled: false } }, plotraObjects: [], seed: 7 };
    const t = generateOnParcel({ ...req, trace: true }).trace![0];
    const alt = t.entries.find((x) => !x.chosen && x.rank !== undefined)!;
    expect(alt).toBeDefined();
    const picked = generateOnParcel({ ...req, pickForm: alt.form });
    expect(picked.success).toBe(true);
    expect(picked.plotraObjects.filter((o) => o.type === 'building')).toHaveLength(alt.buildings.length);
    expect(picked.picked).toBe(true);
  });

  // die App übernimmt nur, was sie angezeigt hat: gibt es die Anordnung nicht (andere Nachbarn, andere Eingaben), meldet die Engine das
  it('pickForm mit unbekanntem Form-Schlüssel meldet picked = false (mit und ohne Abstandsflächen)', () => {
    for (const enabled of [false, true]) {
      const req = { generativeZone: makeZone(rect(80, 60)), inputs: { ...base, setbackRules: { enabled } }, plotraObjects: [], seed: 7 };
      const r = generateOnParcel({ ...req, pickForm: 'gibt-es-nicht' });
      expect(r.success).toBe(true);
      expect(r.picked).toBe(false);
      expect(generateOnParcel(req).picked).toBeUndefined();
    }
  });
});
