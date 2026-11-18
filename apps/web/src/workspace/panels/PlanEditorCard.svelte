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
  import PlanDivisionNote from './PlanDivisionNote.svelte';

  interface Props { building: BuildingObject; readOnly?: boolean }
  let { building, readOnly = false }: Props = $props();

  const plans = $derived(effectivePlans(building, false));
  const edited = $derived(plans.filter((x) => x.edited));
  const editable = $derived(plans.some((x) => !!parseFpModel(x.base)) && !detailedPlans.running(building.id));
  const opsCount = $derived(edited.reduce((s, x) => s + (planEditor.entry(building.id, x.blockIndex)?.ops.length ?? 0), 0));

  function open() {
    plan.setSheet(true);
    plan.editing = true;
  }
  let help = $state(false);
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
      <li>{t('Drag furniture, doors and interior walls; walls snap to the 62.5 mm grid and to the lines of other walls.')}</li>
      <li>{t('Click a wall to type the clear depth of the rooms next to it; click a room to rename it or change its type.')}</li>
      <li>{t('Undo: Ctrl/Cmd+Z · Redo: Ctrl/Cmd+Shift+Z · Delete: Del · Rotate: R · Deselect: Esc')}</li>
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
