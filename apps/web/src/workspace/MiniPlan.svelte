<script lang="ts">
  // Mini-Grundriss (SVG) eines Szenarios für Szenariokarten und Vergleich.
  import type { PlotraObject } from '../lib/types';
  import { footprintPolygon, transformPoints } from '../lib/util/geo';
  import { t } from '../lib/i18n/index.svelte';

  interface Props {
    objects: PlotraObject[];
    size?: number;
    label?: string;
  }
  let { objects, size = 120, label }: Props = $props();

  const shapes = $derived.by(() => {
    const list: { d: string; kind: string }[] = [];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const o of objects) {
      if (!('footprint' in o) || !o.footprint) continue;
      const pts = transformPoints(footprintPolygon(o.footprint), o.transformation);
      if (pts.length < 2) continue;
      for (const p of pts) {
        minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
      }
      list.push({ d: pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${(-p.y).toFixed(1)}`).join(' ') + 'Z', kind: o.type === 'zone' ? String(o.properties.type) : o.type });
    }
    if (!list.length) return { list, vb: '0 0 100 100' };
    const pad = Math.max(maxX - minX, maxY - minY) * 0.08 + 2;
    return { list, vb: `${minX - pad} ${-maxY - pad} ${maxX - minX + 2 * pad} ${maxY - minY + 2 * pad}` };
  });
</script>

<svg class="mini" width={size} height={size} viewBox={shapes.vb} role="img" aria-label={label ?? t('Scenario plan')} preserveAspectRatio="xMidYMid meet">
  {#each shapes.list as s, i (i)}
    <path d={s.d} class={s.kind} vector-effect="non-scaling-stroke" />
  {/each}
</svg>

<style>
  .mini {
    background: var(--ui-sunken);
    border-radius: var(--ui-r-sm);
    display: block;
    width: 100%;
    height: auto;
    aspect-ratio: 1;
  }
  path {
    fill: none;
    stroke: var(--ui-line-strong);
    stroke-width: 1;
  }
  .building {
    fill: var(--ui-surface);
    stroke: var(--ui-text);
    stroke-width: 1.4;
  }
  .generative-zone {
    stroke: var(--ui-ok);
    fill: rgba(35, 150, 109, 0.08);
  }
  .statistics-zone {
    stroke: var(--orange-400);
  }
  .site-boundary {
    stroke-dasharray: 3 2;
  }
  .park {
    fill: rgba(140, 196, 154, 0.5);
  }
  .parking {
    fill: rgba(168, 164, 158, 0.3);
  }
</style>
