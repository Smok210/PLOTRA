<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  // Credit-Anzeige (17.11.): nur Zahl und Wort, „400 Credits“ in tabellarischen Ziffern – kein Icon, kein Dauerbalken.
  // Wenig Guthaben färbt den Text gelborange, leer rot. Den Balken gibt es nur mit Bezugsgröße (Einstellungen > Tarife).
  import { creditInfo } from '../../lib/stores/session';
  import { tooltip } from '../../lib/actions/tooltip';
  import { creditLevel } from '../../lib/util/credit';

  interface Props {
    /** Balken zum Monats-/Tageskontingent zeigen (nur dort, wo das Kontingent daneben steht) */
    bar?: boolean;
    /** Fassung auf Bühnengrün (Kopfleiste) */
    gruen?: boolean;
  }
  let { bar = false, gruen = false }: Props = $props();

  const level = $derived(creditLevel($creditInfo.ratio));
  // Zahl = Wert (Geist Mono Variable), Wort in Geist: die übersetzte Zeile an der Zahl teilen
  const MARK = '\u0000';
  const parts = $derived((bar ? t('{n} credits left', { n: MARK }) : t('{n} credits', { n: MARK })).split(MARK));
  // Bezugsgröße nur nennen, wenn sie stimmt: Zukauf/Übertrag kann über dem Kontingent liegen („701 von 500“ war falsch)
  const left = $derived(
    $creditInfo.max > 0 && $creditInfo.remaining <= $creditInfo.max
      ? t('{remaining} of {max} credits left', { remaining: $creditInfo.remaining, max: $creditInfo.max })
      : t('{n} credits left', { n: $creditInfo.remaining })
  );
</script>

<a
  href="/settings/plans"
  class="credits {level}"
  class:empty={$creditInfo.remaining <= 0}
  class:withbar={bar}
  class:gruen
  aria-label={left}
  use:tooltip={{ text: t('Credits'), description: left }}
>
  <span class="amount">{parts[0]}<span class="n">{$creditInfo.remaining}</span>{parts.slice(1).join('')}</span>
  {#if bar}
    <span class="bar" role="meter" aria-valuemin="0" aria-valuemax={Math.max($creditInfo.max, $creditInfo.remaining)} aria-valuenow={$creditInfo.remaining}>
      <span class="fill" style:--anteil={$creditInfo.ratio}></span>
    </span>
  {/if}
</a>

<style>
  .credits {
    display: inline-flex;
    align-items: center;
    text-decoration: none;
    color: var(--tinte-2);
    padding: 4px 6px;
    border-radius: var(--r-knopf-s);
    font-size: var(--p-schrift-12);
    white-space: nowrap;
    transition:
      background-color var(--p-dauer-bedien) var(--p-kurve-aus),
      color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .credits:hover {
    background: var(--hover);
    color: var(--tinte);
  }
}
  .n {
    font-family: var(--font-family-mono);
    font-weight: var(--p-gewicht-betont);
    font-variant-numeric: tabular-nums;
    color: var(--tinte);
  }
  .withbar {
    flex-direction: column;
    align-items: stretch;
    gap: 4px;
    width: 10rem;
    padding: 4px 0;
  }
  @media (hover: hover) and (pointer: fine) {
  .withbar:hover {
    background: none;
  }
}
  .amount {
    line-height: var(--p-zeile-eng);
  }
  .low .amount,
  .low .n {
    color: var(--ui-warn-text);
  }
  .empty .amount,
  .empty .n {
    color: var(--ui-danger);
  }
  /* auf Bühnengrün: Zahl hell, Wort gedämpft; Signale in hellen Tönen für Kontrast */
  .gruen {
    color: var(--g-text-2);
  }
  .gruen .n {
    color: var(--g-text);
  }
  @media (hover: hover) and (pointer: fine) {
  .gruen:hover {
    background: var(--g-hover);
    color: var(--g-text);
  }
}
  .gruen.low .amount,
  .gruen.low .n {
    color: var(--graphite-100);
  }
  .gruen.empty .amount,
  .gruen.empty .n {
    color: var(--graphite-100);
  }
  .bar {
    display: block;
    height: 4px;
    background: var(--segment);
    border-radius: var(--r-balken);
    overflow: hidden;
  }
  /* 02.12.2026: Anteil per transform statt width, 240 ms mit der Kurve „aus“ */
  .fill {
    display: block;
    height: 100%;
    background: var(--v-500);
    transform: scaleX(var(--anteil, 0));
    transform-origin: 0 50%;
    transition: transform var(--p-dauer-wechsel) var(--p-kurve-aus);
  }
  /* knapp: Warnung in Sunrise (Nutzer 01.12.: Warnungen bleiben orange) */
  .low .fill {
    background: var(--sunrise-100);
  }
  .empty .fill {
    background: var(--ui-danger);
  }
</style>
