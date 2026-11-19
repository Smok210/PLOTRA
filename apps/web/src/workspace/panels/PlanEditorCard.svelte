<script lang="ts">
  // Einstieg in den Grundriss-Editor (Dok. 52) im Panel „Grundrisse“: was man bearbeiten kann, Stand der Bearbeitung, Knopf.
  // Das Bearbeiten selbst findet im Plan-Blatt statt (PlanSheet); die Karte fordert es über plan.editing an.
  import { t } from '../../lib/i18n/index.svelte';
  import Button from '../../components/ui/Button.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import type { BuildingObject } from '../../lib/types';
  import { plan } from '../../lib/workspace/planState.svelte';
  import { detailedPlans } from '../../lib/workspace/detailedPlans.svelte';
  import { effectivePlans } from '../../lib/workspace/effectivePlans.svelte';
  import { planEditor } from '../../lib/workspace/planEditor.svelte';
  import { parseFpModel } from '../../lib/workspace/floorPlanDto';
  import { userSettings } from '../../lib/stores/session';
  import { compactOps } from '../../lib/workspace/planEdit';
  import { describeChanges, renderOpText } from '../../lib/workspace/planOpLabels';
  import { changeCount, transferOps, withoutChange } from '../../lib/workspace/planEditor.svelte';
  import PlanDivisionNote from './PlanDivisionNote.svelte';

  interface Props { building: BuildingObject; readOnly?: boolean }
  let { building, readOnly = false }: Props = $props();

  const plans = $derived(effectivePlans(building, false));
  const edited = $derived(plans.filter((x) => x.edited && planEditor.edited(building.id, x.blockIndex)));
  const editable = $derived(plans.some((x) => !!parseFpModel(x.base)) && !detailedPlans.running(building.id));
  // Gruppe (Wandzug, Rechteck) zählt als eine Änderung, wie in der Liste
  const opsCount = $derived(edited.reduce((s, x) => s + changeCount(planEditor.entry(building.id, x.blockIndex)?.ops ?? []), 0));

  function open() {
    plan.setSheet(true);
    plan.editing = true;
  }
  let help = $state(false);

  // Änderungsliste: je bearbeitetem Abschnitt die gespeicherten (zusammengefassten) Änderungen, jede einzeln zurücknehmbar; ein
  // gezeichneter Wandzug bzw. ein Rechteck (Gruppe) ist ein Eintrag und wird als Ganzes zurückgenommen
  let listOpen = $state(false);
  const changes = $derived(
    listOpen
      ? edited.map((x) => {
          const e = planEditor.entry(building.id, x.blockIndex);
          const ops = e ? compactOps(e.ops) : [];
          return { blockIndex: x.blockIndex, items: e?.base ? describeChanges(e.base, ops).map((l) => ({ index: l.index, label: renderOpText(l.text, t) })) : [] };
        })
      : []
  );
  /** Rücknahme wartet auf Bestätigung, weil weitere Änderungen davon abhängen */
  let confirm = $state<{ blockIndex: number; index: number; dependent: number; sig: string } | null>(null);
  function removeChange(blockIndex: number, index: number) {
    const e = planEditor.entry(building.id, blockIndex);
    if (!e?.base) return;
    const ops = compactOps(e.ops);
    const dependent = transferOps(e.base, withoutChange(ops, index)).dropped.length;
    // Rückfrage gilt nur für genau diese Änderung: hat sich die Liste inzwischen verschoben (z. B. ⌘Z), neu fragen (Review 18.11.)
    const sig = JSON.stringify(ops[index]);
    if (dependent && !(confirm && confirm.blockIndex === blockIndex && confirm.index === index && confirm.sig === sig && confirm.dependent === dependent)) {
      confirm = { blockIndex, index, dependent, sig };
      return;
    }
    confirm = null;
    planEditor.removeOp(building.id, blockIndex, index);
  }
  const learning = $derived($userSettings.learning ?? 'on');
</script>

<div class="card">
  <div class="head">
    <Icon name="pencil" size={16} />
    <span class="title">{t('Edit floor plan')}</span>
    {#if edited.length}<span class="tag">{t('Edited')}</span>{/if}
  </div>
  <p class="text">{t('Move walls, doors and furniture, rename rooms – directly in the plan. Edits are saved with the project and stay when the plan is recalculated.')}</p>
  {#if edited.length}
    <p class="state">{edited.length === 1 ? t('1 section edited') : t('{n} sections edited', { n: edited.length })}{opsCount ? ` · ${opsCount === 1 ? t('1 change') : t('{n} changes', { n: opsCount })}` : ''}</p>
  {/if}
  {#if edited.length}
    <button type="button" class="more" aria-expanded={listOpen} onclick={() => { listOpen = !listOpen; confirm = null; }}>{t('List of changes')}<Icon name={listOpen ? 'chevron-up' : 'chevron-down'} size={12} /></button>
    {#if listOpen}
      {#each changes as c (c.blockIndex)}
        {#if changes.length > 1}<p class="section">{t('Section {n}', { n: c.blockIndex + 1 })}</p>{/if}
        <ol class="changes">
          {#each c.items as it (it.index)}
            <li>
              <span class="label">{it.label}</span>
              {#if !readOnly}
                <button type="button" class="x" title={t('Undo this change')} aria-label={t('Undo this change')} onclick={() => removeChange(c.blockIndex, it.index)}><Icon name="x" size={12} /></button>
              {/if}
              {#if confirm && confirm.blockIndex === c.blockIndex && confirm.index === it.index}
                <span class="confirm">
                  {confirm.dependent === 1 ? t('1 later change depends on it and is undone too.') : t('{n} later changes depend on it and are undone too.', { n: confirm.dependent })}
                  <Button size="small" variant="secondary" onclick={() => removeChange(c.blockIndex, it.index)}>{t('Undo together')}</Button>
                  <Button size="small" variant="ghost" onclick={() => (confirm = null)}>{t('Cancel')}</Button>
                </span>
              {/if}
            </li>
          {/each}
        </ol>
      {/each}
    {/if}
  {/if}
  <PlanDivisionNote {building} {readOnly} />
  {#if readOnly}
    <p class="state">{t('View only – you cannot edit this project.')}</p>
  {:else if editable}
    <Button size="small" variant="primary" icon="pencil" onclick={open}>{edited.length ? t('Continue editing') : t('Edit floor plan')}</Button>
  {:else}
    <p class="state">{t('Calculate the detailed floor plans first – then you can edit them.')}</p>
  {/if}
  <p class="learn">
    <Icon name="sparkles" size={12} />
    <span>{learning === 'off' ? t('Learning from your corrections is off.') : learning === 'office' ? t('Your corrections improve future floor plans for your office.') : t('Your corrections improve future floor plans – for your office and, anonymised, for everyone.')}</span>
    <a href="/settings/privacy">{t('Settings')}</a>
  </p>
  <button type="button" class="more" aria-expanded={help} onclick={() => (help = !help)}>{t('How it works')}<Icon name={help ? 'chevron-up' : 'chevron-down'} size={12} /></button>
  {#if help}
    <ul class="help">
      <li>{t('Drag furniture, doors, windows and walls: they snap to endpoints, midpoints, intersections, extensions, angles and the 62.5 mm grid. Switch snap modes in the bar at the bottom left; Shift: grid only, Alt: no snapping.')}</li>
      <li>{t('Type a number while dragging or with something selected: Tab switches the field, Enter applies, Esc cancels. Arrow keys move by 62.5 mm, with Shift by 1 cm.')}</li>
      <li>{t('Click a wall to type the clear depth of the rooms next to it; click a room to rename it or change its type.')}</li>
      <li>{t('Undo: Ctrl/Cmd+Z · Redo: Ctrl/Cmd+Shift+Z · Delete: Del · Rotate: R (click, move, click; snaps parallel to walls and furniture) · 90°: Shift+R · Deselect: Esc')}</li>
      <li>{t('Hints in the bar and orange outlines show conflicts – you decide, nothing is blocked.')}</li>
    </ul>
  {/if}
</div>

<style>
  .card {
    border: 1px solid var(--ui-line);
    border-radius: var(--ui-r);
    padding: 12px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    background: var(--ui-surface);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .title {
    font-weight: 600;
    flex: 1;
  }
  .tag {
    font-size: 11px;
    padding: 2px 8px;
    border-radius: 999px;
    background: var(--ui-warn-soft);
    color: var(--ui-warn);
  }
  .text,
  .state {
    margin: 0;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  .learn {
    margin: 0;
    display: flex;
    align-items: flex-start;
    gap: 6px;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  .learn a {
    color: var(--ui-accent);
    white-space: nowrap;
  }
  .more {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    gap: 4px;
    border: 0;
    background: none;
    padding: 0;
    font: inherit;
    font-size: var(--ui-fs-1);
    color: var(--ui-accent);
    cursor: pointer;
  }
  .section {
    margin: 0;
    font-size: var(--ui-fs-1);
    font-weight: 600;
  }
  .changes {
    margin: 0;
    padding-left: 20px;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
    display: flex;
    flex-direction: column;
    gap: 2px;
    max-height: 240px;
    overflow-y: auto;
  }
  .changes li {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
  }
  .changes .label {
    flex: 1;
    min-width: 0;
  }
  .x {
    border: 0;
    background: none;
    padding: 2px;
    border-radius: 4px;
    color: var(--ui-text-2);
    cursor: pointer;
    display: inline-flex;
  }
  .x:hover {
    background: var(--ui-line);
    color: var(--ui-text);
  }
  .confirm {
    flex-basis: 100%;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
  }
  .help {
    margin: 0;
    padding-left: 18px;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
</style>
