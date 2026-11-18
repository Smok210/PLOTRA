import { describe, expect, it } from 'vitest';
import { BUILD_HASH, generatorVersion } from './index';

describe('generatorVersion', () => {
  it('trägt beim Lauf aus den Quellen den Platzhalter dev', () => {
    expect(BUILD_HASH).toBe('dev');
    expect(generatorVersion()).toMatch(/^0\.1\.0\+dto32\+srcdev\+[0-9a-f]{16}$/);
  });
  it('ist stabil', () => {
    expect(generatorVersion()).toBe(generatorVersion());
  });
});
