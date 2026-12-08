import { describe, expect, it } from 'vitest';
import { NOISE_SLEEP_COST, noiseCost } from '@/rules';
import { dropFlagged } from './engine/design';
import { NOISE_QUIET_TERM, NOISY_NIGHT, NOISY_SCHLAFEN, sleepNoiseCost } from './noise';

describe('Regelwerk Umweltfaktoren im Generator (UMW-L1)', () => {
  it('Kosten ohne ruhige Seite wie vor dem Regelwerk; lauteste berührte Fassade zählt', () => {
    expect(NOISY_SCHLAFEN).toBe(NOISE_SLEEP_COST.SCHLAFEN);
    expect(NOISY_NIGHT).toBe(NOISE_SLEEP_COST.ZIMMER);
    expect(sleepNoiseCost('ZIMMER', ['quiet', 'very_loud', null], false)).toBe(noiseCost('ZIMMER', 'very_loud', false));
    expect(sleepNoiseCost('SCHLAFEN', [null], true)).toBe(0);
  });

  it('dropFlagged: Bad abseits des Schachts bleibt nur bei deutlich weniger Schlafraumlärm mit ruhiger Seite', () => {
    const atShaft = { id: 'a', terms: { [NOISE_QUIET_TERM]: 2.4 } };
    const offQuiet = { id: 'b', terms: { wetNotAtShaft: 1 } };
    const offSame = { id: 'c', terms: { wetNotAtShaft: 1, [NOISE_QUIET_TERM]: 2.4 } };
    const offNoQuiet = { id: 'd', terms: { wetNotAtShaft: 1, acoustic: 1.2 } };
    expect(dropFlagged([atShaft, offQuiet, offSame], (x) => x.terms).map((x) => x.id)).toEqual(['a', 'b']);
    // ohne ruhige Seite (Term 'acoustic') wie vorher: nur Bad am Schacht
    const atShaftLoud = { id: 'e', terms: { acoustic: 2.4 } };
    expect(dropFlagged([atShaftLoud, offNoQuiet], (x) => x.terms).map((x) => x.id)).toEqual(['e']);
    // nur in Reichweite eines Schachts: außerhalb (shaftFar) oder mit eigenem Schacht (ownShaft) zählt die Ersparnis nicht
    const offFar = { id: 'f', terms: { wetNotAtShaft: 1, shaftFar: 0.6 } };
    const offOwn = { id: 'g', terms: { wetOffShaft: 0, ownShaft: 0.3 } };
    expect(dropFlagged([atShaft, offFar, offOwn], (x) => x.terms).map((x) => x.id)).toEqual(['a']);
    expect(dropFlagged([atShaft, offFar, offQuiet], (x) => x.terms).map((x) => x.id)).toEqual(['a', 'b']);
  });
});
