<script lang="ts">
  // Icon-Button: IMMER mit aria-label UND Tooltip (Barrierefreiheit).
  import type { HTMLButtonAttributes } from 'svelte/elements';
  import Icon from './Icon.svelte';
  import { tooltip } from '../../lib/actions/tooltip';

  interface Props extends Omit<HTMLButtonAttributes, 'class'> {
    icon: string;
    label: string;
    description?: string;
    shape?: 'round' | 'square';
    variant?: 'ghost' | 'secondary' | 'primary';
    size?: 'small' | 'medium' | 'large';
    selected?: boolean;
    placement?: 'top' | 'bottom' | 'left' | 'right';
    iconSize?: number;
    hasMenu?: boolean;
    class?: string;
    pressed?: boolean;
  }
  let {
    icon,
    label,
    description,
    shape = 'round',
    variant = 'ghost',
    size = 'medium',
    selected = false,
    placement = 'bottom',
    iconSize,
    hasMenu = false,
    class: cls = '',
    pressed,
    type = 'button',
    ...rest
  }: Props = $props();
  const isz = $derived(iconSize ?? (size === 'small' ? 15 : size === 'large' ? 20 : 18));
</script>

<button
  {type}
  class="ib {shape} {variant} {size} {cls}"
  class:selected
  aria-label={label}
  aria-pressed={pressed}
  use:tooltip={{ text: label, description, placement }}
  {...rest}
>
  <Icon name={icon} size={isz} />
  {#if hasMenu}<span class="corner" aria-hidden="true"></span>{/if}
</button>

<style>
  .ib {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--grey-600);
    border: 2px solid transparent;
    transition: background var(--transition-control), color var(--transition-control);
    flex-shrink: 0;
  }
  .round {
    width: 2rem;
    height: 2rem;
    border-radius: 50%;
  }
  .round.small {
    width: 1.75rem;
    height: 1.75rem;
  }
  .square {
    border-radius: var(--radius-md);
    width: 40px;
    height: 40px;
  }
  .square.small {
    width: 30px;
    height: 30px;
  }
  .square.large {
    width: 48px;
    height: 48px;
  }
  .ib:hover:not(:disabled) {
    background: var(--grey-200);
  }
  .secondary {
    background: var(--grey-50);
    border-color: var(--grey-200);
  }
  .secondary:hover:not(:disabled) {
    background: var(--green-50);
    border-color: var(--green-300);
  }
  .primary {
    background: var(--green-600);
    color: var(--green-50);
  }
  .primary:hover:not(:disabled) {
    background: var(--green-700);
  }
  .selected {
    background: var(--green-100);
    color: var(--green-700);
  }
  .ib:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
  .corner {
    position: absolute;
    right: 2px;
    top: 2px;
    width: 0;
    height: 0;
    border-left: 6px solid transparent;
    border-top: 6px solid var(--grey-400);
  }
</style>
