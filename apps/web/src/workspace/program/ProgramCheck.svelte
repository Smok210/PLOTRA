<script lang="ts">
  // Soll-Ist des Raumprogramms (Dok. 121 §8.4, N6): je Raum Fläche ±10 %, Tageslicht und muss-/nicht-Kanten im Programm-Grundriss,
  // oben die Anteile; Export der Programmtabelle mit Ist-Spalten als XLSX. Zahlen in Petrol, Abweichungen in Orange.
  import Button from '../../components/ui/Button.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { t } from '../../lib/i18n/index.svelte';
  import { formatNumber } from '../../lib/util/math';
  import { programBereiche, type Program } from '@plotra/engine/program';
  import { lodgingProgramOf, programBuildings, programPlanOf } from '../../lib/program/programPlan';
  import type { BuildingObject } from '../../lib/types';
  import { programIstSheets } from '../../lib/program/programIst';
  import { xlsxWorkbook } from '../../lib/export/xlsx';
  import { downloadBlob } from '../../lib/scene/exporters';
  import { bereichColor } from '../../lib/program/view.svelte';
  import { programObjectOf } from '../../lib/program/programObject';
  import { floorName } from '../../lib/workspace/floorName';

  let { program: p }: { program: Program } = $props();
  const ws = getWorkspace();
  // Büro/Kita/Verwaltung: Programmräume in den Zonen; Hotel/Wohnheim: Soll-Ist gegen die Zimmergrundrisse (16.12.2026)
  const lodging = $derived(programPlanOf(ws.objects) ? null : lodgingProgramOf(ws.objects));
  const res = $derived(programPlanOf(ws.objects) ?? lodging);
  // BF-Ist über Soll, weil die Landesbauordnung ≥ 10 % je Gebäude verlangt und gleiche Geschosse je Geschoss aufrunden
  const bfOver = $derived.by(() => {
    const c = lodging?.counts.find((x) => x.category === 'bf');
    return !!c && c.ist > c.soll;
  });
  const CATEGORY: Record<string, string> = { standard: 'Standard rooms', pair: 'Suites / double apartments', bf: 'Accessible rooms' };
  const mixNow = $derived(programBuildings(ws.objects, p).map((b) => ((b.properties as { lodgingMix?: number }).lodgingMix ?? 0)));
  /** Zimmermix aus dem Programm in alle Häuser der Programmnutzung übernehmen */
  function applyMix() {
    if (!lodging) return;
    const v = lodging.pairShare;
    for (const b of programBuildings(ws.objects, p))
      ws.update(b.id, (o) => {
        const x = o as BuildingObject;
        const { lodgingMix: _, ...rest } = x.properties as BuildingObject['properties'] & { lodgingMix?: number };
        x.properties = (v > 0 ? { ...rest, lodgingMix: v } : rest) as BuildingObject['properties'];
        return x;
      });
  }
  const names = $derived(programBereiche(p).map((b) => b.name));
  const tooBig = $derived(new Set(res?.tooBig ?? []));
  const groups = $derived.by(() => {
    if (!res) return [];
    const by = new Map<string, typeof res.places>();
    for (const x of res.places) by.set(x.bereich, [...(by.get(x.bereich) ?? []), x]);
    return [...by.entries()];
  });
  const partners = (roomId: string): string[] => {
    if (!res) return [];
    const name = (id: string) => p.rooms.find((r) => r.id === id)?.name ?? id;
    return res.edges.filter((e) => !e.ok && e.staerke !== 'soll' && (e.a === roomId || e.b === roomId)).map((e) => `${e.staerke === 'nicht' ? '≠ ' : ''}${name(e.a === roomId ? e.b : e.a)}`);
  };
  const pct = (v: number) => `${formatNumber(v * 100, 0)} %`;

  function exportXlsx() {
    if (!res) return;
    const name = programObjectOf(ws.objects)?.properties.name || t('Room programme');
    const book = xlsxWorkbook(
      programIstSheets(p, res, {
        check: t('Target vs. actual'),
        summary: t('Summary'),
        nr: t('No.'),
        area: t('Functional area'),
        room: t('Programme room'),
        type: t('Room type'),
        target: t('Target [m²]'),
        actual: t('Actual [m²]'),
        deviation: t('Deviation'),
        floor: t('Floor'),
        daylight: t('Daylight'),
        adjacency: t('Adjacency not met'),
        fulfilled: t('Fulfilled'),
        yes: t('yes'),
        no: t('no'),
        open: t('not placed'),
        tooBig: t('larger than any zone'),
        metric: t('Metric'),
        value: t('Value'),
        share: t('Rooms fulfilled'),
        areaShare: t('Area within ±10 %'),
        daylightShare: t('Daylight where needed'),
        edgeShare: t('Must adjacencies met'),
        floorName
      }),
      { title: name }
    );
    downloadBlob(new Blob([book as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }), `${name.replace(/[^\p{L}\p{N}._-]+/gu, '_')}-${t('target-actual')}.xlsx`);
  }
</script>

<div class="check" data-testid="program-check">
  {#if !res}
    <p class="empty">{t('No office zone plan yet. Generate the massing with the programme use to place the rooms.')}</p>
  {:else}
    <header>
      <dl class="figs">
        <div class="main"><dt>{t('Rooms fulfilled')}</dt><dd class="hk-num" class:low={res.share < 0.9}>{pct(res.share)}</dd></div>
        <div><dt>{t('Area within ±10 %')}</dt><dd class="hk-num">{pct(res.areaShare)}</dd></div>
        <div><dt>{t('Daylight where needed')}</dt><dd class="hk-num">{pct(res.daylightShare)}</dd></div>
        <div><dt>{t('Must adjacencies met')}</dt><dd class="hk-num">{pct(res.edgeShare)}</dd></div>
        <div><dt>{t('not placed')}</dt><dd class="hk-num" class:low={res.unplaced.length > 0}>{res.unplaced.length}</dd></div>
      </dl>
      <Button size="small" variant="secondary" icon="download" onclick={exportXlsx}>{t('XLSX with actual values')}</Button>
    </header>
    {#if lodging}
      <div class="rooms" data-testid="lodging-counts">
        <table>
          <thead><tr><th>{t('Room type')}</th><th class="n">{t('Target')}</th><th class="n">{t('In the plans')}</th></tr></thead>
          <tbody>
            {#each lodging.counts.filter((c) => c.soll > 0 || c.ist > 0) as c (c.category)}
              <tr class:bad={c.ist < c.soll}><td>{t(CATEGORY[c.category]!)}</td><td class="n hk-num">{c.soll}</td><td class="n hk-num" class:w={c.ist < c.soll}>{c.ist}</td></tr>
            {/each}
          </tbody>
        </table>
        {#if bfOver}
          <p class="note">{t('At least 10 % of guest rooms must be accessible; with identical floors this is rounded up per floor.')}</p>
        {/if}
        {#if lodging.pairShare > 0 && mixNow.some((m) => Math.abs(m - lodging.pairShare) > 0.005)}
          <Button size="small" variant="secondary" onclick={applyMix}>{t('Apply room mix from programme ({n} %)', { n: formatNumber(lodging.pairShare * 100, 0) })}</Button>
        {/if}
      </div>
    {/if}
    {#if res.tooBig.length}
      <p class="note">{t('{n} {n:room is|rooms are} larger than any zone: a hall needs a deeper building or its own hall.', { n: res.tooBig.length })}</p>
    {/if}
    <table>
      <thead>
        <tr>
          <th>{t('Programme room')}</th>
          <th>{t('Floor')}</th>
          <th class="n">{t('Target [m²]')}</th>
          <th class="n">{t('Actual [m²]')}</th>
          <th class="n">{t('Deviation')}</th>
          <th>{t('Daylight')}</th>
          <th>{t('Adjacency not met')}</th>
        </tr>
      </thead>
      {#each groups as [bereich, list] (bereich)}
        <tbody>
          <tr class="grp">
            <th colspan="7"><span class="sw" style:background={bereichColor(names, bereich)}></span>{bereich}</th>
          </tr>
          {#each list as x (x.key)}
            {@const dev = x.ist !== null && x.soll > 0 ? x.ist / x.soll - 1 : null}
            {@const bad = partners(x.roomId)}
            <tr class:bad={!x.ok}>
              <td>{x.name}{(p.rooms.find((r) => r.id === x.roomId)?.anzahl ?? 1) > 1 ? ` ${x.nr}` : ''}</td>
              <td>{x.floor === null ? '–' : floorName(x.floor)}</td>
              <td class="n hk-num">{formatNumber(x.soll, 1)}</td>
              <td class="n hk-num" class:w={x.ist === null}>{x.ist === null ? (tooBig.has(x.key) ? t('larger than any zone') : t('not placed')) : formatNumber(x.ist, 1)}</td>
              <td class="n hk-num" class:w={!x.areaOk && dev !== null}>{dev === null ? '' : `${dev >= 0 ? '+' : ''}${formatNumber(dev * 100, 0)} %`}</td>
              <td class:w={x.daylightNeed && !x.daylight}>{x.daylightNeed ? (x.daylight ? t('yes') : t('no')) : ''}</td>
              <td class:w={bad.length > 0}>{bad.join(', ')}</td>
            </tr>
          {/each}
        </tbody>
      {/each}
    </table>
  {/if}
</div>

<style>
  .check {
    height: 100%;
    overflow: auto;
    padding: 16px 24px 32px;
  }
  .empty,
  .note {
    color: var(--ui-text-muted);
    font-size: 13px;
    max-width: 56ch;
  }
  .note {
    margin: 0 0 12px;
  }
  .rooms {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-end;
    gap: 16px;
    margin: 0 0 16px;
  }
  .rooms table {
    width: auto;
  }
  header {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 16px;
    flex-wrap: wrap;
    margin-bottom: 16px;
  }
  .figs {
    display: flex;
    gap: 24px;
    margin: 0;
    flex-wrap: wrap;
  }
  .figs dt {
    font-size: 11px;
    color: var(--ui-text-muted);
  }
  .figs dd {
    margin: 2px 0 0;
    font-size: 16px;
    color: var(--petrol-100);
  }
  .figs .main dd {
    font-size: 24px;
  }
  .figs dd.low {
    color: var(--ui-warn-text);
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 12px;
  }
  th,
  td {
    text-align: left;
    padding: 4px 8px;
    border-bottom: 1px solid var(--ui-line);
    white-space: nowrap;
  }
  thead th {
    font-weight: 600;
    color: var(--ui-text-muted);
    position: sticky;
    top: -16px;
    background: var(--white);
  }
  .n {
    text-align: right;
  }
  .grp th {
    padding-top: 12px;
    font-weight: 600;
  }
  .sw {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 2px;
    margin-right: 8px;
  }
  td.w {
    color: var(--ui-warn-text);
  }
  td:last-child {
    white-space: normal;
  }
</style>
