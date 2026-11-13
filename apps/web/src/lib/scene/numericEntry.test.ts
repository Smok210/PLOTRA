import { describe, expect, it } from 'vitest';
import { measureLength, moveTarget, normalizeDeg, parseAngle, parseLength, typedKey } from './numericEntry';

const type = (keys: string[]) => keys.reduce<string>((b, k) => typedKey(b, k) ?? b, '');

describe('Zahleneingabe', () => {
  it('nimmt Ziffern, einen Dezimaltrenner und ein führendes Minus an', () => {
    expect(type(['1', '2', ',', '5'])).toBe('12,5');
    expect(type(['1', '.', '2', '.', '3'])).toBe('1,23');
    expect(type([','])).toBe('0,');
    expect(type(['-', ',', '5'])).toBe('-0,5');
    expect(typedKey('3', '-')).toBeNull();
    expect(typedKey('3', 'a')).toBeNull();
    expect(typedKey('3', 'Enter')).toBeNull();
    expect(type(['1', '2', 'Backspace'])).toBe('1');
    expect(typedKey('', 'Backspace')).toBe('');
  });

  it('liest Abstände in m', () => {
    expect(parseLength('12,5')).toBe(12.5);
    expect(parseLength('12.5')).toBe(12.5);
    expect(parseLength('7 m')).toBe(7);
    expect(parseLength('-3')).toBe(-3);
    expect(parseLength('0,')).toBeNull();
    expect(parseLength('')).toBeNull();
    expect(parseLength('-')).toBeNull();
    expect(parseLength('1,2,3')).toBeNull();
    expect(parseLength('abc')).toBeNull();
  });

  it('liest Winkel in Grad', () => {
    expect(parseAngle('45')).toBe(45);
    expect(parseAngle('-30°')).toBe(-30);
    expect(parseAngle('12,5')).toBe(12.5);
    expect(parseAngle('0')).toBe(0);
    expect(parseAngle('')).toBeNull();
    expect(parseAngle('x')).toBeNull();
  });

  it('normalisiert den Drehwinkel auf (-180, 180]', () => {
    expect(normalizeDeg(190)).toBe(-170);
    expect(normalizeDeg(-190)).toBe(170);
    expect(normalizeDeg(180)).toBe(180);
    expect(normalizeDeg(-180)).toBe(180);
    expect(normalizeDeg(720)).toBe(0);
    expect(Object.is(normalizeDeg(-360), 0)).toBe(true);
  });

  it('verschiebt um den eingegebenen Abstand in Zeigerrichtung', () => {
    const p = moveTarget({ x: 10, y: 10 }, { x: 13, y: 14 }, 10)!;
    expect(p.x).toBeCloseTo(16);
    expect(p.y).toBeCloseTo(18);
    const q = moveTarget({ x: 0, y: 0 }, { x: 5, y: 0 }, -2)!;
    expect(q.x).toBeCloseTo(-2);
    expect(moveTarget({ x: 1, y: 1 }, { x: 1, y: 1 }, 5)).toBeNull();
  });

  it('misst Strecken auf zwei Nachkommastellen', () => {
    expect(measureLength({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5);
    expect(measureLength({ x: 0, y: 0 }, { x: 1, y: 1 })).toBe(1.41);
    expect(measureLength({ x: 2, y: 2 }, { x: 2, y: 2 })).toBe(0);
    expect(measureLength({ x: 0, y: 0 }, { x: 12.3456, y: 0 })).toBe(12.35);
  });
});
