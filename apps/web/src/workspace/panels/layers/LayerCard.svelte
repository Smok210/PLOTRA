<script lang="ts">
  // Layer card of the "Layers" panel: 70-px preview / monogram /
  // checkerboard, title, source, refresh + remove, visibility toggle, opacity slider, drag handle, hover popover.
  import Icon from '../../../components/ui/Icon.svelte';
  import Toggle from '../../../components/ui/Toggle.svelte';
  import Spinner from '../../../components/ui/Spinner.svelte';
  import Modal from '../../../components/ui/Modal.svelte';
  import Button from '../../../components/ui/Button.svelte';
  import { monogram } from '../../../lib/scene/layers/monogram';
  import { t } from '../../../lib/i18n/index.svelte';

  interface Props {
    displayName: string;
    dataSource: string;
    metadata?: Record<string, any>;
    previewUrl?: string;
    previewLoading?: boolean;
    hasData?: boolean;
    imported: boolean;
    sortable?: boolean;
    dragging?: boolean;
    visible?: boolean;
    opacity?: number;
    loading?: boolean;
    locked?: boolean;
    removeConfirmation?: { title: string; description: string; confirmButtonText: string };
    onToggleLock?: () => void;
    onOpacityCommit?: (v: number) => void;
    onImport?: () => Promise<void>;
    onRefresh?: () => Promise<void>;
    onRemove?: () => Promise<void>;
    onToggleVisible?: () => void;
    onOpacityInput?: (v: number) => void;
    onDragStart?: (e: PointerEvent) => void;
  }
  let {
    displayName,
    dataSource,
    metadata,
    previewUrl,
    previewLoading = false,
    hasData = true,
    imported,
    sortable = false,
    dragging = false,
    visible = false,
    opacity = 1,
    loading = false,
    locked = undefined,
    removeConfirmation,
    onToggleLock,
    onOpacityCommit,
    onImport = async () => {},
    onRefresh,
    onRemove = async () => {},
    onToggleVisible = () => {},
    onOpacityInput = () => {},
    onDragStart
  }: Props = $props();

  let busy = $state(false);
  let failed = $state(false);
  let imgError = $state(false);
  let confirmOpen = $state(false);
  let hover = $state(false);
  let card: HTMLDivElement | undefined = $state();
  let pop = $state<{ top: number; right: number } | null>(null);
  const mono = $derived(monogram(dataSource || displayName));
  const confirmation = $derived(
    removeConfirmation ?? {
      title: t('Remove {name}?', { name: displayName }),
      description: t('This will remove the layer from the project. You can add it again from the available layers.'),
      confirmButtonText: t('Remove layer')
    }
  );

  $effect(() => {
    void previewUrl;
    imgError = false;
  });

  async function run(fn: () => Promise<void>) {
    if (busy) return;
    busy = true;
    failed = false;
    try {
      await fn();
    } catch {
      failed = true;
    } finally {
      busy = false;
    }
  }

  function enter() {
    hover = true;
    if (!card || !metadata?.description) return;
    const r = card.getBoundingClientRect();
    pop = { top: r.top, right: window.innerWidth - r.left + 12 };
  }
  function leave() {
    hover = false;
    pop = null;
  }
</script>

<div
  bind:this={card}
  class="layer-card"
  class:active={imported && visible}
  class:dragging
  role="listitem"
  onmouseenter={enter}
  onmouseleave={leave}
>
  <div class="layer-card-main">
    {#if sortable}
      <button type="button" class="drag-handle" aria-label={t('Reorder layer')} title={t('Drag to reorder')} onpointerdown={(e) => onDragStart?.(e)}>
        <Icon name="grip" size={14} />
      </button>
    {/if}
    <div class="preview">
      {#if previewLoading}
        <div class="preview-loading"><Spinner size={16} /></div>
      {:else if previewUrl && !imgError}
        <img class="preview-img" src={previewUrl} alt={t('{name} preview', { name: displayName })} loading="lazy" draggable="false" onerror={() => (imgError = true)} />
      {:else if previewUrl && imgError}
        <div class="preview-missing"></div>
      {:else}
        <div class="preview-monogram" class:long={mono.monogram.length > 3} style={`background:${mono.background}; color:${mono.foreground};`}>
          <span>{mono.monogram}</span>
        </div>
      {/if}
    </div>
    <div class="card-content">
      <span class="title" title={displayName}>{displayName}</span>
      <span class="source" title={dataSource}>{dataSource}</span>
      <div class="actions">
        {#if imported}
          {#if onRefresh}
            <button type="button" class="icon-button" class:busy aria-label={t('Update to latest version')} title={t('Update to latest version')} disabled={busy} onclick={() => onRefresh && run(onRefresh)}>
              <Icon name="refresh" size={15} class={busy ? 'spin' : ''} />
            </button>
          {/if}
          {#if locked !== undefined}
            <button type="button" class="icon-button" aria-label={locked ? t('Unlock position') : t('Lock position')} title={locked ? t('Unlock position') : t('Lock position')} disabled={busy} onclick={() => onToggleLock?.()}>
              <Icon name={locked ? 'lock' : 'unlock'} size={15} />
            </button>
          {/if}
          <button type="button" class="icon-button danger" aria-label={t('Remove layer')} title={t('Remove layer')} disabled={busy} onclick={() => (confirmOpen = true)}>
            <Icon name="trash" size={15} />
          </button>
          <span class="toggle">
            {#if loading}<span class="loading-spinner" aria-hidden="true"></span>{/if}
            <Toggle checked={visible} label={t('Show {name}', { name: displayName })} hideLabel onchange={() => onToggleVisible()} />
          </span>
        {:else if hasData}
          <button type="button" class="add-button" class:busy aria-label={t('Add layer to the project')} onclick={() => run(onImport)}>
            {#if busy}<span class="adding">{t('Adding')}<span class="dots"><span></span><span></span><span></span></span></span>{:else}<Icon name="plus" size={12} />{t('Add')}{/if}
          </button>
        {:else}
          <span class="no-data">{t('No data at this location')}</span>
        {/if}
      </div>
    </div>
  </div>
  {#if imported}
    <div class="opacity" class:disabled={!visible}>
      <input
        type="range"
        min="0"
        max="1"
        step="0.01"
        value={opacity}
        aria-label={t('Opacity')}
        style={`--pct:${opacity * 100}%`}
        oninput={(e) => onOpacityInput((e.currentTarget as HTMLInputElement).valueAsNumber)}
        onchange={(e) => onOpacityCommit?.((e.currentTarget as HTMLInputElement).valueAsNumber)}
      />
    </div>
  {/if}
  {#if failed}<p class="action-error">{t('Something went wrong. Please try again.')}</p>{/if}
</div>

{#if hover && pop && metadata?.description}
  <div class="popover" style={`top:${pop.top}px; right:${pop.right}px`} role="tooltip">
    <strong>{displayName}</strong>
    <p>{metadata.description}</p>
    {#if metadata.webpageUrl}<a href={metadata.webpageUrl} target="_blank" rel="noopener noreferrer">{t('Source')}</a>{/if}
  </div>
{/if}

<Modal bind:open={confirmOpen} title={confirmation.title} description={confirmation.description} width="26rem">
  {#snippet footer()}
    <Button variant="ghost" onclick={() => (confirmOpen = false)}>{t('Cancel')}</Button>
    <Button
      variant="danger"
      onclick={() => {
        confirmOpen = false;
        void run(onRemove);
      }}>{confirmation.confirmButtonText}</Button
    >
  {/snippet}
</Modal>

<style>
  .layer-card {
    display: flex;
    flex-direction: column;
    background: var(--white);
    border: 2px solid var(--grey-100);
    border-radius: var(--radius-md);
    overflow: hidden;
    transition:
      border-color var(--motion-fast) var(--ease-emphasis),
      background-color var(--motion-fast) var(--ease-emphasis);
  }
  .layer-card:hover {
    border-color: var(--green-300);
    background: var(--green-50);
  }
  .layer-card.active {
    border-color: var(--green-300);
  }
  .layer-card.dragging {
    visibility: hidden;
  }
  .drag-handle {
    display: flex;
    align-items: center;
    align-self: stretch;
    flex-shrink: 0;
    margin: -0.5rem 0 -0.5rem -0.25rem;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--grey-300);
    cursor: grab;
    touch-action: none;
  }
  .drag-handle:hover {
    color: var(--grey-500);
  }
  .drag-handle:active {
    cursor: grabbing;
  }
  .layer-card-main {
    display: flex;
    align-items: stretch;
    gap: 0.625rem;
    padding: 0.5rem;
  }
  .card-content {
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    gap: 0.25rem;
  }
  .preview {
    flex-shrink: 0;
    width: 70px;
    height: 70px;
    border-radius: var(--radius-sm);
    overflow: hidden;
  }
  .preview-img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    background: var(--grey-100);
  }
  .preview-loading {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    background: var(--grey-100);
  }
  .preview-missing {
    width: 100%;
    height: 100%;
    background-color: var(--white);
    background-image: repeating-conic-gradient(var(--grey-100) 0 25%, transparent 0 50%);
    background-size: 20px 20px;
  }
  .preview-monogram {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    font-size: var(--fs-sm);
    font-weight: var(--fw-semi);
    letter-spacing: 0.5px;
    user-select: none;
  }
  .preview-monogram.long {
    font-size: var(--fs-2xs);
    letter-spacing: 0;
  }
  .title {
    font-size: var(--fs-xs);
    font-weight: var(--fw-medium);
    color: var(--grey-600);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    user-select: none;
  }
  .source {
    min-width: 0;
    font-size: var(--fs-2xs);
    color: var(--grey-400);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    margin-top: auto;
  }
  .actions > :last-child {
    margin-left: auto;
  }
  .icon-button {
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 0.25rem;
    border: none;
    background: transparent;
    border-radius: var(--radius-sm);
    color: var(--grey-500);
    cursor: pointer;
    opacity: 0.6;
    transition: opacity var(--motion-fast) var(--ease-emphasis);
  }
  .icon-button:hover:not(:disabled) {
    background: var(--grey-100);
    color: var(--grey-700);
  }
  .icon-button.danger:hover:not(:disabled) {
    background: transparent;
    color: var(--error-color);
  }
  .icon-button:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .layer-card:hover .icon-button:not(:disabled),
  .icon-button:focus-visible,
  .icon-button.busy {
    opacity: 1;
  }
  .icon-button :global(.spin) {
    animation: spin 0.8s linear infinite;
  }
  .toggle {
    flex-shrink: 0;
    display: flex;
    align-items: center;
    gap: 0.375rem;
  }
  .loading-spinner {
    width: 14px;
    height: 14px;
    border: 2px solid var(--grey-300);
    border-top-color: var(--green-600);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }
  .add-button {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    padding: 0.3rem 0.6rem;
    border: none;
    border-radius: var(--radius-sm);
    background: var(--green-100);
    color: var(--green-700);
    font-size: var(--fs-2xs);
    font-weight: var(--fw-medium);
    white-space: nowrap;
    cursor: pointer;
  }
  .add-button:hover {
    background: var(--green-200);
  }
  .add-button.busy {
    opacity: 0.7;
    pointer-events: none;
  }
  .adding {
    display: inline-flex;
    align-items: baseline;
    gap: 0.15rem;
  }
  .dots {
    display: inline-flex;
    align-items: flex-end;
    gap: 2px;
    height: 0.6em;
  }
  .dots span {
    width: 3px;
    height: 3px;
    border-radius: 50%;
    background: currentColor;
    animation: bounce 1s ease-in-out infinite;
  }
  .dots span:nth-child(2) {
    animation-delay: 0.15s;
  }
  .dots span:nth-child(3) {
    animation-delay: 0.3s;
  }
  .no-data {
    display: inline-flex;
    align-items: center;
    padding: 0.3rem 0.6rem;
    border-radius: var(--radius-sm);
    background: var(--grey-100);
    color: var(--grey-400);
    font-size: var(--fs-2xs);
    font-weight: var(--fw-medium);
    white-space: nowrap;
    user-select: none;
    cursor: default;
  }
  .opacity {
    padding: 0.75rem 0.5rem 1rem;
  }
  .opacity.disabled {
    opacity: 0.4;
  }
  .opacity input {
    width: 100%;
    height: 3px;
    appearance: none;
    border-radius: 2px;
    background: linear-gradient(to right, var(--green-600) var(--pct), var(--grey-200) var(--pct));
    outline-offset: 4px;
  }
  .opacity input::-webkit-slider-thumb {
    appearance: none;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--white);
    border: 2px solid var(--green-600);
    cursor: pointer;
  }
  .opacity input::-moz-range-thumb {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--white);
    border: 2px solid var(--green-600);
  }
  .action-error {
    padding: 0 0.5rem 0.4rem;
    margin: 0;
    color: var(--error-color);
    font-size: var(--fs-2xs);
  }
  .popover {
    position: fixed;
    z-index: 60;
    width: 16.5rem;
    padding: 0.75rem 0.9rem;
    background: var(--white);
    border-radius: var(--radius-md);
    box-shadow: var(--shadow-md, 0 4px 16px rgba(0, 0, 0, 0.12));
    font-size: var(--fs-xs);
    color: var(--grey-600);
    pointer-events: none;
  }
  .popover strong {
    display: block;
    margin-bottom: 0.4rem;
    font-weight: var(--fw-medium);
    color: var(--grey-700);
  }
  .popover p {
    margin: 0 0 0.6rem;
    line-height: var(--lh-normal);
  }
  .popover a {
    color: var(--blue-600);
    pointer-events: auto;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  @keyframes bounce {
    0%,
    100% {
      transform: translateY(0);
    }
    50% {
      transform: translateY(-3px);
    }
  }
</style>
