<script lang="ts">
  // Schritt „Grundrisse“ (Redesign 2026-11-09): Gebäude und Geschoss wählen, Wohnungsteilung lesen und neu aufteilen,
  // Raumzonierung (Stufe 1) prüfen. Vorbereitet, Technik folgt: Möblierung, WoFlV, Tageslicht, Fassade, PDF/DXF.
  import Icon from '../../components/ui/Icon.svelte';
  import Glyph, { unitRooms } from '../../components/ui/Glyph.svelte';
  import Button from '../../components/ui/Button.svelte';
  import Toggle from '../../components/ui/Toggle.svelte';
  import Disclosure from '../../components/ui/Disclosure.svelte';
  import DetailedPlansCard from './DetailedPlansCard.svelte';
  import PlanEditorCard from './PlanEditorCard.svelte';
  import { hasEdits } from '../../lib/workspace/effectivePlans.svelte';
  import EnvironmentCard from './EnvironmentCard.svelte';
  import BasementCard from './BasementCard.svelte';
  import { basementLevels } from '../../lib/workspace/basementPlan';
  import { floorName } from '../../lib/workspace/floorName';
  import PatternLibrary from './PatternLibrary.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { objectLabel } from '../../lib/workspace/factory';
  import { extractFloor, roomSchema, unitFloors, type Issue, type PlanUnit } from '../../lib/workspace/floorPlan';
  import { plan } from '../../lib/workspace/planState.svelte';
  import { sectionFocus } from '../../lib/workspace/sectionFocus.svelte';
  import { untrack } from 'svelte';
  import { unitTypeColor } from '../../lib/scene/SceneView';
  import { DEFAULT_UNIT_DISTRIBUTION } from '../../lib/far';
  import { deepClone, formatNumber } from '../../lib/util/math';
  import { tooltip } from '../../lib/actions/tooltip';
  import type { BuildingObject } from '../../lib/types';
  import { t } from '../../lib/i18n/index.svelte';

  const ws = getWorkspace();
  let libraryOpen = $state(false);
  const buildings = $derived(ws.objects.filter((o): o is BuildingObject => o.type === 'building' && o.detailing.type === 'detailed'));
  const building = $derived.by(() => {
    const s = ws.selected;
    if (s && s.type === 'building' && s.detailing.type === 'detailed') return s as BuildingObject;
    // Nutzer 11.11.2026: mehrere Häuser – zuerst alle zeigen (Übersicht), ein Klick öffnet ein Haus
    return buildings.find((b) => b.id === plan.buildingId) ?? (buildings.length === 1 ? buildings[0] : undefined);
  });
  $effect(() => {
    if (building && plan.buildingId !== building.id) {
      plan.buildingId = building.id;
      plan.unitKey = null;
    }
  });
  // Klick auf eine Wohnung im Plan wählt deren Hausabschnitt (Typengrundrisse je Abschnitt, DetailedPlansCard)
  $effect(() => {
    const m = /^(?:fp:)?(\d+):\d+$/.exec(plan.unitKey ?? '');
    const id = untrack(() => building?.id);
    if (m && id) untrack(() => sectionFocus.set(id, Number(m[1])));
  });
  /** Übersicht aller Häuser (kein Haus gewählt) */
  const overview = $derived(!building && buildings.length > 1);
  function openHouse(id: string | null) {
    plan.buildingId = id;
    plan.unitKey = null;
    if (ws.selectedId !== id) ws.selectedId = null;
  }
  /** Untergeschosse des gewählten Hauses (Tiefgarage darunter) als negative Geschosse: −1 = UG, −2 = 2. UG (Nutzer 20.11.2026) */
  const basements = $derived(building ? basementLevels(building, ws.objects) : Math.max(0, ...buildings.map((b) => basementLevels(b, ws.objects))));
  const aboveFloors = $derived(building ? unitFloors(building) : [...new Set(buildings.flatMap((b) => unitFloors(b)))].sort((a, b) => a - b));
  const floors = $derived(aboveFloors.length ? [...Array.from({ length: basements }, (_, i) => -(basements - i)), ...aboveFloors] : aboveFloors);
  const basement = $derived(plan.floor < 0 && floors.includes(plan.floor));
  /** je Haus: Wohnungen und Fläche des gewählten Geschosses (Übersicht) */
  const houseRows = $derived(
    overview
      ? buildings.map((b) => {
          const f = extractFloor(b, plan.floor);
          return { b, n: f?.units.length ?? 0, nia: (f?.units ?? []).reduce((s, u) => s + u.nia, 0) };
        })
      : []
  );
  $effect(() => {
    if (floors.length && !floors.includes(plan.floor)) plan.floor = aboveFloors[Math.min(1, aboveFloors.length - 1)];
  });
  const fp = $derived(building ? extractFloor(building, plan.floor) : null);
  const order = $derived(ws.unitAreaSpans.map((a) => a.name));

  const mix = $derived.by(() => {
    const m = new Map<string, { n: number; nia: number }>();
    for (const u of fp?.units ?? []) {
      const e = m.get(u.type) ?? { n: 0, nia: 0 };
      e.n++;
      e.nia += u.nia;
      m.set(u.type, e);
    }
    return [...m.entries()].sort((a, b) => order.indexOf(a[0]) - order.indexOf(b[0]));
  });
  const totalNia = $derived((fp?.units ?? []).reduce((s, u) => s + u.nia, 0));
  const schemas = $derived(fp ? fp.units.map((u) => ({ u, s: roomSchema(u, fp) })) : []);
  const issues = $derived(schemas.filter((x) => x.s && x.s.issues.length));
  const free = $derived(schemas.filter((x) => !x.s).length);
  const notPlannable = $derived((fp?.units ?? []).filter((u) => u.fit && !u.fit.ok));
  const FIT_KIND: Record<string, string> = { dual: 'through unit', head: 'end unit', L: 'L-shaped unit at the core', Ll: 'L-shaped unit at the core', single: 'single-aspect unit', corner: 'single-aspect unit at the gable', gallery: 'unit at the gallery' };
  function fitText(f: NonNullable<PlanUnit['fit']>): string {
    if (f.kind === 'Ecke') return t('Corner section: no rule-compliant corner division (leg too long for one core)');
    const here = t('{w} m wide', { w: formatNumber(f.widthM, 1) });
    if (!f.range) return `${t(FIT_KIND[f.kind])}, ${here} – ${t('no floor plan possible for this unit type here')}`;
    return `${t(FIT_KIND[f.kind])}, ${here} – ${t('plannable from {a} to {b} m', { a: formatNumber(f.range[0], 1), b: formatNumber(f.range[1], 1) })}`;
  }
  const unit = $derived(fp?.units.find((u) => u.key === plan.unitKey) ?? null);
  const unitSchema = $derived(unit && fp ? roomSchema(unit, fp) : null);

  const floorLabel = floorName;
  const busy = $derived(ws.computing === 'building');
  const issueText = (i: Issue) =>
    i.kind === 'facade' ? t('no facade') : i.kind === 'width' ? t('{room} {w} m wide', { room: t(i.room ?? ''), w: formatNumber(i.value ?? 0, 2) }) : t('{room} {a} m²', { room: t(i.room ?? ''), a: formatNumber(i.value ?? 0, 1) });

  async function redivide() {
    if (!building) return;
    const b = deepClone($state.snapshot(building) as BuildingObject);
    await ws.regenerateBuilding(b, {
      changedParameter: 'unit_mix',
      targetUnitDistribution: { targetDistribution: building.targets?.targetUnitDistribution?.targetDistribution ?? DEFAULT_UNIT_DISTRIBUTION }
    });
  }
</script>

{#snippet soon(icon: string, label: string, hint: string)}
  <div class="soon" use:tooltip={{ text: label, description: hint, placement: 'right' }}>
    <Icon name={icon} size={16} />
    <span class="soon-label">{label}</span>
    <span class="soon-badge">{t('soon')}</span>
  </div>
{/snippet}

{#if !buildings.length}
  <div class="empty">
    <p class="empty-title">{t('No unit division yet')}</p>
    <p class="empty-text">{t('Generate buildings in the massing step – their unit division is the base for the floor plans.')}</p>
    <Button variant="primary" size="small" icon="step-design" onclick={() => ws.setStep('design')}>{t('To massing')}</Button>
  </div>
{:else}
  {#if buildings.length > 1}
    <div class="chips" role="radiogroup" aria-label={t('Building')}>
      <button role="radio" aria-checked={overview} class:on={overview} onclick={() => openHouse(null)}>{t('All houses')}</button>
      {#each buildings as b (b.id)}
        <button role="radio" aria-checked={b.id === building?.id} class:on={b.id === building?.id} onclick={() => openHouse(b.id)}>{objectLabel(b)}</button>
      {/each}
    </div>
  {/if}

  <div class="floor-head">
    <span class="hk-group-title">{t('Floor')}</span>
    <button class="sheet-toggle" aria-pressed={plan.sheet} onclick={() => plan.setSheet(!plan.sheet)} use:tooltip={{ text: plan.sheet ? t('Show 3D model') : t('Show plan'), placement: 'top' }}>
      <Icon name={plan.sheet ? 'cube' : 'step-plans'} size={15} />{plan.sheet ? '3D' : t('Plan view')}
    </button>
  </div>
  {#if floors.length}
    <div class="floors" role="radiogroup" aria-label={t('Floor')}>
      {#each floors as f (f)}
        <button role="radio" aria-checked={plan.floor === f} class:on={plan.floor === f} onclick={() => ((plan.floor = f), (plan.unitKey = null))}>{floorLabel(f)}</button>
      {/each}
    </div>
  {:else}
    <p class="hint">{t('This building has no apartments yet.')}</p>
  {/if}

  {#if !building}
  <div class="group">
    <div class="row-head">
      <span class="hk-group-title">{t('Houses')}</span>
    </div>
    <ul class="houses">
      {#each houseRows as h (h.b.id)}
        <li>
          <button onclick={() => openHouse(h.b.id)}>
            <Icon name="building" size={16} />
            <span class="house-name">{objectLabel(h.b)}</span>
            {#if hasEdits(h.b.id)}<span class="edited">{t('Edited')}</span>{/if}
            <span class="house-n"><span class="hk-num">{h.n}</span> {t('units')}</span>
            <span class="house-a"><span class="hk-num">{formatNumber(h.nia, 0)}</span> <span class="hk-unit">m²</span></span>
            <Icon name="chevron-right" size={14} />
          </button>
        </li>
      {/each}
    </ul>
    <p class="hint">{t('Click a house – in the plan or here – to see its unit division and calculate floor plans.')}</p>
  </div>
  {:else if basement}
  <BasementCard {building} level={-plan.floor} />
  {:else}
  <DetailedPlansCard {building} projectId={ws.projectId} readOnly={ws.readOnly} {order} />
  <PlanEditorCard {building} readOnly={ws.readOnly} />
  <EnvironmentCard {building} projectId={ws.projectId} readOnly={ws.readOnly} />

  <!-- unit division of this floor -->
  <div class="group">
    <div class="row-head">
      <span class="hk-group-title">{t('Unit division')}</span>
      <span class="sum"><span class="hk-num">{fp?.units.length ?? 0}</span> {t('units')} · <span class="hk-num">{formatNumber(totalNia, 0)}</span> <span class="hk-unit">m²</span></span>
    </div>
    <ul class="mix">
      {#each mix as [type, e] (type)}
        <li>
          <Glyph kind="unit" value={unitRooms(type)} color={unitTypeColor(type, order)} size={22} />
          <span class="mix-name">{t(type)}</span>
          <span class="mix-n hk-num">{e.n}×</span>
          <span class="mix-a"><span class="hk-num">Ø {formatNumber(e.nia / e.n, 0)}</span> <span class="hk-unit">m²</span></span>
        </li>
      {/each}
    </ul>
    <Button size="small" variant="ghost" icon="refresh" loading={busy} disabled={ws.readOnly || building.footprint.type !== 'polyline'} onclick={redivide}>{t('Divide again')}</Button>
  </div>

  {#if unit}
    <div class="unit-card">
      <div class="row-head">
        <span class="unit-title"><span class="dot" style:background={unitTypeColor(unit.type, order)}></span>{t(unit.type)}</span>
        <span class="sum"><span class="hk-num">{formatNumber(unit.nia, 1)}</span> <span class="hk-unit">m² {t('NIA')}</span></span>
      </div>
      {#if unit.fit}
        <p class="hint"><span class="dot" style:background={unit.fit.ok ? 'var(--ui-ok)' : 'var(--ui-warn)'}></span> {unit.fit.ok ? t('plannable') : fitText(unit.fit)}</p>
      {/if}
      {#if unitSchema}
        <ul class="rooms">
          {#each unitSchema.rooms as r, i (i)}
            <li class:bad={!r.ok}>
              <Icon name={r.ok ? 'check' : 'alert'} size={13} />
              <span class="room-name">{t(r.label)}</span>
              <span class="hk-num">{formatNumber(r.area, 1)}</span><span class="hk-unit">m²</span>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="hint">{t('Free-form unit (corner/L): room zoning follows with the floor plan generator.')}</p>
      {/if}
    </div>
  {/if}

  <div class="rules">
    <div class="lib"><Button size="small" variant="ghost" icon="layout" onclick={() => (libraryOpen = true)}>{t('Floor plan library')}</Button></div>
    <Disclosure id="fp-rooms" icon="units" title={t('Floor plans')} summary={plan.layers.rooms ? t('Room zoning') : t('Off')}>
      <div class="opt"><span>{t('Room zoning (schematic)')}</span><Toggle checked={plan.layers.rooms} label={t('Room zoning (schematic)')} hideLabel onchange={(v) => (plan.layers.rooms = v)} /></div>
      <div class="opt"><span>{t('Room labels')}</span><Toggle checked={plan.layers.labels} label={t('Room labels')} hideLabel onchange={(v) => (plan.layers.labels = v)} /></div>
      {@render soon('furniture', t('Furniture'), t('Standard furniture with movement areas (DIN 18040 optional).'))}
      {@render soon('dimension', t('Dimensions'), t('Axes, room and wall dimensions.'))}
    </Disclosure>

    <Disclosure id="fp-quality" icon="step-check" title={t('Quality')} summary={notPlannable.length ? t('{n} not plannable', { n: notPlannable.length }) : issues.length ? t('{n} to check', { n: issues.length }) : t('OK')} tone={notPlannable.length || issues.length ? 'warn' : 'default'}>
      {#if notPlannable.length}
        <p class="hint">{t('For these units the floor plan generator finds no layout. Change the unit type or the division before calculating floor plans.')}</p>
        <ul class="issues">
          {#each notPlannable as u (u.key)}
            <li><button onclick={() => (plan.unitKey = u.key)}><span class="dot" style:background="var(--ui-warn)"></span>{t(u.type)} · {fitText(u.fit!)}</button></li>
          {/each}
        </ul>
      {/if}
      {#if issues.length}
        <ul class="issues">
          {#each issues as x (x.u.key)}
            <li><button onclick={() => (plan.unitKey = x.u.key)}><span class="dot" style:background={unitTypeColor(x.u.type, order)}></span>{t(x.u.type)} · {x.s!.issues.map(issueText).join(', ')}</button></li>
          {/each}
        </ul>
      {:else}
        <p class="hint">{t('Minimum widths and areas met in all zoned units.')}</p>
      {/if}
      {#if free}<p class="hint">{t('{n} free-form units are not zoned yet.', { n: free })}</p>{/if}
      {@render soon('daylight', t('Daylight per unit'), t('Daylight and direct sun per unit and room, from the sun simulation.'))}
    </Disclosure>

    <Disclosure id="fp-areas" icon="chart" title={t('Areas')} summary={`${formatNumber(totalNia, 0)} m² ${t('NIA')}`}>
      <div class="opt"><span>{t('Net floor area (engine)')}</span><span><span class="hk-num">{formatNumber(totalNia, 0)}</span> <span class="hk-unit">m²</span></span></div>
      {@render soon('area', t('Living area (WoFlV)'), t('Room areas, balconies ¼ / ½, wall deductions – per unit and as a list.'))}
    </Disclosure>

    <Disclosure id="fp-output" icon="download" title={t('Output')} summary="SVG · DXF · PDF">
      <p class="hint">{t('SVG and DXF of this building: in the plan, top right. PDF sheet and lists: step "Review" → presentation sheets and export.')}</p>
      <div class="opt"><span>{t('Facade from floor plan')}</span><Toggle checked={ws.colorBy === 'facade'} label={t('Facade from floor plan')} hideLabel onchange={(v) => { ws.colorBy = v ? 'facade' : 'none'; ws.colorByAuto = false; if (v) ws.viewMode = '3d'; }} /></div>
      <p class="hint">{t('Windows, doors, balconies and loggias of the selected floor plans on the 3D model, storey by storey.')}</p>
    </Disclosure>
  </div>
  {/if}
{/if}

<PatternLibrary bind:open={libraryOpen} />

<style>
  /* Website-Sprache (18.11.2026): Haus- und Geschosswahl als Segmentschiene (#EAEFED, gewählt weiß mit violettem
     Ring), Häuser als Zeilen zwischen Haarlinien statt Kästen, Werte in DM Mono, Abschnitte mit Haarlinie. */
  .empty {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    padding: 8px 0;
    gap: 6px;
  }
  .empty-title {
    font-size: var(--ui-fs-titel);
    font-weight: 600;
    letter-spacing: -0.01em;
    color: var(--tinte);
  }
  .empty-text {
    font-size: var(--ui-fs-1);
    line-height: 1.45;
    color: var(--tinte-2);
    max-width: 34ch;
    margin-bottom: 8px;
  }
  .houses {
    list-style: none;
    margin: 0 0 4px;
    padding: 0;
    display: grid;
  }
  .houses li + li {
    border-top: 1px solid var(--linie-2);
  }
  .houses button {
    width: 100%;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 6px;
    border-radius: var(--r-knopf-s);
    color: var(--tinte);
    font-size: var(--fs-wert);
    text-align: left;
    transition: background-color 160ms var(--kurve);
  }
  .houses button :global(svg) {
    color: var(--tinte-2);
    flex: none;
  }
  .houses .edited {
    font-size: 11px;
    padding: 1px 7px;
    border-radius: 999px;
    background: var(--ui-warn-soft);
    color: var(--ui-warn);
  }
  .houses button:hover {
    background: var(--salbei-2);
  }
  .houses button:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 1px;
  }
  .house-name {
    font-weight: 600;
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .house-n,
  .house-a {
    color: var(--tinte-2);
    white-space: nowrap;
  }
  .chips,
  .floors {
    display: flex;
    flex-wrap: wrap;
    gap: 0;
    padding: 2px;
    border-radius: var(--r-knopf);
    background: var(--segment);
    margin-bottom: 14px;
  }
  .chips button,
  .floors button {
    flex: 1;
    border-radius: var(--r-reiter);
    color: var(--tinte-2);
    font-size: var(--fs-wert);
    font-weight: 500;
    white-space: nowrap;
    transition:
      background-color 160ms var(--kurve),
      color 160ms var(--kurve),
      box-shadow 160ms var(--kurve);
  }
  .chips button {
    padding: 5px 8px;
  }
  .floors button {
    min-width: 38px;
    height: 28px;
    padding: 0 8px;
  }
  .chips button:hover,
  .floors button:hover {
    color: var(--tinte);
  }
  .chips button.on,
  .floors button.on {
    background: #fff;
    color: var(--tinte);
    font-weight: 600;
    box-shadow: 0 0 0 1px var(--v-500);
  }
  .chips button:focus-visible,
  .floors button:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 2px;
  }
  .floor-head,
  .row-head,
  .opt {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .floor-head {
    margin-bottom: 8px;
  }
  .opt {
    font-size: var(--fs-ui);
    color: var(--tinte);
  }
  /* Ansicht Plan / 3D: Zweitknopf klein (weiß, Haarlinie #C3D0CC), „3D“ ist ein Kürzel */
  .sheet-toggle {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 28px;
    font-size: var(--fs-wert);
    font-weight: 600;
    color: var(--tinte);
    padding: 0 10px;
    border-radius: var(--r-knopf-s);
    border: 1px solid var(--linie-knopf);
    background: #fff;
    transition: border-color 160ms var(--kurve);
  }
  .sheet-toggle:hover {
    border-color: var(--tinte);
  }
  .sheet-toggle:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 2px;
  }
  .group {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 14px;
    margin-top: 14px;
    border-top: 1px solid var(--linie-2);
  }
  .floor-head + .floors + .group,
  .floors + .group,
  .hint + .group {
    margin-top: 0;
  }
  .group > :global(.btn) {
    align-self: flex-start;
  }
  .sum {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .mix,
  .rooms,
  .issues {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
  }
  .mix li {
    display: grid;
    grid-template-columns: 22px 1fr auto 5.5rem;
    align-items: center;
    gap: 8px;
    font-size: var(--fs-wert);
    color: var(--tinte);
    padding: 5px 0;
    border-bottom: 1px solid var(--linie-2);
  }
  .mix li:last-child {
    border-bottom: 0;
  }
  .mix-n {
    color: var(--tinte-2);
  }
  .mix-a {
    text-align: right;
  }
  .dot {
    width: 9px;
    height: 9px;
    border-radius: var(--r-balken);
    display: inline-block;
    flex-shrink: 0;
  }
  .unit-card {
    padding-top: 14px;
    margin-top: 14px;
    border-top: 1px solid var(--linie-2);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .unit-title {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    font-size: var(--fs-ui);
    font-weight: 600;
    color: var(--tinte);
  }
  .rooms li {
    display: grid;
    grid-template-columns: 14px 1fr auto auto;
    align-items: center;
    gap: 6px;
    font-size: var(--fs-wert);
    color: var(--tinte);
    padding: 3px 0;
  }
  .rooms li :global(.icon) {
    color: var(--g-600);
  }
  .rooms li.bad,
  .rooms li.bad :global(.icon) {
    color: var(--ui-warn);
  }
  .issues button {
    display: flex;
    align-items: center;
    gap: 7px;
    text-align: left;
    font-size: var(--ui-fs-1);
    color: var(--ui-warn-text);
    padding: 3px 0;
  }
  .rules {
    margin-top: 14px;
    padding-top: 14px;
    border-top: 1px solid var(--linie-2);
    border-bottom: 1px solid var(--linie-2);
  }
  .lib {
    margin-bottom: 8px;
  }
  .hint {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    line-height: 1.45;
  }
  .soon {
    display: flex;
    align-items: center;
    gap: 8px;
    color: var(--ui-text-3);
    font-size: var(--fs-ui);
    cursor: default;
  }
  .soon-label {
    flex: 1;
  }
  .soon-badge {
    font-size: 11.5px;
    color: var(--ui-text-3);
  }
</style>
