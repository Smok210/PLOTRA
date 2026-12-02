<script lang="ts" generics="V extends string">
  // Auswahl über Piktogramm-Kacheln statt Dropdown (Redesign 2026-11-09); kompakte Einzelwahl als Segmentschiene (18.11.).
  // Einzelwahl (radio) oder Mehrfachwahl (checkbox). Beschriftung klein unter dem Bild, Tooltip mit Erklärung.
  import Icon from './Icon.svelte';
  import { tooltip } from '../../lib/actions/tooltip';

  interface Option {
    value: V;
    icon: string;
    label: string;
    hint?: string;
  }
  interface Props {
    options: Option[];
    /** single choice */
    value?: V;
    /** multiple choice */
    values?: V[];
    label: string;
    columns?: number;
    disabled?: boolean;
    compact?: boolean;
    onchange?: (v: V) => void;
    ontoggle?: (v: V, on: boolean) => void;
    /** Bezeichnung zum Anzeigen neben der Gruppe: Option unter Zeiger/Fokus, sonst die gewählte (Einzelwahl) */
    shown?: string;
  }
  let { options, value, values, label, columns, disabled = false, compact = false, onchange, ontoggle, shown = $bindable() }: Props = $props();
  let pointed = $state<V | null>(null);
  $effect(() => {
    const v = pointed ?? (multi ? null : value);
    shown = v == null ? undefined : options.find((o) => o.value === v)?.label;
  });
  const multi = $derived(values !== undefined);
  const isOn = (v: V) => (multi ? !!values?.includes(v) : value === v);
  // Einzelwahl als echte Radiogruppe: ein Tab-Stopp (gewählte Option), Pfeiltasten wechseln und wählen
  const tabStop = $derived(multi ? -1 : Math.max(0, options.findIndex((o) => o.value === value)));
  let root: HTMLDivElement;
  function onkey(e: KeyboardEvent, i: number) {
    if (multi || disabled) return;
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const n = (i + d + options.length) % options.length;
    onchange?.(options[n].value);
    root.querySelectorAll<HTMLButtonElement>('.tile')[n]?.focus();
  }
</script>

<div bind:this={root} class="picto-picker" class:compact class:rail={compact && !multi} role={multi ? 'group' : 'radiogroup'} aria-label={label} style:--cols={columns ?? options.length}>
  {#each options as o, i (o.value)}
    <button
      type="button"
      class="tile"
      class:on={isOn(o.value)}
      role={multi ? 'checkbox' : 'radio'}
      aria-checked={isOn(o.value)}
      aria-label={o.label}
      tabindex={multi || i === tabStop ? 0 : -1}
      {disabled}
      onkeydown={(e) => onkey(e, i)}
      onpointerenter={() => (pointed = o.value)}
      onpointerleave={() => (pointed = null)}
      onfocus={() => (pointed = o.value)}
      onblur={() => (pointed = null)}
      use:tooltip={{ text: o.label, description: o.hint, placement: 'top' }}
      onclick={() => (multi ? ontoggle?.(o.value, !isOn(o.value)) : onchange?.(o.value))}
    >
      <Icon name={o.icon} size={compact ? 20 : 24} />
      {#if !compact}<span class="tl">{o.label}</span>{/if}
    </button>
  {/each}
</div>

<style>
  .picto-picker {
    display: grid;
    grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
    gap: var(--p-abstand-bedien); /* Kacheln nebeneinander: eine Stufe über Symbol ↔ Text in der Kachel (4), 02.12.2026 */
  }
  .tile {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 4px;
    min-height: 56px;
    padding: 8px 2px; /* 02.12.2026: oben und unten 8 */
    border: 1px solid var(--hairline);
    border-radius: var(--r-knopf-s);
    background: var(--white);
    color: var(--slate);
    transition:
      background-color var(--p-dauer-bedien) var(--p-kurve-aus),
      color var(--p-dauer-bedien) var(--p-kurve-aus),
      box-shadow var(--p-dauer-bedien) var(--p-kurve-aus),
      transform var(--p-dauer-druck) var(--p-kurve-aus);
  }
  .tile:active:not(:disabled) {
    transform: scale(0.97);
  }
  /* kompakt überall gleich (Generator und Inspector): feste 40-px-Zellen, linksbündig */
  .picto-picker.compact {
    grid-template-columns: repeat(var(--cols), 40px);
  }
  .compact .tile {
    min-height: 40px;
    padding: 8px 2px;
  }
  /* wie alle Werkzeugknöpfe: Hover ruhig, gewählt = Fliederhauch, 1 px violetter Innenring, violettes Symbol */
  @media (hover: hover) and (pointer: fine) {
  .tile:hover:not(:disabled) {
    background: var(--hover);
    color: var(--tinte);
  }
}
  /* gewählt wie im Mockup (.system-image-choice[aria-pressed]): Weiß mit doppelter Graphit-Kante */
  .tile.on {
    background: var(--white);
    color: var(--ink);
    border-color: var(--zustand);
    box-shadow: inset 0 0 0 1px var(--zustand);
  }
  @media (hover: hover) and (pointer: fine) {
  .tile.on:hover:not(:disabled) {
    background: var(--white);
    color: var(--ink);
    border-color: var(--zustand);
    box-shadow: inset 0 0 0 1px var(--zustand);
  }
}
  /* kompakte Einzelwahl als Segmentschalter wie auf der Website (.wb-segment): Schiene #EEEEEE, 2 px innen,
     gewähltes Segment weiß mit 1 px violettem Ring statt Fliederfläche */
  .picto-picker.rail {
    display: inline-grid;
    gap: 0;
    padding: 2px;
    border-radius: var(--r-knopf);
    background: var(--segment);
    grid-template-columns: repeat(var(--cols), 38px);
    justify-self: start;
    width: max-content;
  }
  .rail .tile {
    min-height: 32px;
    padding: 6px 2px;
    border: 0;
    background: transparent;
    border-radius: var(--r-knopf-s);
  }
  @media (hover: hover) and (pointer: fine) {
  .rail .tile:hover:not(:disabled) {
    background: transparent;
    color: var(--tinte);
  }
}
  .rail .tile.on {
    background: var(--zustand);
    color: var(--auf-zustand);
    box-shadow: none;
  }
  @media (hover: hover) and (pointer: fine) {
  .rail .tile.on:hover:not(:disabled) {
    background: var(--zustand);
    color: var(--auf-zustand);
    box-shadow: none;
  }
}
  .tile:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .tile:disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
  /* bis zu zwei Zeilen statt abgeschnitten (Dok. 74 Stufe 3: Beschriftung unter dem Bild muss lesbar bleiben);
     02.12.2026: mit Silbentrennung (Sprache aus <html lang>), sonst wurden lange Wörter wie „Schmetterlingsdach“ abgeschnitten */
  .tl {
    font-size: var(--p-schrift-11);
    line-height: var(--p-zeile-eng);
    font-weight: var(--p-gewicht-normal);
    max-width: 100%;
    overflow: hidden;
    text-align: center;
    white-space: normal;
    overflow-wrap: break-word;
    word-break: normal;
    hyphens: auto;
    text-wrap: balance;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
  }
  .on .tl {
    color: var(--tinte);
  }
</style>
