<script lang="ts">
  import { expandable } from '../../../lib/actions/expandable';
  // Eine Zeile im Kartenebenen-Panel: Schalter, Name, Gebiet · Quelle, Zustand (lädt / Fehler / Dienst ungeprüft).
  // Ist die Karte an, klappt darunter die Deckkraft samt Neu-laden/Entfernen auf.
  // 17.12.2026: links ein Vorschaubild genau am Projektort (aus der Datenprüfung des Servers), groß beim Überfahren –
  // so sieht man vor dem Einschalten, was die Karte hier zeigt. Klick aufs Bild schaltet die Karte.
  import Icon from '../../../components/ui/Icon.svelte';
  import ReglerSpur from '../../../components/ui/ReglerSpur.svelte';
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
    /** Name anklickbar: Objekt in der Szene anwählen (eigene Pläne, 3D-Modelle, Zeichnungen) */
    onSelect?: () => void;
    selected?: boolean;
    /** Kartenbild am Projektort (256 px) */
    thumb?: string;
    /** ruhige Grundkarte unter transparenten Kartenbildern (gleicher Ausschnitt) */
    thumbBackdrop?: string;
    /** Symbol, wenn es (noch) kein Bild gibt */
    thumbIcon?: string;
  }
  let {
    name, meta, description, on, opacity = 1, busy = false, failed = false, unknown = false, disabled = false, locked, removeLabel,
    onToggle, onOpacityInput, onOpacityCommit, onRefresh, onRemove, onToggleLock, legend = null, legendOpen = false, onToggleLegend, onSelect, selected = false, thumb, thumbBackdrop, thumbIcon
  }: Props = $props();
  const pct = $derived(Math.round(opacity * 100));
  const legendId = `lg-${Math.random().toString(36).slice(2, 8)}`;
  /** Zeigt der Dienst im Überblick nichts, holt der Server 400 × 400 m um die Mitte (512 × 512 px, Dok. 46) –
   *  anderer Ausschnitt, also ohne Grundkarte darunter */
  let near = $state(false);
  let thumbFailed = $state(false);
  const backdrop = $derived(near || thumb === thumbBackdrop ? undefined : thumbBackdrop);
  const showThumb = $derived(!!thumb && !thumbFailed);
  const tip = $derived(
    showThumb
      ? { text: name, description: [description, near ? t('Preview: 400 m around the site') : t('Preview: site and surroundings')].filter(Boolean).join(' '), placement: 'right' as const, image: thumb, imageBackdrop: backdrop, delay: 150 }
      : description
        ? { text: name, description, placement: 'right' as const }
        : { text: '' }
  );
</script>

<!-- Vorschau/Beschreibung an der ganzen Zeile: geht rechts neben dem Panel auf, statt die Liste zu verdecken -->
<li class="lrow" class:on class:selected use:tooltip={onSelect ? { text: '' } : tip}>
  <div class="main">
    {#if thumb || thumbIcon}
      <button
        type="button"
        class="thumb"
        class:empty={!showThumb}
        tabindex="-1"
        aria-hidden="true"
        {disabled}
        onclick={() => onToggle?.(!on)}
      >
        {#if showThumb}
          {#if backdrop}<img class="grund" src={backdrop} alt="" loading="lazy" />{/if}
          <img
            src={thumb}
            alt=""
            loading="lazy"
            onload={(e) => {
              const i = e.currentTarget as HTMLImageElement;
              near = i.naturalWidth === 512 && i.naturalHeight === 512;
            }}
            onerror={() => (thumbFailed = true)}
          />
        {:else if thumbIcon}
          <Icon name={thumbIcon} size={16} />
        {/if}
      </button>
    {/if}
    {#if onSelect}
      <button type="button" class="text pick" aria-pressed={selected} title={t('Select in the model')} onclick={onSelect}>
        <span class="name" use:expandable>{name}</span>
        {#if meta}<span class="meta" use:expandable>{meta}</span>{/if}
      </button>
    {:else}
      <div class="text">
        <span class="name" title={name} use:expandable>{name}</span>
        {#if meta}<span class="meta" title={meta} use:expandable>{meta}</span>{/if}
      </div>
    {/if}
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
        <ReglerSpur
          value={[opacity]}
          min={0}
          max={1}
          step={0.05}
          labels={[t('Opacity')]}
          valueText={(v) => `${Math.round(v * 100)} %`}
          oninput={([v]) => onOpacityInput?.(v)}
          onchange={([v]) => onOpacityCommit?.(v)}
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
    padding: 0 8px 2px;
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
    padding: 4px 0 8px;
    max-height: 320px;
    overflow: auto;
  }
  .lg-state {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .lrow {
    display: flex;
    flex-direction: column;
    align-items: stretch;
    padding: 8px 8px;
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
    gap: 8px;
    min-height: var(--h-bedien);
  }
  /* Vorschaubild: 40 px, Radius wie Bedienelemente, Haarlinie; aus = leicht entsättigt, an = volle Farbe + Akzentrand */
  .thumb {
    position: relative;
    flex: none;
    width: 40px;
    height: 40px;
    padding: 0;
    border: 1px solid var(--linie-2);
    border-radius: var(--r-knopf-s);
    overflow: hidden;
    background: var(--flaeche-plan);
    cursor: pointer;
    display: grid;
    place-items: center;
    color: var(--tinte-2);
    transition: border-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .thumb:disabled {
    cursor: default;
  }
  .thumb img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
    filter: saturate(0.55);
    transition: filter var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  /* Grundkarte kommt schon schlicht vom Server (layerBackdrop.ts): ohne Filter */
  .thumb img.grund {
    filter: none;
  }
  .on .thumb {
    border-color: var(--v-500);
  }
  .on .thumb img:not(.grund) {
    filter: none;
  }
  @media (hover: hover) and (pointer: fine) {
    .lrow:hover .thumb img:not(.grund) {
      filter: none;
    }
  }
  .text {
    display: flex;
    flex-direction: column;
    gap: 1px;
    min-width: 0;
    flex: 1;
  }
  /* anwählbarer Name (eigene Pläne, 3D-Modelle, Zeichnungen): ein Knopf ohne eigene Fläche, die Zeile zeigt die Auswahl */
  .text.pick {
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: inherit;
    text-align: left;
    cursor: pointer;
  }
  .text.pick:focus-visible {
    outline: 2px solid var(--fokus, currentColor);
    outline-offset: 2px;
    border-radius: var(--r-knopf-s);
  }
  .lrow.selected {
    background: var(--wahl-zeile);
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
    gap: 8px;
    padding: 6px 0 2px;
  }
  .more > :global(.regler) {
    flex: 1;
  }
  .pct {
    min-width: 44px;
    white-space: nowrap;
    text-align: right;
    font-size: var(--fs-wert);
    color: var(--tinte);
  }
</style>
