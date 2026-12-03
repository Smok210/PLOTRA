<script lang="ts">
  // Gemeinsamer Regler-Kern auf Bits UI (headless): Zeigen, Ziehen, Tastatur (Pfeile, Bild ↑/↓, Pos1/Ende), ARIA.
  // Aussehen nur aus den Komponenten-Tokens --p-regler-* (packages/marke/system.json), ein oder zwei Griffe.
  import { Slider } from 'bits-ui';

  interface Props {
    value: number[];
    min: number;
    max: number;
    step?: number;
    disabled?: boolean;
    /** Name je Griff (Bildschirmleser), z. B. ["Geschosse Minimum", "Geschosse Maximum"] */
    labels?: string[];
    /** id einer sichtbaren Beschriftung statt labels */
    labelledby?: string;
    valueText?: (v: number) => string;
    oninput?: (v: number[]) => void;
    onchange?: (v: number[]) => void;
  }
  let { value, min, max, step = 1, disabled = false, labels = [], labelledby, valueText, oninput, onchange }: Props = $props();
</script>

<Slider.Root
  type="multiple"
  class="regler"
  {value}
  {min}
  {max}
  {step}
  {disabled}
  onValueChange={(v) => oninput?.(v)}
  onValueCommit={(v) => onchange?.(v)}
>
  {#snippet children({ thumbItems })}
    <span class="spur"><Slider.Range class="fuellung" /></span>
    {#each thumbItems as { index, value: v } (index)}
      <Slider.Thumb
        {index}
        class="griff"
        aria-label={labelledby ? undefined : labels[index]}
        aria-labelledby={labelledby}
        aria-valuetext={valueText?.(v)}
      />
    {/each}
  {/snippet}
</Slider.Root>

<style>
  /* Bits UI setzt nur Lage (left/translate); alles Sichtbare kommt aus den Tokens */
  :global(.regler) {
    position: relative;
    display: flex;
    align-items: center;
    width: 100%;
    height: 16px;
    touch-action: none;
    user-select: none;
    cursor: pointer;
  }
  .spur {
    position: absolute;
    inset: 50% 0 auto;
    height: calc(var(--p-regler-spur-hoehe) * var(--p-px));
    translate: 0 -50%;
    border-radius: var(--p-radius-bedien);
    background: var(--p-regler-spur);
  }
  :global(.regler .fuellung) {
    top: 0;
    bottom: 0;
    border-radius: inherit;
    background: var(--p-regler-fuellung);
  }
  :global(.regler .griff) {
    top: 50%;
    width: calc(var(--p-regler-griff) * var(--p-px));
    height: calc(var(--p-regler-griff) * var(--p-px));
    margin-top: calc(var(--p-regler-griff) * var(--p-px) / -2);
    border-radius: var(--p-radius-kreis);
    background: var(--p-regler-griff-grund);
    box-shadow: inset 0 0 0 calc(var(--p-regler-griff-rand) * var(--p-px)) var(--p-regler-griff-kante);
    /* scale statt transform: Bits UI schiebt den Griff über translate */
    transition: scale var(--p-dauer-druck) var(--p-kurve-aus);
  }
  /* Greifen: Griff wächst leicht, solange er gezogen wird (Rückmeldung am Finger) */
  :global(.regler .griff[data-active]) {
    scale: 1.15;
  }
  :global(.regler .griff:focus-visible) {
    outline: 2px solid var(--p-farbe-zustand);
    outline-offset: 2px;
  }
  :global(.regler[data-disabled]) {
    cursor: default;
  }
  :global(.regler[data-disabled] .fuellung) {
    background: var(--p-farbe-linie-stark);
  }
  :global(.regler[data-disabled] .griff) {
    box-shadow: inset 0 0 0 calc(var(--p-regler-griff-rand) * var(--p-px)) var(--p-farbe-linie-stark);
  }
  @media (prefers-reduced-motion: reduce) {
    :global(.regler .griff) {
      transition: none;
    }
  }
</style>
