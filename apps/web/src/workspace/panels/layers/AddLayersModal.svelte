<script lang="ts">
  // "Add layers" dialog:
  // search over name + source, category filter incl. "No data for this location", alphabetical 4-column grid,
  // multi-select, sequential import, failed ones stay selected.
  import Modal from '../../../components/ui/Modal.svelte';
  import Button from '../../../components/ui/Button.svelte';
  import SearchInput from '../../../components/ui/SearchInput.svelte';
  import Select from '../../../components/ui/Select.svelte';
  import Spinner from '../../../components/ui/Spinner.svelte';
  import Icon from '../../../components/ui/Icon.svelte';
  import type { CatalogSceneLayer, SceneLayers } from '../../../lib/scene/layers/sceneLayers.svelte';
  import { CATEGORY_LABELS, CATEGORY_ORDER, SERVICE_LABELS, imageIsEmpty, monogram } from '../../../lib/scene/layers/monogram';
  import { t } from '../../../lib/i18n/index.svelte';

  interface Props {
    open: boolean;
    layers: SceneLayers;
  }
  let { open = $bindable(), layers }: Props = $props();

  /** English source text, translated at render time */
  const NO_DATA_HINT =
    'These providers cover the country or region, but have nothing for this exact location. Zoning plans, for example, are published for all of Sweden, while a given address may have none. The layers cannot be added here.';

  let category = $state('all');
  let search = $state('');
  let selected = $state<Set<string>>(new Set());
  let importing = $state(false);
  let failed = $state(false);
  let info = $state<{ id: string; top: number; left: number } | null>(null);
  let emptyLive = $state<Set<string>>(new Set());
  let brokenImg = $state<Set<string>>(new Set());

  const available = $derived(layers.available);
  const q = $derived(search.trim().toLowerCase());
  const withData = $derived(available.filter((l) => l.hasData));
  const hasNoData = $derived(available.some((l) => !l.hasData));
  const categories = $derived(CATEGORY_ORDER.filter((c) => withData.some((l) => l.category === c)));
  const options = $derived([
    { value: 'all', label: t('All categories') },
    ...categories.map((c) => ({ value: c, label: t(CATEGORY_LABELS[c] ?? c) })),
    ...(hasNoData ? [{ value: 'noData', label: t('No data for this location') }] : [])
  ]);
  const matches = $derived(available.filter((l) => !q || l.displayName.toLowerCase().includes(q) || l.dataSource.toLowerCase().includes(q)));
  const shown = $derived(
    [...filterByCategory(matches, category)].sort((a, b) => a.displayName.localeCompare(b.displayName))
  );
  const chosen = $derived(available.filter((l) => selected.has(l.id)));

  function filterByCategory(list: CatalogSceneLayer[], c: string) {
    if (c === 'noData') return list.filter((l) => !l.hasData);
    const d = list.filter((l) => l.hasData);
    return c === 'all' ? d : d.filter((l) => l.category === c);
  }

  function toggle(id: string) {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    selected = next;
  }

  async function confirm() {
    if (importing || chosen.length === 0) return;
    importing = true;
    failed = false;
    const errors = new Set<string>();
    for (const l of chosen) {
      try {
        await layers.importLayer(l);
      } catch {
        errors.add(l.id);
      }
    }
    importing = false;
    selected = errors;
    failed = errors.size > 0;
    if (!failed) close();
  }

  function close() {
    open = false;
    selected = new Set();
    failed = false;
    search = '';
    category = 'all';
  }

  // Live previews: blank (fully transparent) images are treated as missing.
  $effect(() => {
    for (const l of available) {
      if (l.isLive && l.previewUrl && !emptyLive.has(l.id)) {
        void imageIsEmpty(l.previewUrl).then((empty) => {
          if (empty) emptyLive = new Set(emptyLive).add(l.id);
        });
      }
    }
  });

  function showInfo(e: MouseEvent, id: string) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    info = { id, top: r.top - 8, left: r.left + r.width / 2 };
  }
</script>

<Modal bind:open title={t('Add layers')} width="62rem" padded={false} onclose={close}>
  {#snippet header()}
    <div class="head">
      <h5>{t('Add layers')}</h5>
      <div class="search"><SearchInput bind:value={search} placeholder={t('Search all layers')} label={t('Search all layers')} stretch /></div>
    </div>
  {/snippet}
  <div class="add-modal">
    <div class="bar">
      <Select bind:value={category} {options} size="small" ariaLabel={t('Category')} />
    </div>
    <div class="scroll-container">
      <div class="scrollable list">
        {#if category === 'noData'}<p class="hint">{t(NO_DATA_HINT)}</p>{/if}
        {#if available.length === 0}
          <p class="empty">{t('No layers available for this location.')}</p>
        {:else if shown.length === 0}
          <p class="empty">
            {#if q}{t('No layers match “{query}”.', { query: search.trim() })}{:else}{t('No layers match your search.')}{/if}
            {#if q && category !== 'all' && matches.length > 0}
              <button type="button" class="link-button" onclick={() => (category = 'all')}>{matches.length === 1 ? t('Show 1 match in all categories') : t('Show {n} matches in all categories', { n: matches.length })}</button>
            {/if}
          </p>
        {:else}
          <div class="grid">
            {#each shown as l (l.id)}
              {@const mono = monogram(l.dataSource || l.displayName)}
              {@const missing = !l.previewUrl || emptyLive.has(l.id) || brokenImg.has(l.id)}
              <div class="layer-card" class:selected={selected.has(l.id)} class:no-data={!l.hasData}>
                <div class="preview">
                  {#if layers.previewsLoading && !l.isLive}
                    <div class="preview-loading"><Spinner size={18} /></div>
                  {:else if !missing}
                    <img class="preview-img" src={l.previewUrl} alt={t('{name} preview', { name: l.displayName })} loading="lazy" draggable="false" onerror={() => (brokenImg = new Set(brokenImg).add(l.id))} />
                  {:else if !l.hasData}
                    <div class="preview-missing"></div>
                  {:else}
                    <div class="preview-monogram" class:long={mono.monogram.length > 3} style={`background:${mono.background}; color:${mono.foreground};`}>{mono.monogram}</div>
                  {/if}
                </div>
                <div class="body">
                  <div class="title-row">
                    <span class="title">{l.displayName}</span>
                    <span class="info" role="img" aria-label={t('Layer information')} onmouseenter={(e) => showInfo(e, l.id)} onmouseleave={() => (info = null)}>
                      <Icon name="info" size={14} />
                    </span>
                  </div>
                  <p class="description">{l.metadata?.description ?? ''}</p>
                  {#if l.hasData}
                    <div class="action">
                      <Button size="small" selected={selected.has(l.id)} onclick={() => toggle(l.id)}>
                        <span class="action-label">{#if selected.has(l.id)}<Icon name="check" size={13} />{t('Selected')}{:else}{t('Select')}{/if}</span>
                      </Button>
                    </div>
                  {/if}
                </div>
              </div>
            {/each}
          </div>
        {/if}
      </div>
    </div>
  </div>
  {#snippet footer()}
    <div class="foot">
      {#if failed}<span class="error">{t('Some layers could not be added. They are still selected, so you can try again.')}</span>{/if}
      <Button variant="ghost" onclick={close}>{t('Cancel')}</Button>
      <Button variant="primary" loading={importing} disabled={chosen.length === 0} onclick={confirm}>{t('Add to project ({n})', { n: chosen.length })}</Button>
    </div>
  {/snippet}
</Modal>

{#if info}
  {@const l = available.find((x) => x.id === info?.id)}
  {#if l}
    <div class="info-pop" style={`top:${info.top}px; left:${info.left}px`} role="tooltip">
      <strong>{l.displayName}</strong>
      <span class="tag">{l.isLive ? `${SERVICE_LABELS[l.serviceType] ?? l.serviceType} · ${t('live')}` : (SERVICE_LABELS[l.serviceType] ?? l.serviceType)}</span>
      <p>{[l.dataSource, l.metadata?.attribution].filter(Boolean).join(' · ')}</p>
      {#if l.metadata?.webpageUrl}<span class="visit">{t('Visit source')}</span>{/if}
    </div>
  {/if}
{/if}

<style>
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 1.5rem 1.9rem 1.25rem;
    border-bottom: 1px solid var(--grey-100);
    width: 100%;
  }
  .head h5 {
    margin: 0;
    font-size: var(--fs-xl, 1.44rem);
    font-weight: var(--fw-medium);
    color: var(--grey-700);
  }
  .search {
    width: 19rem;
  }
  .add-modal {
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .bar {
    padding: 1rem 1.9rem 0.75rem;
    width: 12rem;
    box-sizing: content-box;
  }
  .scroll-container {
    position: relative;
    max-height: 26rem;
    overflow-y: auto;
    padding: 0.25rem 1.9rem 1rem;
    mask-image: linear-gradient(to bottom, #000 calc(100% - 3rem), transparent);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: 1rem;
  }
  @media (max-width: 900px) {
    .grid {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
  .hint,
  .empty {
    font-size: var(--fs-xs);
    color: var(--grey-500);
    margin: 0 0 1rem;
  }
  .link-button {
    border: none;
    background: none;
    padding: 0;
    margin-left: 0.25rem;
    color: var(--green-600);
    text-decoration: underline;
    cursor: pointer;
    font-size: inherit;
  }
  .layer-card {
    display: flex;
    flex-direction: column;
    min-width: 0;
    background: var(--white);
    border: 1px solid var(--grey-200);
    border-radius: var(--radius-md);
    overflow: hidden;
    transition:
      border-color var(--motion-fast) var(--ease-emphasis),
      background-color var(--motion-fast) var(--ease-emphasis);
  }
  .layer-card.selected {
    border-color: var(--green-500);
    background: var(--green-50);
  }
  .layer-card.no-data {
    opacity: 0.6;
  }
  .preview {
    aspect-ratio: 16/9;
    background: var(--grey-50);
    overflow: hidden;
  }
  .preview-img,
  .preview-loading,
  .preview-monogram,
  .preview-missing {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    user-select: none;
  }
  .preview-img {
    object-fit: cover;
  }
  .preview-monogram {
    font-size: var(--fs-base);
    font-weight: var(--fw-semi);
    letter-spacing: 1px;
  }
  .preview-monogram.long {
    font-size: var(--fs-xs);
    letter-spacing: 0;
  }
  .preview-missing {
    background-color: var(--white);
    background-image: repeating-conic-gradient(var(--grey-100) 0 25%, transparent 0 50%);
    background-size: 16px 16px;
  }
  .body {
    display: flex;
    flex: 1;
    flex-direction: column;
    gap: 0.35rem;
    padding: 0.75rem 0.875rem 0.875rem;
  }
  .title-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 0.4rem;
  }
  .title {
    font-size: var(--fs-sm);
    font-weight: var(--fw-medium);
    line-height: var(--lh-snug);
    color: var(--grey-700);
  }
  .info {
    display: flex;
    flex-shrink: 0;
    margin-top: 1px;
    color: var(--grey-400);
    cursor: help;
  }
  .info:hover {
    color: var(--grey-600);
  }
  .description {
    display: -webkit-box;
    -webkit-line-clamp: 3;
    line-clamp: 3;
    -webkit-box-orient: vertical;
    margin: 0;
    font-size: var(--fs-xs);
    line-height: var(--lh-normal);
    color: var(--grey-500);
    overflow: hidden;
  }
  .action {
    margin-top: auto;
    padding-top: 0.5rem;
  }
  .action-label {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
  }
  .foot {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 0.75rem;
    width: 100%;
  }
  .error {
    margin-right: auto;
    color: var(--error-color);
    font-size: var(--fs-xs);
  }
  .info-pop {
    position: fixed;
    z-index: 1100;
    transform: translate(-50%, -100%);
    width: 15rem;
    padding: 0.7rem 0.85rem;
    background: var(--white);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-md, 0 4px 16px rgba(0, 0, 0, 0.14));
    font-size: var(--fs-xs);
    color: var(--grey-600);
    pointer-events: none;
  }
  .info-pop strong {
    display: block;
    color: var(--grey-700);
    font-weight: var(--fw-medium);
  }
  .info-pop .tag {
    display: inline-block;
    margin: 0.3rem 0;
    padding: 0.05rem 0.4rem;
    border-radius: var(--radius-sm);
    background: var(--grey-100);
    font-size: var(--fs-2xs);
  }
  .info-pop p {
    margin: 0 0 0.4rem;
  }
  .visit {
    color: var(--blue-600);
  }
</style>
