/** EV-15: durchgesteckt (Δ ≥ 150°) 1,0; über Eck (60° ≤ Δ < 150°) 0,75; einseitig 0. */
export function sAspect(deltaDeg: number): number {
  if (deltaDeg >= 150) return 1;
  if (deltaDeg >= 60) return 0.75;
  return 0;
}
