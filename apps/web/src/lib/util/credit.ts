/** Credit-Meter-Farbstufe: ≥ 60 % high (grün), > 30 % medium (gelb/orange), sonst low (dunkelrot). Beob.: 23/50 gelb, ≤13/50 dunkelrot. */
export function creditLevel(ratio: number): 'high' | 'medium' | 'low' {
  if (ratio >= 0.6) return 'high';
  if (ratio > 0.3) return 'medium';
  return 'low';
}
