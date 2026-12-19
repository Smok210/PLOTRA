<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  interface Props {
    value?: string;
    length?: number;
  }
  let { value = $bindable(''), length = 6 }: Props = $props();
  let inputs: HTMLInputElement[] = $state([]);
  const digits = $derived(Array.from({ length }, (_, i) => value?.[i] ?? ''));

  function set(i: number, v: string) {
    const clean = v.replace(/\D/g, '');
    if (clean.length > 1) {
      value = clean.slice(0, length);
      inputs[Math.min(length - 1, clean.length)]?.focus();
      return;
    }
    const arr = digits.slice();
    arr[i] = clean;
    value = arr.join('');
    if (clean && i < length - 1) inputs[i + 1]?.focus();
  }
</script>

<div class="otp" role="group" aria-label={t('Confirmation code')}>
  {#each digits as d, i (i)}
    <input
      bind:this={inputs[i]}
      class="codeInput"
      class:filled={!!d}
      inputmode="numeric"
      autocomplete={i === 0 ? 'one-time-code' : 'off'}
      maxlength={length}
      aria-label={t('Digit {n}', { n: i + 1 })}
      value={d}
      oninput={(e) => set(i, (e.currentTarget as HTMLInputElement).value)}
      onkeydown={(e) => {
        if (e.key === 'Backspace' && !digits[i] && i > 0) inputs[i - 1]?.focus();
      }}
    />
  {/each}
</div>

<style>
  .otp {
    display: flex;
    gap: 8px;
    justify-content: center;
  }
  .codeInput {
    width: 44px;
    height: 48px;
    text-align: center;
    font: var(--p-gewicht-betont) var(--p-schrift-18)/1 var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    border: 1px solid var(--feld-kante);
    border-radius: var(--r-knopf);
    background: var(--feld-grund);
    color: var(--tinte);
    transition: border-color var(--p-dauer-bedien) var(--p-kurve-aus), box-shadow var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .codeInput:hover {
    border-color: var(--p-feld-rand-hover);
  }
}
  .codeInput:focus {
    border-color: transparent;
    background: var(--white);
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .filled {
    border-color: var(--p-feld-rand-hover);
  }
  @media (max-width: 400px) {
    .codeInput {
      width: 2.2rem;
    }
  }
</style>
