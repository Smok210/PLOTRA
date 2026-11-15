import { describe, expect, it } from 'vitest';
import { environmentBody } from './detailedPlans.svelte';

describe('Umweltangaben der Grundriss-Anfrage (Regelwerk UMW-* des Generators)', () => {
  it('Standard ohne Angaben: keine Felder, damit der Cache-Schlüssel des Servers unverändert bleibt', () => {
    expect(environmentBody('auto', null)).toEqual({});
  });

  it('gesetzte Stufe und Windrichtung gehen als streetNoise und windFromDeg an den Server', () => {
    expect(environmentBody('very_loud', 225)).toEqual({ streetNoise: 'very_loud', windFromDeg: 225 });
    expect(environmentBody('quiet', 0)).toEqual({ streetNoise: 'quiet', windFromDeg: 0 });
  });
});
