<script lang="ts">
  // Schritt „Programm“, Blatt über der Szene (Dok. 121 §9): Organigramm oder Prüftabelle; oben die Werkzeuge für die Auswahl und
  // die Bilanz Soll gegen Baukörper (immer sichtbar). Aufbau wie das Standort-Blatt.
  import Button from '../../components/ui/Button.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import Select from '../../components/ui/Select.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { t } from '../../lib/i18n/index.svelte';
  import { formatNumber } from '../../lib/util/math';
  import { PROGRAM_ROOM_TYPES, mergeRooms, programBalance, removeRooms, setEdge, splitRoom, updateRoom, type ProgramStrength } from '@plotra/engine/program';
  import { editProgram, istNufFor, programObjectOf } from '../../lib/program/programObject';
  import { programView } from '../../lib/program/view.svelte';
  import ProgramGraph from './ProgramGraph.svelte';
  import ProgramTable from './ProgramTable.svelte';
  import ProgramStack from './ProgramStack.svelte';
  import ProgramCheck from './ProgramCheck.svelte';

  const ws = getWorkspace();
  const obj = $derived(programObjectOf(ws.objects));
  const p = $derived(obj?.properties.program ?? null);
  const ist = $derived(p ? istNufFor(ws, p.nutzung) : { nuf: 0, basis: 'none' as const });
  const bal = $derived(p && ist.basis !== 'none' ? programBalance(p, ist.nuf) : null);
  const short = $derived(!!bal && bal.ist < bal.soll * 0.97);

  // Auswahl: nur Räume sind bearbeitbar (Bereiche werden aufgeklappt)
  const selRooms = $derived(p ? programView.selected.map((id) => p.rooms.find((r) => r.id === id)).filter((r) => !!r) : []);
  const one = $derived(selRooms.length === 1 ? selRooms[0]! : null);
  const pinned = $derived(p ? programView.selected.filter((id) => p.pos?.[id]?.pin) : []);
  let graph = $state<ReturnType<typeof ProgramGraph>>();
  const typeOptions = $derived([{ value: '', label: '–' }, ...PROGRAM_ROOM_TYPES.map((rt) => ({ value: rt.id, label: t(rt.name) }))]);

  function connect(s: ProgramStrength) {
    const [a, b] = selRooms;
    if (a && b) editProgram(ws, (q) => setEdge(q, a.id, b.id, s));
  }
  function merge() {
    const ids = selRooms.map((r) => r.id);
    let next: string | null = null;
    editProgram(ws, (q) => {
      const m = mergeRooms(q, ids);
      if (!m) return q;
      next = m.id;
      return m.program;
    });
    if (next) programView.selected = [next];
  }
  function split() {
    if (!one) return;
    const id = one.id;
    editProgram(ws, (q) => splitRoom(q, id)?.program ?? q);
  }
  function unpin() {
    const ids = pinned;
    editProgram(ws, (q) => {
      const pos = { ...q.pos };
      for (const id of ids) delete pos[id];
      return { ...q, pos };
    });
  }
  function relayout() {
    editProgram(ws, (q) => ({ ...q, pos: {} }));
    setTimeout(() => graph?.refit(), 0);
  }
  function remove() {
    const ids = selRooms.map((r) => r.id);
    programView.selected = [];
    editProgram(ws, (q) => removeRooms(q, ids));
  }
  function onKey(e: KeyboardEvent) {
    const tag = (e.target as HTMLElement | null)?.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
    if ((e.key === 'Delete' || e.key === 'Backspace') && selRooms.length && programView.mode === 'graph') {
      e.preventDefault();
      e.stopPropagation();
      remove();
    } else if (e.key === 'Escape' && programView.selected.length) {
      e.stopPropagation();
      programView.selected = [];
    }
  }
</script>

{#if p}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <section class="prog-sheet" class:with-panel={ws.panelOpen} aria-label={t('Room programme')} data-testid="program-sheet" onkeydown={onKey}>
    <div class="bar">
      <SegmentedControl
        label={t('View')}
        value={programView.mode}
        options={[
          { value: 'graph', label: t('Organigram') },
          { value: 'table', label: t('Table') },
          { value: 'stack', label: t('Zoning') },
          { value: 'check', label: t('Target vs. actual') }
        ]}
        onchange={(v: string) => (programView.mode = v as 'graph' | 'table' | 'stack' | 'check')}
      />
      {#if programView.mode === 'graph'}
        <div class="tools">
          {#if selRooms.length === 2}
            <span class="lab">{t('Connect')}</span>
            <Button size="small" variant="secondary" onclick={() => connect('muss')}>{t('must')}</Button>
            <Button size="small" variant="secondary" onclick={() => connect('soll')}>{t('should')}</Button>
            <Button size="small" variant="secondary" onclick={() => connect('nicht')}>{t('not')}</Button>
          {/if}
          {#if selRooms.length >= 2}
            <Button size="small" variant="ghost" onclick={merge}>{t('Merge')}</Button>
          {/if}
          {#if one}
            <Select ariaLabel={t('Room type')} size="small" value={one.raumart ?? ''} options={typeOptions} onchange={(v) => editProgram(ws, (q) => updateRoom(q, one.id, { raumart: String(v) || undefined }))} />
            <Button size="small" variant="ghost" onclick={split}>{t('Split')}</Button>
          {/if}
          {#if selRooms.length}
            <IconButton icon="trash" label={t('Remove room')} size="small" onclick={remove} />
          {/if}
          {#if pinned.length}
            <IconButton icon="unlock" label={t('Release position')} size="small" onclick={unpin} />
          {/if}
          {#if !programView.selected.length}
            <span class="hint">{t('Double-click an area to open it. Drag to place, shift-click to select several.')}</span>
          {/if}
        </div>
        <div class="right">
          <IconButton icon="grid" label={t('Arrange again')} size="small" onclick={relayout} />
          <IconButton icon="fit" label={t('Fit to view')} size="small" onclick={() => graph?.refit()} />
        </div>
      {:else if programView.mode === 'table'}
        <div class="tools">
          <label class="only"><input type="checkbox" bind:checked={programView.onlyUnclear} /> {t('Only unclear rows')}</label>
        </div>
        <div class="right"></div>
      {/if}
      <div class="bal" class:short title={ist.basis === 'all' ? t('All buildings – no floor has this use yet.') : undefined}>
        {#if bal}
          <span>{t('NIA')}</span>
          <span class="hk-num v">{formatNumber(bal.ist, 0)}</span>
          <span>/ {formatNumber(bal.soll, 0)} m²</span>
          {#if short}<span class="w">−{formatNumber(bal.soll - bal.ist, 0)}</span>{/if}
        {:else}
          <span>{t('Target {a} m² NIA', { a: formatNumber(programBalance(p, 0).soll, 0) })}</span>
        {/if}
      </div>
    </div>
    <div class="body">
      {#if programView.mode === 'graph'}
        <ProgramGraph bind:this={graph} program={p} />
      {:else if programView.mode === 'table'}
        <ProgramTable program={p} />
      {:else if programView.mode === 'stack'}
        <ProgramStack program={p} />
      {:else}
        <ProgramCheck program={p} />
      {/if}
    </div>
  </section>
{/if}

<style>
  .prog-sheet {
    position: absolute;
    inset: 0;
    z-index: 19;
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: var(--white);
    border-left: 1px solid var(--hairline);
  }
  .prog-sheet:not(.with-panel) {
    top: calc(var(--ws-gap) * 2 + 32px);
    border-top: 1px solid var(--hairline);
  }
  .prog-sheet.with-panel {
    left: var(--ws-left, var(--ws-panel-w));
  }
  @media (prefers-reduced-motion: no-preference) {
    .prog-sheet {
      animation: prog-in var(--p-dauer-wechsel) var(--p-kurve-aus) both;
    }
  }
  @keyframes prog-in {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 8px 12px;
    min-height: 48px;
    padding: 8px 16px;
    border-bottom: 1px solid var(--ui-line);
    flex-wrap: wrap;
  }
  /* Werkzeuge der Auswahl in eigener Zeile unter Ansicht, Symbolen und Bilanz */
  .tools {
    order: 10;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    flex: 1 1 100%;
    min-width: 0;
    min-height: 32px;
  }
  .tools:empty {
    display: none;
  }
  .lab,
  .hint {
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  .hint {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .right {
    display: flex;
    gap: 4px;
    margin-left: auto;
  }
  .only {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--ui-fs-1);
    cursor: pointer;
  }
  .bal {
    display: flex;
    align-items: baseline;
    gap: 6px;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
    padding-left: 12px;
    border-left: 1px solid var(--ui-line);
  }
  .bal .v {
    color: var(--petrol-100);
    font-size: var(--fs-wert);
  }
  .bal.short .v,
  .bal .w {
    color: var(--ui-warn-text);
  }
  .body {
    position: relative;
    flex: 1;
    min-height: 0;
  }
</style>
