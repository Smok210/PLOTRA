import { describe, expect, it } from 'vitest';
import { frameAt, videoDuration } from './video';

describe('Video aus Einzelbildern', () => {
  it('Standzeit, dann Überblendung zum nächsten Bild, letztes Bild bleibt', () => {
    expect(videoDuration(3, 1, 0.5)).toBe(4);
    expect(frameAt(0.5, 3, 1, 0.5)).toEqual({ i: 0, next: 0, mix: 0 });
    expect(frameAt(1.25, 3, 1, 0.5)).toEqual({ i: 0, next: 1, mix: 0.5 });
    expect(frameAt(1.6, 3, 1, 0.5)).toEqual({ i: 1, next: 1, mix: 0 });
    expect(frameAt(3.9, 3, 1, 0.5)).toEqual({ i: 2, next: 2, mix: 0 });
  });
});
