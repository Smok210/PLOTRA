<script lang="ts">
  // Rechter Inspector (Redesign 2026-11-09): erscheint nur bei einer Auswahl, zeigt deren Eigenschaften.
  // Ersetzt die leere Karte „Objekteigenschaften“ mit Hinweistext.
  import IconButton from '../components/ui/IconButton.svelte';
  import ObjectPropertiesPanel from './panels/ObjectPropertiesPanel.svelte';
  import VegetationSettings from './panels/VegetationSettings.svelte';
  import Icon from '../components/ui/Icon.svelte';
  import SelectionActions from './SelectionActions.svelte';
  import { isVegetationTool } from '../lib/workspace/store.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { t } from '../lib/i18n/index.svelte';
  import { objectLabel } from '../lib/workspace/factory';
  import { agentAsk } from '../lib/workspace/agentAsk.svelte';

  interface Props {
    contextSelection: { id: string; height: number; area: number } | null;
    onClear: () => void;
  }
  let { contextSelection, onClear }: Props = $props();
  const ws = getWorkspace();
  const open = $derived(!!ws.selected || ws.contextTrees.selectedId !== null || ws.contextBuildings.selectedId !== null || !!contextSelection);
  // Vegetationswerkzeug aktiv, nichts gewählt: Werte für das nächste Objekt (wie Spacios Panel beim Zeichnen)
  const vegTool = $derived(!open && ws.tool === 'zone' && isVegetationTool(ws.zoneTool) && !ws.readOnly ? ws.zoneTool : null);
  const VEG_TITLE = { park: 'Park', 'tree-row': 'Tree row', tree: 'Single tree' } as const;
  const VEG_ICON = { park: 'veg-park', 'tree-row': 'veg-row', tree: 'veg-tree' } as const;
  /** Chat mit „Zu „Haus 2“: “ vorbelegt; die Auswahl geht als Bezug mit */
  function askAbout() {
    if (!ws.selected) return;
    const name = objectLabel(ws.selected);
    agentAsk.ask('', { focus: { id: ws.selected.id, type: ws.selected.type, name } });
  }
</script>

{#if vegTool}
  <aside class="inspector hk-float" aria-label={t('Vegetation')}>
    <div class="body hk-scroll">
      <div class="obj-head">
        <Icon name={VEG_ICON[vegTool]} size={16} />
        <h3 class="title">{t(VEG_TITLE[vegTool])}</h3>
      </div>
      {#if vegTool === 'park'}
        <VegetationSettings kind="park" value={ws.vegetationDefaults.park} onchange={(p) => ws.setVegetationDefault('park', p)} />
      {:else if vegTool === 'tree-row'}
        <VegetationSettings kind="row" value={ws.vegetationDefaults.row} onchange={(p) => ws.setVegetationDefault('row', p)} />
      {:else}
        <VegetationSettings kind="tree" value={ws.vegetationDefaults.tree} onchange={(p) => ws.setVegetationDefault('tree', p)} />
      {/if}
    </div>
  </aside>
{:else if open}
  <aside class="inspector hk-float" aria-label={t('Object Properties')}>
    <!-- Kopf: Aktionen der Auswahl links, Auswahl aufheben rechts (Dok. 74 Stufe 2) -->
    <div class="tools">
      <SelectionActions /><span class="grow"></span>
      {#if ws.selected && !ws.readOnly}
        <!-- Assistent zu dieser Auswahl fragen (Dok. 88 §14): öffnet den Chat mit dem Objekt als Bezug -->
        <IconButton size="small" icon="plotra" label={t('Ask the assistant')} description={t('About {name}', { name: objectLabel(ws.selected) })} placement="bottom" onclick={askAbout} />
      {/if}
      <IconButton size="small" icon="x" label={t('Deselect')} description="Esc" onclick={onClear} />
    </div>
    <div class="body hk-scroll">
      <ObjectPropertiesPanel {contextSelection} />
    </div>
  </aside>
{/if}

<style>
  .obj-head {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 12px;
  }
  /* Titel wie der Kopf des linken Panels: 13/500 (17.12.2026, vorher 20 px) */
  .obj-head .title {
    margin: 0;
    font-size: var(--p-text-ui);
    font-weight: var(--p-gewicht-betont);
    line-height: var(--p-zeile-ui);
  }
  /* Schwebepanel rechts (Website-Sprache 18.11.2026): weiß, Radius 10, Haarlinie + Schwebeschatten, 16/18 innen */
  .inspector {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: 272px;
    z-index: 21;
    background: var(--white);
    border-left: 1px solid var(--fog);
    box-shadow: none !important;
    border-radius: 0 !important;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    color: var(--tinte);
    /* Grundschrift wie das linke Panel (17.12.2026) */
    font-size: var(--p-text-ui);
    line-height: var(--p-zeile-ui);
  }
  /* Glasrand wie das linke Panel, nur frei über der Szene (19.12.2026) */
  @media (min-width: 641px) {
    :global(.viewport:not(.blatt-offen)) > .inspector {
      top: 10px;
      right: 10px;
      bottom: 10px;
      border-left: 0;
      border-radius: var(--p-radius-flaeche) !important;
      box-shadow: var(--p-panel-schatten-glas) !important;
    }
  }
  @media (prefers-reduced-motion: no-preference) {
    .inspector {
      animation: insp-in var(--p-dauer-wechsel) var(--p-kurve-aus) both;
    }
  }
  .tools {
    display: flex;
    align-items: center;
    gap: var(--p-abstand-inline); /* 02.12.2026: Kopf wie StepPanel */
    min-height: 50px;
    padding: 0 var(--p-abstand-zeile);
    flex: none; /* Kopf ohne Linie (19.12.2026) */
  }
  .grow {
    flex: 1;
  }
  .body {
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 16px;
  }
  @keyframes insp-in {
    from {
      opacity: 0;
      transform: translateX(8px);
    }
  }
</style>
