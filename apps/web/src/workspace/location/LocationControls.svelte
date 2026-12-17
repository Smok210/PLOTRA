<script lang="ts">
  // Standort-Tool, linke Spalte (Dok. 74 Stufe 4): zwei Reiter statt drei Spalten.
  //  · Karte: vier Ansichten als Wahlzeilen mit Piktogramm (02.12.2026, vorher Kacheln), Fortbewegung, darunter die Kennzahlen der Ansicht (Zahlenkacheln,
  //    nächstes Ziel je Thema mit Piktogramm und Wegbalken, Netz-Befunde, Schichten-Zeilen). Themen und Ebenen filtert die
  //    Legende im Plan, Skizzieren sitzt im Plankopf.
  //  · Bewertung: Eignungsprofil mit den Grundlagen des früheren Steckbriefs.
  import Icon from '../../components/ui/Icon.svelte';
  import Button from '../../components/ui/Button.svelte';
  import Reiter from '../../components/ui/Reiter.svelte';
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
    <div class="loc-tabs">
      <Reiter
        value={tab}
        items={[
          { value: 'map', label: t('Map') },
          { value: 'rating', label: t('Rating') }
        ]}
        ariaLabel={t('Location analysis')}
        onchange={(k) => (siteMap.detailTab = k === 'map' ? 'view' : 'suitability')}
      />
    </div>
  {/if}

  {#if tab === 'map'}
    <!-- Ansichtswahl als Wahlliste (Zeilen mit Symbol), nicht als umrandete Kacheln -->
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
  /* Reiter „Karte“ | „Bewertung“: Reiter.svelte, Linie kommt von dort */
  .loc-tabs {
    margin: -16px -16px 4px;
    padding: 0 16px;
    min-width: 0;
  }
  /* vier Ansichten als ruhige Wahlliste (02.12.2026) statt 2 × 2 umrandeter Kacheln: Zeile 32 hoch, Symbol + Name,
     gewählt = Petrol-Tönung (Listenzeile), keine Kante – keine Karten in der Panel-Karte */
  /* ohne seitliche Ausrückung: die Zeilen enden an der Inhaltskante des Panels (17.12.2026, lief 8 px über) */
  .views {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .views li { display: flex; min-width: 0; }
  .view {
    width: 100%;
    min-height: var(--h-bedien);
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 4px 8px;
    border-radius: var(--p-radius-bedien);
    text-align: left;
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-normal);
    line-height: var(--p-zeile-eng);
    color: var(--tinte);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .view span { min-width: 0; overflow-wrap: anywhere; }
  .view :global(svg) {
    color: var(--tinte-2);
    flex: none;
  }
  @media (hover: hover) and (pointer: fine) {
  .view:hover {
    background: var(--hover);
  }
}
  .view.on {
    background: var(--wahl-zeile);
  }
  .view.on :global(svg) {
    color: var(--zustand);
  }
  .view:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .view:active {
    transform: scale(0.97);
  }
  /* Themenchip: Farbe nur als Punkt (Themenfarbe als feine Marke, wie die Streifen der Ziele im Plan) */
  .edit-row {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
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
