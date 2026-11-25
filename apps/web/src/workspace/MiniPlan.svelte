<script lang="ts">
  // Mini-Grundriss (SVG) eines Szenarios für Szenariokarten und Vergleich.
  import type { PlotraObject } from '../lib/types';
  import { footprintPolygon, transformPoints } from '../lib/util/geo';
  import { t } from '../lib/i18n/index.svelte';
  import { mergedBuildings, multiPolygonPath, type PlanBounds } from '../lib/workspace/miniPlanShapes';

  interface Props {
    objects: PlotraObject[];
    size?: number;
    label?: string;
    /** fester Ausschnitt (Weltkoordinaten) statt Einpassen – gleicher Maßstab für mehrere Pläne */
    frame?: PlanBounds | null;
    /** Seitenverhältnis Breite/Höhe (Standard quadratisch) */
    aspect?: number;
  }
  let { objects, size = 120, label, frame = null, aspect = 1 }: Props = $props();

  const shapes = $derived.by(() => {
    const list: { d: string; kind: string }[] = [];
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    // Gebäude als eine verschnittene Fläche (keine Trennlinie zwischen aneinanderstoßenden Baukörpern), über den Zonen
    const merged = mergedBuildings(objects);
    for (const poly of merged)
      for (const [x, y] of poly[0] ?? []) {
        minX = Math.min(minX, x); minY = Math.min(minY, y); maxX = Math.max(maxX, x); maxY = Math.max(maxY, y);
      }
    for (const o of objects) {
      if (o.type === 'building' || !('footprint' in o) || !o.footprint) continue;
      const pts = transformPoints(footprintPolygon(o.footprint), o.transformation);
      if (pts.length < 2) continue;
      for (const p of pts) {
        minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y);
      }
      list.push({ d: pts.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${(-p.y).toFixed(1)}`).join(' ') + 'Z', kind: o.type === 'zone' ? String(o.properties.type) : o.type });
    }
    if (merged.length) list.push({ d: multiPolygonPath(merged), kind: 'building' });
    if (frame) ({ minX, minY, maxX, maxY } = frame);
    if (!list.length && !frame) return { list, vb: '0 0 100 100' };
    const pad = Math.max(maxX - minX, maxY - minY) * 0.08 + 2;
    return { list, vb: `${minX - pad} ${-maxY - pad} ${maxX - minX + 2 * pad} ${maxY - minY + 2 * pad}` };
  });
</script>

<svg class="mini" width={size} height={size} style:aspect-ratio={aspect} viewBox={shapes.vb} role="img" aria-label={label ?? t('Scenario plan')} preserveAspectRatio="xMidYMid meet">
  {#each shapes.list as s, i (i)}
    <path d={s.d} class={s.kind} fill-rule="evenodd" vector-effect="non-scaling-stroke" />
  {/each}
</svg>

<style>
  /* Website-Sprache (18.11.2026): Plan auf Planweiß, Gebäude weiß mit Tintenkante, Grundstücksgrenze und Zone violett,
     Grün Salbei, Parken Flieder. */
  .mini {
    background: var(--flaeche-plan);
    border-radius: var(--r-knopf-s);
    box-shadow: inset 0 0 0 1px var(--linie-2);
    display: block;
    width: 100%;
    height: auto;
    aspect-ratio: 1;
  }
  path {
    fill: none;
    stroke: var(--linie-knopf);
    stroke-width: 1;
  }
  .building {
    fill: var(--white);
    stroke: var(--tinte);
    stroke-width: 1.2;
  }
  .generative-zone {
    stroke: var(--v-300);
    fill: color-mix(in srgb, var(--graphite-100) 6%, transparent);
  }
  .statistics-zone {
    stroke: var(--tinte-2);
    stroke-dasharray: 4 3;
  }
  .site-boundary {
    stroke: var(--v-500);
    stroke-width: 1.5;
  }
  .park {
    fill: color-mix(in srgb, var(--graphite-100) 10%, transparent);
  }
  .parking {
    fill: color-mix(in srgb, var(--graphite-100) 16%, transparent);
  }
</style>
