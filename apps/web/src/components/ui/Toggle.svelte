<script lang="ts">
  interface Props {
    checked: boolean;
    label: string;
    hideLabel?: boolean;
    size?: 'default' | 'lg';
    disabled?: boolean;
    onchange?: (v: boolean) => void;
  }
  let { checked = $bindable(), label, hideLabel = false, size = 'default', disabled = false, onchange }: Props = $props();
</script>

<label class="toggle {size}" class:disabled>
  <input
    type="checkbox"
    role="switch"
    bind:checked
    {disabled}
    aria-label={hideLabel ? label : undefined}
    onchange={() => onchange?.(checked)}
  />
  <span class="track"><span class="knob"></span></span>
  {#if !hideLabel}<span class="text">{label}</span>{/if}
</label>

<style>
  .toggle {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    cursor: pointer;
    font-size: var(--fs-sm);
    position: relative;
  }
  input {
    position: absolute;
    opacity: 0;
    width: 1px;
    height: 1px;
  }
  .track {
    width: 36px;
    height: 20px;
    border-radius: 999px;
    background: var(--grey-300);
    position: relative;
    transition: background var(--ui-fast) ease-out;
    flex-shrink: 0;
  }
  .knob {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 16px;
    height: 16px;
    border-radius: 50%;
    background: var(--white);
    box-shadow: 0 0 0 1px rgba(22, 51, 47, 0.12);
    transition: transform 150ms ease-out;
  }
  .lg .track {
    width: 44px;
    height: 24px;
  }
  .lg .knob {
    width: 20px;
    height: 20px;
  }
  input:checked + .track {
    background: var(--blue-400);
  }
  input:checked + .track .knob {
    transform: translateX(16px);
  }
  .lg input:checked + .track .knob {
    transform: translateX(20px);
  }
  .toggle:hover input:not(:checked) + .track {
    background: var(--grey-400);
  }
  input:focus-visible + .track {
    outline: 2px solid var(--focus-ring-color);
    outline-offset: 2px;
  }
  .disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
</style>
