<script lang="ts">
  // Wohnungsmuster des Büros (Assistent: design_unit_pattern, set_unit_pattern_status): Beispielgrundriss vom Prüfstand des
  // Generators, wo das Muster funktioniert, Status; „Für das Büro freigeben“ bzw. „Ausschalten“ (gilt für alle Grundrisse des Büros).
  import Button from '../../components/ui/Button.svelte';
  import Badge from '../../components/ui/Badge.svelte';
  import PatternPlan from './PatternPlan.svelte';
  import { unitPatternApi } from '../../lib/api/endpoints';
  import { notify } from '../../lib/stores/ui';
  import type { OfficePattern } from '../../lib/workspace/patternLibrary';
  import { formatNumber } from '../../lib/util/math';
  import { t } from '../../lib/i18n/index.svelte';

  let { pattern, readOnly = false }: { pattern: OfficePattern; readOnly?: boolean } = $props();
  /** Status nach einer Änderung in dieser Karte (die Karte im Verlauf bleibt sonst beim gespeicherten Stand) */
  let status = $state<OfficePattern['status'] | null>(null);
  const cur = $derived(status ?? pattern.status);
  let busy = $state(false);

  const zi = (u: string) => t('{n}-room', { n: u.replace('Zi', '') });
  const range = (r: [number, number] | null) => (r ? (r[0] === r[1] ? formatNumber(r[0], 2) : `${formatNumber(r[0], 2)}–${formatNumber(r[1], 2)}`) : '–');
  const area = $derived(pattern.bench.rooms.reduce((s, r) => s + r.areaM2, 0));

  async function set(s: 'active' | 'off') {
    busy = true;
    try {
      status = (await unitPatternApi.setStatus(pattern.id, s)).status;
      notify.success(s === 'active' ? t('The pattern is active – the next floor plan calculations of your office can use it.') : t('The pattern is switched off.'), t('Unit pattern'));
    } catch (e) {
      notify.error(e instanceof Error ? e.message : String(e), t('Unit pattern'));
    } finally {
      busy = false;
    }
  }
</script>

<article class="pat">
  <header>
    <span class="kicker">{t('New unit pattern')} · {zi(pattern.unitType)}</span>
    <span class="title">{pattern.label}</span>
  </header>
  {#if pattern.preview}
    <div class="fig"><PatternPlan preview={pattern.preview} label={pattern.label} /></div>
    <p class="muted">{t('Example: field {w} × {d} m, {kind}', { w: formatNumber(pattern.preview.field.w, 2), d: formatNumber(pattern.preview.field.d, 2), kind: pattern.preview.field.label_de })} · {pattern.bench.rooms.length} {t('rooms')} · {formatNumber(area, 0)} m²</p>
  {/if}
  <p class="bench" class:bad={!pattern.bench.passes}>
    {#if pattern.bench.passes}
      {t('Test bench: works in {n} of {m} test fields, width {w} m, depth {d} m', { n: pattern.bench.derived, m: pattern.bench.applicable, w: range(pattern.bench.widths), d: range(pattern.bench.depths) })}
    {:else}
      {t('Test bench: works in no test field yet')}
    {/if}
  </p>
  <div class="actions">
    {#if cur === 'active'}<Badge tone="green">{t('active for the office')}</Badge>{:else if cur === 'off'}<Badge tone="grey">{t('switched off')}</Badge>{:else}<Badge tone="grey">{t('draft')}</Badge>{/if}
    <span class="sp"></span>
    {#if !readOnly && pattern.bench.passes}
      {#if cur === 'active'}
        <Button size="small" variant="secondary" disabled={busy} onclick={() => set('off')}>{t('Switch off')}</Button>
      {:else}
        <Button size="small" variant="primary" disabled={busy} onclick={() => set('active')}>{t('Activate for the office')}</Button>
      {/if}
    {/if}
  </div>
</article>

<style>
  .pat {
    background: var(--white);
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    padding: 10px;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: var(--fs-ui);
  }
  header {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .kicker {
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
  }
  .title {
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .fig {
    max-width: 260px;
  }
  .muted,
  .bench {
    margin: 0;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .bench.bad {
    color: var(--ui-warn-text);
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .sp {
    flex: 1;
  }
</style>
