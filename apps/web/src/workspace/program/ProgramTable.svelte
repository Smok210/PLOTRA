<script lang="ts">
  // Prüftabelle (Dok. 121 §8.1): Räume nach Bereichen, unklare Zeilen gelb und direkt bearbeitbar. Jede Änderung (beim Verlassen
  // des Felds) ist ein Rückgängig-Schritt. Raumart aus dem Katalog, Tageslicht, Summen je Bereich.
  import Icon from '../../components/ui/Icon.svelte';
  import Checkbox from '../../components/ui/Checkbox.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { t } from '../../lib/i18n/index.svelte';
  import { formatNumber } from '../../lib/util/math';
  import { PROGRAM_ROOM_TYPES, addRoom, parseNumber, programBereiche, removeRooms, roomTypeOf, updateRoom, type Program, type ProgramRoom } from '@plotra/engine/program';
  import { editProgram } from '../../lib/program/programObject';
  import { bereichColor, programView } from '../../lib/program/view.svelte';

  let { program }: { program: Program } = $props();
  const ws = getWorkspace();

  const bereiche = $derived(programBereiche(program));
  const names = $derived(bereiche.map((b) => b.name));
  const groups = $derived(
    bereiche.map((b) => ({ ...b, rooms: program.rooms.filter((r) => r.bereich === b.name && (!programView.onlyUnclear || r.unklar?.length)) })).filter((g) => g.rooms.length)
  );
  const REASON: Record<string, string> = {
    count: 'count missing',
    area: 'area missing',
    large: 'area unusually large',
    name: 'name missing',
    type: 'room type unknown'
  };

  function set(r: ProgramRoom, patch: Partial<Omit<ProgramRoom, 'id'>>) {
    editProgram(ws, (p) => updateRoom(p, r.id, patch));
  }
  function num(r: ProgramRoom, key: 'anzahl' | 'flaecheM2', v: string) {
    const n = parseNumber(v);
    if (n === null || n < 0 || n === r[key]) return;
    set(r, { [key]: key === 'anzahl' ? Math.max(1, Math.round(n)) : n });
  }
  function text(r: ProgramRoom, key: 'name' | 'bereich' | 'notiz' | 'nr', v: string) {
    const s = v.trim();
    if ((r[key] ?? '') === s || ((key === 'name' || key === 'bereich') && !s)) return;
    set(r, { [key]: s });
  }
</script>

<div class="table-wrap">
  <table>
    <thead>
      <tr>
        <th class="nr">{t('No.')}</th>
        <th class="name-col">{t('Room name')}</th>
        <th class="num">{t('Count')}</th>
        <th class="num">{t('m² each')}</th>
        <th class="num">{t('Total')}</th>
        <th>{t('Room type')}</th>
        <th class="c">{t('Daylight')}</th>
        <th>{t('Note')}</th>
        <th class="x"></th>
      </tr>
    </thead>
    {#each groups as g (g.name)}
      <tbody>
        <tr class="group">
          <th colspan="4">
            <span class="sw" style:background={bereichColor(names, g.name)}></span>
            {g.name}
            <span class="cnt">· {t('{n} {n:room|rooms}', { n: g.count })}</span>
          </th>
          <th class="num hk-num">{formatNumber(g.area, 0)}</th>
          <th colspan="4" class="add-cell">
            <button type="button" class="add" onclick={() => editProgram(ws, (p) => addRoom(p, { bereich: g.name, name: t('New room'), anzahl: 1, flaecheM2: 15 }).program)}>
              <Icon name="plus" size={14} />{t('Add room')}
            </button>
          </th>
        </tr>
        {#each g.rooms as r (r.id)}
          {@const unclear = !!r.unklar?.length}
          <tr class:unclear title={unclear ? r.unklar!.map((x) => t(REASON[x] ?? x)).join(', ') : undefined}>
            <td class="nr"><input value={r.nr ?? ''} aria-label={t('No.')} onchange={(e) => text(r, 'nr', e.currentTarget.value)} /></td>
            <td><input class="name" value={r.name} aria-label={t('Room name')} onchange={(e) => text(r, 'name', e.currentTarget.value)} /></td>
            <td class="num"><input class:miss={r.unklar?.includes('count')} value={formatNumber(r.anzahl, 0)} inputmode="numeric" aria-label={t('Count')} onchange={(e) => num(r, 'anzahl', e.currentTarget.value)} /></td>
            <td class="num"><input class:miss={r.unklar?.includes('area') || r.unklar?.includes('large')} value={r.flaecheM2 ? formatNumber(r.flaecheM2, r.flaecheM2 % 1 ? 1 : 0) : ''} inputmode="decimal" aria-label={t('m² each')} onchange={(e) => num(r, 'flaecheM2', e.currentTarget.value)} /></td>
            <td class="num hk-num tot">{formatNumber(r.anzahl * r.flaecheM2, 0)}</td>
            <td>
              <select class:miss={r.unklar?.includes('type')} value={r.raumart ?? ''} aria-label={t('Room type')} onchange={(e) => set(r, { raumart: e.currentTarget.value || undefined, tageslicht: r.tageslicht ?? roomTypeOf(e.currentTarget.value)?.tageslicht })}>
                <option value="">–</option>
                {#each PROGRAM_ROOM_TYPES as rt (rt.id)}<option value={rt.id}>{t(rt.name)}</option>{/each}
              </select>
            </td>
            <td class="c"><Checkbox checked={r.tageslicht ?? roomTypeOf(r.raumart)?.tageslicht ?? false} ariaLabel={t('Daylight')} onchange={(v: boolean) => set(r, { tageslicht: v })} /></td>
            <td><input class="note" value={r.notiz ?? ''} aria-label={t('Note')} onchange={(e) => text(r, 'notiz', e.currentTarget.value)} /></td>
            <td class="x">
              <button type="button" class="del" aria-label={t('Remove room')} onclick={() => editProgram(ws, (p) => removeRooms(p, [r.id]))}><Icon name="x" size={14} /></button>
            </td>
          </tr>
        {/each}
      </tbody>
    {/each}
  </table>
  {#if !groups.length}
    <p class="empty">{t('No unclear rows left.')}</p>
  {/if}
</div>

<style>
  .table-wrap {
    position: absolute;
    inset: 0;
    overflow: auto;
    padding: 0 16px 24px;
  }
  table {
    width: 100%;
    min-width: 860px;
    border-collapse: collapse;
    font-size: var(--ui-fs-1);
  }
  thead th {
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--white);
    text-align: left;
    font-weight: 500;
    color: var(--ui-text-2);
    padding: 10px 4px 6px;
    border-bottom: 1px solid var(--ui-line);
  }
  .group th {
    text-align: left;
    padding: 14px 4px 4px;
    font-weight: 600;
    border-bottom: 1px solid var(--ui-line);
  }
  .group .cnt {
    font-weight: 400;
    color: var(--ui-text-2);
  }
  .group .num {
    color: var(--petrol-100);
  }
  .sw {
    display: inline-block;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    margin-right: 6px;
    vertical-align: -1px;
  }
  td {
    padding: 1px 4px;
    border-bottom: 1px solid var(--ui-line);
  }
  tr.unclear td {
    background: var(--ui-warn-soft);
  }
  .num {
    text-align: right;
  }
  .c {
    text-align: center;
    width: 64px;
  }
  .nr {
    width: 56px;
  }
  .name-col {
    min-width: 200px;
  }
  .x {
    width: 28px;
  }
  .tot {
    color: var(--petrol-100);
    padding-right: 8px;
  }
  input,
  select {
    width: 100%;
    min-width: 0;
    height: 28px;
    padding: 0 6px;
    border: 1px solid transparent;
    border-radius: 6px;
    background: transparent;
    font: inherit;
    color: inherit;
  }
  .num input {
    text-align: right;
    width: 72px;
  }
  input:hover,
  select:hover {
    border-color: var(--ui-line);
  }
  input:focus,
  select:focus {
    outline: none;
    border-color: var(--ui-accent);
    background: var(--white);
  }
  .miss {
    border-color: var(--ui-warn-line);
    background: var(--white);
  }
  .add-cell {
    text-align: right;
  }
  .add,
  .del {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    border: 0;
    background: none;
    color: var(--ui-text-2);
    font: inherit;
    cursor: pointer;
    padding: 4px 6px;
    border-radius: 6px;
  }
  .add:hover,
  .del:hover {
    color: var(--ui-text);
    background: var(--ui-line);
  }
  .empty {
    color: var(--ui-text-2);
    padding: 24px 0;
  }
</style>
