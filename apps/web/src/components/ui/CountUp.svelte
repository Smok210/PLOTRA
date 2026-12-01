<script lang="ts">
  // Zahl, die beim Ändern auf den neuen Wert hochzählt (Briefing 83 §2.6: „Kennzahlen zählen auf ihren neuen Wert hoch“).
  // Erstes Erscheinen ohne Zählen; bei reduzierter Bewegung springt die Zahl.
  import { Tween, prefersReducedMotion } from 'svelte/motion';
  import { cubicOut } from 'svelte/easing';

  let { value, format, duration = 400 }: { value: number; format: (v: number) => string; duration?: number } = $props();
  const tween = Tween.of(() => value, { duration: () => (prefersReducedMotion.current ? 0 : duration), easing: cubicOut });
</script>

{format(tween.current)}
