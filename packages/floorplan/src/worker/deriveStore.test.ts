import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { DeriveResult } from '@/model';
import { PersistentDeriveMap } from './deriveStore';

const dir = mkdtempSync(join(tmpdir(), 'plotra-derive-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const value = (n: number) => ({ derivations: [{ id: `d${n}`, cost: -0, extra: undefined, nested: { a: [1, 2, n] } }], rejections: [], stats: { expansions: n, memoHits: 0, patternsTried: 1, repairNodes: 0, budgetExhausted: false } }) as unknown as DeriveResult;

describe('PersistentDeriveMap', () => {
  it('liefert einen Wert in einer zweiten Instanz bitgleich zurück', () => {
    const path = join(dir, 'a.sqlite');
    const a = new PersistentDeriveMap({ path, version: 'v1' });
    expect(a.persistent).toBe(true);
    a.set('k1', value(1));
    expect(a.stats.writes).toBe(1);
    a.close();
    const b = new PersistentDeriveMap({ path, version: 'v1' });
    const got = b.get('k1') as unknown as { derivations: { cost: number; extra?: unknown }[] };
    expect(got).toEqual(value(1));
    expect(Object.is(got.derivations[0]!.cost, -0)).toBe(true);
    expect('extra' in got.derivations[0]!).toBe(true);
    expect(b.stats.hits).toBe(1);
    expect(b.get('k1')).toBe(got); // zweiter Zugriff aus dem Arbeitsspeicher
    expect(b.stats.hits).toBe(1);
    expect(b.get('fehlt')).toBeUndefined();
    expect(b.stats.misses).toBe(1);
    b.close();
  });
  it('trennt Versionen und löscht fremde beim Öffnen', () => {
    const path = join(dir, 'b.sqlite');
    const a = new PersistentDeriveMap({ path, version: 'v1' });
    a.set('k', value(1));
    a.close();
    const b = new PersistentDeriveMap({ path, version: 'v2' });
    expect(b.get('k')).toBeUndefined();
    b.close();
    const c = new PersistentDeriveMap({ path, version: 'v1' });
    expect(c.get('k')).toBeUndefined(); // von v2 beim Öffnen gelöscht
    c.close();
  });
  it('clear leert nur den Arbeitsspeicher', () => {
    const path = join(dir, 'c.sqlite');
    const a = new PersistentDeriveMap({ path, version: 'v1' });
    a.set('k', value(3));
    a.clear();
    expect(a.get('k')).toEqual(value(3));
    a.close();
  });
  it('arbeitet bei unbrauchbarer Datei nur im Arbeitsspeicher weiter', () => {
    const path = join(dir, 'kaputt.sqlite');
    writeFileSync(path, 'das ist keine Datenbank, sondern Text, lang genug für einen Kopf von hundert Zeichen ...........................');
    const a = new PersistentDeriveMap({ path, version: 'v1' });
    expect(a.persistent).toBe(false);
    a.set('k', value(4));
    expect(a.get('k')).toEqual(value(4));
  });
  it('arbeitet nach close im Arbeitsspeicher weiter', () => {
    const a = new PersistentDeriveMap({ path: join(dir, 'd.sqlite'), version: 'v1' });
    a.close();
    a.set('k', value(5));
    expect(a.get('k')).toEqual(value(5));
  });
});
