<script lang="ts">
  // Dok. 52 E5 (erster Schnitt): Hinweis in der Editor-Karte, wenn eine Bearbeitung eine Wohnungstrennwand verschoben hat. Die neue
  // Lage wird auf Wunsch die Teilung des Gebäudes („Teilung übernehmen“, rückgängig zu machen) und gilt dann als Vorgabe für jede
  // weitere Berechnung; „Neu berechnen mit dieser Teilung“ startet die Grundrisse damit. Ableitung in lib/workspace/planDivision.ts.
  import { t } from '../../lib/i18n/index.svelte';
  import Button from '../../components/ui/Button.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import type { BuildingObject } from '../../lib/types';
  import { effectivePlans } from '../../lib/workspace/effectivePlans.svelte';
  import { planEditor } from '../../lib/workspace/planEditor.svelte';
  import { detailedPlans } from '../../lib/workspace/detailedPlans.svelte';
  import { divisionState, userDivision, withTeilung, withoutUserDivision, type DivisionState, type UserDivision } from '../../lib/workspace/planDivision';
  import { getWorkspace } from '../../lib/workspace/context';
  import { scenarioPrismsBody } from '../../lib/scene/scenarioPrisms';
  import { floorPlansAllowed } from '../../lib/stores/session';
  import { openUpgrade } from '../../lib/stores/ui';

  interface Props { building: BuildingObject; readOnly?: boolean }
  let { building, readOnly = false }: Props = $props();
  const ws = getWorkspace();

  interface Row { blockIndex: number; state: DivisionState; d: UserDivision | null }
  const rows = $derived.by((): Row[] => {
    const out: Row[] = [];
    for (const x of effectivePlans(building, false)) {
      if (!x.edited) continue;
      const c = planEditor.committed(building.id, x.blockIndex);
      if (!c?.res.parts) continue;
      const d = userDivision(building, x.blockIndex, c.base, c.res.variant);
      const state = divisionState(d, building, x.blockIndex);
      if (state !== 'none') out.push({ blockIndex: x.blockIndex, state, d });
    }
    // Vorgabe ohne (noch) wirksame Bearbeitung, z. B. nach „Neu anwenden“
    const blocks = building.detailing.type === 'detailed' ? building.detailing.blocks : [];
    blocks.forEach((bl, i) => {
      if (bl.teilung?.user && !out.some((r) => r.blockIndex === i)) out.push({ blockIndex: i, state: 'applied', d: null });
    });
    return out.sort((a, b) => a.blockIndex - b.blockIndex);
  });
  const pending = $derived(rows.filter((r) => r.state === 'pending'));
  const applied = $derived(rows.filter((r) => r.state === 'applied'));
  const unmatched = $derived(rows.filter((r) => r.state === 'unmatched'));
  const foreign = $derived(rows.filter((r) => r.state === 'foreign'));
  const stale = $derived(applied.length > 0 && !detailedPlans.isCurrent(building) && !detailedPlans.running(building.id));
  const sections = (rs: Row[]) => rs.map((r) => r.blockIndex + 1).join(', ');

  function adopt() {
    if (!ws || readOnly) return;
    let next = building;
    for (const r of pending) if (r.d) next = withTeilung(next, r.blockIndex, r.d.teilung);
    ws.update(building.id, () => next);
  }
  function release(blockIndex: number) {
    if (!ws || readOnly) return;
    ws.update(building.id, () => withoutUserDivision(building, blockIndex));
  }
  function recalc() {
    if (!$floorPlansAllowed) return openUpgrade('floor_plans');
    if (!ws) return;
    void detailedPlans.start(ws.projectId, building, 'normal', scenarioPrismsBody(ws.objects, building.id), {
      adopt: (nb) => ws.update(building.id, () => nb),
      current: () => ws.objects.find((o) => o.id === building.id) as BuildingObject | undefined,
      userProjectDefaults: ws.globalInputs
    });
  }
</script>

{#if rows.length}
  <div class="note" role="status">
    <Icon name="info" size={14} />
    <div class="body">
      {#if pending.length}
        <p>{t('You moved a party wall (section {n}). Adopt the new division and it applies as a requirement for the next calculation – the unit boundaries then stay where you put them.', { n: sections(pending) })}</p>
        {#if !readOnly}<Button size="small" variant="primary" icon="check" onclick={adopt}>{t('Adopt division')}</Button>{/if}
      {/if}
      {#if applied.length}
        <p>{stale ? t('The new division of section {n} is the requirement for future calculations. Recalculate the floor plans so that unit mix and figures follow.', { n: sections(applied) }) : t('The division of section {n} follows your edit and is kept on every recalculation.', { n: sections(applied) })}</p>
        {#if !readOnly}
          <div class="acts">
            {#if stale}<Button size="small" variant="primary" icon="refresh" onclick={recalc}>{t('Recalculate with this division')}</Button>{/if}
            {#each applied as r (r.blockIndex)}
              <button type="button" class="link" onclick={() => release(r.blockIndex)}>{applied.length > 1 ? t('Release requirement (section {n})', { n: r.blockIndex + 1 }) : t('Release requirement')}</button>
            {/each}
          </div>
        {/if}
      {/if}
      {#if foreign.length}
        <p class="sub">{t('The floor plan of section {n} does not follow the unit division of the building (e.g. after the building was recalculated, or with some gallery-access types) – the moved party wall stays an edit of this plan only.', { n: sections(foreign) })}</p>
      {/if}
      {#if unmatched.length}
        <p class="sub">{t('The moved party wall of section {n} does not lie on a boundary of the unit division – it stays an edit of this plan only.', { n: sections(unmatched) })}</p>
      {/if}
    </div>
  </div>
{/if}

<style>
  .note {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    padding: 8px 10px;
    border-radius: var(--r-kasten);
    background: var(--ui-accent-soft, var(--ui-surface-2));
    color: var(--ui-text);
    font-size: var(--ui-fs-1);
  }
  .body {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }
  p {
    margin: 0;
  }
  .sub {
    color: var(--ui-text-2);
  }
  .acts {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
  .link {
    border: 0;
    background: none;
    padding: 0;
    font: inherit;
    color: var(--ui-accent);
    cursor: pointer;
  }
</style>
