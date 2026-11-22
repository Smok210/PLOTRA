<script lang="ts">
  // Standort-Tool, linke Spalte (Dok. 74 Stufe 4): zwei Reiter statt drei Spalten.
  //  · Karte: vier Ansichten als Kacheln mit Piktogramm, Fortbewegung, darunter die Kennzahlen der Ansicht (Zahlenkacheln,
  //    nächstes Ziel je Thema mit Piktogramm und Wegbalken, Netz-Befunde, Schichten-Zeilen). Themen und Ebenen filtert die
  //    Legende im Plan, Skizzieren sitzt im Plankopf.
  //  · Bewertung: Eignungsprofil mit den Grundlagen des früheren Steckbriefs.
  import Icon from '../../components/ui/Icon.svelte';
  import Button from '../../components/ui/Button.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import LocationDetails from './LocationDetails.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { siteMap, MAP_VIEWS, VIEW_ICON, MODE_VIEWS, viewLabel, type MapTool } from '../../lib/workspace/siteMap.svelte';
  import type { TravelMode } from '../../lib/workspace/siteMapTypes';
  import { t } from '../../lib/i18n/index.svelte';

  const ws = getWorkspace();
  const canEdit = $derived(!ws.readOnly && siteMap.canEdit);
  /** Fortbewegung wirkt nur in Erreichbarkeit und Wege */
  const targetView = $derived(MODE_VIEWS.includes(siteMap.view));
  const tab = $derived(siteMap.detailTab === 'view' || siteMap.sharedView ? 'map' : 'rating');
  const editedAuto = $derived(siteMap.edits.hidden.length + Object.keys(siteMap.edits.moved).length);

  function pickTool(tool: MapTool) {
    siteMap.tool = siteMap.tool === tool ? 'select' : tool;
    siteMap.selectedShape = null;
    if (siteMap.tool === 'edit' && siteMap.view !== 'network') siteMap.setView('network');
  }
</script>

<div class="loc-controls" data-testid="location-controls">
  {#if !siteMap.sharedView}
    <div class="loc-tabs" role="tablist" aria-label={t('Location analysis')}>
      <button role="tab" class="loc-tab" class:on={tab === 'map'} aria-selected={tab === 'map'} onclick={() => (siteMap.detailTab = 'view')}>{t('Map')}</button>
      <button role="tab" class="loc-tab" class:on={tab === 'rating'} aria-selected={tab === 'rating'} onclick={() => (siteMap.detailTab = 'suitability')}>{t('Rating')}</button>
    </div>
  {/if}

  {#if tab === 'map'}
    <ul class="views" aria-label={t('View')}>
      {#each MAP_VIEWS as v (v)}
        <li>
          <button type="button" class="view" class:on={siteMap.view === v} aria-pressed={siteMap.view === v} onclick={() => siteMap.setView(v)}>
            <Icon name={VIEW_ICON[v]} size={18} strokeWidth={1.7} />
            <span>{viewLabel(v)}</span>
          </button>
        </li>
      {/each}
    </ul>
    {#if targetView}
      <SegmentedControl
        value={siteMap.mode}
        label={t('Travel mode')}
        stretch
        options={[
          { value: 'walk' as TravelMode, label: t('On foot'), icon: 'walk' },
          { value: 'bike' as TravelMode, label: t('Bike'), icon: 'bike' }
        ]}
        onchange={(m) => siteMap.setMode(m)}
      />
    {:else if siteMap.view === 'network' && canEdit}
      <!-- Netz & Struktur: vorgeschlagene Achsen und Grünzüge verschieben oder ausblenden -->
      <div class="edit-row">
        <Button variant="secondary" size="small" icon="pencil" selected={siteMap.tool === 'edit'} aria-pressed={siteMap.tool === 'edit'} onclick={() => pickTool('edit')}>{t('Edit suggestions')}</Button>
        <Button variant="ghost" size="small" icon="undo" disabled={!editedAuto} onclick={() => siteMap.resetAuto()}>{t('Reset suggestions')}</Button>
      </div>
    {/if}
    <LocationDetails part="view" />
  {:else}
    <LocationDetails part="rating" />
  {/if}
</div>

<style>
  .loc-controls {
    display: flex;
    flex-direction: column;
    gap: 14px;
    color: var(--tinte-2);
    font-size: var(--ui-fs-1);
  }
  /* Reiter „Karte“ | „Bewertung“ wie die Unterreiter des Schrittpanels */
  .loc-tabs {
    display: flex;
    gap: 16px;
    margin: -6px 0 2px;
    border-bottom: 1px solid var(--linie);
  }
  .loc-tab {
    padding: 6px 0 8px;
    font-size: var(--fs-ui);
    font-weight: 500;
    color: var(--tinte-2);
    border-bottom: 2px solid transparent;
    margin-bottom: -1px;
  }
  .loc-tab.on {
    color: var(--tinte);
    border-bottom-color: var(--v-500);
  }
  .loc-tab:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 2px;
  }
  /* vier Ansichten als 2 × 2 Kacheln mit Piktogramm */
  .views {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 4px;
  }
  .view {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px;
    background: var(--hover, #f2f4f2);
    border-radius: var(--r-knopf);
    text-align: left;
    font-size: var(--fs-ui);
    font-weight: 500;
    color: var(--tinte-2);
    transition:
      background-color 160ms var(--kurve),
      color 160ms var(--kurve);
  }
  .view :global(svg) {
    color: var(--ui-text-3);
    transition: color 160ms var(--kurve);
  }
  .view:hover {
    background: var(--hover);
    color: var(--tinte);
  }
  .view.on {
    background: var(--v-50);
    color: var(--v-500);
    font-weight: 600;
  }
  .view.on :global(svg) {
    color: var(--v-500);
  }
  .view:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 1px;
  }
  /* Themenchip: Farbe nur als Punkt (Themenfarbe als feine Marke, wie die Streifen der Ziele im Plan) */
  .edit-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  /* schmal: das Schrittpanel liegt als Schublade über dem Blatt, unten links schwebt der Assistenten-Knopf (48 px,
     Workspace .agent-fab) – unten so viel Luft, dass sich die letzten Zeilen über ihn hinausschieben lassen */
  @media (max-width: 640px) {
    .loc-controls {
      padding-bottom: calc(48px + 16px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
  .view,
  .view :global(svg) {
      transition: none;
    }
  }
</style>
