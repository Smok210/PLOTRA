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
            <Icon name={VIEW_ICON[v]} size={18} />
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
    gap: 12px;
    color: var(--tinte-2);
    font-size: var(--ui-fs-1);
  }
  /* Reiter „Karte“ | „Bewertung“ wie die Unterreiter des Schrittpanels */
  .loc-tabs {
    display: flex;
    gap: 16px;
    margin: -16px -16px 4px;
    padding: 0 16px;
    border-bottom: 1px solid var(--fog);
  }
  .loc-tab {
    height: 40px;
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-normal);
    color: var(--ink-60);
    border-bottom: 1px solid transparent;
    margin-bottom: -1px;
  }
  .loc-tab.on {
    color: var(--ink);
    font-weight: var(--p-gewicht-betont);
    border-bottom-color: var(--zustand);
  }
  .loc-tab:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  /* vier Ansichten als 2 × 2 Kacheln gleicher Höhe (Lovable `.project-view-tiles`): Symbol über dem Namen,
     Nebel-Kante, gewählt schwarz gefüllt – nichts springt, auch wenn ein Name zwei Zeilen braucht */
  .views {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: 1fr 1fr;
    grid-auto-rows: 68px;
    gap: 6px;
  }
  .views li { display: flex; }
  .view {
    width: 100%;
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 6px;
    padding: 6px 4px;
    background: var(--white);
    border: 1px solid var(--fog);
    border-radius: var(--r-knopf);
    text-align: center;
    font-size: var(--p-schrift-11);
    font-weight: var(--p-gewicht-normal);
    line-height: var(--p-zeile-eng);
    color: var(--slate);
    transition:
      background-color var(--p-dauer-bedien) var(--p-kurve-aus),
      color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .view span { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 100%; }
  .view :global(svg) {
    color: currentColor;
    flex: none;
  }
  @media (hover: hover) and (pointer: fine) {
  .view:hover {
    background: var(--frost);
    color: var(--ink);
  }
}
  .view.on {
    background: var(--zustand);
    border-color: var(--zustand);
    color: var(--auf-zustand);
  }
  @media (hover: hover) and (pointer: fine) {
  .view.on:hover {
    background: var(--zustand);
    border-color: var(--zustand);
    color: var(--auf-zustand);
  }
}
  .view:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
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
