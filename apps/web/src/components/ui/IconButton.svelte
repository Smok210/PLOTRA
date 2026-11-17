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
  aria-haspopup={hasMenu ? 'menu' : undefined}
  use:tooltip={{ text: label, description, placement }}
  {...rest}
>
  <Icon name={icon} size={isz} />
</button>

<style>
  /* Designsystem D (17.11.): ein Aussehen für alle Werkzeugknöpfe. Radius 3 px (auch „round“ – keine Kreise),
     Hover grau aus Dunkelgrün, gewählt = Flieder-Fläche mit violettem Symbol, ohne Rahmen. */
  .ib {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--grey-600);
    border-radius: var(--ui-r-sm);
    transition:
      background var(--ui-fast) ease-out,
      color var(--ui-fast) ease-out;
    flex-shrink: 0;
  }
  .round {
    width: 2rem;
    height: 2rem;
  }
  .round.small {
    width: 1.75rem;
    height: 1.75rem;
  }
  .square {
    width: 40px;
    height: 40px;
  }
  .square.small {
    width: 32px;
    height: 32px;
  }
  .square.large {
    width: 48px;
    height: 48px;
  }
  .ib:hover:not(:disabled) {
    background: var(--ui-hover);
    color: var(--grey-700);
  }
  .secondary {
    background: var(--white);
    border: 1px solid var(--grey-200);
  }
  .secondary:hover:not(:disabled) {
    background: var(--white);
    border-color: var(--grey-400);
  }
  .primary {
    background: var(--green-500);
    color: var(--white);
  }
  .primary:hover:not(:disabled) {
    background: var(--green-600);
    color: var(--white);
  }
  .ib.selected,
  .ib.selected:hover:not(:disabled) {
    background: var(--blue-50);
    color: var(--blue-400);
  }
  .ib:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
</style>
