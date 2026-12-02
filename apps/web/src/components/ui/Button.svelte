<script lang="ts">
  import type { Snippet } from 'svelte';
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import Icon from './Icon.svelte';

  interface Props extends Omit<HTMLButtonAttributes, 'class'> {
    variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
    size?: 'small' | 'medium' | 'large';
    icon?: string;
    iconRight?: string;
    loading?: boolean;
    selected?: boolean;
    stretch?: boolean;
    href?: string;
    class?: string;
    children?: Snippet;
  }
  let {
    variant = 'secondary',
    size = 'medium',
    icon,
    iconRight,
    loading = false,
    selected = false,
    stretch = false,
    href,
    class: cls = '',
    children,
    disabled,
    type = 'button',
    ...rest
  }: Props = $props();
  const iconSize = $derived(size === 'small' ? 14 : size === 'large' ? 18 : 16);
</script>

{#if href && !disabled}
  <a {href} class="btn {variant} {size} {cls}" class:stretch class:selected aria-busy={loading || undefined}>
    {#if icon}<Icon name={icon} size={iconSize} />{/if}
    {#if children}<span class="btn-label">{@render children()}</span>{/if}
    {#if iconRight}<Icon name={iconRight} size={iconSize} />{/if}
  </a>
{:else}
  <button
    {type}
    class="btn {variant} {size} {cls}"
    class:stretch
    class:selected
    disabled={disabled || loading}
    aria-busy={loading || undefined}
    {...rest}
  >
    {#if loading}
      <span class="spinner" data-ladekreis aria-hidden="true"></span>
    {:else if icon}
      <Icon name={icon} size={iconSize} />
    {/if}
    {#if children}<span class="btn-label">{@render children()}</span>{/if}
    {#if iconRight && !loading}<Icon name={iconRight} size={iconSize} />{/if}
  </button>
{/if}

<style>
  .btn {
    /* Redesign 25.11.2026: Zweitknopf weiß mit Haarlinie, Hover Kante Grau; Hauptknopf Graphit mit weißer Schrift,
       Hover Schwarz – genau einer je Ansicht. Tertiär: Textlink (ghost). */
    --btn-bg: var(--white);
    --btn-fg: var(--tinte);
    --btn-border: var(--kante);
    --btn-bg-hover: var(--frost);
    --btn-border-hover: var(--kante-hover);
    --btn-bg-active: var(--hover);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 0 16px;
    min-height: var(--h-gross);
    border-radius: var(--r-pill);
    border: 1px solid var(--btn-border);
    background: var(--btn-bg);
    color: var(--btn-fg);
    font: var(--p-gewicht-betont) var(--p-schrift-13)/1 var(--font-family-sans);
    letter-spacing: -0.005em;
    white-space: nowrap;
    text-decoration: none;
    transition:
      background-color var(--p-dauer-bedien) var(--p-kurve-aus),
      border-color var(--p-dauer-bedien) var(--p-kurve-aus),
      color var(--p-dauer-bedien) var(--p-kurve-aus),
      transform var(--p-dauer-druck) var(--p-kurve-aus);
    max-width: 100%;
    cursor: pointer;
  }
  .btn-label {
    overflow: hidden;
    text-overflow: ellipsis;
    /* Unterlängen nicht abschneiden */
    padding-block: 2px;
  }
  @media (hover: hover) and (pointer: fine) {
  .btn:hover:not(:disabled) {
    background: var(--btn-bg-hover);
    border-color: var(--btn-border-hover);
  }
}
  .btn:active:not(:disabled) {
    background: var(--btn-bg-active);
  }
  .btn:active:not(:disabled) {
    transform: scale(0.97);
  }
  /* gewählt wie eine Kachel: weiß mit 2-px-Petrol-Kante */
  .btn.selected {
    background: var(--btn-bg);
    border-color: transparent;
    box-shadow: var(--wahl-kante);
  }
  .btn:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .primary {
    --btn-bg: var(--aktion);
    --btn-fg: var(--auf-aktion);
    --btn-border: transparent;
    --btn-bg-hover: var(--aktion-hover);
    --btn-border-hover: transparent;
    --btn-bg-active: var(--aktion-gedrueckt);
  }
  .ghost {
    --btn-bg: transparent;
    --btn-border: transparent;
    --btn-border-hover: transparent;
    --btn-bg-hover: var(--hover);
  }
  /* Stufe 4: kein Sunrise auf Knöpfen – auch destruktive Aktionen sind Graphite */
  .danger {
    --btn-bg: var(--graphite-100);
    --btn-fg: var(--on-primary);
    --btn-border: transparent;
    --btn-bg-hover: var(--graphite-75);
    --btn-border-hover: transparent;
    --btn-bg-active: var(--graphite-75);
  }
  .small {
    font-size: var(--p-schrift-12);
    padding: 0 12px;
    min-height: var(--h-bedien);
    border-radius: var(--r-pill);
  }
  .large {
    font-size: var(--p-schrift-15);
    padding: 0 20px;
    min-height: var(--h-gross);
  }
  .stretch {
    width: 100%;
  }
  /* deaktiviert: ruhige Frostfläche ohne Kante */
  .btn:disabled {
    background: var(--frost);
    color: var(--ink-60);
    border-color: transparent;
    cursor: not-allowed;
  }
  @media (prefers-reduced-motion: reduce) {
    .btn:active:not(:disabled) {
      transform: none;
    }
  }
  .spinner {
    width: 1em;
    height: 1em;
    border-radius: 50%;
    border: 1.5px solid currentColor;
    border-right-color: transparent;
    animation: spin 0.75s linear infinite;
  }
</style>
