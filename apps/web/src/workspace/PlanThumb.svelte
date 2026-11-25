<script lang="ts">
  import { PAL } from '../lib/palette.gen';
  // Maßstäbliches Vorschaubild eines Grundrisses (planThumbs.ts): Wände/Zwischenräume in echter Lage und Dicke,
  // Wohnungen in Typfarbe, Kerne schraffiert, Maßstabsbalken. Alle Vorschauen mit gleichem `frame` und gleicher
  // Bildfeldgröße haben denselben Maßstab.
  import { frameViewBox, ringsPath, scaleBarMetres, shapeBounds, type ThumbShape } from '../lib/workspace/planThumbs';
  import { unitTypeColor } from '../lib/scene/SceneView';
  import { t } from '../lib/i18n/index.svelte';

  interface Props {
    /** bereits ausgerichtete Zeichnung (orient) */
    shape: ThumbShape;
    /** gemeinsamer Rahmen in Metern (commonFrame) */
    frame: { w: number; h: number };
    /** Reihenfolge der Wohnungstypen für die Farben */
    order?: string[];
    label?: string;
    /** Maßstabsbalken zeigen */
    bar?: boolean;
    /** Wanddicken (m) für Teilungen ohne eigene Wände: Außenwand, Wohnungstrennwand, Schachtwand */
    walls?: { outer: number; inner: number; core: number };
  }
  let { shape, frame, order, label, bar = true, walls = { outer: 0.5, inner: 0.2, core: 0.3 } }: Props = $props();

  const vb = $derived(frameViewBox(shapeBounds(shape), frame));
  const barM = $derived(scaleBarMetres(frame.w));
  const uid = $props.id();
</script>

<svg class="plan-thumb" viewBox="{vb.x} {vb.y} {vb.w} {vb.h}" preserveAspectRatio="xMidYMid meet" role="img" aria-label={label ?? t('Floor plan')}>
  <defs>
    <pattern id="th-hatch-{uid}" width="0.5" height="0.5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <rect width="0.5" height="0.5" fill={PAL.fog25} />
      <line x1="0" y1="0" x2="0" y2="0.5" stroke={PAL.graphite50} stroke-width="0.1" />
    </pattern>
  </defs>
  {#if shape.walls.length}
    <!-- Typengrundriss: Umriss hell, Wände in echter Dicke dunkel -->
    <path d={ringsPath(shape.outline)} fill={PAL.white} fill-rule="evenodd" />
    {#each shape.units as u, i (i)}
      <path d={ringsPath([u.ring])} fill={unitTypeColor(u.type, order)} fill-opacity="1" />
    {/each}
    {#each shape.cores as r, i (i)}
      <path d={ringsPath([r])} fill="url(#th-hatch-{uid})" />
    {/each}
    <path d={ringsPath(shape.walls)} fill={PAL.graphite100} fill-rule="nonzero" />
  {:else}
    <!-- Teilung der Engine: Wohnungsgrenzen = Achsen der Trennwände → Wände in Projektdicke auf den Achsen,
         Außenwand nach innen (Strich doppelt so breit, auf den Umriss beschnitten) -->
    <clipPath id="th-clip-{uid}"><path d={ringsPath(shape.outline)} /></clipPath>
    <path d={ringsPath(shape.outline)} fill={PAL.white} fill-rule="evenodd" />
    {#each shape.units as u, i (i)}
      <path d={ringsPath([u.ring])} fill={unitTypeColor(u.type, order)} fill-opacity="1" />
    {/each}
    {#each shape.cores as r, i (i)}
      <path d={ringsPath([r])} fill="url(#th-hatch-{uid})" />
    {/each}
    <g clip-path="url(#th-clip-{uid})" fill="none" stroke={PAL.graphite100} stroke-linejoin="miter">
      {#each shape.units as u, i (i)}
        <path d={ringsPath([u.ring])} stroke-width={walls.inner} />
      {/each}
      {#each shape.cores as r, i (i)}
        <path d={ringsPath([r])} stroke-width={walls.core} />
      {/each}
      <path d={ringsPath(shape.outline)} stroke-width={walls.outer * 2} />
    </g>
  {/if}
  {#if bar}
    <g transform="translate({vb.x + vb.w * 0.04} {vb.y + vb.h * 0.94})">
      <rect width={barM} height={vb.h * 0.025} fill={PAL.graphite100} />
      <text x={barM + vb.w * 0.015} y={vb.h * 0.025} font-size={vb.h * 0.075} fill={PAL.graphite75} font-family="Geist Variable, Geist, Helvetica, Arial, sans-serif">{barM} m</text>
    </g>
  {/if}
</svg>

<style>
  .plan-thumb {
    display: block;
    width: 100%;
    height: auto;
  }
</style>
