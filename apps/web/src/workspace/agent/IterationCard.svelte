<script lang="ts">
  // Iteration (Dok. 88): eine vom Assistenten gespeicherte Änderung – Skizze, Kennzahlen vorher → nachher, Abstandsflächen;
  // „Variante öffnen“ und Wiederherstellen (Stand davor / dieser Stand), mit Rückfrage.
  import Button from '../../components/ui/Button.svelte';
  import PlanSketch from './PlanSketch.svelte';
  import type { Figures, IterationInfo } from './types';
  import { intlLocale, t } from '../../lib/i18n/index.svelte';
  import { variantName } from '../../lib/workspace/variants';

  interface Props {
    it: IterationInfo;
    current: boolean;
    readOnly?: boolean;
    onOpen: (evaluationId: string) => void;
    onRestore: (it: IterationInfo, which: 'before' | 'after') => Promise<void>;
  }
  let { it, current, readOnly = false, onOpen, onRestore }: Props = $props();
  let confirm = $state<'before' | 'after' | null>(null);
  let busy = $state(false);

  const nf = (n: number | null | undefined, d = 0, unit = '') => (n === null || n === undefined ? '–' : n.toLocaleString(intlLocale(), { minimumFractionDigits: d, maximumFractionDigits: d }) + unit);
  const rows = $derived.by(() => {
    const b: Figures = it.before;
    const a: Figures = it.after;
    const r: { label: string; before: string; after: string; changed: boolean }[] = [
      { label: t('FAR'), before: nf(b.far, 2), after: nf(a.far, 2), changed: b.far !== a.far },
      { label: t('GFA'), before: nf(b.gfa, 0, ' m²'), after: nf(a.gfa, 0, ' m²'), changed: b.gfa !== a.gfa },
      { label: t('Units'), before: nf(b.units), after: nf(a.units), changed: b.units !== a.units },
      { label: t('Buildings'), before: nf(b.buildings), after: nf(a.buildings), changed: b.buildings !== a.buildings },
      { label: t('Max. height'), before: b.buildings ? nf(b.maxHeight, 1, ' m') : '–', after: a.buildings ? nf(a.maxHeight, 1, ' m') : '–', changed: b.maxHeight !== a.maxHeight }
    ];
    return r;
  });
  async function restore(which: 'before' | 'after') {
    busy = true;
    try {
      await onRestore(it, which);
    } finally {
      busy = false;
      confirm = null;
    }
  }
</script>

<article class="iter" id="iter-{it.iterationId}" aria-label={t('Iteration {n}', { n: it.index })}>
  <header>
    <span class="kicker">{variantName(it.evaluationName)} · {t('Iteration {n}', { n: it.index })}</span>
    <span class="title">{it.title}</span>
  </header>
  <PlanSketch plan={it.plan} />
  <table class="figs">
    <tbody>
      {#each rows as r (r.label)}
        <tr class:changed={r.changed}>
          <th scope="row">{r.label}</th>
          <td class="b">{r.changed ? r.before : ''}</td>
          <td class="arrow">{r.changed ? '→' : ''}</td>
          <td class="a">{r.after}</td>
        </tr>
      {/each}
    </tbody>
  </table>
  {#if it.setbackViolations !== null}
    <p class="sb" class:ok={it.setbackViolations === 0}>
      {it.setbackViolations === 0 ? t('Setback areas: no violations') : t('Setback areas: {n} violations', { n: it.setbackViolations })}
    </p>
  {/if}
  {#if it.restored}
    <p class="restored">{it.restored === 'before' ? t('Restored the state before this change') : t('Restored this state')}</p>
  {/if}
  <div class="actions">
    {#if !current}
      <Button size="small" onclick={() => onOpen(it.evaluationId)}>{t('Open variant')}</Button>
    {/if}
    {#if !readOnly}
      {#if confirm}
        <span class="ask">{confirm === 'before' ? t('Undo this change?') : t('Return to this state?')}</span>
        <Button size="small" onclick={() => (confirm = null)}>{t('Cancel')}</Button>
        <Button size="small" variant="primary" loading={busy} onclick={() => restore(confirm!)}>{t('Restore')}</Button>
      {:else}
        <Button size="small" icon="undo" onclick={() => (confirm = 'before')}>{t('Undo')}</Button>
        <Button size="small" onclick={() => (confirm = 'after')}>{t('Return to this state')}</Button>
      {/if}
    {/if}
  </div>
</article>

<style>
  .iter {
    background: var(--white);
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    font-size: var(--fs-ui);
    scroll-margin-top: 60px;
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
  .figs {
    border-collapse: collapse;
    font-size: var(--ui-fs-1);
    width: 100%;
  }
  .figs th {
    text-align: left;
    font-weight: var(--p-gewicht-normal);
    color: var(--tinte-2);
    padding: 2px 0;
  }
  .figs td {
    text-align: right;
    color: var(--tinte-2);
    font-variant-numeric: tabular-nums;
    padding: 2px 0 2px 6px;
    white-space: nowrap;
  }
  .figs td.arrow {
    width: 14px;
    text-align: center;
  }
  .figs tr.changed td.a {
    color: var(--tinte);
    font-weight: var(--p-gewicht-betont);
  }
  .figs td.a {
    color: var(--tinte);
  }
  .sb {
    margin: 0;
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-betont);
    color: var(--ui-danger);
  }
  .sb.ok {
    color: var(--tinte-2);
    font-weight: var(--p-gewicht-betont);
  }
  .restored {
    margin: 0;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    align-items: center;
  }
  .ask {
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    margin-right: auto;
  }
</style>
