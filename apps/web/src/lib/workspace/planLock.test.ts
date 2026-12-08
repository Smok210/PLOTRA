import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { LOCK_TEXT, furnitureLock, wallLock } from './planLock';
import { parseFpModel, type FpVariant } from './floorPlanDto';
import { wallChain } from './planWall';
import de from '../i18n/locales/de';

const v = JSON.parse(readFileSync(new URL('./__fixtures__/planModel-staging-848a.json', import.meta.url), 'utf8')) as FpVariant;
const part = parseFpModel(v)![0]!;

describe('Sperrgründe im Editor (E0)', () => {
  it('feste Wandarten nennen ihre Art; verschiebbare Wände keinen Grund', () => {
    for (const w of part.walls) {
      const r = wallLock(part, w);
      if (w.kind === 'aussen' || w.kind === 'schacht' || w.kind === 'virtuell') expect(r, w.id).toBe(w.kind);
      else if (wallChain(part, w.id)) expect(r === null || r === 'clear', w.id).toBe(true);
      else expect(r, w.id).toBe('chain');
    }
    expect(part.walls.some((w) => wallLock(part, w) === null)).toBe(true);
    // Kernwände des Treppenhauses sind verschiebbar (22.11.)
    expect(part.walls.filter((w) => w.kind === 'kern').map((w) => wallLock(part, w))).toEqual([null, null, null, null]);
  });
  it('Möbel ohne Bezugswand', () => {
    const f = part.furniture[0]!;
    expect(furnitureLock(part, f)).toBeNull();
    expect(furnitureLock(part, { ...f, refWallId: null })).toBe('noref');
  });
  it('jeder Grund hat einen deutschen Text', () => {
    for (const k of Object.values(LOCK_TEXT)) expect((de as Record<string, string>)[k], k).toBeTruthy();
  });
});
