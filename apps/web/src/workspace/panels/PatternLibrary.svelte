<script lang="ts">
  import { PAL } from '../../lib/palette.gen';
  // Grundrissbibliothek (Prinzip wie die Typenbibliotheken anderer Planungswerkzeuge, Inhalt ausschließlich unsere
  // eigenen Muster aus @plotra/floorplan): durchsuchbar, gefiltert nach Wohnungstyp und Feldart, je Muster
  // Beschreibung, Anwendungsbereich und – soweit vorhanden – ein vom Generator abgeleiteter Beispielgrundriss.
  // Alle Beispielgrundrisse im gleichen Maßstab.
  import Modal from '../../components/ui/Modal.svelte';
  import SearchInput from '../../components/ui/SearchInput.svelte';
  import Spinner from '../../components/ui/Spinner.svelte';
  import Toggle from '../../components/ui/Toggle.svelte';
  import { accessVariantApi, floorPlanApi, unitPatternApi } from '../../lib/api/endpoints';
  import AccessVariantCard from '../agent/AccessVariantCard.svelte';
  import { officeAccessVariants } from '../../lib/workspace/accessVariants.svelte';
  import type { AccessVariant } from '../../lib/workspace/accessVariants';
  import Badge from '../../components/ui/Badge.svelte';
  import Button from '../../components/ui/Button.svelte';
  import Checkbox from '../../components/ui/Checkbox.svelte';
  import { commonFrame, frameViewBox, scaleBarMetres } from '../../lib/workspace/planThumbs';
  import { byUsage, countByUnitType, filterPatterns, isPlanPatternId, type PatternOrigin, officeAsCatalog, usageText, previewBounds, roomArea, roomGroup, previewRoomFill, otherUses, useOf, PATTERN_USE_LABEL, type PatternUse, roomOutlinePath, ROOM_GROUP_FILL, type CatalogPattern, type OfficePattern, type PatternCatalog, type PlanPattern } from '../../lib/workspace/patternLibrary';
  import { formatNumber, normalizeNumberInput } from '../../lib/util/math';
  import { t } from '../../lib/i18n/index.svelte';
  import { ApiError } from '../../lib/api/http';
  import { tooltip } from '../../lib/actions/tooltip';

  let { open = $bindable(false) }: { open: boolean } = $props();

  /** Dialog an <body> hängen: das linke Panel bildet einen eigenen Stapelkontext (sonst liegt der Inspector darüber) */
  function portal(node: HTMLElement) {
    document.body.appendChild(node);
    return { destroy: () => node.remove() };
  }

  let catalog = $state<PatternCatalog | null>(null);
  let error = $state<string | null>(null);
  let loading = $state(false);
  let query = $state('');
  let unitType = $state<string | null>(null);
  let slotKind = $state<string | null>(null);
  let onlyPreview = $state(false);
  /** Dok. 131 §18: Feldmaße (m), Herkunft, meistgenutzte zuerst */
  let width = $state<number | null>(null);
  let depth = $state<number | null>(null);
  let origin = $state<PatternOrigin | null>(null);
  // Nutzung (Dok. 121 §18): Wahl erscheint erst, wenn es Zimmer- oder Büromuster gibt
  let use = $state<PatternUse | null>(null);
  let byUse = $state(false);
  const readSize = (e: Event): number | null => {
    const v = (e.currentTarget as HTMLInputElement).value.trim();
    if (!v) return null;
    const n = Number(normalizeNumberInput(v));
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  const filt = $derived({ query, unitType, slotKind, width, depth });
  let openId = $state<string | null>(null);

  /** eigene Muster des Büros (vom Assistenten entworfen), jedes Öffnen neu geladen */
  let office = $state<(OfficePattern & Partial<PlanPattern>)[]>([]);
  /** allgemeine Muster von PLOTRA (aus geprüften Plänen der Büros); abwählbar je Büro */
  let general = $state<PlanPattern[]>([]);
  let officeBusy = $state<string | null>(null);
  $effect(() => {
    if (!open) return;
    unitPatternApi
      .list()
      .then((r) => {
        office = r.patterns;
        general = r.general ?? [];
      })
      .catch(() => {
        office = [];
        general = [];
      });
  });
  async function propose(p: OfficePattern, on: boolean) {
    officeBusy = p.id;
    try {
      const n = await unitPatternApi.propose(p.id, on);
      office = office.map((x) => (x.id === p.id ? n : x));
    } catch (e) {
      officeMsg = { err: true, text: e instanceof Error ? t(e.message) : String(e) };
    } finally {
      officeBusy = null;
    }
  }
  /** Dok. 131 §7: Muster aus einem Plan mit anderer Feldtoleranz neu erzeugen – neues Muster, das bisherige bleibt */
  const TOLERANCES = ['eng', 'normal', 'weit'] as const;
  const tolLabel = (v: (typeof TOLERANCES)[number]) => (v === 'eng' ? t('Tight') : v === 'weit' ? t('Wide') : t('Normal'));
  /** Rückmeldung zu Aktionen an Büro-/allgemeinen Mustern (über der Liste; ersetzt nicht die Bibliothek) */
  let officeMsg = $state<{ err: boolean; text: string } | null>(null);
  async function retolerance(p: OfficePattern & Partial<PlanPattern>, v: (typeof TOLERANCES)[number]) {
    if (p.tolerance === v) return;
    officeBusy = p.id;
    officeMsg = null;
    try {
      const r = await unitPatternApi.retolerance(p.id, v);
      office = [r.pattern, ...office.filter((x) => x.id !== r.pattern.id)];
      officeMsg = { err: false, text: t('Recreated with tolerance "{name}" as a new pattern; the previous one stays until you delete it.', { name: tolLabel(v) }) };
    } catch (e) {
      const b = e instanceof ApiError ? (e.body as { errors?: string[] }) : {};
      officeMsg = { err: true, text: b.errors?.length ? `${t('PLOTRA cannot yet recreate this apartment from the pattern, so it cannot be saved.')} ${b.errors.slice(0, 2).join(' ')}` : e instanceof Error ? t(e.message) : String(e) };
    } finally {
      officeBusy = null;
    }
  }
  async function optOut(p: PlanPattern, off: boolean) {
    officeBusy = p.id;
    try {
      await unitPatternApi.optOut(p.id, off);
      general = general.map((x) => (x.id === p.id ? { ...x, optedOut: off } : x));
    } catch (e) {
      officeMsg = { err: true, text: e instanceof Error ? t(e.message) : String(e) };
    } finally {
      officeBusy = null;
    }
  }
  /** Muster aus einem Plan: Rücktest statt Prüfstand */
  const usable = (o: OfficePattern & Partial<PlanPattern>) => o.bench.passes || (isPlanPatternId(o.id) && !!o.check?.reproduced);
  const reviewText = (o: Partial<PlanPattern>): string =>
    o.review === 'pending' ? t('Waiting for review by PLOTRA') : o.review === 'released' ? t('Released by PLOTRA for every office') : o.review === 'rejected' ? (o.reviewNote ? t('Not released: {note}', { note: o.reviewNote }) : t('Not released by PLOTRA')) : o.review === 'returned' ? t('Returned by PLOTRA for revision: {note}', { note: o.reviewNote ?? '' }) : t('Only for your office');
  async function setOffice(p: OfficePattern, s: 'active' | 'off' | 'delete') {
    officeBusy = p.id;
    try {
      if (s === 'delete') {
        await unitPatternApi.remove(p.id);
        office = office.filter((x) => x.id !== p.id);
      } else {
        const n = await unitPatternApi.setStatus(p.id, s);
        office = office.map((x) => (x.id === p.id ? n : x));
      }
    } catch (e) {
      officeMsg = { err: true, text: e instanceof Error ? t(e.message) : String(e) };
    } finally {
      officeBusy = null;
    }
  }
  /** Erschließungsvarianten des Büros */
  let access = $state<AccessVariant[]>([]);
  $effect(() => {
    if (!open) return;
    accessVariantApi
      .list()
      .then((r) => (access = r.variants))
      .catch(() => (access = []));
  });
  async function removeAccess(v: AccessVariant) {
    try {
      await accessVariantApi.remove(v.id);
      access = access.filter((x) => x.id !== v.id);
      await officeAccessVariants.load(true);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
  const usesHere = $derived(otherUses([...office, ...general]));
  const useOk = (o: { use?: string }) => use === null || useOf(o) === use;
  const officeAll = $derived(origin && origin !== 'office' ? [] : filterPatterns(office.filter(useOk).map(officeAsCatalog), filt).map((c) => office.find((o) => o.id === c.id)!));
  const officeList = $derived(byUse ? byUsage(officeAll) : officeAll);
  const generalAll = $derived(origin && origin !== 'plotra' ? [] : filterPatterns(general.filter(useOk).map(officeAsCatalog), filt).map((c) => general.find((o) => o.id === c.id)!));
  const generalList = $derived(byUse ? byUsage(generalAll) : generalAll);

  $effect(() => {
    if (!open || catalog || loading) return;
    loading = true;
    error = null;
    floorPlanApi
      .library()
      .then((c) => (catalog = c))
      .catch((e) => (error = e instanceof Error ? e.message : String(e)))
      .finally(() => (loading = false));
  });

  const UNIT_TYPES = ['1Zi', '2Zi', '3Zi', '4Zi', '5Zi'];
  const KINDS: [string, string][] = [
    ['dual', 'through unit'],
    ['single', 'single-aspect unit'],
    ['head', 'end unit'],
    ['corner', 'corner unit'],
    ['L', 'L-shaped unit at the core'],
    ['point', 'point house']
  ];
  const kindLabel = (k: string) => t(KINDS.find((x) => x[0] === k)?.[1] ?? k);
  const zi = (u: string) => t('{n}-room', { n: u.replace('Zi', '') });
  // Zimmer- und Büromodule (Dok. 121 §18): Nutzung statt Zimmerzahl
  const typeTag = (o: { unitType: string; use?: string; kind?: string }) => (o.kind === 'module' ? t(PATTERN_USE_LABEL[useOf(o)]) : zi(o.unitType));

  const all = $derived(catalog?.patterns ?? []);
  const counts = $derived(countByUnitType(all));
  // Muster mit Beispielgrundriss zuerst (sonst Reihenfolge der Bibliothek, nach Kennung)
  const list = $derived(
    ((origin && origin !== 'builtin') || (use !== null && use !== 'apartments') ? [] : filterPatterns(all, filt))
      .filter((p) => !onlyPreview || p.preview)
      .sort((a, b) => Number(!!b.preview) - Number(!!a.preview))
  );
  const withPreview = $derived(all.filter((p) => p.preview).length);
  /** ein Rahmen für alle Beispielgrundrisse: gleicher Maßstab */
  const frame = $derived(commonFrame(all.filter((p) => p.preview).map((p) => previewBounds(p.preview!)), 4 / 3, 0.6));
  const stale = $derived(!!catalog && !!catalog.previewsVersion && catalog.previewsVersion !== catalog.handLibraryVersion);
  const barM = $derived(scaleBarMetres(frame.w));

  const LEGEND: [ReturnType<typeof roomGroup>, string][] = [
    ['live', 'Living rooms'],
    ['kitchen', 'Kitchen'],
    ['sleep', 'Bedrooms'],
    ['wet', 'Bath/WC'],
    ['circ', 'Hall/corridor'],
    ['store', 'Storage rooms']
  ];
  const rectPath = (rs: [number, number, number, number][]) => rs.map(([x0, y0, x1, y1]) => `M${x0} ${-y0}H${x1}V${-y1}H${x0}Z`).join('');
</script>

{#snippet rework(o: Partial<PlanPattern>)}
  {#if o.rework?.length}
    <div class="rework" data-testid="pattern-rework">
      <p class="muted"><strong>{t('Recurring rework')}</strong></p>
      <ul>
        {#each o.rework as r (r.kind)}<li>{r.text_de}</li>{/each}
      </ul>
      <p class="muted">{t('Save one of these edited apartments as a pattern – PLOTRA then uses the revised version.')}</p>
    </div>
  {/if}
{/snippet}

{#snippet plan(p: CatalogPattern)}
  {@const pv = p.preview!}
  {@const vb = frameViewBox(previewBounds(pv), frame)}
  <svg class="plan" viewBox="{vb.x} {vb.y} {vb.w} {vb.h}" role="img" aria-label={`${t('Example floor plan')} ${p.id}`}>
    <defs>
      <!-- Aussparung (Kern, Nachbarfläche) wie der Kern im Grundriss: hell mit Schraffur, nicht im Grau des Abstellraums -->
      <pattern id="pattern-void-hatch" width="0.6" height="0.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <rect width="0.6" height="0.6" fill={PAL.fog25} />
        <line x1="0" y1="0" x2="0" y2="0.6" stroke={PAL.graphite25} stroke-width="0.12" />
      </pattern>
    </defs>
    {#each pv.rooms as r, i (i)}
      <path d={rectPath(r.rects)} fill={previewRoomFill(r.type)} />
    {/each}
    {#each pv.voids as v, i (i)}
      <path d={rectPath([v])} fill="url(#pattern-void-hatch)" />
    {/each}
    {#each pv.shafts as s, i (i)}
      <path d={rectPath([s])} fill={PAL.graphite100} opacity="0.8" />
    {/each}
    {#each pv.rooms as r, i (i)}
      <path d={roomOutlinePath(r.rects)} fill="none" stroke={PAL.graphite100} stroke-width="0.11" stroke-linecap="square" />
    {/each}
    <rect x="0" y={-pv.field.d} width={pv.field.w} height={pv.field.d} fill="none" stroke={PAL.graphite100} stroke-width="0.3" />
    <g transform="translate({vb.x + vb.w * 0.04} {vb.y + vb.h * 0.95})">
      <rect width={barM} height={vb.h * 0.02} fill={PAL.graphite100} />
      <text x={barM + vb.w * 0.015} y={vb.h * 0.02} font-size={vb.h * 0.055} fill={PAL.graphite75}>{barM} m</text>
    </g>
  </svg>
{/snippet}

<div use:portal>
<Modal bind:open title={t('Floor plan library')} description={t('Our own unit patterns of the floor plan generator – searchable, filtered by unit type and field kind.')} width="min(64rem, 96vw)">
  {#if loading}
    <div class="center"><Spinner /></div>
  {:else if error}
    <p class="err">{error}</p>
  {:else if catalog}
    <div class="bar">
      <SearchInput bind:value={query} placeholder={t('Search patterns (e.g. Wohnküche, Laubengang, Z2-3Zi)')} label={t('Search patterns')} stretch />
    </div>
    <div class="chips" role="radiogroup" aria-label={t('Unit type')}>
      <button role="radio" aria-checked={unitType === null} class:on={unitType === null} onclick={() => (unitType = null)}>{t('All')} <span class="n">{all.length}</span></button>
      {#each UNIT_TYPES as u (u)}
        <button role="radio" aria-checked={unitType === u} class:on={unitType === u} disabled={!counts[u]} onclick={() => (unitType = unitType === u ? null : u)}>{zi(u)} <span class="n">{counts[u] ?? 0}</span></button>
      {/each}
    </div>
    <div class="chips" role="radiogroup" aria-label={t('Field kind')}>
      <button role="radio" aria-checked={slotKind === null} class:on={slotKind === null} onclick={() => (slotKind = null)}>{t('All field kinds')}</button>
      {#each KINDS as [k] (k)}
        <button role="radio" aria-checked={slotKind === k} class:on={slotKind === k} onclick={() => (slotKind = slotKind === k ? null : k)}>{kindLabel(k)}</button>
      {/each}
      <span class="only"><Checkbox bind:checked={onlyPreview} label={`${t('only with example plan')} (${withPreview})`} /></span>
    </div>
    <div class="chips size">
      <label class="muted" for="pl-w">{t('Field')}</label>
      <input id="pl-w" class="num" inputmode="decimal" placeholder={t('width')} aria-label={t('Field width in m')} value={width === null ? '' : formatNumber(width, 2)} onchange={(e) => (width = readSize(e))} />
      <span class="muted">×</span>
      <input class="num" inputmode="decimal" placeholder={t('depth')} aria-label={t('Field depth in m')} value={depth === null ? '' : formatNumber(depth, 2)} onchange={(e) => (depth = readSize(e))} />
      <span class="muted">m</span>
      {#if width !== null || depth !== null}<button type="button" onclick={() => ((width = null), (depth = null))}>{t('Any size')}</button>{/if}
      <span class="sep"></span>
      <span role="radiogroup" aria-label={t('Origin')} class="chips inline">
        <button role="radio" aria-checked={origin === null} class:on={origin === null} onclick={() => (origin = null)}>{t('All origins')}</button>
        <button role="radio" aria-checked={origin === 'office'} class:on={origin === 'office'} onclick={() => (origin = origin === 'office' ? null : 'office')}>{t('Your office')} <span class="n">{office.length}</span></button>
        <button role="radio" aria-checked={origin === 'plotra'} class:on={origin === 'plotra'} onclick={() => (origin = origin === 'plotra' ? null : 'plotra')}>{t('From PLOTRA')} <span class="n">{general.length}</span></button>
        <button role="radio" aria-checked={origin === 'builtin'} class:on={origin === 'builtin'} onclick={() => (origin = origin === 'builtin' ? null : 'builtin')}>{t('Built-in')} <span class="n">{all.length}</span></button>
      </span>
      {#if usesHere.length}
        <span class="sep"></span>
        <span role="radiogroup" aria-label={t('Use')} class="chips inline" data-testid="pattern-use">
          <button role="radio" aria-checked={use === null} class:on={use === null} onclick={() => (use = null)}>{t('All uses')}</button>
          {#each ['apartments', ...usesHere] as PatternUse[] as u (u)}
            <button role="radio" aria-checked={use === u} class:on={use === u} onclick={() => (use = use === u ? null : u)}>{t(PATTERN_USE_LABEL[u])}</button>
          {/each}
        </span>
      {/if}
      <span class="only"><Checkbox bind:checked={byUse} label={t('most used first')} /></span>
    </div>
    <div class="legend" aria-hidden="true">
      {#each LEGEND as [g, l] (g)}<span><i style:background={ROOM_GROUP_FILL[g]}></i>{t(l)}</span>{/each}
      <span class="muted">{t('All example plans in the same scale, rooms on wall axes.')}</span>
    </div>
    {#if stale}
      <p class="warn">{t('Example plans are from library version {a}, the library is at {b} – regenerate the previews.', { a: catalog.previewsVersion ?? '–', b: catalog.handLibraryVersion })}</p>
    {/if}

    {#if officeMsg}
      <p class={officeMsg.err ? 'err' : 'ok'} role="status">{officeMsg.text}</p>
    {/if}
    {#if access.length}
      <h3 class="sec">{t('Access variants of your office')}</h3>
      <p class="muted">{t('Designed with the assistant: own numbers of units per section, unit types, depths and lengths on the access types of the generator. Active variants are used by every generation of your office where they fit.')}</p>
      <ul class="grid">
        {#each access as v (v.id)}
          <li class="acard">
            <AccessVariantCard variant={v} />
            <Button size="small" variant="ghost" onclick={() => removeAccess(v)}>{t('Delete')}</Button>
          </li>
        {/each}
      </ul>
    {/if}
    {#if officeList.length}
      <h3 class="sec">{t('Patterns of your office')}</h3>
      <p class="muted">{t('Designed with the assistant and checked on the test bench of the generator. Active patterns are used by every floor plan calculation of your office next to the built-in ones.')}</p>
      <ul class="grid">
        {#each officeList as o (o.id)}
          {@const p = officeAsCatalog(o)}
          <li class="card">
            <div class="fig" class:none={!p.preview}>
              {#if p.preview}{@render plan(p)}{:else}<div class="nofig">{t('No example plan')}</div>{/if}
            </div>
            <div class="body">
              <div class="head">
                <span class="tags">
                  {#if o.status === 'active'}<Badge tone="green">{t('active for the office')}</Badge>{:else if o.status === 'off'}<Badge tone="grey">{t('switched off')}</Badge>{:else}<Badge tone="grey">{t('draft')}</Badge>{/if}
                  <span class="tag">{typeTag(o)}</span>
                  {#each o.slotKinds as k (k)}<span class="tag soft">{kindLabel(k)}</span>{/each}
                </span>
              </div>
              <p class="label">{o.label}</p>
              {#if isPlanPatternId(o.id)}
                <p class="muted">{t('From an edited floor plan')} · {reviewText(o)}</p>
                {#if usageText(o.usage, t)}<p class="muted">{usageText(o.usage, t)}</p>{/if}
                {@render rework(o)}
                {#if o.recheck}<p class="warn" use:tooltip={o.recheck.note_de ?? ''}>{o.recheck.switchedOff ? t('After an update of the floor plan generator this pattern can no longer be recreated – switched off.') : t('After an update of the floor plan generator this pattern can no longer be recreated.')}</p>{/if}
                {#if o.tolerance}
                  <div class="chips tol" role="radiogroup" aria-label={t('Field tolerance')} use:tooltip={t('How far other fields may differ from the original apartment. Another tolerance creates a new pattern.')}>
                    <span class="muted">{t('Field tolerance')}</span>
                    {#each TOLERANCES as v (v)}
                      <button role="radio" aria-checked={o.tolerance === v} class:on={o.tolerance === v} disabled={officeBusy === o.id} onclick={() => retolerance(o, v)}>{tolLabel(v)}</button>
                    {/each}
                  </div>
                {/if}
              {:else}
                <p class="muted">{o.bench.passes ? t('Test bench: works in {n} of {m} test fields', { n: o.bench.derived, m: o.bench.applicable }) : t('Test bench: works in no test field yet')}</p>
              {/if}
              <div class="oact">
                {#if o.status === 'active'}
                  <Button size="small" disabled={officeBusy === o.id} onclick={() => setOffice(o, 'off')}>{t('Switch off')}</Button>
                {:else if usable(o)}
                  <Button size="small" variant="primary" disabled={officeBusy === o.id} onclick={() => setOffice(o, 'active')}>{t('Activate for the office')}</Button>
                {/if}
                {#if isPlanPatternId(o.id) && (o.review === null || o.review === undefined || o.review === 'rejected' || o.review === 'returned')}
                  <Button size="small" variant="secondary" disabled={officeBusy === o.id} onclick={() => propose(o, true)}>{t('Propose for every office')}</Button>
                {:else if o.review === 'pending'}
                  <Button size="small" variant="ghost" disabled={officeBusy === o.id} onclick={() => propose(o, false)}>{t('Withdraw proposal')}</Button>
                {/if}
                <Button size="small" variant="ghost" disabled={officeBusy === o.id} onclick={() => setOffice(o, 'delete')}>{t('Delete')}</Button>
              </div>
            </div>
          </li>
        {/each}
      </ul>
    {/if}
    {#if generalList.length}
      <h3 class="sec">{t('Patterns from PLOTRA')}</h3>
      <p class="muted">{t('Learned from floor plans that offices edited and PLOTRA reviewed. They are used in every calculation unless your office switches them off.')}</p>
      <ul class="grid">
        {#each generalList as g (g.id)}
          {@const p = officeAsCatalog(g)}
          <li class="card">
            <div class="fig" class:none={!p.preview}>
              {#if p.preview}{@render plan(p)}{:else}<div class="nofig">{t('No example plan')}</div>{/if}
            </div>
            <div class="body">
              <div class="head">
                <span class="tags">
                  {#if g.optedOut}<Badge tone="grey">{t('switched off for the office')}</Badge>{:else}<Badge tone="green">{t('in use')}</Badge>{/if}
                  <span class="tag">{typeTag(g)}</span>
                </span>
              </div>
              <p class="label">{g.label}</p>
              {#if usageText(g.usage, t)}<p class="muted">{usageText(g.usage, t)}</p>{/if}
              {@render rework(g)}
              <div class="oact">
                <Toggle checked={!g.optedOut} label={t('Use in my office')} disabled={officeBusy === g.id} onchange={(v) => optOut(g, !v)} />
              </div>
            </div>
          </li>
        {/each}
      </ul>
    {/if}
    {#if officeList.length || generalList.length}
      <h3 class="sec">{t('Built-in patterns')}</h3>
    {/if}
    <p class="count">{t('{n} of {m} patterns', { n: list.length, m: all.length })} · <span class="mono">{catalog.handLibraryVersion}</span></p>
    <ul class="grid">
      {#each list as p (p.id)}
        <li class="card">
          <div class="fig" class:none={!p.preview}>
            {#if p.preview}
              {@render plan(p)}
            {:else}
              <div class="nofig">{t('No example plan')}</div>
            {/if}
          </div>
          <div class="body">
            <div class="head">
              <span class="mono id">{p.id}</span>
              <span class="tags">
                {#each p.unitTypes as u (u)}<span class="tag">{zi(u)}</span>{/each}
                {#each p.slotKinds as k (k)}<span class="tag soft">{kindLabel(k)}</span>{/each}
              </span>
            </div>
            <p class="label">{p.label_de}</p>
            {#if p.preview}
              <p class="muted">{t('Example: field {w} × {d} m, {kind}', { w: formatNumber(p.preview.field.w, 2), d: formatNumber(p.preview.field.d, 2), kind: p.preview.field.label_de })} · {p.preview.rooms.length} {t('rooms')} · {formatNumber(p.preview.rooms.reduce((s, r) => s + roomArea(r.rects), 0), 0)} m²</p>
            {/if}
            <button class="more" type="button" aria-expanded={openId === p.id} onclick={() => (openId = openId === p.id ? null : p.id)}>{openId === p.id ? t('Less') : t('Details')}</button>
            {#if openId === p.id}
              <dl>
                <dt>{t('Applies when')}</dt><dd class="mono">{p.requires || '–'}</dd>
                {#if p.typologies.length}<dt>{t('Typologies')}</dt><dd>{p.typologies.join(', ')}</dd>{/if}
                <dt>{t('Family')}</dt><dd class="mono">{p.family}</dd>
                {#if p.kitchenVariants.length}<dt>{t('Kitchen variants')}</dt><dd>{p.kitchenVariants.map((k) => (k === 'kn' ? t('kitchen niche') : t('closed kitchen'))).join(', ')}</dd>{/if}
                {#if p.freisitz}<dt>{t('Outdoor space')}</dt><dd>{t('Loggia')}</dd>{/if}
                {#if p.source_de}<dt>{t('Source')}</dt><dd>{p.source_de}</dd>{/if}
              </dl>
            {/if}
          </div>
        </li>
      {:else}
        <li class="empty">{t('No pattern matches the filter.')}</li>
      {/each}
    </ul>
  {/if}
</Modal>
</div>

<style>
  .sec {
    margin: 12px 0 4px;
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .acard {
    list-style: none;
    display: flex;
    flex-direction: column;
    gap: 4px;
    align-items: flex-start;
  }
  .ok {
    color: var(--tinte);
    font-size: var(--p-schrift-12);
  }
  .rework {
    margin-top: 4px;
    padding: 6px 8px;
    border-left: 2px solid var(--ui-warn-text);
    font-size: var(--p-schrift-12);
  }
  .rework ul {
    margin: 2px 0;
    padding-left: 16px;
  }
  .chips.size {
    align-items: center;
  }
  .chips.inline {
    display: inline-flex;
    flex-wrap: wrap;
    gap: inherit;
    margin-bottom: 0;
  }
  .num {
    width: 5.5em;
    font: inherit;
    font-size: var(--p-schrift-12);
    padding: 2px 6px;
    border: 1px solid var(--linie-knopf);
    border-radius: var(--p-radius-bedien);
    height: var(--h-mini);
    background: transparent;
    color: inherit;
  }
  .sep {
    width: 8px;
  }
  .chips.tol {
    margin: 4px 0 0;
  }
  .oact {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 8px;
  }
  .center {
    display: grid;
    place-items: center;
    padding: 48px;
  }
  .err,
  .warn {
    font-size: var(--ui-fs-2);
    color: var(--ui-danger);
  }
  .warn {
    color: var(--ui-warn-text);
  }
  .bar {
    margin-bottom: 8px;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px;
    margin-bottom: 8px;
  }
  /* Filter: Chip 24, gewählt = Kachel-Form (weiß mit 2-px-Petrol-Kante) */
  .chips button {
    height: var(--h-mini);
    padding: 0 10px;
    border: 1px solid var(--linie-knopf);
    border-radius: var(--p-radius-bedien);
    background: var(--white);
    font: inherit;
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    cursor: pointer;
    transition: border-color var(--p-dauer-bedien) var(--p-kurve-aus), background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .chips button:hover:not(:disabled):not(.on) {
    border-color: var(--tinte);
  }
}
  .chips button:active {
    transform: scale(0.97);
  }
  .chips button.on {
    border-color: transparent;
    background: var(--white);
    box-shadow: var(--wahl-kante);
    color: var(--tinte);
    font-weight: var(--p-gewicht-betont);
  }
  .chips button:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .chips button:disabled {
    opacity: 0.45;
    cursor: default;
  }
  .chips .n {
    font: var(--p-gewicht-betont) var(--p-schrift-11) var(--font-family-mono);
    color: var(--tinte-2);
    font-variant-numeric: tabular-nums;
  }
  .only {
    margin-left: auto;
    display: inline-flex;
    gap: 4px;
    align-items: center;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
    margin: 4px 0 8px;
  }
  .legend span {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .legend i {
    width: 9px;
    height: 9px;
    border-radius: var(--r-balken);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--graphite-100) 15%, transparent);
  }
  .count {
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
    margin: 8px 0;
  }
  .grid {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 280px), 1fr));
    gap: 12px;
  }
  .card {
    display: flex;
    flex-direction: column;
    border: 1px solid var(--linie);
    border-radius: var(--r-panel);
    overflow: hidden;
    background: var(--white);
  }
  .fig {
    background: var(--flaeche-plan);
    border-bottom: 1px solid var(--linie-2);
    aspect-ratio: 4 / 3;
  }
  .fig.none {
    aspect-ratio: auto;
    height: 52px;
  }
  .plan {
    display: block;
    width: 100%;
    height: 100%;
  }
  .nofig {
    height: 100%;
    display: grid;
    place-items: center;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  .body {
    padding: 8px 12px 12px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .head {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 8px;
    align-items: center;
    justify-content: space-between;
  }
  .id {
    font: 500 var(--fs-wert) var(--font-family-mono);
    color: var(--tinte);
  }
  .mono {
    font-family: var(--font-family-mono);
    font-size: var(--ui-fs-1);
  }
  .tags {
    display: inline-flex;
    flex-wrap: wrap;
    gap: 2px;
  }
  .tag {
    padding: 1px 6px;
    border-radius: var(--r-marke);
    background: var(--salbei);
    color: var(--tinte);
    font-size: var(--p-schrift-11);
    font-weight: var(--p-gewicht-betont);
  }
  .tag.soft {
    background: var(--segment);
    color: var(--tinte-2);
  }
  .label {
    margin: 0;
    font-size: var(--ui-fs-2);
    color: var(--ui-text);
    line-height: var(--p-zeile-klein);
  }
  .muted {
    margin: 0;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  .more {
    align-self: flex-start;
    border: 0;
    background: none;
    padding: 0;
    font: inherit;
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-betont);
    color: var(--v-500);
    cursor: pointer;
  }
  @media (hover: hover) and (pointer: fine) {
  .more:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
}
  dl {
    margin: 2px 0 0;
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: 2px 8px;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  dt {
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .empty {
    grid-column: 1 / -1;
    padding: 24px;
    text-align: center;
    color: var(--ui-text-2);
    font-size: var(--ui-fs-2);
  }
</style>
