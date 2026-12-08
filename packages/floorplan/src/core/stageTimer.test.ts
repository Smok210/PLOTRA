import { describe, expect, it } from 'vitest';
import { NO_TIMER, stageTimer } from './budget';

describe('stageTimer', () => {
  it('summiert Zeit und Aufrufe je Stufe und gibt den Wert durch', () => {
    let t = 0;
    const timer = stageTimer(() => t);
    expect(timer.time('a', () => { t += 5; return 7; })).toBe(7);
    expect(timer.time('a', () => { t += 3; return 1; })).toBe(1);
    timer.time('b', () => { t += 2; });
    expect(timer.ms).toEqual({ a: 8, b: 2 });
    expect(timer.calls).toEqual({ a: 2, b: 1 });
  });
  it('zählt auch bei Ausnahme', () => {
    let t = 0;
    const timer = stageTimer(() => t);
    expect(() => timer.time('x', () => { t += 4; throw new Error('boom'); })).toThrow('boom');
    expect(timer.ms).toEqual({ x: 4 });
  });
  it('NO_TIMER misst nichts', () => {
    expect(NO_TIMER.time('a', () => 3)).toBe(3);
    expect(NO_TIMER.ms).toEqual({});
  });
});
