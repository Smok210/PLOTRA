<script lang="ts">
  // Geschossstapel (Dok. 68, Stufe 1): Staffelgeschoss, Rücksprung, Auskragung und Drehung je Gebäude. Gespeichert werden
  // nur die Operationen in `properties.stack`; Darstellung, Kennzahlen, Abstandsflächen und Sonne folgen daraus
  // (@plotra/engine/stack). Keine Neuberechnung der Grundrisse, nur Speichern wie jede Änderung. Eigene Umrisse (Operation „polygon“, z. B. aus dem Chat)
  // bleiben beim Bearbeiten erhalten.
  import NumberStepper from '../../components/ui/NumberStepper.svelte';
  import Slider from '../../components/ui/Slider.svelte';
  import Toggle from '../../components/ui/Toggle.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import { tooltip } from '../../lib/actions/tooltip';
  import { getWorkspace } from '../../lib/workspace/context';
  import { t } from '../../lib/i18n/index.svelte';
  import { COMPASS, stackOps, stackParts, type Compass, type StackOp } from '@plotra/engine/stack';
  import type { BuildingObject } from '../../lib/types';

  let { building, floors, locked }: { building: BuildingObject; floors: number; locked: boolean } = $props();
  const ws = getWorkspace();

  type Kind = 'auskragung' | 'ruecksprung' | 'staffel' | 'drehung';
  type OpOf<K extends Kind> = Extract<StackOp, { type: K }>;
  const ORDER: Kind[] = ['auskragung', 'ruecksprung', 'staffel', 'drehung'];

  const ops = $derived(stackOps(building as any));
  const find = <K extends Kind>(k: K): OpOf<K> | undefined => ops.find((o) => o.type === k) as OpOf<K> | undefined;
  const staffel = $derived(find('staffel'));
  /** Abschnitte mit Staffel aus dem Generator (Dok. 126); leer = Staffel für das ganze Gebäude */
  const staffelSections = $derived(ops.flatMap((o) => (o.type === 'staffel' ? ((o as { blocks?: number[] }).blocks ?? []) : [])));
  const sectionStaffelOps = $derived(ops.filter((o): o is OpOf<'staffel'> & { blocks: number[] } => o.type === 'staffel' && !!(o as { blocks?: number[] }).blocks?.length));
  /** Tiefe der Staffel eines Abschnitts (die anderen bleiben) */
  function setSectionDepth(op: OpOf<'staffel'>, depth: number) {
    const next = ops.map((o) => (o === op ? { ...o, depth } : o));
    ws.update(building.id, (o) => {
      ((o as BuildingObject).properties as Record<string, unknown>).stack = next;
      return o;
    });
  }
  const ruecksprung = $derived(find('ruecksprung'));
  const auskragung = $derived(find('auskragung'));
  const drehung = $derived(find('drehung'));
  const result = $derived(ops.length ? stackParts(building as any) : null);
  const changed = $derived(!!result?.parts.some((p) => p.modified));
  const detailed = $derived(building.detailing.type === 'detailed');
  const maxFrom = $derived(Math.max(1, floors - 1));
  const disabled = $derived(locked || floors < 2);

  const DEFAULTS: { [K in Kind]: () => OpOf<K> } = {
    // Vorgabe „Treppenhausseite bündig“ (Nutzer 12.12.): nur so bekommen Zeile und Laubengang volle Staffel-Grundrisse
    staffel: () => ({ type: 'staffel', floors: 1, depth: 2, keepCoreSide: true }),
    ruecksprung: () => ({ type: 'ruecksprung', fromFloor: Math.max(1, floors - 2), depth: 1.5 }),
    auskragung: () => ({ type: 'auskragung', fromFloor: 1, depth: 1.5 }),
    drehung: () => ({ type: 'drehung', degPerFloor: 3, fromFloor: 1 })
  };

  /** eine Operation setzen (null = entfernen); Reihenfolge fest: Auskragung, Rücksprung, Staffel, Drehung, eigene Umrisse */
  function write<K extends Kind>(k: K, op: OpOf<K> | null, fields?: Partial<OpOf<K>>) {
    const cur = new Map<Kind, StackOp>();
    for (const o of ops) if (o.type !== 'polygon' && !cur.has(o.type)) cur.set(o.type, o);
    if (op) cur.set(k, op);
    else cur.delete(k);
    // Staffeln je Abschnitt aus dem Generator (Dok. 126, `blocks`): bleiben alle erhalten; eine Änderung gilt für alle
    const sectionStaffel = ops.filter((o): o is OpOf<'staffel'> => o.type === 'staffel' && !!(o as { blocks?: number[] }).blocks?.length);
    const keepSections = k === 'staffel' ? (op && fields ? sectionStaffel.map((o) => ({ ...o, ...(fields as Partial<OpOf<'staffel'>>) })) : []) : sectionStaffel;
    const staffelOps: StackOp[] = keepSections.length ? keepSections : cur.has('staffel') ? [cur.get('staffel')!] : [];
    const next: StackOp[] = [...ORDER.flatMap((x) => (x === 'staffel' ? staffelOps : cur.has(x) ? [cur.get(x)!] : [])), ...ops.filter((o) => o.type === 'polygon')];
    ws.update(building.id, (o) => {
      const p = (o as BuildingObject).properties as Record<string, unknown>;
      if (next.length) p.stack = next;
      else delete p.stack;
      return o;
    });
  }
  const toggle = <K extends Kind>(k: K, on: boolean) => write(k, on ? DEFAULTS[k]() : null);
  const patch = <K extends Kind>(k: K, cur: OpOf<K> | undefined, fields: Partial<OpOf<K>>) => {
    if (cur) write(k, { ...cur, ...fields } as OpOf<K>, fields);
  };

  /** Seiten umschalten; alle gewählt = rundum (Feld entfällt), die letzte Seite bleibt */
  function flipSide(sides: Compass[] | undefined, s: Compass): Compass[] | undefined {
    const set = new Set(sides?.length ? sides : COMPASS);
    if (set.has(s)) {
      if (set.size === 1) return sides;
      set.delete(s);
    } else set.add(s);
    return set.size === COMPASS.length ? undefined : COMPASS.filter((c) => set.has(c));
  }
  const sideOn = (sides: Compass[] | undefined, s: Compass) => !sides?.length || sides.includes(s);
</script>

{#snippet sidePicker(kind: 'staffel' | 'ruecksprung' | 'auskragung', cur: OpOf<'staffel'> | OpOf<'ruecksprung'> | OpOf<'auskragung'>)}
  <div class="row-field">
    <span class="lbl" use:tooltip={{ text: t('Sides'), description: t('Facades that step, by compass direction. All selected = all around.') }}>{t('Sides')}</span>
    <div class="sides" role="group" aria-label={t('Sides')}>
      {#each COMPASS as s (s)}
        <button
          type="button"
          class="side"
          class:on={sideOn(cur.sides, s)}
          aria-pressed={sideOn(cur.sides, s)}
          {disabled}
          onclick={() => patch(kind, cur as any, { sides: flipSide(cur.sides, s) } as any)}>{t(s)}</button
        >
      {/each}
    </div>
  </div>
{/snippet}

<div class="field stack-card">
  <div class="pick-head">
    <span class="lbl"
      >{t('Floor stacking')}
      <span
        use:tooltip={{ text: t('Floor stacking'), description: t('Give individual floors their own outline: a set-back top floor, set-back or cantilevered upper floors, or a twist. Floor area, setback areas and sun follow the new outlines.') }}
        class="q"><Icon name="info" size={13} /></span
      ></span
    >
  </div>
  {#if floors < 2}
    <p class="note">{t('Needs at least two floors.')}</p>
  {/if}

  <Toggle checked={!!staffel} label={t('Set-back top floor')} {disabled} onchange={(v) => toggle('staffel', v)} />
  {#if staffel}
    <div class="op">
      {#if staffelSections.length}
        <p class="note">{t('Set back by the generator on {n} section(s) to keep the Abstandsflächen; each section can be adjusted below.', { n: staffelSections.length })}</p>
      {/if}
      <div class="row-field">
        <span class="lbl">{t('Top floors')}</span>
        <NumberStepper value={staffel.floors} min={1} max={maxFrom} label={t('Top floors')} size="sm" {disabled} onchange={(n) => patch('staffel', staffel, { floors: n })} />
      </div>
      <Slider label={staffelSections.length > 1 ? t('Depth (all sections)') : t('Depth')} unit="m" value={staffel.depth} min={0.5} max={8} step={0.1} decimals={1} {disabled} onchange={(v) => patch('staffel', staffel, { depth: v })} />
      {#if staffelSections.length > 1}
        <!-- je Abschnitt eigene Tiefe (Nutzer 17.12.2026); im 3D auch an der zurückgesetzten Wand ziehbar -->
        {#each sectionStaffelOps as o (o.blocks.join(','))}
          <Slider label={t('Section {n}', { n: o.blocks.map((k: number) => k + 1).join(', ') }) + (o.sides?.length ? ` · ${o.sides.join('+')}` : '')} unit="m" value={o.depth} min={0.5} max={8} step={0.1} decimals={1} {disabled} onchange={(v) => setSectionDepth(o, v)} />
        {/each}
        <p class="note">{t('Drag a set-back wall in 3D to change its depth.')}</p>
      {/if}
      {@render sidePicker('staffel', staffel)}
      <div use:tooltip={{ text: t('Keep stair-core side flush'), description: t('Stair cores at the facade always stay flush. The switch also keeps the core side flush for free-standing cores (point houses).') }}>
        <Toggle checked={!!staffel.keepCoreSide} label={t('Keep stair-core side flush')} {disabled} onchange={(v) => patch('staffel', staffel, { keepCoreSide: v || undefined })} />
      </div>
    </div>
  {/if}

  <Toggle checked={!!ruecksprung} label={t('Set-back upper floors')} {disabled} onchange={(v) => toggle('ruecksprung', v)} />
  {#if ruecksprung}
    <div class="op">
      <div class="row-field">
        <span class="lbl">{t('From floor')}</span>
        <NumberStepper value={ruecksprung.fromFloor} min={1} max={maxFrom} label={t('From floor')} size="sm" {disabled} onchange={(n) => patch('ruecksprung', ruecksprung, { fromFloor: n })} />
      </div>
      <Slider label={t('Depth')} unit="m" value={ruecksprung.depth} min={0.5} max={8} step={0.1} decimals={1} {disabled} onchange={(v) => patch('ruecksprung', ruecksprung, { depth: v })} />
      {@render sidePicker('ruecksprung', ruecksprung)}
    </div>
  {/if}

  <Toggle checked={!!auskragung} label={t('Cantilever upper floors')} {disabled} onchange={(v) => toggle('auskragung', v)} />
  {#if auskragung}
    <div class="op">
      <div class="row-field">
        <span class="lbl">{t('From floor')}</span>
        <NumberStepper value={auskragung.fromFloor} min={1} max={maxFrom} label={t('From floor')} size="sm" {disabled} onchange={(n) => patch('auskragung', auskragung, { fromFloor: n })} />
      </div>
      <Slider label={t('Depth')} unit="m" value={auskragung.depth} min={0.5} max={4} step={0.1} decimals={1} {disabled} onchange={(v) => patch('auskragung', auskragung, { depth: v })} />
      {@render sidePicker('auskragung', auskragung)}
    </div>
  {/if}

  <Toggle checked={!!drehung} label={t('Twist')} {disabled} onchange={(v) => toggle('drehung', v)} />
  {#if drehung}
    <div class="op">
      <div class="row-field">
        <span class="lbl">{t('From floor')}</span>
        <NumberStepper value={drehung.fromFloor ?? 1} min={1} max={maxFrom} label={t('From floor')} size="sm" {disabled} onchange={(n) => patch('drehung', drehung, { fromFloor: n })} />
      </div>
      <Slider label={t('Per floor')} unit="°" value={drehung.degPerFloor} min={-15} max={15} step={0.5} decimals={1} {disabled} onchange={(v) => patch('drehung', drehung, { degPerFloor: v || 0.5 })} />
    </div>
  {/if}

  {#if result?.warnings.length}
    <p class="note warn">{t('Some floors cannot step that far; they keep the outline below.')}</p>
  {/if}
  {#if detailed && changed}
    {#if result?.rotation}
      <p class="note">{t('Rotated floors keep the plan of the regular floor, turned about the building centre; the core stands straight.')}</p>
    {:else}
      {#if staffel}<p class="note">{t('The stepped-back top floor gets its own floor plan with “Calculate floor plans”; until then the plan sheet shows its apartments as a preview.')}</p>{/if}
      {#if ops.some((o) => o.type !== 'staffel')}<p class="note">{t('Changed floors are shown as massing without apartments; their floor plans follow in a later step.')}</p>{/if}
    {/if}
  {/if}
</div>

<style>
  .stack-card {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .pick-head {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }
  .lbl {
    font-size: var(--fs-wert);
    color: var(--tinte-2);
  }
  .q {
    display: inline-flex;
    vertical-align: middle;
    color: var(--tinte-2);
  }
  .op {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 2px 0 6px 12px;
    border-left: 1px solid var(--linie-knopf);
  }
  .row-field {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
  }
  .sides {
    display: inline-flex;
    gap: 4px;
  }
  .side {
    min-width: 28px;
    height: var(--h-mini);
    padding: 0 6px;
    border-radius: var(--r-marke);
    border: 1px solid var(--linie-knopf);
    background: transparent;
    color: var(--tinte-2);
    font-size: var(--p-schrift-12);
    font-variant-numeric: tabular-nums;
    cursor: pointer;
    transition: background var(--p-dauer-bedien) var(--p-kurve-aus), color var(--p-dauer-bedien) var(--p-kurve-aus), border-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  /* gewählte Seite als Chip: weiße Kachel mit Petrol-Kante */
  .side.on {
    background: var(--white);
    border-color: transparent;
    box-shadow: var(--wahl-kante);
    color: var(--tinte);
  }
  .side:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .side:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .note {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    line-height: var(--p-zeile-klein);
  }
  .note.warn {
    color: var(--ui-warn-text);
  }
</style>
