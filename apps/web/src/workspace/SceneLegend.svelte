<script lang="ts">
  // Legende in der Ansicht (Nutzer 17.11.2026: „Generell überall Legenden für die Kartenebenen anzeigen“): kompakt, für alles,
  // was gerade sichtbar ist – eingeschaltete Kartenebenen, Fassadenfarben (Lärm/Sonne), Abstandsflächen, Gebäudefarben.
  // Ein Knopf im freien Streifen unten links (neben dem Assistenten) blendet sie ein und aus; die Fläche öffnet sich darüber,
  // neben dem Schritt-Panel (nie über Werkzeugleiste oder Ansichtsleiste). Auf schmalen Fenstern startet sie eingeklappt.
  // Ohne sichtbare Ebene oder Farbdarstellung erscheint nichts.
  import { untrack } from 'svelte';
  import Icon from '../components/ui/Icon.svelte';
  import Legend from '../components/ui/Legend.svelte';
  import { tooltip } from '../lib/actions/tooltip';
  import { t } from '../lib/i18n/index.svelte';
  import { layerLegends } from '../lib/scene/layers/layerLegends.svelte';
  import { storage } from '../lib/stores/ui';
  import { getWorkspace } from '../lib/workspace/context';
  import { facadeBands } from '../lib/workspace/environment';
  import { environmentData } from '../lib/workspace/environmentData.svelte';
  import { plan } from '../lib/workspace/planState.svelte';
  import { bandLegend, colourLegend, unitSunLegend, layerLegendModel, setbackLegend, terrainAnalysisLegend, unitTypeEntries, type LegendModel } from '../lib/workspace/legends';
  import { isAnalysisMode } from '../lib/scene/terrainAnalysis';
  import type { BuildingObject } from '../lib/types';

  const ws = getWorkspace();
  const layers = $derived(ws.sceneLayers);

  /** eingeschaltete Kartenebenen des Projekts (oberste zuerst) */
  const visibleLayers = $derived(
    layers ? [...layers.imported].filter((l) => l.available && layers.getState(l.projectLayerId).visible).sort((a, b) => b.stackIndex - a.stackIndex) : []
  );
  $effect(() => {
    const ids = visibleLayers.map((l) => l.layerId);
    untrack(() => void layerLegends.ensure(ids));
  });

  const buildings = $derived(ws.objects.filter((o): o is BuildingObject => o.type === 'building' && o.detailing.type === 'detailed' && o.properties?.isVisible !== false));

  const legends = $derived.by<LegendModel[]>(() => {
    const out: LegendModel[] = [];
    // Fassadenfarben: nur, wenn an einer Fassade wirklich eine Farbe liegt
    const mode = environmentData.bandMode;
    if (mode !== 'off' && buildings.some((b) => facadeBands(b, environmentData.of(b), mode).length > 0)) {
      const g = bandLegend(mode);
      if (g) out.push(g);
    }
    if (ws.showSetbacks && ws.setbacks && (ws.setbacks.areas.length || ws.setbacks.context?.length)) out.push(setbackLegend(!!ws.setbacks.context?.length, !!ws.setbacks.notes));
    // offenes Planblatt: dessen Kopf trägt die Wohnungstypen schon – hier nicht wiederholen (und die Statuszeile nicht verdecken)
    const sheetOpen = ws.step === 'plans' && !!plan.sheet;
    if (!sheetOpen && (ws.sceneColorBy === 'function' || ws.sceneColorBy === 'unit')) {
      const present = new Set<string>();
      for (const b of buildings) for (const md of (b.detailing.type === 'detailed' ? b.detailing.meshDatas : null) ?? []) if (md.properties?.type === 'apartment') present.add(md.properties.unitTypeName ?? 'Generic');
      const g = colourLegend(ws.sceneColorBy, ws.buildingFunctions, unitTypeEntries(present, ws.unitAreaSpans));
      if (g) out.push(g);
    }
    if (!sheetOpen && ws.sceneColorBy === 'unitSun') out.push(unitSunLegend(ws.unitSun, ws.unitSunRunning));
    // abgeleitete Geländeanalyse als Bodenfärbung (TWI, HAND, Wärme, Blau-Grün), sobald sie gezeichnet ist
    if (isAnalysisMode(ws.terrainMode) && ws.terrainAnalysis?.mode === ws.terrainMode && ws.terrainAnalysis.status === 'done') out.push(terrainAnalysisLegend(ws.terrainMode));
    for (const l of visibleLayers) {
      const s = layerLegends.of(l.layerId);
      if (s?.status !== 'done') continue;
      const g = layerLegendModel(l.displayName, s.legend);
      // Luftbilder und Grundkarten ohne Legende gehören nicht in die Ansicht (der Hinweis steht im Panel bei der Karte)
      if (g.origin === 'none' && l.group === 'base') continue;
      out.push(g);
    }
    return out;
  });

  let open = $state(untrack(() => storage.get<boolean | null>('sceneLegendOpen', null) ?? (typeof window !== 'undefined' && window.innerWidth >= 1100)));
  function toggle() {
    open = !open;
    storage.set('sceneLegendOpen', open);
  }
  const uid = `scene-legend-${Math.random().toString(36).slice(2, 8)}`;
</script>

{#if legends.length}
  <div class="scene-legend" class:beside-panel={ws.panelOpen} data-testid="scene-legend">
    {#if open}
      <section class="card hk-float" id={uid} aria-label={t('Legend')}>
        <header>
          <span class="hk-group-title">{t('Legend')}</span>
          <button type="button" class="close" aria-label={t('Hide legend')} onclick={toggle}><Icon name="x" size={14} /></button>
        </header>
        <div class="list">
          {#each legends as g (g.id)}
            <Legend legend={g} compact heading />
          {/each}
        </div>
      </section>
    {/if}
    <button
      type="button"
      class="toggle hk-float"
      class:on={open}
      aria-expanded={open}
      aria-controls={uid}
      aria-label={open ? t('Hide legend') : t('Show legend')}
      use:tooltip={{ text: open ? t('Hide legend') : t('Show legend'), description: t('Colours of the visible map layers and overlays'), placement: 'top' }}
      onclick={toggle}
    >
      <Icon name="list" size={18} />
    </button>
  </div>
{/if}

<style>
  .scene-legend {
    position: absolute;
    /* unten links auf der freien Arbeitsfläche (der Assistent hat seinen Knopf seit 25.11.2026 in der Kopfleiste) */
    left: calc(var(--ws-left, 0px) + 14px);
    bottom: 64px;
    z-index: 24;
  }
  .toggle {
    width: 48px;
    height: 48px;
    display: grid;
    place-items: center;
    border-radius: var(--r-pill);
    color: var(--tinte-2);
    transition:
      background-color var(--p-dauer-bedien) var(--p-kurve-aus),
      color var(--p-dauer-bedien) var(--p-kurve-aus),
      box-shadow var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .toggle:hover {
    color: var(--tinte);
    background: var(--hover);
  }
}
  /* gewählt: weiße Kachel mit Petrol-Kante */
  .toggle.on {
    color: var(--tinte);
    background: var(--white);
    box-shadow:
      var(--wahl-kante),
      var(--schatten-schwebe);
  }
  .card {
    position: absolute;
    /* über dem Streifen der Werkzeugleisten, bündig mit dem eigenen Knopf */
    left: 0;
    bottom: calc(100% + 12px);
    width: 248px;
    max-width: calc(100vw - var(--ws-gap) * 2);
    max-height: min(50vh, 440px);
    display: flex;
    flex-direction: column;
    padding: 12px 12px;
  }
  @media (prefers-reduced-motion: no-preference) {
    .card {
      animation: auf var(--p-dauer-wechsel) var(--p-kurve-aus);
    }
  }
  @keyframes auf {
    from {
      opacity: 0;
      transform: translateY(6px) scale(0.985);
    }
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 8px;
  }
  header :global(.hk-group-title) {
    font-size: var(--p-schrift-12);
  }
  .close {
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border-radius: var(--r-knopf-s);
    color: var(--tinte-2);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus), color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .close:hover {
    background: var(--hover);
    color: var(--tinte);
  }
}
  .list {
    display: flex;
    flex-direction: column;
    gap: 12px;
    overflow: auto;
    min-height: 0;
    scrollbar-width: thin;
    scrollbar-color: var(--linie-knopf) transparent;
  }
  .list > :global(.legend + .legend) {
    padding-top: 10px;
    border-top: 1px solid var(--linie-2);
  }
  @media (max-width: 900px) {
    .card {
      width: min(248px, calc(100vw - var(--ws-gap) * 2));
      max-height: min(42vh, 360px);
    }
  }
  @media (max-width: 640px) {
    .scene-legend {
      bottom: calc(4.5rem + 4px);
    }
  }
</style>
