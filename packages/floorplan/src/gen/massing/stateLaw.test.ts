/**
 * Baurecht der Massenstudie aus dem Landesprofil (Stufe 1 der Länderprofile): SN und BY wie bisher, MBO als drittes
 * Profil und als Rückfall für Länder ohne eigenes Profil; Annahmen (Stellplatzzahl) sind als solche ausgewiesen.
 */
import { describe, expect, it } from 'vitest';
import type { StateId } from '@/model';
import { PARKING_GEOMETRY, blankSite, lawDefaults, parkingDemand, setbackRuleFor } from '@/site';
import { aisleFor } from './parking';

describe('Abstandsflächen, Spielplatz und Fahrgasse je Profil', () => {
  it('SN und BY: Werte und Fundstellen wie vor dem Umbau', () => {
    expect(setbackRuleFor('SN')).toEqual({ factor: 0.4, minM: 3, ref: '§ 6 Abs. 5 S. 1 SächsBO' });
    expect(setbackRuleFor('BY')).toEqual({ factor: 0.4, minM: 3, ref: 'Art. 6 Abs. 5 S. 1 BayBO' });
    const sn = lawDefaults(blankSite('SN', 13.7, 51.05), null);
    expect(sn.playground).toEqual({ value: true, source: { origin: 'daten', label_de: '§ 8 Abs. 2 SächsBO (> 3 WE)' } });
    expect(sn.setbackDeviationM?.source.label_de).toBe('ANNAHME: keine Abweichung – Abstandsflächen bis zur Straßenmitte (§ 6 Abs. 2 SächsBO); darüber nur mit Abweichung (§ 67 SächsBO)');
    const by = lawDefaults(blankSite('BY', 11.57, 48.14), null);
    expect(by.playground).toEqual({ value: false, source: { origin: 'daten', label_de: 'BayBO: nur mit Gemeindesatzung (> 5 WE)' } });
    expect(by.setbackDeviationM?.source.label_de).toBe('ANNAHME: keine Abweichung – Abstandsflächen bis zur Straßenmitte (Art. 6 Abs. 2 BayBO); darüber nur mit Abweichung (Art. 63 BayBO)');
    // Fahrgasse: Profilwert = erzeugte Stellplatzgeometrie (bisherige Quelle der Weiche)
    expect(aisleFor('SN')).toBe(PARKING_GEOMETRY.SN.aisle90['w2.50']);
    expect(aisleFor('BY')).toBe(PARKING_GEOMETRY.BY.aisle90['w2.50']);
  });

  it('MBO: 0,4 H, mindestens 3 m (§ 6 Abs. 5 MBO), Spielplatz ab mehr als drei Wohnungen, Fahrgasse nach M-GarVO', () => {
    expect(setbackRuleFor('MBO')).toEqual({ factor: 0.4, minM: 3, ref: '§ 6 Abs. 5 S. 1 MBO' });
    const l = lawDefaults(blankSite('MBO', 13.4, 52.52), null);
    expect(l.setbackFactor).toEqual({ value: 0.4, source: { origin: 'daten', label_de: '§ 6 Abs. 5 S. 1 MBO' } });
    expect(l.setbackMinM.value).toBe(3);
    expect(l.playground).toEqual({ value: true, source: { origin: 'daten', label_de: '§ 8 Abs. 2 MBO (> 3 WE)' } });
    expect(l.setbackDeviationM?.source.label_de).toContain('(§ 6 Abs. 2 MBO); darüber nur mit Abweichung (§ 67 MBO)');
    expect(aisleFor('MBO')).toBe(5.5);
  });

  it('jedes Land rechnet nach seinem Profil (seit 29.11.2026)', () => {
    expect(setbackRuleFor('BE').ref).toMatch(/BauO Bln/);
    expect(setbackRuleFor('HH').ref).toMatch(/HBauO/);
    expect(setbackRuleFor('NW').ref).toMatch(/BauO NRW/);
    for (const land of ['BE', 'HH'] as StateId[]) expect(aisleFor(land)).toBe(5.5); // § 5 GarVO wie M-GarVO
    expect(aisleFor('NW')).toBe(6); // § 125 SBauVO NRW: 6,00 m bei 2,50 m breiten Plätzen
  });
});

describe('Stellplätze nach MBO: keine Zahl im Musterrecht, Planungswert als ANNAHME', () => {
  const units = Array.from({ length: 10 }, () => ({ type: '3Zi' as const, m2: 75 }));

  it('Vorbelegung 1 Stellplatz je Wohnung, als Annahme mit Fundstelle', () => {
    const l = lawDefaults(blankSite('MBO', 13.4, 52.52), null);
    expect(l.parkingPerUnit.value).toBe(1);
    expect(l.parkingPerUnit.source.origin).toBe('annahme');
    expect(l.parkingPerUnit.source.label_de).toMatch(/^ANNAHME: 1 Stellplatz je Wohnung als Planungswert – die MBO nennt keine Zahl/);
    expect(l.parkingPerUnit.source.label_de).toContain('§ 49 Abs. 1, § 86 Abs. 1 Nr. 4 MBO');
    expect(l.parkingStatute?.value).toBeNull();
  });

  it('der Bedarf nennt die Annahme in den Rechenschritten', () => {
    const l = lawDefaults(blankSite('MBO', 13.4, 52.52), null);
    const d = parkingDemand(l, 'MBO', units);
    expect(d.car).toBe(10);
    expect(d.bike).toBe(0);
    expect(d.source.origin).toBe('annahme');
    expect(d.steps_de.some((s) => s.startsWith('ANNAHME: 1 Stellplatz je Wohnung'))).toBe(true);
  });

  it('SN unverändert: Richtzahl-Hinweis der VwVSächsBO; BY: ohne Satzung keine Pflicht', () => {
    const sn = parkingDemand(lawDefaults(blankSite('SN', 13.7, 51.05), null), 'SN', units);
    expect(sn.car).toBe(10);
    expect(sn.steps_de[0]).toBe('VwVSächsBO: Richtzahl 1–2 je WE – gerechnet mit dem unteren Wert, die Bauaufsicht kann mehr fordern');
    const by = parkingDemand(lawDefaults(blankSite('BY', 11.57, 48.14), null), 'BY', units);
    expect(by.car).toBe(0);
    expect(by.steps_de.some((s) => s.startsWith('Bayern: ohne Gemeindesatzung keine Pflicht'))).toBe(true);
    expect(by.steps_de.some((s) => s.startsWith('ANNAHME'))).toBe(false);
  });
});
