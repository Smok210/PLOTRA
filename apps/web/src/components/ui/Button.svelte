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
    /* Designsystem D wie .knopf auf plotra.ai: Zweitknopf weiß mit Haarlinie, Hauptknopf Grünblau */
    --btn-bg: var(--white);
    --btn-fg: var(--grey-700);
    --btn-border: var(--grey-200);
    --btn-bg-hover: var(--white);
    --btn-border-hover: var(--grey-500);
    --btn-bg-active: var(--grey-100);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.6em;
    padding: 11px 19px;
    min-height: 40px;
    border-radius: var(--ui-r-sm);
    border: 1px solid var(--btn-border);
    background: var(--btn-bg);
    color: var(--btn-fg);
    font-size: var(--fs-sm);
    font-weight: 600;
    line-height: 1;
    white-space: nowrap;
    text-decoration: none;
    transition: background var(--transition-control), border-color var(--transition-control), color var(--transition-control);
    max-width: 100%;
    cursor: pointer;
  }
  .btn-label {
    overflow: hidden;
    text-overflow: ellipsis;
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
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 2px;
  }
  .primary {
    --btn-bg: var(--green-500);
    --btn-fg: var(--white);
    --btn-border: transparent;
    --btn-bg-hover: var(--green-600);
    --btn-border-hover: transparent;
    --btn-bg-active: var(--green-700);
  }
  .ghost {
    --btn-bg: transparent;
    --btn-border: transparent;
    --btn-border-hover: transparent;
  }
  .danger {
    --btn-bg: var(--ui-danger);
    --btn-fg: var(--white);
    --btn-border: transparent;
    --btn-bg-hover: color-mix(in srgb, var(--ui-danger) 88%, var(--grey-700));
    --btn-border-hover: transparent;
    --btn-bg-active: color-mix(in srgb, var(--ui-danger) 76%, var(--grey-700));
  }
  .small {
    font-size: var(--fs-xs);
    padding: 6px 13px;
    min-height: 32px;
  }
  .large {
    font-size: var(--fs-base);
    padding: 15px 23px;
    min-height: 48px;
  }
  .stretch {
    width: 100%;
  }
  /* deaktiviert: ruhige Fläche, durchgezogene Linie – gestrichelt heißt in PLOTRA „noch nicht“ (Schrittleiste) */
  .btn:disabled {
    background: var(--grey-100);
    color: var(--grey-400);
    border-color: var(--grey-200);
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
