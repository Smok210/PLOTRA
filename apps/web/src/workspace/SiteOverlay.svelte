<script lang="ts">
  // Standortziele in der Szene (Dok. 56 §4.3): Marken der nächsten Ziele je gewähltem Thema (Kita, Schule, Einkauf, ÖPNV …),
  // Verbindungslinie vom Grundstück zum jeweils nächsten Ziel mit Luftlinie. Gezeichnet als SVG über der Szene (keine
  // Szenen-Objekte), Lage je Bild aus der Kamera; Ziele hinter der Kamera entfallen. Eingeschaltet im Panel „Standort“.
  import { onDestroy, onMount } from 'svelte';
  import type { SceneView } from '../lib/scene/SceneView';
  import { lonLatToLocal } from '../lib/util/geo';
  import { formatNumber } from '../lib/util/math';
  import { siteAnalysis, CATEGORY_MARK, GROUP_COLOR, categoryLabel, formatDistance, type Poi, type PoiTopic } from '../lib/workspace/siteAnalysis.svelte';
  import { t } from '../lib/i18n/index.svelte';

  interface Props {
    host: HTMLElement;
    view: SceneView;
    referencePoint: [number, number];
  }
  let { host, view, referencePoint }: Props = $props();

  let frame = $state(0);
  let raf = 0;
  onMount(() => {
    const tick = () => {
      frame++;
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  });
  onDestroy(() => cancelAnimationFrame(raf));

  const topics = $derived<PoiTopic[]>(
    (siteAnalysis.analysis?.accessibility?.topics ?? []).filter((tp) => siteAnalysis.sceneGroups.includes(tp.group) && tp.items.length)
  );

  const shapes = $derived.by(() => {
    void frame;
    const a = siteAnalysis.analysis;
    if (!a) return null;
    const r = host.getBoundingClientRect();
    const sc = (lonlat: [number, number], z = 2) => {
      const s = view.toScreenVisible(lonLatToLocal(lonlat[0], lonlat[1], referencePoint), z);
      return s ? { x: s.x - r.left, y: s.y - r.top } : null;
    };
    const site = sc(a.at, 0);
    const marks: { x: number; y: number; topic: PoiTopic; poi: Poi; nearest: boolean }[] = [];
    for (const tp of topics) {
      tp.items.forEach((poi, i) => {
        const s = sc(poi.at);
        if (s) marks.push({ ...s, topic: tp, poi, nearest: i === 0 });
      });
    }
    return { site, marks };
  });

  const title = (m: { topic: PoiTopic; poi: Poi }) =>
    `${categoryLabel(m.topic.category)}${m.poi.name ? `: ${m.poi.name}` : ''} · ${formatDistance(m.poi.distance, formatNumber)}${m.poi.areaHa ? ` · ${formatNumber(m.poi.areaHa, 1)} ha` : ''}`;
</script>

{#if shapes}
  <svg class="site-lines" aria-hidden="true">
    {#if shapes.site}
      {#each shapes.marks.filter((m) => m.nearest) as m, i (i)}
        <line x1={shapes.site.x} y1={shapes.site.y} x2={m.x} y2={m.y} style:stroke={GROUP_COLOR[m.topic.group]} />
      {/each}
      <circle class="site-dot" cx={shapes.site.x} cy={shapes.site.y} r="5" />
    {/if}
  </svg>
  <div class="site-marks" role="list" aria-label={t('Destinations around the site')}>
    {#each shapes.marks as m, i (i)}
      <span role="listitem" class="mark" class:near={m.nearest} style:left="{m.x}px" style:top="{m.y}px" style:--c={GROUP_COLOR[m.topic.group]} title={title(m)}>
        {CATEGORY_MARK[m.topic.category]}
        {#if m.nearest}<span class="dist hk-num">{formatDistance(m.poi.distance, formatNumber)}</span>{/if}
      </span>
    {/each}
  </div>
{/if}

<style>
  .site-lines {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
    z-index: 5;
  }
  .site-lines line {
    stroke-width: 1.5;
    stroke-dasharray: 4 3;
    opacity: 0.8;
  }
  .site-dot {
    fill: var(--white);
    stroke: var(--v-500);
    stroke-width: 2.5;
  }
  .site-marks {
    position: absolute;
    inset: 0;
    pointer-events: none;
    z-index: 6;
  }
  .mark {
    position: absolute;
    transform: translate(-50%, -50%);
    min-width: 18px;
    height: 18px;
    padding: 0 4px;
    border-radius: 9px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    background: var(--white);
    color: var(--c);
    border: 1.5px solid var(--c);
    font: 600 10px/1 var(--font-family-mono);
    pointer-events: auto;
    cursor: default;
    opacity: 0.75;
    white-space: nowrap;
  }
  .mark.near {
    opacity: 1;
    background: var(--c);
    color: var(--white);
  }
  /* .hk-num setzt global Tintenfarbe – in der gefüllten Marke muss die Zahl weiß bleiben */
  .mark .dist {
    font-weight: 500;
    color: inherit;
  }
</style>
