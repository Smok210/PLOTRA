<script lang="ts">
  // Kennzahl mit Bezug und Segmentbalken (Brand Guidelines 19.12.2026, „ui-kennzahl“): große Zahl, daneben der Bezug
  // („3,08 / 3,2“), darunter ein Segment je Haus in einer Farbe; die Reserve bis zum Bezug schraffiert, der Bezug als
  // gestrichelter Strich. Klick auf ein Segment wählt das Haus.
  import { tooltip } from '../../lib/actions/tooltip';
  import { formatNumber } from '../../lib/util/math';
  import { t } from '../../lib/i18n/index.svelte';
  interface Segment {
    key: string;
    label: string;
    value: number;
  }
  interface Props {
    label: string;
    description?: string;
    value: number | undefined;
    /** Bezug (Zielwert, zulässig); ohne ihn keine Reserve */
    reference?: number;
    referenceLabel?: string;
    segments: Segment[];
    decimals?: number;
    onpick?: (key: string) => void;
  }
  let { label, description, value, reference, referenceLabel, segments, decimals = 2, onpick }: Props = $props();
  const fmt = (v: number) => formatNumber(v, decimals);
  const scale = $derived(Math.max(value ?? 0, reference ?? 0, 1e-9) * (reference !== undefined && (value ?? 0) <= reference ? 1 : 1.04));
  const summe = $derived(segments.reduce((s, x) => s + x.value, 0));
  // Segmente als Anteil der Kennzahl (Summe der Segmente = Wert)
  const teile = $derived(segments.map((s) => ({ ...s, anteil: summe > 0 && value ? (s.value / summe) * (value / scale) : 0 })));
  const reserve = $derived(reference !== undefined && value !== undefined && reference > value ? (reference - value) / scale : 0);
  const ueber = $derived(reference !== undefined && value !== undefined && value > reference + 1e-9);
</script>

<div class="kz" use:tooltip={{ text: label, description }}>
  <div class="kopf">
    <span class="lbl">{label}</span>
    {#if referenceLabel && reference !== undefined}<span class="bezug-name">{referenceLabel}</span>{/if}
  </div>
  <div class="zahl" class:ueber>
    <b>{value === undefined ? '–' : fmt(value)}</b>{#if reference !== undefined}<span class="bezug"> / {fmt(reference)}</span>{/if}
  </div>
  <div class="balken" role="list" aria-label={t('{label} per building', { label })}>
    {#each teile as s (s.key)}
      <button
        type="button"
        class="seg"
        role="listitem"
        style:flex-basis="{s.anteil * 100}%"
        aria-label="{s.label}: {fmt(value && summe ? (s.value / summe) * value : 0)}"
        use:tooltip={{ text: s.label, description: fmt(value && summe ? (s.value / summe) * value : 0) }}
        onclick={() => onpick?.(s.key)}
      ></button>
    {/each}
    {#if reserve > 0}<span class="reserve" style:flex-basis="{reserve * 100}%" use:tooltip={{ text: t('Reserve'), description: fmt((reference ?? 0) - (value ?? 0)) }}></span>{/if}
    {#if reference !== undefined}<span class="ziel" style:left="{(reference / scale) * 100}%" aria-hidden="true"></span>{/if}
  </div>
</div>

<style>
  .kz {
    display: flex;
    flex-direction: column;
    gap: 6px;
    color: var(--tinte);
  }
  .kopf {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    font-size: var(--p-text-klein);
    color: var(--tinte-2);
  }
  .bezug-name {
    color: var(--ui-text-3);
  }
  .zahl {
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
    line-height: var(--p-zeile-eng);
    letter-spacing: -0.02em;
  }
  .zahl b {
    font-size: var(--p-text-zahl);
    font-weight: var(--p-gewicht-betont);
  }
  .bezug {
    font-size: var(--p-text-ui);
    color: var(--tinte-2);
    letter-spacing: 0;
  }
  .ueber b {
    color: var(--ui-warn);
  }
  .balken {
    position: relative;
    display: flex;
    gap: 2px;
    height: 8px;
    border-radius: var(--r-balken, 2px);
    background: var(--segment);
  }
  .seg {
    all: unset;
    flex-grow: 0;
    flex-shrink: 1;
    min-width: 2px;
    height: 100%;
    border-radius: 2px;
    background: var(--blue-800);
    cursor: pointer;
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }
  @media (hover: hover) and (pointer: fine) {
    .seg:hover {
      background: var(--blue-500);
    }
  }
  .seg:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  /* möglich = schraffiert (Brand Guidelines 19.12.2026) */
  .reserve {
    flex-grow: 0;
    height: 100%;
    border-radius: 2px;
    background: repeating-linear-gradient(-45deg, var(--blue-500) 0 1.5px, transparent 1.5px 4.5px);
    opacity: 0.7;
  }
  /* Bezug gestrichelt */
  .ziel {
    position: absolute;
    top: -4px;
    bottom: -4px;
    width: 1.5px;
    margin-left: -0.75px;
    background: repeating-linear-gradient(180deg, var(--tinte) 0 2px, transparent 2px 4px);
  }
</style>
