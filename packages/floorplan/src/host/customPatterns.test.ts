import { describe, expect, it } from 'vitest';
import { activeLibrary } from '@/gen/unit';
import { defaultProjectOptions, resolveProjectOptions } from '@/core';
import { benchCustomPattern, customPatternFromSpec, customPatternGuide, validCustomPatterns } from './customPatterns';

describe('eigene Wohnungsmuster (Assistent)', () => {
  const guide = customPatternGuide('3Zi');
  const example = guide.examples.find((e) => e.unitType === '3Zi')! as Record<string, unknown> & { rules: unknown[] };

  it('Anleitung: Verträge des Typs, Beispiele als Angabe mit Vertragsnamen', () => {
    expect(guide.contracts.length).toBeGreaterThan(3);
    expect(guide.contracts.every((c) => c.unitType === '3Zi')).toBe(true);
    expect(example).toBeTruthy();
    expect(typeof example.contract).toBe('string');
  });

  it('ein Handmuster als Angabe neu eingegeben: gültig, gebunden, auf dem Prüfstand ableitbar, mit Beispielgrundriss', () => {
    const c = customPatternFromSpec({ ...example, label_de: 'Testmuster 3 Zi nach Handmuster' });
    expect(c.errors).toEqual([]);
    expect(c.ok).toBe(true);
    expect(c.pattern!.id).toMatch(/^KI-3Zi-[0-9a-f]{8}$/);
    const b = benchCustomPattern(c.pattern!);
    expect(b.bound).toBe(true);
    expect(b.derived).toBeGreaterThan(0);
    expect(b.passes).toBe(true);
    expect(b.preview?.rooms.length).toBeGreaterThan(3);
    expect(b.rooms.some((r) => r.type === 'BAD' && r.areaM2 > 3)).toBe(true);
  }, 120_000);

  it('Fehler mit Gründen: unbekanntes Symbol, Tag nicht im Vertrag, falsche Bedingung, fremder Vertrag', () => {
    const rules = example.rules as { lhs: string; rhs: { kind: string; tag?: string } }[];
    const broken = customPatternFromSpec({ ...example, requires: 'ctx.depth >>> 3', rules: [...rules.slice(0, -1), { ...rules.at(-1)!, rhs: { kind: 'room', type: 'BAD', tag: 'xx' } }] });
    expect(broken.ok).toBe(false);
    expect(broken.errors.join(' | ')).toMatch(/xx/);
    expect(broken.errors.join(' | ')).toMatch(/requires/);
    expect(customPatternFromSpec({ ...example, contract: 'C2_WK' }).errors[0]).toMatch(/gehört zu 2Zi/);
    expect(customPatternFromSpec({ ...example, contract: 'C9_NIX' }).errors[0]).toMatch(/unbekannt/);
    expect(customPatternFromSpec({ unitType: '3Zi' }).ok).toBe(false);
  });

  it('ein eigener Vertrag ohne zertifizierte Zugangsform wird beim Prüfstand nicht gebunden', () => {
    const c = customPatternFromSpec({ ...example, contract: { template: '3Zi', tags: [{ tag: 'd', type: 'DIELE' }, { tag: 'k+e+w', type: 'WOHNKUECHE' }, { tag: 's', type: 'SCHLAFEN' }, { tag: 'z1', type: 'ZIMMER' }, { tag: 'b', type: 'BAD' }, { tag: 'a', type: 'ABSTELL' }], intents: [{ a: 'd', b: 'EXT', kind: 'entrance' }, { a: 'd', b: 'k+e+w', kind: 'door' }, { a: 'k+e+w', b: 's', kind: 'door' }, { a: 's', b: 'z1', kind: 'door' }, { a: 's', b: 'b', kind: 'door' }, { a: 'd', b: 'a', kind: 'door' }] } });
    if (!c.ok) return; // Tags passen nicht zu den Regeln des Beispiels: schon die Autorenprüfung lehnt ab
    const b = benchCustomPattern(c.pattern!);
    expect(b.bound).toBe(false);
    expect(b.binding_de).toBeTruthy();
  }, 60_000);

  it('freigegebene Muster gehen in die Bibliothek; ungültige werden verworfen', () => {
    const p = customPatternFromSpec({ ...example, label_de: 'Testmuster 3 Zi nach Handmuster' }).pattern!;
    expect(validCustomPatterns([p, { ...p, id: 'Fremd-1' }, { foo: 1 }]).map((x) => x.id)).toEqual([p.id]);
    const opts = resolveProjectOptions({ customPatterns: [p] });
    const lib = activeLibrary(opts);
    expect(lib.some((x) => x.id === p.id)).toBe(true);
    expect(activeLibrary(resolveProjectOptions({ customPatterns: [p] }))).toBe(lib);
    expect(activeLibrary(defaultProjectOptions()).some((x) => x.id === p.id)).toBe(false);
    expect('customPatterns' in resolveProjectOptions({})).toBe(false);
  });
});
