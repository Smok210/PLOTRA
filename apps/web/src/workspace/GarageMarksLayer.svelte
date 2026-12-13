<script lang="ts">
  // Tiefgarage im Grundriss (Nutzer 11.12.2026): Rampe mit Querstrichen und je Spur einem Pfeil, Fahrgassen mit Pfeilpaar in beide
  // Richtungen, Stützen. Koordinaten gebäudelokal, `tf` bildet aufs Blatt ab. Fängt keine Klicks (der Editor greift durch).
  import { t } from '../lib/i18n/index.svelte';
  import { garageMarks } from '../lib/workspace/garageMarks';
  import type { BasementGarage } from '../lib/workspace/basementPlan';
  import { RAMP_SLOPE } from '@plotra/engine/garage';
  import { bendTicks } from '../lib/workspace/rampCover';

  interface Props {
    garages: readonly BasementGarage[];
    tf: (x: number, y: number) => [number, number];
    /** Farben (hell/dunkel) */
    ink: string;
    fill: string;
    /** Fahrpfeile (aus in „Alle Häuser“, dort zu klein) */
    arrows?: boolean;
  }
  let { garages, tf, ink, fill, arrows = true }: Props = $props();

  type R = readonly (readonly [number, number])[];
  const d = (r: R, close = true) => r.map(([x, y], i) => { const [X, Y] = tf(x, y); return `${i ? 'L' : 'M'}${X.toFixed(2)} ${Y.toFixed(2)}`; }).join(' ') + (close ? 'Z' : '');
  const marks = $derived(garageMarks(arrows ? garages.flatMap((g) => g.lanes ?? []) : [], garages.flatMap((g) => (g.ramp ? [g.ramp] : [])), 1.5, RAMP_SLOPE));
</script>

<g class="garage-marks" pointer-events="none">
  {#each garages as g (g.id)}
    {#if g.ramp}<path d={d(g.ramp)} fill={fill} stroke={ink} stroke-width="1" vector-effect="non-scaling-stroke"><title>{t('Ramp access')}</title></path>{/if}
    {#if g.bend}
      <!-- Bogen der gebogenen Rampe (Nutzer 13.12.2026), Querstriche je Meter wie am geraden Stück -->
      <path d={d(g.bend)} fill={fill} stroke={ink} stroke-width="1" vector-effect="non-scaling-stroke"><title>{t('Curved ramp')}</title></path>
      {#each bendTicks(g.bend) as s, i (i)}<path d={d(s, false)} fill="none" stroke={ink} stroke-width="0.5" stroke-opacity="0.45" vector-effect="non-scaling-stroke" />{/each}
    {/if}
    {#each g.columns ?? [] as c, i (i)}<path d={d(c)} fill={ink} stroke="none"><title>{t('Column')}</title></path>{/each}
  {/each}
  {#each marks.ticks as s, i (i)}<path d={d(s, false)} fill="none" stroke={ink} stroke-width="0.5" stroke-opacity="0.45" vector-effect="non-scaling-stroke" />{/each}
  {#each marks.arrows as a, i (i)}
    <path d={d(a.shaft, false)} fill="none" stroke={ink} stroke-width="0.6" stroke-opacity="0.35" vector-effect="non-scaling-stroke" />
    <path d={d(a.head)} fill={ink} fill-opacity="0.35" stroke="none" />
  {/each}
</g>
