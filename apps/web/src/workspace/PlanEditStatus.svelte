<script lang="ts">
  // Dok. 52 E4: Hinweis am Plan-Blatt, wenn ein bearbeiteter Abschnitt auf einem älteren Generatorstand bzw. einem anderen Plan
  // beruht als dem, den der Dienst gerade liefert. Der bearbeitete Plan bleibt eingefroren (Nutzerentscheid 16.11.2026);
  // „Neu anwenden“ überträgt die Bearbeitungen auf den neuen Plan – vorher zeigt die App, welche greifen und welche entfallen.
  import { t } from '../lib/i18n/index.svelte';
  import Button from '../components/ui/Button.svelte';
  import Modal from '../components/ui/Modal.svelte';
  import type { BuildingObject } from '../lib/types';
  import { effectivePlans } from '../lib/workspace/effectivePlans.svelte';
  import { planEditor, rectifiedBase } from '../lib/workspace/planEditor.svelte';
  import type { FpVariant } from '../lib/workspace/floorPlanDto';
  import type { PlanOp } from '../lib/workspace/planEdit';
  import { absorbedByDivision } from '../lib/workspace/planDivision';
  import { coreMoveImpact } from '../lib/workspace/basementPlan';
  import { getWorkspace } from '../lib/workspace/context';

  /** ground: abgeleitete Varianten des gezeigten EG/UG (aktuelle Grundlage; Schlüssel mit Prüfsumme, derivedKey.ts) */
  interface Props { building: BuildingObject; readOnly?: boolean; ground?: readonly { blockIndex: number; variant: FpVariant }[] | null }
  let { building, readOnly = false, ground = null }: Props = $props();

  const stale = $derived(
    ground
      ? ground.flatMap((x) => {
          const o = planEditor.outdated(building.id, x.blockIndex, x.variant);
          return o ? [{ blockIndex: x.blockIndex, computed: x.variant as FpVariant | null, derived: true, ...o }] : [];
        })
      : effectivePlans(building, false)
          .filter((x) => x.edited)
          .flatMap((x) => {
            const o = planEditor.outdated(building.id, x.blockIndex, x.computed);
            return o ? [{ blockIndex: x.blockIndex, computed: x.computed, derived: false, ...o }] : [];
          })
  );
  const sectionNo = (bi: number) => (bi >= 2000 ? bi - 2000 + 1 : bi >= 1000 ? bi - 1000 + 1 : bi + 1);
  // Treppenraum verschoben (Nutzer 02.12.2026): Folgen für die Tiefgarage darunter – Stellplätze, Schleusen am Podest, Rettungswege
  const ws = getWorkspace();
  const coreMoved = $derived(effectivePlans(building, false).some((x) => x.edited && (planEditor.entry(building.id, x.blockIndex)?.ops ?? []).some((op) => op.op === 'core.move')));
  const impact = $derived.by(() => {
    if (!coreMoved || !ws) return null;
    try {
      const edited = effectivePlans(building);
      const computed = effectivePlans(building, false).map((x) => ({ variant: x.computed ?? x.base }));
      const r = coreMoveImpact(building, ws.objects, edited, computed, (o) => effectivePlans(o));
      return r && (r.spots < 0 || r.airlocks.placed < r.airlocks.needed || r.escapeOver > 0) ? r : null;
    } catch {
      return null;
    }
  });
  let open = $state(false);
  let target = $state<{ blockIndex: number; computed: FpVariant } | null>(null);
  // Dok. 52 E5: Trennwand-Verschiebungen, die als Teilung übernommen sind, trägt der neue Plan schon – sie entfallen beim Übertragen
  const absorbed = (blockIndex: number) => {
    const e = planEditor.entry(building.id, blockIndex);
    if (blockIndex >= 1000) return undefined;
    return e?.base ? absorbedByDivision(building, blockIndex, e.base, e.ops) : undefined;
  };
  // Ausgangsfassung im rechtwinkligen Rahmen einer schiefen Ecke (Stufe 3 bis DTO 56, Nutzer 29.11.2026): auf ihr greift keine
  // Bearbeitung, der Editor zeigte die rechtwinklige Struktur. Liefert der Dienst den Abschnitt inzwischen im Gebäuderahmen, wird die
  // Bearbeitung ohne Rückfrage auf den neuen Plan übertragen (wie „Neu anwenden“; was dort nicht greift, entfällt)
  const autoRebased = new Set<number>();
  $effect(() => {
    if (readOnly) return;
    for (const s of stale) {
      const e = planEditor.entry(building.id, s.blockIndex);
      if (!s.computed || !e?.base || autoRebased.has(s.blockIndex) || !rectifiedBase(e.base) || rectifiedBase(s.computed)) continue;
      autoRebased.add(s.blockIndex);
      void planEditor.rebase(building.id, s.blockIndex, s.computed, absorbed(s.blockIndex));
    }
  });
  // Rampe verschoben: Stellplätze (UG) und Räume (EG) folgen der neuen Lage – die Bearbeitungen gehen ohne Rückfrage auf den neu
  // abgeleiteten Plan über (wie „Neu anwenden“); je Abschnitt einmal je Verschiebung
  $effect(() => {
    if (readOnly) return;
    const rm = planEditor.rampMoves[building.id];
    if (!rm) return;
    for (const s of stale) {
      if (!s.derived || !s.computed || rm.done.includes(s.blockIndex)) continue;
      rm.done.push(s.blockIndex);
      void planEditor.rebase(building.id, s.blockIndex, s.computed);
    }
  });
  const preview = $derived(target ? planEditor.rebasePreview(building.id, target.blockIndex, target.computed, absorbed(target.blockIndex)) : null);

  const OP_TEXT: Record<string, string> = {
    'furniture.move': 'Move furniture',
    'furniture.remove': 'Remove furniture',
    'door.move': 'Move door',
    'door.flip': 'Flip door',
    'room.rename': 'Rename room',
    'room.set': 'Rename room',
    'wall.move': 'Move wall',
    'core.move': 'Move stairwell',
    'window.move': 'Move window',
    'window.resize': 'Change window width',
    'window.add': 'Add window',
    'window.remove': 'Remove window',
    'window.set': 'Change window type or sill',
    'balcony.move': 'Move balcony',
    'balcony.set': 'Change balcony or loggia',
    'door.set': 'Change door width or type',
    'door.rehost': 'Move door to another wall'
  };
  const opText = (op: PlanOp) => t(OP_TEXT[op.op] ?? 'Other edit');

  function ask(s: (typeof stale)[number]) {
    if (!s.computed) return;
    target = { blockIndex: s.blockIndex, computed: s.computed };
    open = true;
  }
  async function apply() {
    const tg = target;
    open = false;
    if (tg) await planEditor.rebase(building.id, tg.blockIndex, tg.computed, absorbed(tg.blockIndex));
    target = null;
  }
</script>

{#if stale.length}
  <div class="stale" role="status">
    <span class="dot" aria-hidden="true"></span>
    <span class="msg">
      {stale.some((s: { derived: boolean }) => s.derived) ? t('The building or the garage below has changed since this plan was edited.') : stale.some((s: { generator: boolean }) => s.generator) ? t('A newer floor plan generator is available.') : t('The floor plan service now delivers a different plan.')}
      {t('Your edited plan stays as it is.')}
    </span>
    {#if !readOnly}
      {#each stale as s (s.blockIndex)}
        {#if s.computed}
          <button type="button" class="act" onclick={() => ask(s)}>{stale.length > 1 ? t('Re-apply edits (section {n})', { n: sectionNo(s.blockIndex) }) : t('Re-apply edits')}</button>
        {:else}
          <span class="note">{t('Calculate the floor plans to re-apply your edits to the new plan.')}</span>
        {/if}
      {/each}
    {/if}
  </div>
{/if}

{#if impact}
  <div class="stale ug" role="status">
    <span class="dot" aria-hidden="true"></span>
    <span class="msg">{t('Moved stairwell changes the basement: {d} parking spaces, {a} of {n} airlocks at the landing, {e} parking spaces beyond the escape route limit.', { d: impact.spots > 0 ? `+${impact.spots}` : String(impact.spots), a: impact.airlocks.placed, n: impact.airlocks.needed, e: impact.escapeOver })}</span>
  </div>
{/if}

<Modal bind:open title={t('Re-apply edits to the new plan')} width="30rem">
  {#if preview}
    <p>{t('{a} of {n} edits can be transferred to the new plan.', { a: preview.applied, n: preview.total })}</p>
    {#if preview.absorbed}<p class="sub">{t('{n} moved party walls are already part of the new division and are not applied again.', { n: preview.absorbed })}</p>{/if}
    {#if preview.conflicts.length}
      <p class="sub">{t('These edits have no counterpart in the new plan and will be dropped:')}</p>
      <ul>
        {#each preview.conflicts as op, i (i)}<li>{opText(op)}</li>{/each}
      </ul>
    {/if}
    <p class="sub">{t('The new plan then becomes the basis of your edits. Undo is reset.')}</p>
  {/if}
  {#snippet footer()}
    <Button onclick={() => (open = false)}>{t('Cancel')}</Button>
    <Button variant="primary" onclick={apply}>{t('Re-apply')}</Button>
  {/snippet}
</Modal>

<style>
  .stale {
    position: absolute;
    left: 12px;
    bottom: 12px;
    /* rechts Platz für Zentrieren und Zoom (zusammen ~190 px) */
    max-width: min(560px, calc(100% - 240px));
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px 12px;
    padding: 8px 12px;
    border-radius: var(--r-kasten);
    background: var(--ui-surface);
    border: 1px solid var(--ui-line);
    box-shadow: var(--ui-float-shadow);
    font-size: var(--ui-fs-1);
    z-index: 3;
  }
  .stale.ug {
    bottom: 64px;
  }
  .dot {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--ui-warn);
    flex: none;
  }
  .msg {
    flex: 1 1 260px;
  }
  .act {
    border: 1px solid var(--ui-line);
    background: var(--ui-surface);
    border-radius: var(--ui-r-sm);
    padding: 2px 10px;
    font: inherit;
    color: var(--ui-accent);
    cursor: pointer;
  }
  .note,
  .sub {
    color: var(--ui-text-2);
  }
  ul {
    margin: 4px 0 8px;
    padding-left: 16px;
  }
</style>
