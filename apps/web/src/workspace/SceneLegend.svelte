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
  import { bandLegend, colourLegend, layerLegendModel, setbackLegend, unitTypeEntries, type LegendModel } from '../lib/workspace/legends';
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
    if (ws.showSetbacks && ws.setbacks && (ws.setbacks.areas.length || ws.setbacks.context?.length)) out.push(setbackLegend(!!ws.setbacks.context?.length));
    // offenes Planblatt: dessen Kopf trägt die Wohnungstypen schon – hier nicht wiederholen (und die Statuszeile nicht verdecken)
    const sheetOpen = ws.step === 'plans' && !!plan.sheet;
    if (!sheetOpen && (ws.colorBy === 'function' || ws.colorBy === 'unit')) {
      const present = new Set<string>();
      for (const b of buildings) for (const md of (b.detailing.type === 'detailed' ? b.detailing.meshDatas : null) ?? []) if (md.properties?.type === 'apartment') present.add(md.properties.unitTypeName ?? 'Generic');
      const g = colourLegend(ws.colorBy, ws.buildingFunctions, unitTypeEntries(present, ws.unitAreaSpans));
      if (g) out.push(g);
    }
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
    /* freier Streifen unter dem Schritt-Panel, rechts neben dem Assistenten-Knopf (48 px) */
    left: calc(var(--ws-gap) + 60px);
    bottom: calc(var(--ws-gap) + 4px);
    z-index: 24;
  }
  .toggle {
    width: 40px;
    height: 40px;
    display: grid;
    place-items: center;
    border-radius: 50%;
    color: var(--ui-text-2);
    transition: background var(--ui-fast, 140ms), color var(--ui-fast, 140ms);
  }
  .toggle:hover {
    color: var(--ui-text);
    background: var(--ui-sunken);
  }
  .toggle.on {
    color: var(--ui-accent-strong);
    background: var(--ui-accent-soft);
  }
  .card {
    position: absolute;
    /* über dem Streifen der Werkzeugleisten; ohne Panel bündig am linken Rand */
    left: -60px;
    bottom: calc(100% + 16px);
    width: 248px;
    max-width: calc(100vw - var(--ws-gap) * 2);
    max-height: min(50vh, 440px);
    display: flex;
    flex-direction: column;
    padding: 10px 12px 12px;
  }
  /* Schritt-Panel offen: rechts daneben, damit die Legende keine Bedienelemente des Panels überdeckt */
  .beside-panel .card {
    left: calc(var(--ws-panel-w) + var(--ws-gap) - 60px);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-bottom: 8px;
  }
  .close {
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border-radius: var(--ui-r-sm);
    color: var(--ui-text-2);
  }
  .close:hover {
    background: var(--ui-sunken);
    color: var(--ui-text);
  }
  .list {
    display: flex;
    flex-direction: column;
    gap: 12px;
    overflow: auto;
    min-height: 0;
  }
  .list > :global(.legend + .legend) {
    padding-top: 10px;
    border-top: 1px solid var(--ui-line);
  }
  /* schmale Fenster: das Panel füllt die Breite – die Legende liegt dann links über dem Streifen und ist eingeklappt gestartet */
  @media (max-width: 900px) {
    .beside-panel .card {
      left: -60px;
    }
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
