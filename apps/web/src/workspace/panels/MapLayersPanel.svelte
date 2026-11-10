<script lang="ts">
  // "Layers" panel: stack listed top-first, search (only with >1 layer),
  // pointer-capture drag reordering, Upload + Add. Scene draping lives in lib/scene/layers/sceneLayers.svelte.ts.
  import PanelHeader from './PanelHeader.svelte';
  import SearchInput from '../../components/ui/SearchInput.svelte';
  import Button from '../../components/ui/Button.svelte';
  import Spinner from '../../components/ui/Spinner.svelte';
  import LayerCard from './layers/LayerCard.svelte';
  import AddLayersModal from './layers/AddLayersModal.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { miscApi } from '../../lib/api/endpoints';
    import type { StackEntry } from '../../lib/scene/layers/sceneLayers.svelte';
  import { isImageOverlay, type ImageOverlayObject } from '../../lib/scene/layers/imageOverlays';
  import { t } from '../../lib/i18n/index.svelte';

  const ws = getWorkspace();
  const layers = $derived(ws.sceneLayers);
  let search = $state('');
  let addOpen = $state(false);
  let listEl: HTMLDivElement | undefined = $state();

  // drag state (pointer capture on the handle, live re-ordering by midpoint crossing)
  let dragId = $state<string | null>(null);
  let dragOrder = $state<StackEntry[]>([]);
  /** live opacity while dragging an upload's slider (committed on change) */
  let refOpacity = $state<Record<string, number>>({});
  let dragTop = $state(0);
  let heights = new Map<string, number>();
  let gap = 0;
  let firstOffset = 0;
  let grabOffset = 0;

  const overlays = $derived(ws.objects.filter(isImageOverlay) as ImageOverlayObject[]);
  /** top-first (`[...stack].reverse()`) */
  const stack = $derived(layers ? (void layers.imported, layers.stack(overlays).reverse()) : []);
  const q = $derived(search.trim().toLowerCase());
  const nameOf = (e: StackEntry) => (e.kind === 'wms' ? e.layer.displayName : e.overlay.properties.name);
  const shown = $derived(dragId !== null ? dragOrder : stack.filter((e) => !q || nameOf(e).toLowerCase().includes(q)));
  const sortable = $derived(shown.length > 1 && !q);
  const dragged = $derived(dragId ? dragOrder.find((e) => e.id === dragId) : undefined);

  function updateOverlay(id: string, patch: Record<string, unknown>) {
    ws.update(id, (o) => ({ ...o, properties: { ...o.properties, ...patch } }) as typeof o);
  }
  async function removeOverlay(o: ImageOverlayObject) {
    ws.commit(ws.objects.filter((x) => x.id !== o.id));
    if (ws.selectedId === o.id) ws.selectedId = null;
    await miscApi.deleteReference(o.id);
  }

  $effect(() => {
    if (stack.length <= 1) search = '';
  });

  function startDrag(e: PointerEvent, l: StackEntry) {
    if (e.button !== 0 || !listEl) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const rects = Array.from(listEl.children)
      .filter((c) => (c as HTMLElement).dataset.card)
      .map((c) => c.getBoundingClientRect());
    const idx = stack.findIndex((x) => x.id === l.id);
    const top = listEl.getBoundingClientRect().top;
    heights = new Map(stack.map((x, i) => [x.id, rects[i]?.height ?? 0]));
    gap = rects.length > 1 ? rects[1].top - rects[0].bottom : 0;
    firstOffset = rects[0].top - top;
    grabOffset = e.clientY - rects[idx].top;
    dragTop = rects[idx].top - top;
    dragOrder = [...stack];
    dragId = l.id;
  }

  function moveDrag(e: PointerEvent) {
    if (dragId === null || !listEl) return;
    const top = listEl.getBoundingClientRect().top;
    dragTop = e.clientY - grabOffset - top;
    let y = top + firstOffset;
    let target = 0;
    for (const l of dragOrder) {
      const h = heights.get(l.id) ?? 0;
      if (l.id !== dragId && e.clientY > y + h / 2) target++;
      y += h + gap;
    }
    const from = dragOrder.findIndex((l) => l.id === dragId);
    if (target === from) return;
    const rest = dragOrder.filter((l) => l.id !== dragId);
    rest.splice(target, 0, dragOrder[from]);
    dragOrder = rest;
  }

  function endDrag(commit: boolean) {
    if (dragId === null) return;
    if (commit && layers) {
      const bottomUp = [...dragOrder].reverse().map((l) => l.id);
      const current = [...stack].reverse().map((l) => l.id);
      if (bottomUp.some((id, i) => current[i] !== id)) layers.reorderStack(bottomUp);
    }
    dragId = null;
  }

</script>

<svelte:window onpointermove={moveDrag} onpointerup={() => endDrag(true)} onpointercancel={() => endDrag(false)} />

<PanelHeader title={t('Layers')}>
  {#snippet actions()}
    <div class="acts">
      <Button size="small" icon="upload" disabled={!!ws.shareToken || ws.readOnly} onclick={() => (ws.uploadOpen = true)}>{t('Upload')}</Button>
      <Button size="small" icon="plus" disabled={!layers || !!ws.shareToken} onclick={() => (addOpen = true)}>{t('Add')}</Button>
    </div>
  {/snippet}
</PanelHeader>

{#if !layers}
  <Spinner size={18} />
{:else}
  {#if stack.length > 1}
    <div class="search"><SearchInput bind:value={search} placeholder={t('Search layers...')} label={t('Search layers')} stretch /></div>
  {/if}
  {#if stack.length === 0}
    <p class="empty">{t('No layers in the project yet. Use Add to bring in map data or upload your own image.')}</p>
  {:else if shown.length === 0}
    <p class="empty">{t('No layers match your search.')}</p>
  {:else}
    <div class="list" role="list" bind:this={listEl}>
      {#each shown as e (e.id)}
        <div data-card="1">
          {#if e.kind === 'wms'}
            {@const l = e.layer}
            {@const st = layers.getState(l.projectLayerId)}
            <LayerCard
              displayName={l.displayName}
              dataSource={l.dataSource}
              metadata={l.metadata}
              previewUrl={l.previewUrl}
              imported
              {sortable}
              dragging={dragId === e.id}
              visible={st.visible}
              opacity={st.opacity}
              loading={layers.loading.has(l.projectLayerId)}
              onRefresh={l.type === 'live' ? undefined : () => layers.refreshLayer(l)}
              onRemove={() => layers.removeLayer(l)}
              onToggleVisible={() => layers.setVisible(l.projectLayerId, !st.visible)}
              onOpacityInput={(v) => layers.setOpacity(l.projectLayerId, v)}
              onDragStart={(ev) => startDrag(ev, e)}
            />
          {:else}
            {@const o = e.overlay}
            <LayerCard
              displayName={o.properties.name}
              dataSource={t('Uploaded file')}
              previewUrl={o.properties.imageUrl}
              imported
              {sortable}
              dragging={dragId === e.id}
              visible={o.properties.isVisible !== false}
              opacity={refOpacity[o.id] ?? o.properties.opacity ?? 1}
              locked={!!o.properties.isLocked}
              removeConfirmation={{ title: t('Delete {name}?', { name: o.properties.name }), description: t('This will permanently delete the uploaded file from the project.'), confirmButtonText: t('Delete') }}
              onRemove={() => removeOverlay(o)}
              onToggleVisible={() => updateOverlay(o.id, { isVisible: o.properties.isVisible === false })}
              onToggleLock={() => updateOverlay(o.id, { isLocked: !o.properties.isLocked })}
              onOpacityInput={(v) => {
                refOpacity = { ...refOpacity, [o.id]: v };
                ws.view?.setImageOverlayOpacity(o.id, v);
              }}
              onOpacityCommit={(v) => {
                const { [o.id]: _, ...rest } = refOpacity;
                refOpacity = rest;
                updateOverlay(o.id, { opacity: v });
              }}
              onDragStart={(ev) => startDrag(ev, e)}
            />
          {/if}
        </div>
      {/each}
      {#if dragged}
        <div class="ghost" style={`top:${dragTop}px`}>
          {#if dragged.kind === 'wms'}
            {@const st = layers.getState(dragged.id)}
            <LayerCard displayName={dragged.layer.displayName} dataSource={dragged.layer.dataSource} previewUrl={dragged.layer.previewUrl} imported sortable visible={st.visible} opacity={st.opacity} />
          {:else}
            <LayerCard displayName={dragged.overlay.properties.name} dataSource={t('Uploaded file')} previewUrl={dragged.overlay.properties.imageUrl} imported sortable visible={dragged.overlay.properties.isVisible !== false} opacity={dragged.overlay.properties.opacity ?? 1} locked={!!dragged.overlay.properties.isLocked} />
          {/if}
        </div>
      {/if}
    </div>
  {/if}
  <AddLayersModal bind:open={addOpen} {layers} />
{/if}

<style>
  .acts {
    display: flex;
    gap: 0.3rem;
  }
  .search {
    margin-top: 0.25rem;
  }
  .empty {
    font-size: var(--fs-xs);
    color: var(--grey-400);
    margin-top: 0.75rem;
  }
  .list {
    position: relative;
    margin-top: 0.75rem;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
  }
  .ghost {
    position: absolute;
    left: 0;
    right: 0;
    z-index: 2;
    pointer-events: none;
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.12);
    border-radius: var(--radius-md);
  }
</style>
