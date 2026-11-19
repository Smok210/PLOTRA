import { describe, expect, it } from 'vitest';
import { dimKey, dimKeySequence } from './planDimKeys';
import { evalExpr } from './planExpr';

const k = (key: string, mods: Partial<{ shiftKey: boolean; metaKey: boolean; ctrlKey: boolean; altKey: boolean }> = {}) => ({ key, shiftKey: false, metaKey: false, ctrlKey: false, altKey: false, ...mods });

describe('Maßeingabe: Tasten vor dem Fokus im Feld', () => {
  it('schnell getippt „3.6“ + Enter: erste Ziffer öffnet und kommt an, Folgetasten hängen an, Enter übernimmt', () => {
    const r = dimKeySequence(1, ['3', '.', '6', 'Enter']);
    expect(r).toEqual({ texts: ['3.6'], active: 0, done: 'commit' });
    expect(evalExpr(r.texts[0]!, { length: true })).toBe(3.6);
  });

  it('Dezimalkomma, Ausdruck und Einheit; Rücktaste', () => {
    expect(dimKeySequence(1, ['2', ',', '4', '5', 'Enter']).texts).toEqual(['2,45']);
    expect(evalExpr(dimKeySequence(1, ['3', ',', '5', '+', '0', ',', '2', '4']).texts[0]!, { length: true })).toBeCloseTo(3.74, 9);
    expect(evalExpr(dimKeySequence(1, ['2', '4', '0', 'c', 'm']).texts[0]!, { length: true })).toBeCloseTo(2.4, 9);
    expect(dimKeySequence(1, ['3', '7', 'Backspace', '6']).texts).toEqual(['36']);
  });

  it('Tab wechselt das Feld (Polylinie: Länge, Winkel), Esc bricht ab', () => {
    const r = dimKeySequence(2, ['4', 'Tab', '9', '0', 'Enter']);
    expect(r).toEqual({ texts: ['4', '90'], active: 1, done: 'commit' });
    expect(dimKeySequence(2, ['4', 'Escape']).done).toBe('cancel');
  });

  it('Tastenkürzel und fremde Tasten bleiben unberührt', () => {
    expect(dimKey({ texts: ['3'], active: 0 }, k('z', { metaKey: true })).kind).toBe('ignore');
    expect(dimKey({ texts: ['3'], active: 0 }, k('w')).kind).toBe('ignore');
    expect(dimKey({ texts: [null], active: 0 }, k('5'))).toEqual({ kind: 'text', texts: ['5'], active: 0 });
  });
});
