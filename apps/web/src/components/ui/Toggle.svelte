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
  /* Kippschalter wie im App-Fenster der Website: 28×16, aus var(--fog-50), an Violett, Knopf gleitet 220 ms */
  .toggle {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    cursor: pointer;
    font-size: var(--p-schrift-13);
    color: var(--tinte);
    position: relative;
  }
  input {
    position: absolute;
    opacity: 0;
    width: 1px;
    height: 1px;
  }
  /* 30 × 18, Spur in Tinte (Brand Guidelines 19.12.2026) */
  .track {
    width: 30px;
    height: 18px;
    border-radius: var(--r-knopf);
    background: var(--kipp-aus);
    position: relative;
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
    flex-shrink: 0;
  }
  .knob {
    position: absolute;
    top: 2px;
    left: 2px;
    width: 14px;
    height: 14px;
    box-shadow: 0 1px 2px rgb(0 0 0 / 0.12);
    /* eckiger Knopf wie die Schiene (Nutzer 26.11.: einheitliche eckige Formsprache; rund wirkte fremd) */
    border-radius: var(--r-knopf);
    background: var(--white);
    transition: transform var(--p-dauer-wechsel) var(--p-kurve-aus);
  }
  .lg .track {
    width: 34px;
    height: 20px;
    border-radius: var(--r-knopf);
  }
  .lg .knob {
    width: 16px;
    height: 16px;
  }
  input:checked + .track {
    background: var(--zustand);
  }
  input:checked + .track .knob {
    transform: translateX(12px);
  }
  .lg input:checked + .track .knob {
    transform: translateX(14px);
  }
  @media (hover: hover) and (pointer: fine) {
  .toggle:hover input:not(:checked):not(:disabled) + .track {
    background: var(--sage-300);
  }
}
  input:focus-visible + .track {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .disabled {
    opacity: 0.5;
    cursor: not-allowed;
  }
</style>
