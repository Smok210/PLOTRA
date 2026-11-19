<script lang="ts">
  // Standort-Tool (Dok. 59, Vereinfachung 19.11.2026): linke Spalte im Schritt „Standort“ – nur, was in der gewählten Ansicht
  // wirkt: Ansicht (Erreichbarkeit mit zuschaltbaren Luftlinien-Ringen; Netz & Struktur mit „Vorschläge bearbeiten“),
  // Themen und Fortbewegung (nur Erreichbarkeit und Wege), darunter Skizzieren. Die Schichten haben ihre Ebenen rechts.
  // Bausteine wie in den übrigen Schrittpanels: Gruppentitel (.hk-group-title), Segmentschalter, Symbolknöpfe mit Tooltip.
  // Themenchips tragen die Themenfarbe als Punkt – die Legende des Plans wiederholt sie nicht.
  import Icon from '../../components/ui/Icon.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Button from '../../components/ui/Button.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import Toggle from '../../components/ui/Toggle.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { siteMap, MAP_VIEWS, POI_GROUPS, VIEW_ICON, MODE_VIEWS, viewLabel, type MapTool } from '../../lib/workspace/siteMap.svelte';
  import { groupLabel } from '../../lib/workspace/siteAnalysis.svelte';
  import { MAP_GROUP_COLOR } from '../../lib/workspace/siteMapDraw';
  import type { SketchKind, TravelMode } from '../../lib/workspace/siteMapTypes';
  import { t } from '../../lib/i18n/index.svelte';

  const ws = getWorkspace();
  const canEdit = $derived(!ws.readOnly && siteMap.canEdit);
  /** Themen und Fortbewegung wirken nur in Erreichbarkeit und Wege */
  const targetView = $derived(MODE_VIEWS.includes(siteMap.view));

  const SKETCH: { kind: SketchKind; icon: string; label: () => string }[] = [
    { kind: 'arrow', icon: 'sketch-arrow', label: () => t('Draw arrow') },
    { kind: 'line', icon: 'sketch-line', label: () => t('Draw line') },
    { kind: 'area', icon: 'sketch-area', label: () => t('Draw area') },
    { kind: 'text', icon: 'sketch-text', label: () => t('Place text') }
  ];

  const toolHint = $derived(
    (
      {
        select: t('Sketches also appear on the report sheet.'),
        arrow: t('Click the start and end point on the plan. Esc ends.'),
        line: t('Click the points of the line, double-click to finish. Esc ends.'),
        area: t('Click the corners of the area, double-click to close it. Esc ends.'),
        text: t('Click where the note should go, then type. Esc ends.'),
        edit: t('Drag the suggested axes and green corridors or select and delete them. Esc ends.')
      } as Record<MapTool, string>
    )[siteMap.tool]
  );
  const editedAuto = $derived(siteMap.edits.hidden.length + Object.keys(siteMap.edits.moved).length);

  function pickTool(tool: MapTool) {
    siteMap.tool = siteMap.tool === tool ? 'select' : tool;
    siteMap.selectedShape = null;
    // Achsen und Grünzüge gibt es nur in „Netz & Struktur“; Skizzen sind in den Schichten ausgeblendet
    if (siteMap.tool === 'edit' && siteMap.view !== 'network') siteMap.setView('network');
    else if (siteMap.tool !== 'select' && siteMap.tool !== 'edit' && siteMap.view === 'layers') siteMap.setView('reach');
  }
</script>

<div class="loc-controls" data-testid="location-controls">
  <section class="grp" aria-labelledby="loc-views">
    <span id="loc-views" class="hk-group-title">{t('View')}</span>
    <ul class="views">
      {#each MAP_VIEWS as v (v)}
        <li>
          <button type="button" class="view" class:on={siteMap.view === v} aria-pressed={siteMap.view === v} onclick={() => siteMap.setView(v)}>
            <Icon name={VIEW_ICON[v]} size={18} strokeWidth={1.7} />
            <span>{viewLabel(v)}</span>
          </button>
        </li>
      {/each}
    </ul>
    {#if siteMap.view !== 'layers'}
      <!-- Gebäudekonturen aus: weiße Gebäude verschmelzen mit den weißen Straßen, es bleiben die Blöcke (Bildschirm und SVG-Blatt) -->
      <div class="overlay">
        <Toggle checked={siteMap.contours} label={t('Building outlines')} onchange={(on) => siteMap.setContours(on)} />
      </div>
    {/if}
    {#if siteMap.view === 'reach'}
      <!-- Zuschaltung der Erreichbarkeit: Luftlinien-Ringe 250 / 500 / 1000 m über den Isochronen (Standard aus) -->
      <div class="overlay">
        <Toggle checked={siteMap.airRings} label={t('Straight-line rings')} onchange={(on) => siteMap.setAirRings(on)} />
        <p class="hint">{t('250 / 500 / 1,000 m around the site. Where the reach stays well inside a ring, paths make detours.')}</p>
      </div>
    {:else if siteMap.view === 'network' && canEdit}
      <!-- Netz & Struktur: vorgeschlagene Achsen und Grünzüge verschieben oder ausblenden -->
      <div class="overlay">
        <div class="edit-row">
          <Button variant="secondary" size="small" icon="pencil" selected={siteMap.tool === 'edit'} aria-pressed={siteMap.tool === 'edit'} onclick={() => pickTool('edit')}>{t('Edit suggestions')}</Button>
          <Button variant="ghost" size="small" icon="undo" disabled={!editedAuto} onclick={() => siteMap.resetAuto()}>{t('Reset suggestions')}</Button>
        </div>
        {#if siteMap.tool === 'edit'}<p class="hint" aria-live="polite">{toolHint}</p>{/if}
      </div>
    {/if}
  </section>

  {#if targetView}
    <section class="grp" aria-labelledby="loc-groups">
      <span id="loc-groups" class="hk-group-title">{t('Topics')}</span>
      <div class="chips" role="group" aria-labelledby="loc-groups">
        {#each POI_GROUPS as g (g)}
          {@const on = siteMap.groups.includes(g)}
          <button type="button" class="chip" class:on aria-pressed={on} style:--c={MAP_GROUP_COLOR[g]} onclick={() => siteMap.toggleGroup(g)}>
            <i aria-hidden="true"></i>{groupLabel(g)}
          </button>
        {/each}
      </div>
    </section>

    <section class="grp" aria-labelledby="loc-mode">
      <span id="loc-mode" class="hk-group-title">{t('Travel mode')}</span>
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
    </section>
  {/if}

  {#if canEdit}
    <section class="grp" aria-labelledby="loc-sketch">
      <span id="loc-sketch" class="hk-group-title">{t('Sketch')}</span>
      <div class="tools" role="toolbar" aria-labelledby="loc-sketch">
        {#each SKETCH as s (s.kind)}
          <IconButton shape="square" size="medium" variant="secondary" icon={s.icon} label={s.label()} selected={siteMap.tool === s.kind} pressed={siteMap.tool === s.kind} onclick={() => pickTool(s.kind)} />
        {/each}
      </div>
      {#if siteMap.selectedShape}
        <Button variant="ghost" size="small" icon="trash" onclick={() => {
          if (siteMap.selectedShape) siteMap.removeShape(siteMap.selectedShape);
          siteMap.selectedShape = null;
        }}>{t('Remove selected element')}</Button>
      {/if}
      {#if siteMap.tool !== 'edit'}<p class="hint" aria-live="polite">{toolHint}</p>{/if}
    </section>
  {/if}
</div>

<style>
  .loc-controls {
    display: flex;
    flex-direction: column;
    gap: 20px;
    color: var(--tinte-2);
    font-size: var(--ui-fs-1);
  }
  .grp {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
  }
  .views {
    list-style: none;
    margin: 0 -6px;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .view {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 10px;
    padding: 7px 8px;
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
  .view:focus-visible,
  .chip:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 1px;
  }
  .overlay {
    display: flex;
    flex-direction: column;
    gap: 4px;
    margin-top: 4px;
    padding: 8px 0 0;
    border-top: 1px solid var(--linie-2);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  /* Themenchip: Farbe nur als Punkt (Themenfarbe als feine Marke, wie die Streifen der Ziele im Plan) */
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    padding: 3px 10px 3px 8px;
    border: 1px solid var(--linie);
    border-radius: 999px;
    background: #fff;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    transition:
      border-color 160ms var(--kurve),
      color 160ms var(--kurve),
      opacity 160ms var(--kurve);
  }
  .chip i {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    box-sizing: border-box;
    border: 1.5px solid var(--c);
    background: transparent;
  }
  .chip.on {
    border-color: var(--linie-knopf);
    color: var(--tinte);
  }
  .chip.on i {
    background: var(--c);
  }
  .chip:not(.on) {
    opacity: 0.6;
  }
  .chip:hover {
    opacity: 1;
    border-color: var(--linie-knopf);
  }
  .tools {
    display: flex;
    gap: 6px;
  }
  .edit-row {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .hint {
    margin: 0;
    font-size: var(--ui-fs-1);
    line-height: 1.45;
    color: var(--ui-text-3);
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
    .view :global(svg),
    .chip {
      transition: none;
    }
  }
</style>
