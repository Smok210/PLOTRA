<script lang="ts">
  // Zahl, die beim Ändern auf den neuen Wert hochzählt (Briefing 83 §2.6: „Kennzahlen zählen auf ihren neuen Wert hoch“).
  // Erstes Erscheinen ohne Zählen; bei reduzierter Bewegung springt die Zahl.
  // 02.12.2026: 240 ms mit der Kurve „aus“ der Marke (KURVE_AUS); folgen Änderungen schneller als 100 ms aufeinander
  // (Ziehen, Transformieren), springt die Zahl mit – sie hinge sonst dem Zeiger hinterher.
  import { Tween, prefersReducedMotion } from 'svelte/motion';
  import { DAUER_MS, KURVE_AUS } from '../../../../../packages/marke/bewegung';

  let { value, format, duration = DAUER_MS.wechsel }: { value: number; format: (v: number) => string; duration?: number } = $props();

  /** cubic-bezier(x1, y1, x2, y2) als Easing-Funktion (Newton-Schritte auf x, dann y) */
  function bezier([x1, y1, x2, y2]: readonly [number, number, number, number]) {
    const bx = (t: number) => ((1 - 3 * x2 + 3 * x1) * t + (3 * x2 - 6 * x1)) * t * t + 3 * x1 * t;
    const dx = (t: number) => 3 * (1 - 3 * x2 + 3 * x1) * t * t + 2 * (3 * x2 - 6 * x1) * t + 3 * x1;
    const by = (t: number) => ((1 - 3 * y2 + 3 * y1) * t + (3 * y2 - 6 * y1)) * t * t + 3 * y1 * t;
    return (x: number) => {
      if (x <= 0 || x >= 1) return x;
      let t = x;
      for (let i = 0; i < 8; i++) {
        const d = dx(t);
        if (Math.abs(d) < 1e-6) break;
        t -= (bx(t) - x) / d;
      }
      return by(Math.min(1, Math.max(0, t)));
    };
  }
  const kurveAus = bezier(KURVE_AUS);

  let zuletzt = 0;
  const tween = Tween.of(() => value, {
    duration: () => {
      const jetzt = performance.now();
      const schnell = jetzt - zuletzt < 100;
      zuletzt = jetzt;
      return prefersReducedMotion.current || schnell ? 0 : duration;
    },
    easing: kurveAus
  });
</script>

{format(tween.current)}
