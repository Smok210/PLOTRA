<script lang="ts">
  // Variantenübersicht (Dok. 74 §3.1, Stufe 2): öffnet sich am Variantennamen in der Kopfleiste und ersetzt den Reiter
  // „Varianten“ im Schritt Grundstück sowie „Varianten vergleichen“ in Auswerten.
  // Jede Karte zeigt dieselbe Fläche im GLEICHEN Maßstab und Ausschnitt (gemeinsame Begrenzung aller Varianten, genordet),
  // dazu BGF, NUF, Wohnungen und NUF/BGF mit der Abweichung gegenüber der geöffneten Variante (grün mehr, orange weniger,
  // grau unter 2 % – ohne Wertung).
  import { createQuery, useQueryClient } from '@tanstack/svelte-query';
  import Button from '../components/ui/Button.svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import { DropdownMenu } from 'bits-ui';
  import Menue from '../components/ui/Menue.svelte';
  import MenuePunkt from '../components/ui/MenuePunkt.svelte';
  import Select from '../components/ui/Select.svelte';
  import MiniPlan from './MiniPlan.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { evaluationApi } from '../lib/api/endpoints';
  import { qk } from '../lib/query';
  import { navigate } from '../lib/router';
  import { notify } from '../lib/stores/ui';
  import { formatNumber } from '../lib/util/math';
  import { computeScenarioStatistics } from '../lib/workspace/statistics';
  import { variantName } from '../lib/workspace/variants';
  import { planBounds, unionBounds } from '../lib/workspace/miniPlanShapes';
  import type { Evaluation, PlotraObject } from '../lib/types';
  import { t, tServer } from '../lib/i18n/index.svelte';

  // onRename (02.12.2026): „Umbenennen“ als Eintrag der Übersicht, vorher nur per Doppelklick auf den Namen
  let { onCompare, onClose, onRename }: { onCompare: (ids: string[]) => void; onClose: () => void; onRename?: () => void } = $props();
  const ws = getWorkspace();
  const client = useQueryClient();
  // Objekte aller Varianten (Vorschaubild und Kennzahlen auch für die nicht geöffneten); staleTime 0 wie bisher im Reiter
  const list = createQuery({ queryKey: qk.evaluationOverview(ws.projectId), queryFn: () => evaluationApi.overview(ws.projectId), staleTime: 0 });

  let sort = $state<'name' | 'createdAt' | 'updatedAt'>('name');
  let busy = $state<'new' | 'copy' | null>(null);
  let toDelete = $state<Evaluation | null>(null);

  const items = $derived.by(() => {
    const l = [...(($list.data as Evaluation[]) ?? [])];
    l.sort((a, b) => (sort === 'name' ? a.name.localeCompare(b.name, undefined, { numeric: true }) : new Date(b[sort] ?? 0).getTime() - new Date(a[sort] ?? 0).getTime()));
    return l;
  });

  /** Objekte je Variante: die geöffnete live aus dem Arbeitsbereich, die übrigen aus der Übersicht */
  const objectsOf = (e: Evaluation): PlotraObject[] | undefined => (e._id === ws.evaluationId ? ws.objects : e.plotraObjects);
  const computed = $derived(
    new Map(
      items
        .filter((e) => e._id !== ws.evaluationId && Array.isArray(e.plotraObjects))
        .map((e) => [e._id, computeScenarioStatistics(e.plotraObjects, Number(e.config?.blockPlanConfig?.outerWallThickness ?? 0.5))])
    )
  );

  type Figures = { gfa?: number; nia?: number; units?: number };
  function figures(e: Evaluation): Figures {
    const saved = e._id !== ws.evaluationId ? ((e as { statisticsRaw?: any }).statisticsRaw ?? null) : null;
    if (saved?.areas && saved?.quantities) return { gfa: saved.areas.grossFloorArea, nia: saved.areas.netInternalArea, units: saved.quantities.numberOfUnits };
    const live = e._id === ws.evaluationId ? ws.stats : computed.get(e._id);
    if (live) return { gfa: live.areas.grossFloorArea, nia: live.areas.netInternalArea, units: live.quantities.numberOfUnits };
    const s = e.statistics as any;
    if (Array.isArray(s)) {
      const v = (n: string) => s.find((x: any) => x.name === n)?.value;
      return { gfa: v('GFA'), nia: v('NIA'), units: v('NUMBER_OF_APTS') };
    }
    if (s?.areas) return { gfa: s.areas.grossFloorArea, nia: s.areas.netInternalArea, units: s.quantities?.numberOfUnits };
    return {};
  }
  const figs = $derived(new Map(items.map((e) => [e._id, figures(e)])));
  const ref = $derived(figs.get(ws.evaluationId) ?? {});
  const eff = (f: Figures) => (f.gfa && f.nia !== undefined ? f.nia / f.gfa : undefined);

  /** gemeinsamer Ausschnitt aller Varianten → gleicher Maßstab */
  const frame = $derived(unionBounds(items.map((e) => { const o = objectsOf(e); return o ? planBounds(o) : null; })));
  const aspect = $derived(frame ? Math.min(2, Math.max(1.1, (frame.maxX - frame.minX) / Math.max(1, frame.maxY - frame.minY))) : 1.6);

  /** Abweichung in % (Mengen) bzw. Prozentpunkten (Verhältnis) gegenüber der geöffneten Variante */
  function delta(v: number | undefined, r: number | undefined, points = false): { text: string; tone: 'up' | 'dn' | 'eq' } | null {
    if (v === undefined || r === undefined || !r) return null;
    if (points) {
      const d = (v - r) * 100;
      if (Math.abs(d) < 0.5) return { text: '±0', tone: 'eq' };
      return { text: `${d > 0 ? '▲' : '▼'} ${formatNumber(Math.abs(d), 0)} ${t('pts')}`, tone: Math.abs(d) < 2 ? 'eq' : d > 0 ? 'up' : 'dn' };
    }
    const p = (v - r) / r;
    if (Math.abs(p) < 0.005) return { text: '±0 %', tone: 'eq' };
    return { text: `${p > 0 ? '▲' : '▼'} ${formatNumber(Math.abs(p) * 100, 0)} %`, tone: Math.abs(p) < 0.02 ? 'eq' : p > 0 ? 'up' : 'dn' };
  }

  /** neue Variante, optional mit Hauptnutzung (Dok. 121 §5: geteilter Knopf „Neues Szenario ▾“) */
  async function createVariant(use?: string) {
    busy = 'new';
    const res = await ws.createVariant();
    if (res?._id && use) await evaluationApi.saveGeneratorTargets(res._id, { use }).catch(() => undefined);
    busy = null;
    if (res?._id) {
      await client.invalidateQueries({ queryKey: qk.evaluations(ws.projectId) });
      notify.success(t('{name} created', { name: variantName(res.name) }));
      onClose();
      navigate(`/project/${ws.projectId}/scenario/${res._id}`);
    }
  }
  async function copy() {
    busy = 'copy';
    const res = await ws.duplicate();
    busy = null;
    if (res?._id) {
      await client.invalidateQueries({ queryKey: qk.evaluations(ws.projectId) });
      notify.success(t('{name} created', { name: variantName(res.name) }));
      onClose();
      navigate(`/project/${ws.projectId}/scenario/${res._id}`);
    }
  }
  async function remove() {
    const e = toDelete;
    if (!e) return;
    if (items.length <= 1) return void notify.error(t('A project needs at least one scenario.'));
    try {
      await evaluationApi.remove(e._id);
      toDelete = null;
      await client.invalidateQueries({ queryKey: qk.evaluations(ws.projectId) });
      if (e._id === ws.evaluationId) navigate(`/project/${ws.projectId}`);
    } catch (err) {
      notify.error(tServer((err as Error).message));
    }
  }
  function open(e: Evaluation) {
    onClose();
    if (e._id !== ws.evaluationId) navigate(`/project/${ws.projectId}/scenario/${e._id}`);
  }
  const nameOf = (e: Evaluation) => variantName(e._id === ws.evaluationId ? (ws.evaluation?.name ?? e.name) : e.name);
</script>

<div class="overview" role="dialog" aria-label={t('Scenarios')}>
  <div class="head">
    <span class="title">{t('Scenarios')}</span>
    {#if items.length > 1}<span class="ref">{t('Differences to {name}', { name: variantName(ws.evaluation?.name) })}</span>{/if}
    <span class="grow"></span>
    <Select size="small" ariaLabel={t('Sort scenarios by')} bind:value={sort} options={[{ value: 'name', label: t('Name') }, { value: 'createdAt', label: t('Created') }, { value: 'updatedAt', label: t('Last edited') }]} />
  </div>

  {#if $list.isPending}
    <div class="skeleton-box" style="height: 9rem"></div>
  {:else}
    <ul class="grid">
      {#each items as e (e._id)}
        {@const f = figs.get(e._id) ?? {}}
        {@const active = e._id === ws.evaluationId}
        <li class="card" class:active>
          <button class="open" onclick={() => open(e)} aria-current={active ? 'true' : undefined} aria-label={t('Open scenario') + ' ' + nameOf(e)}>
            <span class="pic">
              {#if objectsOf(e)}<MiniPlan objects={objectsOf(e) ?? []} {frame} {aspect} label={t('Plan of {name}', { name: nameOf(e) })} />
              {:else}<span class="ph" style:aspect-ratio={aspect}></span>{/if}
            </span>
            <span class="name">{nameOf(e)}{#if active}<small>{t('active')}</small>{/if}</span>
            <span class="kv">
              <span>{t('GFA')}</span><span class="w">{formatNumber(f.gfa ?? 0, -1)} m²</span>
              {#if !active}{@const d = delta(f.gfa, ref.gfa)}{#if d}<span class="dv {d.tone}">{d.text}</span>{:else}<span></span>{/if}{:else}<span class="dv ref">–</span>{/if}
              <span>{t('NIA')}</span><span class="w">{formatNumber(f.nia ?? 0, -1)} m²</span>
              {#if !active}{@const d = delta(f.nia, ref.nia)}{#if d}<span class="dv {d.tone}">{d.text}</span>{:else}<span></span>{/if}{:else}<span class="dv ref">–</span>{/if}
              <span>{t('Units')}</span><span class="w">{formatNumber(f.units ?? 0, 0)}</span>
              {#if !active}{@const d = delta(f.units, ref.units)}{#if d}<span class="dv {d.tone}">{d.text}</span>{:else}<span></span>{/if}{:else}<span class="dv ref">–</span>{/if}
              <span>{t('NIA/GFA')}</span><span class="w">{eff(f) !== undefined ? `${formatNumber((eff(f) ?? 0) * 100, 0)} %` : '–'}</span>
              {#if !active}{@const d = delta(eff(f), eff(ref), true)}{#if d}<span class="dv {d.tone}">{d.text}</span>{:else}<span></span>{/if}{:else}<span class="dv ref">–</span>{/if}
            </span>
          </button>
          {#if !ws.readOnly && items.length > 1}
            <span class="del"><IconButton size="small" icon="trash" label={t('Delete scenarios')} onclick={() => (toDelete = e)} /></span>
          {/if}
          {#if toDelete?._id === e._id}
            <!-- Rückfrage in der Karte: ein Dialog würde als Klick außerhalb die Übersicht schließen -->
            <div class="confirm" role="alertdialog" aria-label={t('Delete scenarios')}>
              <p>{t('Delete {n} scenario(s)? This action cannot be undone.', { n: 1 })}</p>
              <div class="confirm-row">
                <Button size="small" onclick={() => (toDelete = null)}>{t('Cancel')}</Button>
                <Button size="small" variant="danger" onclick={remove}>{t('Delete')}</Button>
              </div>
            </div>
          {/if}
        </li>
      {/each}
    </ul>
  {/if}

  <div class="actions">
    <span class="split">
      <Button variant="primary" size="small" icon="plus" loading={busy === 'new'} disabled={ws.readOnly || !!busy} onclick={() => createVariant()}>{t('New scenario')}</Button>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger>
          {#snippet child({ props })}
            <IconButton {...props} size="small" icon="chevron-down" label={t('New scenario with a use')} placement="top" disabled={ws.readOnly || !!busy} />
          {/snippet}
        </DropdownMenu.Trigger>
        <Menue side="top" align="start" ariaLabel={t('New scenario with a use')} breite="15rem">
          {#each ws.buildingFunctions.filter((f) => f.catalog || f.id === 'apartments') as f (f.id)}
            <MenuePunkt onSelect={() => void createVariant(f.id)}><span class="swatch" style:background={f.color} aria-hidden="true"></span><span class="p-punkt-text">{t(f.name)}</span></MenuePunkt>
          {/each}
        </Menue>
      </DropdownMenu.Root>
    </span>
    <Button size="small" icon="copy" loading={busy === 'copy'} disabled={ws.readOnly || !!busy} onclick={copy}>{t('Copy')}</Button>
    <Button size="small" icon="step-compare" disabled={items.length < 2} onclick={() => { onClose(); onCompare(items.map((e) => e._id)); }}>{t('Compare in detail')}</Button>
    {#if onRename && !ws.readOnly}<Button size="small" icon="pencil" onclick={onRename}>{t('Rename the scenario')}</Button>{/if}
  </div>
</div>


<style>
  /* Website-Sprache: Fenster mit Schwebeschatten, Karten mit Haarlinie, geöffnete Variante mit violettem Ring,
     Kennzahlen in Geist Mono Variable, Abweichungen als leise Marken (Grün mehr, Gelborange weniger). */
  .overview {
    width: min(780px, calc(100vw - 32px));
    max-height: min(78vh, 720px);
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 12px;
    /* Fläche und Schatten kommen von der Schwebe (Popover) darum; hier keine zweite Hülle */
    background: none;
    border-radius: 0;
    box-shadow: none;
    color: var(--tinte-2);
    font-size: var(--ui-fs-1);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }
  .title {
    font-weight: var(--p-gewicht-betont);
    font-size: var(--fs-ui);
    color: var(--tinte);
  }
  .ref {
    color: var(--ui-text-3);
  }
  .grow {
    flex: 1;
  }
  .grid {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
    gap: 12px;
    overflow: auto;
    min-height: 0;
  }
  .card {
    position: relative;
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: var(--white);
  }
  .card.active {
    border-color: var(--zustand);
    box-shadow: 0 0 0 1px var(--zustand);
  }
  .open {
    display: grid;
    gap: 8px;
    width: 100%;
    padding: 0 0 12px;
    border: 0;
    background: none;
    text-align: left;
    font: inherit;
    color: inherit;
    cursor: pointer;
  }
  .open:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
    border-radius: var(--r-kasten);
  }
  .pic {
    display: block;
    padding: 8px 8px 0;
  }
  .ph {
    display: block;
    width: 100%;
    background: var(--flaeche-plan);
    border-radius: var(--r-knopf-s);
  }
  .name {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    padding: 0 12px;
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .name small {
    font-weight: var(--p-gewicht-normal);
    color: var(--ui-text-3);
    font-size: var(--p-schrift-11);
  }
  .kv {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto 58px;
    gap: 4px 8px;
    align-items: center;
    padding: 0 12px;
  }
  .w {
    font: var(--p-gewicht-betont) var(--p-schrift-12)/var(--p-zeile-ui) var(--font-family-mono);
    color: var(--tinte);
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .dv {
    font: var(--p-gewicht-betont) var(--p-schrift-11)/var(--p-zeile-ui) var(--font-family-mono);
    text-align: right;
    border-radius: var(--r-marke);
    padding: 1px 4px;
    font-variant-numeric: tabular-nums;
  }
  .dv.ref,
  .dv.eq {
    color: var(--fog);
  }
  /* Briefing 83 §3.1: Abweichung als ▲/▼ in Schiefer, unter 2 % in Nebel – keine Ampelfarben */
  .dv.up,
  .dv.dn {
    color: var(--slate);
    background: transparent;
  }
  .del {
    position: absolute;
    top: 12px;
    right: 12px;
    opacity: 0;
    background: var(--white);
    border-radius: var(--r-knopf-s);
  }
  .card:focus-within .del {
    opacity: 1;
  }
  @media (hover: hover) and (pointer: fine) {
  .card:hover .del {
    opacity: 1;
  }
}
  .confirm {
    position: absolute;
    inset: 0;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: 12px;
    padding: 12px;
    background: color-mix(in srgb, var(--white) 96%, transparent);
    border-radius: var(--r-kasten);
    color: var(--tinte);
  }
  .confirm p {
    margin: 0;
  }
  .confirm-row {
    display: flex;
    gap: 8px;
  }
  .actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    border-top: 1px solid var(--linie-2);
    padding-top: 12px;
  }
  .split {
    display: inline-flex;
    align-items: center;
    gap: 2px;
  }
  .swatch {
    width: 12px;
    height: 12px;
    border-radius: 3px;
    flex: none;
    box-shadow: inset 0 0 0 1px rgb(0 0 0 / 0.12);
  }
</style>
