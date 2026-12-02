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
  /* Website-Sprache (18.11.): ein Aussehen für alle Werkzeugknöpfe. Radius 6 (auch „round“ – Kreise nur für
     Ringgriff, Statuspunkt, Kippschalter, Avatar). Gewählt = Fliederhauch, violetter Innenring, violettes Symbol. */
  .ib {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--tinte-2);
    border-radius: var(--r-knopf);
    transition:
      background-color var(--p-dauer-bedien) var(--p-kurve-aus),
      border-color var(--p-dauer-bedien) var(--p-kurve-aus),
      box-shadow var(--p-dauer-bedien) var(--p-kurve-aus),
      color var(--p-dauer-bedien) var(--p-kurve-aus),
      transform var(--p-dauer-druck) var(--p-kurve-aus);
    flex-shrink: 0;
  }
  /* drei Höhen: small 24 (Zeilen-Symbole), medium 32, large 40; small behält 32 px Trefferfläche */
  .round,
  .square {
    width: var(--h-bedien);
    height: var(--h-bedien);
  }
  .round.small,
  .square.small {
    width: var(--h-mini);
    height: var(--h-mini);
  }
  .small::after {
    content: '';
    position: absolute;
    inset: -4px;
  }
  .square.large {
    width: var(--h-gross);
    height: var(--h-gross);
  }
  @media (hover: hover) and (pointer: fine) {
  .ib:hover:not(:disabled) {
    background: var(--hover);
    color: var(--tinte);
  }
}
  .secondary {
    background: var(--white);
    border: 1px solid var(--fog);
  }
  @media (hover: hover) and (pointer: fine) {
  .secondary:hover:not(:disabled) {
    background: var(--white);
    border-color: var(--tinte);
  }
}
  /* Hauptaktion wie der Hauptknopf: Lavendel, Symbol in Bühnengrün (auf Weiß und auf Grün gleich) */
  .primary {
    background: var(--aktion);
    color: var(--auf-aktion);
  }
  @media (hover: hover) and (pointer: fine) {
  .primary:hover:not(:disabled) {
    background: var(--aktion-hover);
    color: var(--auf-aktion);
  }
}
  .primary:active:not(:disabled) {
    background: var(--aktion-gedrueckt);
  }
  /* Drücken: jeder Knopf gibt nach (Design-System: p-dauer-druck, scale 0.97) */
  .ib:active:not(:disabled) {
    transform: scale(0.97);
  }
  .ib.selected {
    background: var(--zustand);
    color: var(--auf-zustand);
  }
  @media (hover: hover) and (pointer: fine) {
  .ib.selected:hover:not(:disabled) {
    background: var(--zustand);
    color: var(--auf-zustand);
  }
}
  .ib:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .ib:disabled {
    opacity: 0.4;
    cursor: not-allowed;
  }
</style>
