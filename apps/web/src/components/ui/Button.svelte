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
      <span class="spinner" aria-hidden="true"></span>
    {:else if icon}
      <Icon name={icon} size={iconSize} />
    {/if}
    {#if children}<span class="btn-label">{@render children()}</span>{/if}
    {#if iconRight && !loading}<Icon name={iconRight} size={iconSize} />{/if}
  </button>
{/if}

<style>
  .btn {
    /* Website-Sprache (18.11.): Zweitknopf weiß mit Haarlinie #C3D0CB, Hover Kante Bühnengrün;
       Hauptknopf Violett #744DBE, Hover #8A62D6 – genau einer je Ansicht. */
    --btn-bg: #fff;
    --btn-fg: var(--tinte);
    --btn-border: var(--linie-knopf);
    --btn-bg-hover: #fff;
    --btn-border-hover: var(--tinte);
    --btn-bg-active: var(--hover);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 8px;
    padding: 0 16px;
    min-height: 40px;
    border-radius: var(--r-knopf);
    border: 1px solid var(--btn-border);
    background: var(--btn-bg);
    color: var(--btn-fg);
    font: 600 13.5px/1 var(--font-family-sans);
    letter-spacing: -0.005em;
    white-space: nowrap;
    text-decoration: none;
    transition:
      background-color 160ms var(--kurve),
      border-color 160ms var(--kurve),
      color 160ms var(--kurve);
    max-width: 100%;
    cursor: pointer;
  }
  .btn-label {
    overflow: hidden;
    text-overflow: ellipsis;
    /* Unterlängen nicht abschneiden */
    padding-block: 2px;
  }
  .btn:hover:not(:disabled) {
    background: var(--btn-bg-hover);
    border-color: var(--btn-border-hover);
  }
  .btn:active:not(:disabled),
  .btn.selected {
    background: var(--btn-bg-active);
  }
  .btn:focus-visible {
    outline: 2px solid var(--v-500);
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
  .danger {
    --btn-bg: var(--ui-danger);
    --btn-fg: #fff;
    --btn-border: transparent;
    --btn-bg-hover: color-mix(in srgb, var(--ui-danger) 88%, var(--g-800));
    --btn-border-hover: transparent;
    --btn-bg-active: color-mix(in srgb, var(--ui-danger) 76%, var(--g-800));
  }
  .small {
    font-size: 12.5px;
    padding: 0 12px;
    min-height: 32px;
    border-radius: var(--r-knopf-s);
  }
  .large {
    font-size: 14.5px;
    padding: 0 20px;
    min-height: 44px;
  }
  .stretch {
    width: 100%;
  }
  /* deaktiviert: ruhige Segmentfläche ohne Kante */
  .btn:disabled {
    background: var(--segment);
    color: var(--grey-400);
    border-color: transparent;
    cursor: not-allowed;
  }
  .spinner {
    width: 1em;
    height: 1em;
    border-radius: 50%;
    border: 2px solid currentColor;
    border-right-color: transparent;
    animation: spin 0.75s linear infinite;
  }
</style>
