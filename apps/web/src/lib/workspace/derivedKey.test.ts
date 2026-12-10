import { describe, expect, it } from 'vitest';
import { derivedKey } from './derivedKey';

describe('derivedKey', () => {
  const m = { walls: [{ id: 'u1', a: [0, 0], b: [4.2, 0], thickness: 0.115 }], furniture: [{ id: 'p1', t: 1.25 }] };
  it('gleiches Modell → gleicher Schlüssel, Rechenrauschen unter 5 mm ändert ihn nicht', () => {
    expect(derivedKey('ug:1', m)).toBe(derivedKey('ug:1', JSON.parse(JSON.stringify(m))));
    expect(derivedKey('ug:1', { ...m, walls: [{ ...m.walls[0], b: [4.2000001, 0] }] })).toBe(derivedKey('ug:1', m));
    expect(derivedKey('ug:1', m)).toMatch(/^ug:1:[0-9a-z]+$/);
  });
  it('geänderte Grundlage (Wand, Stellplatz) → anderer Schlüssel', () => {
    expect(derivedKey('ug:1', { ...m, walls: [{ ...m.walls[0], b: [4.5, 0] }] })).not.toBe(derivedKey('ug:1', m));
    expect(derivedKey('ug:1', { ...m, furniture: [] })).not.toBe(derivedKey('ug:1', m));
    expect(derivedKey('eg:x', m)).not.toBe(derivedKey('ug:1', m));
  });
});
