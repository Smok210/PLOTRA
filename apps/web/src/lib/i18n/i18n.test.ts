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
        const ph = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
        expect(ph(v), `${code}: ${k}`).toBe(ph(k));
      }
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
