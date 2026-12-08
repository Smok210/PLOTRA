<script lang="ts">
  // Beispielgrundriss eines Wohnungsmusters (Prüffeld des Generators): Räume in den Raumfarben des Grundrisses
  // (roomColors.ts), Aussparungen, Schächte, Feld, Eingangspfeil an der Wohnungstür, Maßstabsleiste. Dieselbe Darstellung
  // in der Grundrissbibliothek (gemeinsamer Rahmen über `frame`) und im Assistenten.
  import { PAL } from '../../lib/palette.gen';
  import { frameViewBox, scaleBarMetres } from '../../lib/workspace/planThumbs';
  import { entryArrow, previewBounds, type PatternPreview } from '../../lib/workspace/patternLibrary';
  import { roomFill } from '../../lib/workspace/roomColors';
  import { t } from '../../lib/i18n/index.svelte';

  let { preview, frame, label = '' }: { preview: PatternPreview; frame?: { w: number; h: number }; label?: string } = $props();

  const rectPath = (rs: [number, number, number, number][]) => rs.map(([x0, y0, x1, y1]) => `M${x0} ${-y0}H${x1}V${-y1}H${x0}Z`).join('');
  const bounds = $derived(previewBounds(preview));
  // ohne gemeinsamen Rahmen: Feld und Eingangspfeil mit etwas Rand
  const fr = $derived.by(() => {
    if (frame) return frame;
    const w = bounds.maxX - bounds.minX, d = bounds.maxY - bounds.minY;
    return { w: Math.max(w, d * (4 / 3)) + 2.4, h: Math.max(d, w * 0.75) + 2.4 };
  });
  const vb = $derived(frameViewBox(bounds, fr));
  const barM = $derived(scaleBarMetres(fr.w));
  const arrow = $derived(preview.entry ? entryArrow(preview.entry) : null);
</script>

<svg class="plan" viewBox="{vb.x} {vb.y} {vb.w} {vb.h}" role="img" aria-label={`${t('Example floor plan')} ${label}`}>
  {#each preview.rooms as r, i (i)}
    <path d={rectPath(r.rects)} fill={roomFill(r.type)} />
  {/each}
  {#each preview.voids as v, i (i)}
    <path d={rectPath([v])} fill={PAL.fog50} />
  {/each}
  {#each preview.shafts as s, i (i)}
    <path d={rectPath([s])} fill={PAL.graphite100} opacity="0.8" />
  {/each}
  {#each preview.rooms as r, i (i)}
    <path d={rectPath(r.rects)} fill="none" stroke={PAL.graphite100} stroke-width="0.11" stroke-linejoin="miter" />
  {/each}
  <rect x="0" y={-preview.field.d} width={preview.field.w} height={preview.field.d} fill="none" stroke={PAL.graphite100} stroke-width="0.3" />
  {#if arrow}
    <g class="entry" aria-label={t('Apartment entrance')}>
      <path d={arrow.shaft} fill="none" stroke={PAL.graphite100} stroke-width="0.16" />
      <path d={arrow.head} fill={PAL.graphite100} />
    </g>
  {/if}
  <g transform="translate({vb.x + vb.w * 0.04} {vb.y + vb.h * 0.95})">
    <rect width={barM} height={vb.h * 0.02} fill={PAL.graphite100} />
    <text x={barM + vb.w * 0.015} y={vb.h * 0.02} font-size={vb.h * 0.055} fill={PAL.graphite75}>{barM} m</text>
  </g>
</svg>

<style>
  .plan {
    display: block;
    width: 100%;
    height: auto;
  }
</style>
