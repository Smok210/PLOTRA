<script lang="ts">
  import { expandable } from '../../../lib/actions/expandable';
  // Eine Zeile im Kartenebenen-Panel: Schalter, Name, Gebiet · Quelle, Zustand (lädt / Fehler / Dienst ungeprüft).
  // Ist die Karte an, klappt darunter die Deckkraft samt Neu-laden/Entfernen auf. Keine Vorschaubilder.
  import Icon from '../../../components/ui/Icon.svelte';
  import Toggle from '../../../components/ui/Toggle.svelte';
  import Spinner from '../../../components/ui/Spinner.svelte';
  import IconButton from '../../../components/ui/IconButton.svelte';
  import Legend from '../../../components/ui/Legend.svelte';
  import { tooltip } from '../../../lib/actions/tooltip';
  import { t } from '../../../lib/i18n/index.svelte';
  import type { LegendModel } from '../../../lib/workspace/legends';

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
    /** Legende der eingeschalteten Karte: 'loading' solange sie geholt wird, 'error' wenn der Abruf scheiterte, null = keine Zeile */
    legend?: LegendModel | 'loading' | 'error' | null;
    legendOpen?: boolean;
    onToggleLegend?: () => void;
  }
  let {
    name, meta, description, on, opacity = 1, busy = false, failed = false, unknown = false, disabled = false, locked, removeLabel,
    onToggle, onOpacityInput, onOpacityCommit, onRefresh, onRemove, onToggleLock, legend = null, legendOpen = false, onToggleLegend
  }: Props = $props();
  const pct = $derived(Math.round(opacity * 100));
  const legendId = `lg-${Math.random().toString(36).slice(2, 8)}`;
</script>

<li class="lrow" class:on>
  <div class="main">
    <div class="text" use:tooltip={description ? { text: name, description, placement: 'right' } : { text: '' }}>
      <span class="name" use:expandable>{name}</span>
      {#if meta}<span class="meta" use:expandable>{meta}</span>{/if}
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
    <!-- Kippschalter rechts wie in der Ebenenliste der Website (Name links, Schalter rechts) -->
    <Toggle checked={on} label={name} hideLabel {disabled} onchange={(v) => onToggle?.(v)} />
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
  {#if on && legend}
    <!-- Legende der eingeschalteten Karte: aufklappbar, zurückhaltend -->
    <div class="lg">
      <button type="button" class="lg-head" aria-expanded={legendOpen} aria-controls={legendId} onclick={() => onToggleLegend?.()}>
        <span class="chev" class:open={legendOpen}><Icon name="chevron-right" size={12} /></span>
        {t('Legend')}
      </button>
      {#if legendOpen}
        <div class="lg-body" id={legendId}>
          {#if legend === 'loading'}
            <span class="lg-state"><Spinner size={12} /> {t('Loading legend…')}</span>
          {:else if legend === 'error'}
            <span class="lg-state">{t('The legend could not be loaded.')}</span>
          {:else}
            <Legend {legend} />
          {/if}
        </div>
      {/if}
    </div>
  {/if}
</li>

<style>
  /* Ebenenzeile wie `.s-fp-ebenen` (Website-Sprache 18.11.2026): 8/6 px, Radius 6, Hover Salbei hell, Name 12,5/500,
     Nebenzeile 11 px gedämpft, Kippschalter rechts; Deckkraft-Regler als Ringgriff mit violetter Füllung (harter Stopp). */
  .lg {
    padding: 0 6px 2px;
  }
  .lg-head {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 4px 2px 0;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    border-radius: var(--r-marke);
  }
  @media (hover: hover) and (pointer: fine) {
  .lg-head:hover {
    color: var(--tinte);
  }
}
  .lg-head:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .lg-head .chev {
    display: flex;
    transition: transform var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .lg-head .chev.open {
    transform: rotate(90deg);
  }
  .lg-body {
    padding: 4px 0 6px;
    max-height: 320px;
    overflow: auto;
  }
  .lg-state {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .lrow {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    padding: 8px 6px;
    border-radius: var(--r-knopf-s);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .lrow:hover {
    background: var(--salbei-2);
  }
}
  .main {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 28px;
  }
  .text {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
    flex: 1;
  }
  .name {
    font-size: var(--fs-wert);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .on .name {
    font-weight: var(--p-gewicht-betont);
  }
  .meta {
    font-size: var(--p-schrift-11);
    color: var(--tinte-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .state {
    display: flex;
    color: var(--tinte-2);
  }
  .state.warn {
    color: var(--ui-warn-text);
  }
  .state.dim {
    color: var(--ui-text-3);
  }
  .more {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 0 2px;
  }
  .opacity {
    appearance: none;
    flex: 1;
    height: 16px;
    background: transparent;
    cursor: pointer;
  }
  /* harter Stopp = Füllung der Schiene, kein Verlauf */
  .opacity::-webkit-slider-runnable-track {
    height: 4px;
    border-radius: var(--r-balken);
    background: linear-gradient(to right, var(--v-500) var(--pct), var(--segment) var(--pct));
  }
  .opacity::-moz-range-track {
    height: 4px;
    border-radius: var(--r-balken);
    background: linear-gradient(to right, var(--v-500) var(--pct), var(--segment) var(--pct));
  }
  .opacity::-webkit-slider-thumb {
    appearance: none;
    box-sizing: border-box;
    width: 14px;
    height: 14px;
    margin-top: -4px;
    border-radius: 50%;
    background: var(--white);
    border: 1px solid var(--v-500);
    transition: box-shadow var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .opacity::-moz-range-thumb {
    box-sizing: border-box;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    background: var(--white);
    border: 1px solid var(--v-500);
  }
  .pct {
    min-width: 44px;
    white-space: nowrap;
    text-align: right;
    font-size: var(--fs-wert);
    color: var(--tinte);
  }
</style>
