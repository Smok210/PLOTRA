<script lang="ts">
  // Werkzeugkasten „Bearbeiten“ (Nutzer-ToDo 13.11.2026): Verschieben, Drehen, Messen, Löschen in einer eigenen,
  // schlichten Leiste – neutral/monochrom, getrennt von den Erzeugungs- (Auswählen, Baukörper, Zonen) und den
  // Ansichts-Werkzeugen. Ersetzt die frühere dunkelgrüne Auswahl-Leiste. Messen geht immer, die übrigen nur mit Auswahl.
  import IconButton from '../components/ui/IconButton.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { t } from '../lib/i18n/index.svelte';

  const ws = getWorkspace();
  // ganz gewählter Gebäudeverbund (Dok. 69): gesperrt, sobald ein Teil gesperrt ist
  const locked = $derived(ws.selectionLocked);
  const inComplex = $derived(ws.selectedComplexParts.length > 1);
  const wholeComplex = $derived(ws.selectedComplex.length > 1);
  const canDelete = $derived((!!ws.selected && !ws.selected.properties?.isLocked) || ws.contextBuildings.selectedId !== null || ws.contextTrees.selectedId !== null);

  function transform(m: 'move' | 'rotate') {
    if (ws.tool !== 'select') ws.setTool('select');
    ws.transformMode = ws.transformMode === m ? 'none' : m;
  }
  function remove() {
    // Teil eines Verbunds: Rückfrage (ganzer Verbund oder nur das Teil); ganz gewählter Verbund: alle Teile
    if (ws.selectedId && !ws.selected?.properties?.isLocked) ws.requestRemove(ws.selectedId);
    else if (ws.contextBuildings.selectedId !== null) ws.contextBuildings.remove(ws.contextBuildings.selectedId);
    else if (ws.contextTrees.selectedId !== null) ws.contextTrees.remove(ws.contextTrees.selectedId);
  }
</script>

<div class="edit-tools hk-float" role="toolbar" aria-label={t('Edit tools')}>
  {#if inComplex}
    <IconButton
      shape="square"
      icon="link"
      label={wholeComplex ? t('Select this part only') : t('Select whole building complex')}
      description={t('{n} parts move, rotate and delete together', { n: ws.selectedComplexParts.length })}
      placement="top"
      selected={wholeComplex}
      pressed={wholeComplex}
      onclick={() => (wholeComplex ? ws.selectPartOnly() : ws.selectComplex())}
    />
    <span class="sep" aria-hidden="true"></span>
  {/if}
  <IconButton shape="square" icon="move" label={t('Move')} description={t('M · then type a distance in m')} placement="top" selected={ws.transformMode === 'move'} pressed={ws.transformMode === 'move'} disabled={locked} onclick={() => transform('move')} />
  <IconButton shape="square" icon="rotate" label={t('Rotate')} description={t('R · then type an angle in °')} placement="top" selected={ws.transformMode === 'rotate'} pressed={ws.transformMode === 'rotate'} disabled={locked} onclick={() => transform('rotate')} />
  <IconButton
    shape="square"
    icon="ruler"
    label={t('Measure')}
    description="D"
    placement="top"
    selected={ws.tool === 'measure'}
    pressed={ws.tool === 'measure'}
    onclick={() => ws.setTool(ws.tool === 'measure' ? 'select' : 'measure')}
  />
  <span class="sep" aria-hidden="true"></span>
  <IconButton shape="square" icon="trash" label={t('Delete')} description="Entf" placement="top" disabled={!canDelete} onclick={remove} />
</div>

<style>
  .edit-tools {
    display: flex;
    align-items: center;
    gap: 2px;
    padding: 4px;
  }
  .sep {
    width: 1px;
    height: 18px;
    margin: 0 4px;
    background: var(--linie);
  }
</style>
