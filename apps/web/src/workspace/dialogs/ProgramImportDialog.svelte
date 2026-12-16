<script lang="ts">
  // „Als Raumprogramm verwenden?“ (Dok. 121 §8.1): erscheint, wenn eine abgelegte Datei wie eine Raumtabelle aussieht. Zeigt, was
  // erkannt wurde (Räume, Bereiche, unklare Zeilen, NUF, geschätzte BGF); Übernehmen legt das Programm an und öffnet den Schritt.
  import Modal from '../../components/ui/Modal.svelte';
  import Button from '../../components/ui/Button.svelte';
  import Select from '../../components/ui/Select.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { t } from '../../lib/i18n/index.svelte';
  import { formatNumber } from '../../lib/util/math';
  import { programImport } from '../../lib/program/importState.svelte';
  import { applyProgram, programObjectOf } from '../../lib/program/programObject';
  import { programSums } from '@plotra/engine/program';
  import { USES } from '@plotra/engine/uses';

  const ws = getWorkspace();
  const p = $derived(programImport.pending);
  let nutzung = $state<string>('office');
  $effect(() => {
    if (p) nutzung = p.program.nutzung;
  });
  const sums = $derived(p ? programSums({ ...p.program, nutzung }) : null);
  const replaces = $derived(!!programObjectOf(ws.objects));
  const useOptions = $derived(
    Object.values(USES)
      .filter((u) => u.id !== 'parking' && u.id !== 'technical' && u.id !== 'commercial')
      .map((u) => ({ value: u.id as string, label: t(u.name) }))
  );

  function accept() {
    if (!p) return;
    const name = p.fileName.replace(/\.[^.]+$/, '') || p.fileName;
    applyProgram(ws, { ...p.program, nutzung }, name);
    programImport.dismiss();
    ws.setStep('program');
  }
</script>

<Modal open={!!p} title={t('Use as room programme?')} width="30rem" onclose={() => programImport.dismiss()}>
  {#if p && sums}
    <div class="body">
      <p class="lead">
        {t('{n} rooms in {b} areas recognised', { n: sums.rows, b: sums.bereiche })}{#if sums.unclear}, <span class="warn">{t('{n} {n:row|rows} unclear', { n: sums.unclear })}</span>{/if}.
      </p>
      <dl class="figs">
        <div><dt>{t('NIA')}</dt><dd class="hk-num">{formatNumber(sums.nuf, 0)} m²</dd></div>
        <div><dt>{t('GFA (estimate)')}</dt><dd class="hk-num">{formatNumber(sums.bgf, 0)} m²</dd></div>
        <div><dt>{t('Programme rooms')}</dt><dd class="hk-num">{formatNumber(sums.rooms, 0)}</dd></div>
      </dl>
      <Select label={t('Use')} bind:value={nutzung} options={useOptions} size="small" stretch />
      <p class="muted">
        {p.sheet && p.sheet !== 'CSV' && p.sheet !== 'PDF' ? t('Sheet “{s}” in {f}.', { s: p.sheet, f: p.fileName }) : p.fileName}
        {#if replaces}{t('Replaces the current room programme (undo restores it).')}{/if}
      </p>
    </div>
  {/if}
  {#snippet footer()}
    <div class="foot">
      <Button variant="ghost" onclick={() => programImport.dismiss()}>{t('Cancel')}</Button>
      <Button variant="primary" onclick={accept}>{t('Use as room programme')}</Button>
    </div>
  {/snippet}
</Modal>

<style>
  .body {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .lead {
    margin: 0;
  }
  .warn {
    color: var(--ui-warn-text);
  }
  .figs {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
    margin: 0;
  }
  .figs div {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .figs dt {
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  .figs dd {
    margin: 0;
    font-size: var(--fs-wert);
    color: var(--petrol-100);
  }
  .muted {
    margin: 0;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  .foot {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
  }
</style>
