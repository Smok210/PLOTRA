import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { browserLocale, decimalSeparator, LOCALES, setLocale, t, tServer } from './index.svelte';

describe('i18n', () => {
  it('falls back to the English source and interpolates', async () => {
    await setLocale('en', false);
    expect(t('Hello {name}', { name: 'Ada' })).toBe('Hello Ada');
    expect(decimalSeparator()).toBe('.');
  });

  it('picks the first supported browser language (no IP lookup)', () => {
    expect(browserLocale(['de-AT', 'en'])).toBe('de');
    expect(browserLocale(['ja-JP', 'fr-CH'])).toBe('fr');
    expect(browserLocale(['ja-JP'])).toBe(null);
  });

  it('translates to German, incl. server messages with numbers', async () => {
    await setLocale('de', false);
    expect(t('The max. building height does not allow any floor.')).toBe('Die maximale Gebäudehöhe lässt kein Geschoss zu.');
    expect(tServer('Abstandsflächen: 3 wall(s) still violate the setback rules.')).toContain('3');
    expect(tServer('Abstandsflächen: 3 wall(s) still violate the setback rules.')).not.toContain('violate');
    expect(decimalSeparator()).toBe(',');
    await setLocale('en', false);
  });

  it('every locale covers every German key with the same placeholders', async () => {
    const de = (await import('./locales/de')).default;
    for (const { code } of LOCALES) {
      if (code === 'en' || code === 'de') continue;
      const d = (await import(`./locales/${code}.ts`)).default as Record<string, string>;
      const missing = Object.keys(de).filter((k) => !d[k]);
      expect(missing, `${code} missing`).toEqual([]);
      for (const [k, v] of Object.entries(d)) {
        const ph = (s: string) => [...new Set([...s.matchAll(/\{(\w+)(?::[^{}]*)?\}/g)].map((m) => m[1]))].sort().join(',');
        expect(ph(v), `${code}: ${k}`).toBe(ph(k));
      }
    }
  });

  it('chooses plural forms with Intl.PluralRules (en, de, pl)', async () => {
    const wall = '{n} wall(s) violate · {area} m² off the plot or overlapping';
    const del = 'Delete {n} scenario(s)? This action cannot be undone.';
    await setLocale('en', false);
    expect(t(wall, { n: 1, area: 3 })).toBe('1 wall violates · 3 m² off the plot or overlapping');
    expect(t(wall, { n: 2, area: 3 })).toBe('2 walls violate · 3 m² off the plot or overlapping');
    expect(t(wall, { n: 5, area: 3 })).toBe('5 walls violate · 3 m² off the plot or overlapping');
    expect(t(del, { n: 1 })).toBe('Delete 1 scenario? This action cannot be undone.');
    expect(tServer('Abstandsflächen: 1 wall(s) still violate the setback rules.')).toBe('Abstandsflächen: 1 wall still violates the setback rules.');

    await setLocale('de', false);
    expect(t(wall, { n: 1, area: 3 })).toBe('1 Wand verletzt · 3 m² außerhalb des Grundstücks oder überlappend');
    expect(t(wall, { n: 2, area: 3 })).toBe('2 Wände verletzen · 3 m² außerhalb des Grundstücks oder überlappend');
    expect(t(wall, { n: 5, area: 3 })).toBe('5 Wände verletzen · 3 m² außerhalb des Grundstücks oder überlappend');
    expect(t(del, { n: 1 })).toBe('1 Variante löschen? Dies kann nicht rückgängig gemacht werden.');
    expect(t(del, { n: 2 })).toBe('2 Varianten löschen? Dies kann nicht rückgängig gemacht werden.');
    expect(tServer('Abstandsflächen: 1 wall(s) still violate the setback rules.')).toBe('Abstandsflächen: 1 Wand verletzt noch die Abstandsregeln.');

    await setLocale('pl', false);
    expect(t(wall, { n: 1, area: 3 })).toBe('1 ściana narusza · 3 m² poza działką lub nakładające się');
    expect(t(wall, { n: 2, area: 3 })).toBe('2 ściany naruszają · 3 m² poza działką lub nakładające się');
    expect(t(wall, { n: 5, area: 3 })).toBe('5 ścian narusza · 3 m² poza działką lub nakładające się');
    expect(t(wall, { n: 22, area: 3 })).toMatch(/^22 ściany naruszają/);
    expect(t(del, { n: '5' })).toBe('Usunąć 5 scenariuszy? Tej czynności nie można cofnąć.');
    await setLocale('en', false);
  });

  it('leaves the plural placeholder without a matching numeric parameter', async () => {
    await setLocale('en', false);
    expect(t('{n} {n:dead end|dead ends}', { m: 2 })).toBe('{n} {n:dead end|dead ends}');
    expect(t('{n} {n:dead end|dead ends}', { n: 'abc' })).toBe('abc {n:dead end|dead ends}');
    expect(t('{n} {n:dead end|dead ends}')).toBe('{n} {n:dead end|dead ends}');
    expect(t('{x} and {n:one|many}', { x: 1 })).toBe('1 and {n:one|many}');
  });

  it('no translation keeps a makeshift plural for a counted noun', async () => {
    for (const { code } of LOCALES) {
      if (code === 'en') continue;
      const d = (await import(`./locales/${code}.ts`)).default as Record<string, string>;
      const bad = Object.entries(d).filter(([k, v]) => /\{n\}/.test(k) && /\p{L}\((?:s|es|n|e|en|er|ar|i|y|ów|-ach|-ki)\)|\p{L}\/(?:i|e)\b/u.test(v));
      expect(bad.map(([k]) => k), code).toEqual([]);
    }
  });

  it('every literal t() key in the code has a German translation', async () => {
    const de = (await import('./locales/de')).default;
    const root = path.resolve(__dirname, '../..');
    const used = new Set<string>();
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (/\.(svelte|ts)$/.test(e.name) && !/\.test\.ts$/.test(e.name)) {
          for (const m of fs.readFileSync(p, 'utf8').matchAll(/\bt\(\s*(['"`])((?:\\.|(?!\1).)*?)\1/g)) if (!m[2].includes('${')) used.add(m[2].replace(/\\n/g, '\n').replace(/\\(['"`\\])/g, '$1'));
        }
      }
    };
    walk(root);
    expect([...used].filter((k) => !de[k])).toEqual([]);
  });
});
