<script lang="ts">
  // Rechter Inspector (Redesign 2026-11-09): erscheint nur bei einer Auswahl, zeigt deren Eigenschaften.
  // Ersetzt die leere Karte „Objekteigenschaften“ mit Hinweistext.
  import IconButton from '../components/ui/IconButton.svelte';
  import ObjectPropertiesPanel from './panels/ObjectPropertiesPanel.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { t } from '../lib/i18n/index.svelte';

  interface Props {
    contextSelection: { id: string; height: number; area: number } | null;
    onClear: () => void;
  }
  let { contextSelection, onClear }: Props = $props();
  const ws = getWorkspace();
  const open = $derived(!!ws.selected || ws.contextTrees.selectedId !== null || ws.contextBuildings.selectedId !== null || !!contextSelection);
</script>

{#if open}
  <aside class="inspector hk-float" aria-label={t('Object Properties')}>
    <div class="close"><IconButton size="small" icon="x" label={t('Deselect')} description="Esc" onclick={onClear} /></div>
    <div class="body hk-scroll">
      <ObjectPropertiesPanel {contextSelection} />
    </div>
  </aside>
{/if}

<style>
  .inspector {
    position: absolute;
    top: var(--ws-gap);
    right: var(--ws-gap);
    width: 300px;
    max-height: calc(100% - var(--ws-gap) * 2 - 64px);
    z-index: 21;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    animation: insp-in 160ms var(--ui-ease);
  }
  .close {
    position: absolute;
    top: 10px;
    right: 8px;
    z-index: 1;
  }
  .body {
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 14px 14px 16px;
  }
  /* header row of the properties sits next to the close button */
  .body :global(.obj-head),
  .body :global(.header-wrapper) {
    margin-right: 30px;
  }
  @keyframes insp-in {
    from {
      opacity: 0;
      transform: translateX(8px);
    }
  }
</style>
