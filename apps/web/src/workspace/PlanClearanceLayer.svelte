<script lang="ts">
  // Bewegungsflächen im Grundriss-Editor (Dok. 58): Flächen des gewählten bzw. gezogenen Möbels und benachbarter Möbel.
  // Eigene Fläche: Violett 8 % mit Fliederkante, Empfehlung gestrichelt; fremde Fläche: Fliederhauch gestrichelt; Hinweis:
  // Gelborange-Kante; Fehler: Rot #c4320a (wie die übrigen Konflikte) mit Maß „fehlen 12 cm“. Koordinaten gebäudelokal, `tf`
  // bildet aufs Blatt ab, `px` = Blatteinheiten je Bildschirmpixel. Fängt keine Klicks.
  import { t } from '../lib/i18n/index.svelte';
  import type { ClearanceShape } from '../lib/workspace/planClearanceView';

  interface Props {
    shapes: ClearanceShape[];
    tf: (x: number, y: number) => [number, number];
    px: number;
  }
  let { shapes, tf, px }: Props = $props();

  const path = (r: { x: number; y: number }[]) => r.map((p, i) => { const [x, y] = tf(p.x, p.y); return `${i ? 'L' : 'M'}${x.toFixed(3)} ${y.toFixed(3)}`; }).join(' ') + 'Z';
  const drawn = $derived(
    // Fehler zuletzt, damit sie oben liegen
    [...shapes].sort((a, b) => (a.tone === 'error' ? 1 : 0) - (b.tone === 'error' ? 1 : 0)).map((s) => {
      const [lx, ly] = tf(s.at.x, s.at.y);
      const label = s.cm === null ? '' : s.tone === 'error' ? t('{n} cm missing', { n: s.cm }) : t('recommended {n} cm', { n: s.cm });
      return { ...s, d: path(s.ring), recD: s.rec ? path(s.rec) : null, lx, ly, label };
    })
  );
</script>

<g class="clr" pointer-events="none" aria-hidden="true">
  {#each drawn as s, i (i)}
    {#if s.recD && s.tone !== 'error'}<path class="rec" d={s.recD} />{/if}
    <path class="zone {s.tone}" d={s.d} />
  {/each}
  {#each drawn as s, i (i)}
    {#if s.label}
      <text class={s.tone} x={s.lx} y={s.ly} dy="0.35em" font-size={px * 11} text-anchor="middle">{s.label}</text>
    {/if}
  {/each}
</g>

<style>
  .clr .zone {
    stroke-width: 1.2;
    vector-effect: non-scaling-stroke;
  }
  .clr .zone.own {
    fill: var(--graphite-100);
    fill-opacity: 0.08;
    stroke: var(--fog-100);
  }
  .clr .zone.other {
    fill: var(--fog-100);
    fill-opacity: 0.06;
    stroke: var(--fog-50);
    stroke-dasharray: 4 3;
  }
  .clr .zone.hint {
    fill: var(--graphite-100);
    fill-opacity: 0.06;
    stroke: var(--ui-warn, var(--graphite-100));
    stroke-dasharray: 5 3;
  }
  .clr .zone.error {
    fill: var(--graphite-100);
    fill-opacity: 0.12;
    stroke: var(--graphite-100);
    stroke-width: 1.6;
  }
  .clr .rec {
    fill: none;
    stroke: var(--fog-100);
    stroke-width: 1;
    stroke-dasharray: 3 3;
    vector-effect: non-scaling-stroke;
  }
  .clr text {
    font-weight: var(--p-gewicht-betont);
    paint-order: stroke;
    stroke: var(--white);
    stroke-width: 3px;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
    fill: var(--graphite-100);
  }
  .clr text.error {
    fill: var(--graphite-100);
  }
  .clr text.hint {
    fill: var(--ui-warn, var(--graphite-100));
  }
</style>
