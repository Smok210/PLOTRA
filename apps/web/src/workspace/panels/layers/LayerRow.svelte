<script lang="ts">
  // Eine Zeile im Kartenebenen-Panel: Schalter, Name, Gebiet · Quelle, Zustand (lädt / Fehler / Dienst ungeprüft).
  // Ist die Karte an, klappt darunter die Deckkraft samt Neu-laden/Entfernen auf. Keine Vorschaubilder.
  import Icon from '../../../components/ui/Icon.svelte';
  import Toggle from '../../../components/ui/Toggle.svelte';
  import Spinner from '../../../components/ui/Spinner.svelte';
  import IconButton from '../../../components/ui/IconButton.svelte';
  import { tooltip } from '../../../lib/actions/tooltip';
  import { t } from '../../../lib/i18n/index.svelte';

  interface Props {
    name: string;
    meta?: string;
    description?: string;
    on: boolean;
    opacity?: number;
    busy?: boolean;
    failed?: boolean;
    unknown?: boolean;
    disabled?: boolean;
    locked?: boolean;
    removeLabel?: string;
    onToggle?: (v: boolean) => void;
    onOpacityInput?: (v: number) => void;
    onOpacityCommit?: (v: number) => void;
    onRefresh?: () => void;
    onRemove?: () => void;
    onToggleLock?: () => void;
  }
  let { name, meta, description, on, opacity = 1, busy = false, failed = false, unknown = false, disabled = false, locked, removeLabel, onToggle, onOpacityInput, onOpacityCommit, onRefresh, onRemove, onToggleLock }: Props = $props();
  const pct = $derived(Math.round(opacity * 100));
</script>

<li class="lrow" class:on>
  <div class="main">
    <Toggle checked={on} label={name} hideLabel {disabled} onchange={(v) => onToggle?.(v)} />
    <div class="text" use:tooltip={description ? { text: name, description, placement: 'right' } : { text: '' }}>
      <span class="name">{name}</span>
      {#if meta}<span class="meta">{meta}</span>{/if}
    </div>
    {#if busy}
      <span class="state" aria-label={t('Loading…')}><Spinner size={13} /></span>
    {:else if failed}
      <span class="state warn" use:tooltip={{ text: t('The provider did not deliver an image. Reload or try later.') }}><Icon name="alert" size={14} /></span>
    {:else if unknown}
      <span class="state dim" use:tooltip={{ text: t('Service not reachable right now – data at this site unchecked.') }}><Icon name="cloud-off" size={14} /></span>
    {/if}
    {#if !on && onRemove && !onOpacityInput}
      <IconButton size="small" icon="trash" label={removeLabel ?? t('Delete')} onclick={onRemove} />
    {/if}
  </div>
  {#if on && (onOpacityInput || onRemove)}
    <div class="more">
      {#if onOpacityInput}
        <input
          type="range"
          class="opacity"
          min="0"
          max="1"
          step="0.05"
          value={opacity}
          style:--pct="{pct}%"
          aria-label={t('Opacity')}
          oninput={(e) => onOpacityInput?.(Number((e.currentTarget as HTMLInputElement).value))}
          onchange={(e) => onOpacityCommit?.(Number((e.currentTarget as HTMLInputElement).value))}
        />
        <span class="pct hk-num">{pct} %</span>
      {/if}
      {#if onToggleLock}
        <IconButton size="small" icon={locked ? 'lock' : 'unlock'} label={locked ? t('Unlock position') : t('Lock position')} onclick={onToggleLock} />
      {/if}
      {#if onRefresh}
        <IconButton size="small" icon="refresh" label={t('Reload image')} onclick={onRefresh} />
      {/if}
      {#if onRemove}
        <IconButton size="small" icon="trash" label={removeLabel ?? t('Delete')} onclick={onRemove} />
      {/if}
    </div>
  {/if}
</li>

<style>
  .lrow {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    padding: 5px 2px 5px 4px;
    border-radius: var(--ui-r-sm);
  }
  .lrow:hover {
    background: var(--ui-sunken);
  }
  .main {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 30px;
  }
  .text {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1;
  }
  .name {
    font-size: var(--ui-fs-2);
    color: var(--ui-text);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .on .name {
    font-weight: 600;
  }
  .meta {
    font-size: 11px;
    color: var(--ui-text-3);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .state {
    display: flex;
    color: var(--ui-text-2);
  }
  .state.warn {
    color: var(--ui-warn);
  }
  .state.dim {
    color: var(--ui-text-3);
  }
  .more {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 2px 0 2px 46px;
  }
  .opacity {
    appearance: none;
    flex: 1;
    height: 16px;
    background: transparent;
    cursor: pointer;
  }
  .opacity::-webkit-slider-runnable-track {
    height: 3px;
    border-radius: 2px;
    background: linear-gradient(to right, var(--ui-accent) var(--pct), var(--ui-line-strong) var(--pct));
  }
  .opacity::-moz-range-track {
    height: 3px;
    border-radius: 2px;
    background: linear-gradient(to right, var(--ui-accent) var(--pct), var(--ui-line-strong) var(--pct));
  }
  .opacity::-webkit-slider-thumb {
    appearance: none;
    width: 12px;
    height: 12px;
    margin-top: -4.5px;
    border-radius: 50%;
    background: var(--ui-surface);
    border: 1.5px solid var(--ui-accent-strong);
  }
  .opacity::-moz-range-thumb {
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--ui-surface);
    border: 1.5px solid var(--ui-accent-strong);
  }
  .opacity:focus-visible {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 2px;
  }
  .pct {
    min-width: 44px;
    white-space: nowrap;
    text-align: right;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
</style>
