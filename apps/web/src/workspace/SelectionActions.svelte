<script lang="ts">
  // Aktionen für die Auswahl im Kopf der Eigenschaften (Dok. 74 §3.3/3.4, Stufe 2): Verschieben, Drehen, Löschen wirken nur
  // auf eine Auswahl und stehen deshalb dort, wo die Auswahl ist – nicht mehr ausgegraut in der Werkzeugleiste.
  // Tasten bleiben: M, R, Entf.
  import IconButton from '../components/ui/IconButton.svelte';
  import UseMenu from './UseMenu.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { t } from '../lib/i18n/index.svelte';

  const ws = getWorkspace();
  // ganz gewählter Gebäudeverbund (Dok. 69): gesperrt, sobald ein Teil gesperrt ist
  const canTransform = $derived(!!ws.selected && !ws.selectionLocked && !ws.readOnly);
  const inComplex = $derived(ws.selectedComplexParts.length > 1);
  const wholeComplex = $derived(ws.selectedComplex.length > 1);
  // verbindbares Nachbargebäude (berührt das gewählte), sonst null
  const merge = $derived(ws.selected?.type === 'building' ? ws.mergeCandidate : null);
  // mehrere übereinander gezeichnete Baukörper (Nutzer 11.12.2026): alle, die das gewählte überlappen oder berühren, zu einem
  const mergeAll = $derived(ws.selected?.type === 'building' ? ws.mergeAllCandidate : null);
  let mergingAll = $state(false);
  async function doMergeAll() {
    if (!ws.selectedId || mergingAll) return;
    mergingAll = true;
    try {
      await ws.mergeAll(ws.selectedId);
    } finally {
      mergingAll = false;
    }
  }
  const canDelete = $derived(!ws.readOnly && ((!!ws.selected && !ws.selected.properties?.isLocked) || ws.contextBuildings.selectedId !== null || ws.contextTrees.selectedId !== null));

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

<div class="sel-actions" role="toolbar" aria-label={t('Edit tools')}>
  {#if inComplex}
    <IconButton
      size="small"
      icon="link"
      label={wholeComplex ? t('Select this part only') : t('Select whole building complex')}
      description={t('{n} parts move, rotate and delete together', { n: ws.selectedComplexParts.length })}
      placement="bottom"
      selected={wholeComplex}
      pressed={wholeComplex}
      onclick={() => (wholeComplex ? ws.selectPartOnly() : ws.selectComplex())}
    />
  {/if}
  {#if mergeAll && !ws.readOnly}
    <IconButton
      size="small"
      icon="overlap"
      label={t('Merge {n} buildings into one', { n: mergeAll.n })}
      description={t('All buildings overlapping or touching this one become one building; the units are divided anew.')}
      placement="bottom"
      disabled={mergingAll}
      onclick={doMergeAll}
    />
  {:else if merge && !ws.readOnly}
    <!-- Nutzer 30.11.2026: berührt das gewählte Gebäude ein anderes, lassen sich beide hier verbinden (auch nach „Getrennt lassen“) -->
    <IconButton
      size="small"
      icon="overlap"
      label={merge.otherId === null ? t('Close into a ring') : t('Join with {name}', { name: merge.name })}
      description={t('Touching buildings become one; the units are divided anew.')}
      placement="bottom"
      onclick={() => ws.selectedId && ws.mergeWith(ws.selectedId, merge!.otherId)}
    />
  {/if}
  {#if ws.selected?.type === 'building'}
    <UseMenu />
  {/if}
  {#if ws.selected}
    <IconButton size="small" icon="move" label={t('Move')} description={t('M · then type a distance in m')} placement="bottom" selected={ws.transformMode === 'move'} pressed={ws.transformMode === 'move'} disabled={!canTransform} onclick={() => transform('move')} />
    <IconButton size="small" icon="rotate" label={t('Rotate')} description={t('R · then type an angle in °')} placement="bottom" selected={ws.transformMode === 'rotate'} pressed={ws.transformMode === 'rotate'} disabled={!canTransform} onclick={() => transform('rotate')} />
  {/if}
  {#if canDelete}
    <IconButton size="small" icon="trash" label={t('Delete')} description="Entf" placement="bottom" onclick={remove} />
  {/if}
</div>

<style>
  .sel-actions {
    display: flex;
    align-items: center;
    gap: 2px;
  }
</style>
