<script lang="ts">
  // Grundriss-Skizze einer Iteration (Dok. 88): Nachbarn grau, Grundstück/Zone gestrichelt, Gebäude nach Status –
  // neu (Akzent), geändert (Akzent hell), unverändert (grau), entfernt (gestrichelt). Norden oben, Geschosszahl im Gebäude.
  import type { PlanShape } from './types';
  import { t } from '../../lib/i18n/index.svelte';

  interface Props {
    plan: PlanShape;
    /** Höhe in px (Breite folgt dem Seitenverhältnis bis 100 %) */
    height?: number;
    labels?: boolean;
    mini?: boolean;
  }
  let { plan, height = 170, labels = true, mini = false }: Props = $props();

  const box = $derived.by(() => {
    const pts = [...plan.zones.flatMap((z) => z.poly), ...plan.buildings.flatMap((b) => b.poly), ...plan.removed.flatMap((b) => b.poly)];
    if (!pts.length) return { x: -50, y: -50, w: 100, h: 100 };
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => -p[1]);
    const pad = Math.max(8, (Math.max(...xs) - Math.min(...xs)) * 0.08);
    const x = Math.min(...xs) - pad;
    const y = Math.min(...ys) - pad;
    return { x, y, w: Math.max(...xs) - x + pad, h: Math.max(...ys) - y + pad };
  });
  const path = (poly: [number, number][]) => (poly.length ? `M${poly.map((p) => `${p[0].toFixed(1)},${(-p[1]).toFixed(1)}`).join('L')}Z` : '');
  const centre = (poly: [number, number][]) => {
    const n = poly.length || 1;
    return { x: poly.reduce((s, p) => s + p[0], 0) / n, y: -poly.reduce((s, p) => s + p[1], 0) / n };
  };
  const stroke = $derived(box.w / 260);
  const fontSize = $derived(Math.max(box.w, box.h) / 26);
  const inBox = (poly: [number, number][]) => poly.some((p) => p[0] >= box.x && p[0] <= box.x + box.w && -p[1] >= box.y && -p[1] <= box.y + box.h);
  const counts = $derived({
    neu: plan.buildings.filter((b) => b.status === 'new').length,
    changed: plan.buildings.filter((b) => b.status === 'changed').length,
    removed: plan.removed.length
  });
</script>

<figure class="sketch" class:mini>
  <svg viewBox="{box.x} {box.y} {box.w} {box.h}" style:height="{height}px" role="img" aria-label={t('Site plan sketch: {n} new, {c} changed, {r} removed buildings', { n: counts.neu, c: counts.changed, r: counts.removed })} preserveAspectRatio="xMidYMid meet">
    {#each plan.context ?? [] as c, i (i)}
      {#if inBox(c.poly)}<path d={path(c.poly)} class="ctx" stroke-width={stroke} />{/if}
    {/each}
    {#each plan.zones as z, i (i)}
      <path d={path(z.poly)} class="zone {z.kind}" stroke-width={stroke * 1.4} stroke-dasharray="{stroke * 6} {stroke * 4}" />
    {/each}
    {#each plan.removed as b (b.id)}
      <path d={path(b.poly)} class="removed" stroke-width={stroke * 1.4} stroke-dasharray="{stroke * 3} {stroke * 3}" />
    {/each}
    {#each plan.buildings as b (b.id)}
      <path d={path(b.poly)} class="b {b.status}" stroke-width={stroke} />
    {/each}
    {#if labels && !mini}
      {#each plan.buildings as b (b.id)}
        {@const c = centre(b.poly)}
        <text x={c.x} y={c.y} font-size={fontSize} dominant-baseline="central" text-anchor="middle" class="fl {b.status}">{b.floors}</text>
      {/each}
    {/if}
    {#if !mini}
      <g transform="translate({box.x + box.w - fontSize * 1.4} {box.y + fontSize * 1.6})" class="north">
        <path d="M0,{-fontSize} L{fontSize * 0.45},{fontSize * 0.5} L0,{fontSize * 0.2} L{-fontSize * 0.45},{fontSize * 0.5} Z" />
        <text y={fontSize * 1.35} font-size={fontSize * 0.75} text-anchor="middle">N</text>
      </g>
    {/if}
  </svg>
</figure>

<style>
  .sketch {
    margin: 0;
    background: var(--salbei-2, #f3f5f1);
    border-radius: var(--r-kasten);
    display: flex;
    justify-content: center;
    overflow: hidden;
  }
  .sketch.mini {
    border-radius: var(--r-marke);
  }
  svg {
    width: 100%;
    display: block;
  }
  .ctx {
    fill: color-mix(in srgb, var(--tinte) 9%, transparent);
    stroke: color-mix(in srgb, var(--tinte) 16%, transparent);
  }
  .zone {
    fill: color-mix(in srgb, var(--white) 70%, transparent);
    stroke: color-mix(in srgb, var(--tinte) 45%, transparent);
  }
  .zone.generative-zone {
    fill: color-mix(in srgb, var(--v-300, #7a8f6a) 6%, var(--white));
  }
  .b {
    stroke: var(--tinte);
    stroke-linejoin: round;
  }
  .b.same {
    fill: color-mix(in srgb, var(--tinte) 22%, var(--white));
    stroke: color-mix(in srgb, var(--tinte) 55%, transparent);
  }
  .b.new {
    fill: var(--v-300, #7a8f6a);
  }
  .b.changed {
    fill: color-mix(in srgb, var(--v-300, #7a8f6a) 55%, var(--white));
  }
  .removed {
    fill: none;
    stroke: var(--ui-danger, #b3261e);
  }
  .fl {
    fill: var(--tinte);
    font-weight: 600;
    font-family: var(--font-family-mono, monospace);
  }
  .fl.new {
    fill: var(--white);
  }
  .north path {
    fill: var(--tinte);
  }
  .north text {
    fill: var(--tinte);
    font-weight: 600;
  }
</style>
