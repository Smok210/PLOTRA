<script lang="ts">
  // Schritt „Programm“, Panel (Dok. 121 §8.1/§9): Kennzahlen des Raumprogramms, Bilanz Soll-NUF gegen den Baukörper (immer sichtbar),
  // Bereiche (Klick klappt im Organigramm auf), Vorschläge bestätigen, Programm entfernen. Zahlen in Petrol, Warnungen nur Orange.
  import Button from '../../components/ui/Button.svelte';
  import Select from '../../components/ui/Select.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { t } from '../../lib/i18n/index.svelte';
  import { formatNumber } from '../../lib/util/math';
  import { confirmEdges, programBalance, programBereiche, programSums, suggestEdges } from '@plotra/engine/program';
  import { USES } from '@plotra/engine/uses';
  import { editProgram, istNufFor, programObjectOf } from '../../lib/program/programObject';
  import { bereichColor, programView } from '../../lib/program/view.svelte';

  const ws = getWorkspace();
  const obj = $derived(programObjectOf(ws.objects));
  const p = $derived(obj?.properties.program ?? null);
  const sums = $derived(p ? programSums(p) : null);
  const bereiche = $derived(p ? programBereiche(p) : []);
  const names = $derived(bereiche.map((b) => b.name));
  const ist = $derived(p ? istNufFor(ws, p.nutzung) : { nuf: 0, basis: 'none' as const });
  const bal = $derived(p ? programBalance(p, ist.nuf) : null);
  const proposals = $derived(p ? p.edges.filter((e) => e.vorschlag).length : 0);
  const useOptions = $derived(
    Object.values(USES)
      .filter((u) => u.id !== 'parking' && u.id !== 'technical' && u.id !== 'commercial')
      .map((u) => ({ value: u.id as string, label: t(u.name) }))
  );
  const maxArea = $derived(Math.max(1, ...bereiche.map((b) => b.area)));
  /** Balken der Bilanz: Soll = 100 %, Ist im Verhältnis (bis 150 %) */
  const barIst = $derived(bal && bal.soll > 0 ? Math.min(1.5, bal.ist / bal.soll) / 1.5 : 0);
  const barSoll = 1 / 1.5;
  const short = $derived(!!bal && bal.ist > 0 && bal.ist < bal.soll * 0.97);

  function removeProgram() {
    if (obj) ws.remove(obj.id);
  }
</script>

{#if p && sums}
  <div class="program-panel">
    <header>
      <p class="src" title={p.quelle}>{obj?.properties.name}</p>
      <dl class="figs">
        <div><dt>{t('NIA target')}</dt><dd class="hk-num">{formatNumber(sums.nuf, 0)} m²</dd></div>
        <div><dt>{t('GFA (estimate)')}</dt><dd class="hk-num">{formatNumber(sums.bgf, 0)} m²</dd></div>
        <div><dt>{t('Programme rooms')}</dt><dd class="hk-num">{formatNumber(sums.rooms, 0)}</dd></div>
        <div><dt>{t('Functional areas')}</dt><dd class="hk-num">{sums.bereiche}</dd></div>
      </dl>
      {#if sums.unclear}
        <button type="button" class="unclear" onclick={() => ((programView.mode = 'table'), (programView.onlyUnclear = true))}>
          {t('{n} {n:row|rows} unclear', { n: sums.unclear })} – {t('check in the table')}
        </button>
      {/if}
    </header>

    <section class="balance" aria-label={t('Balance')}>
      <h6>{t('Balance')}</h6>
      {#if bal && ist.basis !== 'none'}
        <div class="bar" role="img" aria-label={t('Target {a} m², massing {b} m²', { a: formatNumber(bal.soll, 0), b: formatNumber(bal.ist, 0) })}>
          <span class="ist" class:short style:width="{barIst * 100}%"></span>
          <span class="soll" style:left="{barSoll * 100}%"></span>
        </div>
        <p class="bal-line">
          <span class="hk-num v">{formatNumber(bal.ist, 0)}</span> / <span class="hk-num">{formatNumber(bal.soll, 0)} m² {t('NIA')}</span>
          {#if short}
            <span class="warn">{t('{a} m² missing', { a: formatNumber(bal.soll - bal.ist, 0) })}</span>
          {:else}
            <span class="ok">{bal.diff >= 0 ? '+' : ''}{formatNumber(bal.diff, 0)} m²</span>
          {/if}
        </p>
        <p class="note">{ist.basis === 'use' ? t('Floors with this use in the massing.') : t('All buildings – no floor has this use yet.')}</p>
      {:else}
        <p class="note">{t('No massing yet. Draw or generate buildings to compare.')}</p>
      {/if}
    </section>

    <section>
      <div class="row-head">
        <h6>{t('Functional areas')}</h6>
        <SegmentedControl
          label={t('View')}
          size="small"
          value={programView.mode}
          options={[
            { value: 'graph', label: t('Organigram') },
            { value: 'table', label: t('Table') }
          ]}
          onchange={(v: string) => (programView.mode = v as 'graph' | 'table')}
        />
      </div>
      <ul class="bereiche">
        {#each bereiche as b (b.name)}
          <li>
            <button type="button" class:on={programView.open.has(b.name)} onclick={() => ((programView.mode = 'graph'), programView.toggleOpen(b.name))}>
              <span class="sw" style:background={bereichColor(names, b.name)}></span>
              <span class="name">{b.name}</span>
              <span class="hk-num n">{formatNumber(b.area, 0)} m²</span>
              <span class="mini" style:width="{(b.area / maxArea) * 100}%" style:background={bereichColor(names, b.name)}></span>
            </button>
          </li>
        {/each}
      </ul>
    </section>

    <section class="actions">
      <Select label={t('Use')} value={p.nutzung} options={useOptions} size="small" stretch onchange={(v) => editProgram(ws, (q) => ({ ...q, nutzung: String(v) }))} />
      {#if proposals}
        <Button size="small" variant="secondary" onclick={() => editProgram(ws, (q) => confirmEdges(q))}>{t('Confirm {n} {n:suggestion|suggestions}', { n: proposals })}</Button>
      {:else}
        <Button size="small" variant="ghost" onclick={() => editProgram(ws, (q) => suggestEdges(q))}>{t('Suggest adjacencies')}</Button>
      {/if}
      <Button size="small" variant="ghost" onclick={removeProgram}>{t('Remove room programme')}</Button>
    </section>
  </div>
{/if}

<style>
  .program-panel {
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 12px 16px 16px;
  }
  h6 {
    margin: 0 0 6px;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
    font-weight: 500;
  }
  .src {
    margin: 0 0 8px;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .figs {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px 12px;
    margin: 0;
  }
  .figs div {
    display: flex;
    flex-direction: column;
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
  .unclear {
    margin-top: 8px;
    padding: 6px 8px;
    border: 1px solid var(--ui-warn-line);
    border-radius: 8px;
    background: var(--ui-warn-soft);
    color: var(--ui-warn-text);
    font: inherit;
    font-size: var(--ui-fs-1);
    text-align: left;
    cursor: pointer;
    width: 100%;
  }
  .bar {
    position: relative;
    height: 8px;
    border-radius: 4px;
    background: var(--ui-line);
  }
  .bar .ist {
    position: absolute;
    inset: 0 auto 0 0;
    border-radius: 4px;
    background: var(--petrol-100);
  }
  .bar .ist.short {
    background: var(--ui-warn-line);
  }
  .bar .soll {
    position: absolute;
    top: -3px;
    bottom: -3px;
    width: 2px;
    background: var(--ui-text);
  }
  .bal-line {
    margin: 6px 0 0;
    display: flex;
    flex-wrap: wrap;
    gap: 4px 8px;
    align-items: baseline;
    font-size: var(--ui-fs-1);
  }
  .bal-line .v {
    color: var(--petrol-100);
    font-size: var(--fs-wert);
  }
  .warn {
    color: var(--ui-warn-text);
  }
  .ok {
    color: var(--petrol-100);
  }
  .note {
    margin: 4px 0 0;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  .row-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    margin-bottom: 6px;
  }
  .row-head h6 {
    margin: 0;
  }
  .bereiche {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .bereiche button {
    position: relative;
    display: grid;
    grid-template-columns: 10px 1fr auto;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 6px 8px 8px;
    border: 0;
    border-radius: 8px;
    background: none;
    font: inherit;
    font-size: var(--ui-fs-1);
    text-align: left;
    cursor: pointer;
  }
  .bereiche button:hover,
  .bereiche button.on {
    background: var(--ui-surface-2, var(--ui-line));
  }
  .sw {
    width: 10px;
    height: 10px;
    border-radius: 50%;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .n {
    color: var(--petrol-100);
  }
  .mini {
    position: absolute;
    left: 26px;
    bottom: 3px;
    max-width: calc(100% - 34px);
    height: 2px;
    border-radius: 1px;
    opacity: 0.9;
  }
  .actions {
    display: flex;
    flex-direction: column;
    gap: 8px;
    align-items: stretch;
  }
</style>
