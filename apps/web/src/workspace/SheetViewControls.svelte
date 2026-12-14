<script lang="ts">
  // Ansichtsleiste eines Plan-Blatts: Zoom (unten rechts) und Maßstabsleiste am unteren linken Rand der Zeichenfläche – sie wandert
  // nicht mit dem Plan und überlagert so keine Grundrisse (Nutzer 04.12.2026)
  import IconButton from '../components/ui/IconButton.svelte';
  import { MAX_ZOOM, scaleBarLength, type PanZoom } from '../lib/workspace/panZoom.svelte';
  import { t } from '../lib/i18n/index.svelte';

  interface Props {
    pz: Pick<PanZoom, 'zoom' | 'px' | 'zoomAt' | 'fit'>;
    /** ohne Zoomleiste (PlanSheet hat eine eigene) */
    scaleOnly?: boolean;
  }
  let { pz, scaleOnly = false }: Props = $props();
  const len = $derived(scaleBarLength(pz.px));
  const w = $derived(Math.round(len / pz.px));
</script>

<div class="scale" aria-hidden="true">
  <div class="bar" style:width="{w}px"><span class="full"></span><span class="empty"></span></div>
  <div class="nums" style:width="{w}px"><span>0</span><span>{len < 1 ? `${Math.round(len * 100)} cm` : `${len} m`}</span></div>
</div>
{#if !scaleOnly}
  <div class="zoom" onpointerdown={(e) => e.stopPropagation()} ondblclick={(e) => e.stopPropagation()} role="toolbar" tabindex="-1">
    <IconButton size="small" icon="minus" label={t('Zoom out')} placement="top" disabled={pz.zoom <= 1} onclick={() => pz.zoomAt(1 / 1.5)} />
    <button class="pct" type="button" onclick={pz.fit} title={t('Fit plan to sheet')}>{Math.round(pz.zoom * 100)} %</button>
    <IconButton size="small" icon="plus" label={t('Zoom in')} placement="top" disabled={pz.zoom >= MAX_ZOOM} onclick={() => pz.zoomAt(1.5)} />
    <span class="sep"></span>
    <IconButton size="small" icon="fit" label={t('Fit plan to sheet')} placement="top" disabled={pz.zoom === 1} onclick={pz.fit} />
  </div>
{/if}

<style>
  .scale {
    position: absolute;
    left: 16px;
    bottom: 14px;
    pointer-events: none;
    color: var(--tinte-2);
    font: 500 11px/1 var(--font-family-mono);
  }
  .bar {
    display: flex;
    height: 5px;
  }
  .bar span {
    flex: 1;
    border: 1px solid var(--tinte);
  }
  .bar .full {
    background: var(--tinte);
  }
  .bar .empty {
    border-left: 0;
  }
  .nums {
    display: flex;
    justify-content: space-between;
    margin-top: 4px;
  }
  .nums span:last-child {
    transform: translateX(50%);
  }
  .zoom {
    position: absolute;
    right: 12px;
    bottom: 12px;
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 4px;
    background: var(--white);
    border-radius: var(--r-panel);
    box-shadow: var(--ui-float-shadow);
    cursor: default;
  }
  .pct {
    min-width: 52px;
    height: 28px;
    border: 0;
    background: none;
    border-radius: var(--r-knopf-s);
    font: 500 12px var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    color: var(--tinte);
    cursor: pointer;
    transition: background-color 160ms var(--kurve);
  }
  .pct:hover {
    background: var(--hover);
  }
  .pct:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .sep {
    width: 1px;
    height: 18px;
    background: var(--linie);
    margin: 0 4px;
  }
</style>
