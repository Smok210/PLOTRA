<script lang="ts">
  // Befunde der Server-Prüfung im Bearbeitungsmodus (Dok. 52 E3): unter der Bearbeitungsleiste des Plan-Blatts, gruppiert nach
  // Gesetz/Hausregel und Fehler/Warnung. Oben stehen die Befunde, die durch die Bearbeitung entstanden sind; die der
  // Ausgangsfassung darunter als aufklappbare Gruppe. Ein Klick wählt das Bauteil des Befunds im Editor (planEditor.selection). Der Haken daneben hakt den
  // Befund ab: er verschwindet aus Liste, Hinweiszeile und Hervorhebung (Nutzer 13.12.2026); „wieder zeigen“ holt alle zurück.
  import Icon from '../components/ui/Icon.svelte';
  import { t } from '../lib/i18n/index.svelte';
  import { formatNumber } from '../lib/util/math';
  import { findingKey, planEditor, planEditKey } from '../lib/workspace/planEditor.svelte';
  import { groupFindings, isEditFinding, selectableOf, type PlanFinding } from '../lib/workspace/planCheck';

  interface Props {
    buildingId: string;
    /** Abschnitte, die das Blatt zeigt */
    blocks: number[];
    /** Büro/Hotel/Wohnheim: Nutzungsfläche statt Wohnfläche (Büro-Punkthaus 16.12.2026) */
    nonResidential?: boolean;
  }
  let { buildingId, blocks, nonResidential = false }: Props = $props();

  let open = $state(true);
  const states = $derived(blocks.flatMap((i) => { const c = planEditor.checkOf(buildingId, i); return c ? [{ blockIndex: i, c }] : []; }));
  const pending = $derived(states.some((x) => x.c.status === 'pending'));
  const failed = $derived(states.some((x) => x.c.status === 'error'));
  type Item = PlanFinding & { blockIndex: number };
  const items = $derived(states.flatMap((x) => (x.c.result?.findings ?? []).map((f): Item => ({ ...f, blockIndex: x.blockIndex }))));
  const fromEdit = $derived(items.filter((f) => isEditFinding(f) && !planEditor.isDismissed(buildingId, f.blockIndex, findingKey(f))));
  const dismissedN = $derived(planEditor.dismissedCount(buildingId, blocks));
  const baseItems = $derived(items.filter((f) => !isEditFinding(f) && !planEditor.isDismissed(buildingId, f.blockIndex, findingKey(f))));
  const inBase = $derived(baseItems.length);
  type Group = { category: 'law' | 'norm' | 'design'; severity: 'error' | 'warning'; items: Item[] };
  const groups = $derived(groupFindings(fromEdit) as Group[]);
  /** Befunde der Ausgangsfassung: aufklappbar, wählbar und abhakbar wie die neuen (Nutzer 13.12.2026) */
  let baseOpen = $state(false);
  const baseGroups = $derived(baseOpen ? (groupFindings(baseItems) as Group[]) : []);
  const errors = $derived(fromEdit.filter((f) => f.severity === 'error').length);
  /** Wohnfläche gesamt und Abweichung gegenüber der Ausgangsfassung (Server) */
  const area = $derived.by(() => {
    const done = states.filter((x) => x.c.result);
    if (!done.length) return null;
    return { wf: done.reduce((s, x) => s + x.c.result!.metrics.wohnflaecheM2, 0), delta: done.reduce((s, x) => s + (x.c.result!.deltaWohnflaecheM2 ?? 0), 0) };
  });
  const selectedId = $derived(planEditor.selection?.id ?? null);

  const groupTitle = (g: { category: 'law' | 'norm' | 'design'; severity: 'error' | 'warning' }) =>
    `${g.category === 'law' ? t('Building law') : g.category === 'norm' ? t('Standards') : t('House rule')} · ${g.severity === 'error' ? t('Errors') : t('Warnings')}`;

  function pick(f: Item) {
    const s = planEditor.shown(buildingId, f.blockIndex);
    const parts = s && 'res' in s ? s.res.parts : null;
    const hit = selectableOf(parts, f.ids);
    if (hit) planEditor.selection = { key: planEditKey(buildingId, f.blockIndex), kind: hit.kind, id: hit.id };
  }
</script>

{#snippet list(gs: Group[])}
        {#each gs as g (g.category + g.severity)}
          <div class="group">
            <span class="g-title" class:law={g.category === 'law'} class:err={g.severity === 'error'}>{groupTitle(g)}</span>
            <ul>
              {#each g.items as f, i (i)}
                <li class="row">
                  <button type="button" class="item" class:sel={!!selectedId && f.ids.includes(selectedId)} onclick={() => pick(f)} title={f.ref ?? ''}>
                    <span class="dot" class:err={f.severity === 'error'}></span>
                    <span class="msg" lang="de">{f.message_de}{#if blocks.length > 1} <span class="muted">· {t('Section {n}', { n: f.blockIndex + 1 })}</span>{/if}{#if f.ref} <span class="ref">{f.ref}</span>{/if}</span>
                  </button>
                  <button type="button" class="tick" aria-label={t('Dismiss finding')} title={t('Dismiss finding')} onclick={() => planEditor.dismiss(buildingId, f.blockIndex, findingKey(f))}><Icon name="check" size={14} /></button>
                </li>
              {/each}
            </ul>
          </div>
        {/each}
{/snippet}

{#if states.length}
  <!-- svelte-ignore a11y_no_static_element_interactions -->
  <div class="pef" onpointerdown={(e) => e.stopPropagation()} onclick={(e) => e.stopPropagation()} ondblclick={(e) => e.stopPropagation()} onkeydown={(e) => e.stopPropagation()}>
    <button type="button" class="head" aria-expanded={open} onclick={() => (open = !open)}>
      <Icon name="step-check" size={14} />
      <span class="title">{t('Check of the edit')}</span>
      <span class="sum" class:bad={errors > 0} class:muted={!fromEdit.length}>
        {#if pending && !items.length}{t('Checking …')}{:else if failed && !items.length}{t('Check failed')}{:else if fromEdit.length}{fromEdit.length === 1 ? t('1 new finding') : t('{n} new findings', { n: fromEdit.length })}{:else}{t('No new findings')}{/if}
      </span>
      {#if pending && items.length}<span class="pulse" aria-label={t('Checking …')}></span>{/if}
      <Icon name={open ? 'chevron-up' : 'chevron-down'} size={14} />
    </button>
    {#if open}
      <div class="body">
        {@render list(groups)}
        {#if area}
          <p class="foot">
            {nonResidential ? t('NIA') : t('Living area')}: <span class="hk-num">{formatNumber(area.wf, 1)}</span> m²{#if Math.abs(area.delta) >= 0.005} ({area.delta > 0 ? '+' : ''}<span class="hk-num">{formatNumber(area.delta, 2)}</span> m²){/if}
            {#if dismissedN}<br /><span class="muted">{dismissedN === 1 ? t('1 finding dismissed') : t('{n} findings dismissed', { n: dismissedN })}</span> <button type="button" class="restore" onclick={() => planEditor.restoreDismissed(buildingId, blocks)}>{t('Show again')}</button>{/if}
          </p>
        {/if}
        {#if inBase}
          <button type="button" class="base-toggle" aria-expanded={baseOpen} onclick={() => (baseOpen = !baseOpen)}>
            <span>{inBase === 1 ? t('1 finding already in the original plan') : t('{n} findings already in the original plan', { n: inBase })}</span>
            <Icon name={baseOpen ? 'chevron-up' : 'chevron-down'} size={14} />
          </button>
          {#if baseOpen}<div class="base">{@render list(baseGroups)}</div>{/if}
        {/if}
      </div>
    {/if}
  </div>
{/if}

<style>
  .pef {
    width: min(380px, 100%);
    min-height: 0;
    max-height: 100%;
    display: flex;
    flex-direction: column;
    border-radius: var(--r-kasten);
    background: var(--ui-surface);
    border: 1px solid var(--ui-line);
    box-shadow: var(--ui-float-shadow);
    font-size: var(--ui-fs-1);
    z-index: 3;
    overflow: hidden;
  }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    width: 100%;
    text-align: left;
    color: var(--ui-text);
  }
  .title {
    font-weight: var(--p-gewicht-betont);
  }
  .sum {
    margin-left: auto;
    color: var(--ui-warn);
  }
  .sum.bad {
    color: var(--ui-danger, var(--graphite-100));
  }
  .sum.muted,
  .muted {
    color: var(--ui-text-2);
  }
  .pulse {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--ui-text-2);
    animation: pef-pulse 1s ease-in-out infinite alternate;
  }
  @keyframes pef-pulse {
    from { opacity: 0.25; }
    to { opacity: 1; }
  }
  @media (prefers-reduced-motion: reduce) {
    .pulse { animation: none; }
  }
  .body {
    overflow: auto;
    padding: 0 8px 8px;
    border-top: 1px solid var(--ui-line);
  }
  .group {
    margin-top: 8px;
  }
  .g-title {
    display: block;
    padding: 2px 4px;
    font-weight: var(--p-gewicht-betont);
    color: var(--ui-text-2);
  }
  .g-title.err {
    color: var(--ui-danger, var(--graphite-100));
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .item {
    display: flex;
    align-items: baseline;
    gap: 8px;
    width: 100%;
    padding: 4px;
    border-radius: var(--r-knopf-s);
    text-align: left;
    color: var(--ui-text);
  }
  .item.sel {
    background: var(--ui-hover, color-mix(in srgb, var(--zustand) 5%, transparent));
  }
  @media (hover: hover) and (pointer: fine) {
  .item:hover {
    background: var(--ui-hover, color-mix(in srgb, var(--zustand) 5%, transparent));
  }
}
  .row {
    display: flex;
    align-items: flex-start;
    gap: 2px;
  }
  .tick {
    flex: none;
    display: grid;
    place-items: center;
    width: 24px;
    height: 24px;
    border-radius: var(--r-knopf-s);
    color: var(--ui-text-2);
  }
  .base-toggle {
    display: flex;
    align-items: center;
    gap: 8px;
    width: 100%;
    margin-top: 4px;
    padding: 4px;
    border-radius: var(--r-knopf-s);
    text-align: left;
    color: var(--ui-text-2);
  }
  .base-toggle span {
    flex: 1;
  }
  .base {
    border-left: 2px solid var(--ui-line);
    margin-left: 4px;
    padding-left: 4px;
  }
  @media (hover: hover) and (pointer: fine) {
    .base-toggle:hover {
      color: var(--ui-text);
      background: var(--ui-hover, color-mix(in srgb, var(--zustand) 5%, transparent));
    }
  }
  .base-toggle:focus-visible {
    outline: 2px solid var(--ui-focus, currentColor);
    outline-offset: 1px;
  }
  .restore {
    color: var(--ui-text);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  @media (hover: hover) and (pointer: fine) {
    .tick:hover {
      color: var(--ui-text);
      background: var(--ui-hover, color-mix(in srgb, var(--zustand) 5%, transparent));
    }
  }
  .tick:focus-visible,
  .restore:focus-visible {
    outline: 2px solid var(--ui-focus, currentColor);
    outline-offset: 1px;
  }
  .dot {
    flex: none;
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: var(--ui-warn);
    transform: translateY(-1px);
  }
  .dot.err {
    background: var(--ui-danger);
  }
  .ref {
    margin-left: 4px;
    font-family: var(--font-family-mono);
    color: var(--ui-text-2);
  }
  .foot {
    margin: 8px 4px 0;
    color: var(--ui-text-2);
  }
</style>
