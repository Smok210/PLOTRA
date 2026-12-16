<script lang="ts">
  import { environmentData } from '../../lib/workspace/environmentData.svelte';
  import { environmentAllowed } from '../../lib/stores/session';
  // Schritt „Grundrisse“ (Redesign 2026-11-09): Gebäude und Geschoss wählen, Wohnungsteilung lesen und neu aufteilen,
  // Raumzonierung (Stufe 1) prüfen. Vorbereitet, Technik folgt: Möblierung, WoFlV, Tageslicht, Fassade, PDF/DXF.
  import Icon from '../../components/ui/Icon.svelte';
  import { planFloorFigures } from '../../lib/workspace/officeFloorModel';
  import Button from '../../components/ui/Button.svelte';
  import Toggle from '../../components/ui/Toggle.svelte';
  import Disclosure from '../../components/ui/Disclosure.svelte';
  import UseFiguresCard from './UseFiguresCard.svelte';
  import DetailedPlansCard from './DetailedPlansCard.svelte';
  import { detailedPlans } from '../../lib/workspace/detailedPlans.svelte';
  import { floorPlansAllowed } from '../../lib/stores/session';
  import { openUpgrade } from '../../lib/stores/ui';
  import { scenarioPrismsBody } from '../../lib/scene/scenarioPrisms';
  import PlanEditorCard from './PlanEditorCard.svelte';
  import { hasEdits } from '../../lib/workspace/effectivePlans.svelte';
  import EnvironmentCard from './EnvironmentCard.svelte';
  import BasementCard from './BasementCard.svelte';
  import CellarSwitch from './CellarSwitch.svelte';
  import GroundFloorCard from './GroundFloorCard.svelte';
  import { basementLevels } from '../../lib/workspace/basementPlan';
  import { floorName } from '../../lib/workspace/floorName';
  import PatternLibrary from './PatternLibrary.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { objectLabel } from '../../lib/workspace/factory';
  import { extractFloor, hasPlanDivision, officeFanBuilding, pinwheelFan, roomSchema, unitFloors, type Issue, type PlanUnit } from '../../lib/workspace/floorPlan';
  import { plan } from '../../lib/workspace/planState.svelte';
  import { sectionFocus } from '../../lib/workspace/sectionFocus.svelte';
  import { untrack } from 'svelte';
  import { unitTypeColor } from '../../lib/scene/SceneView';
  import { DEFAULT_UNIT_DISTRIBUTION } from '../../lib/far';
  import { deepClone, formatNumber } from '../../lib/util/math';
  import { tooltip } from '../../lib/actions/tooltip';
  import type { BuildingObject } from '../../lib/types';
  import { t } from '../../lib/i18n/index.svelte';
  import { parkingSite } from '../../lib/workspace/parkingSite.svelte';
  import { lawOfRegion, type LandCode } from '../../lib/workspace/siteDefaults';

  const ws = getWorkspace();
  // Landesrecht aus derselben Quelle wie der Baukörper (Stellplatz-/Abstandsregeln: Land des Standorts vom Server). Findet das
  // Geocoding der Grundriss-Karte kein Bundesland, gilt dieses Land – der Hinweis „nicht bestimmt“ bleibt nur ohne jedes Land.
  $effect(() => {
    if (ws.projectId) void parkingSite.load(ws.projectId, ws.evaluationId || undefined);
  });
  $effect(() => {
    const land = parkingSite.data?.land as LandCode | null | undefined;
    const law = detailedPlans.law;
    if (land && law?.kind === 'unknown') detailedPlans.law = lawOfRegion({ country: 'de', land, name: null });
  });
  let libraryOpen = $state(false);
  const buildings = $derived(ws.objects.filter((o): o is BuildingObject => o.type === 'building' && hasPlanDivision(o as BuildingObject)));
  /** Punkthäuser mit Fächer aus 3, 5 oder 6 Wohnungen: geteilt, aber ohne Grundrisse (nur Kreuz/Windmühle mit vier Wohnungen) */
  const fanOnly = $derived(
    ws.objects.some((o) => o.type === 'building' && !hasPlanDivision(o as BuildingObject) && (o as BuildingObject).detailing.type === 'basic' && !!((o as BuildingObject).detailing as { fan?: { units?: unknown[] } }).fan?.units?.length)
  );
  const building = $derived.by(() => {
    const s = ws.selected;
    if (s && s.type === 'building' && hasPlanDivision(s as BuildingObject)) return s as BuildingObject;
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
  // ein Blatt für alle Häuser (Nutzer 11.12.2026): Geschosse aller Häuser, auch mit gewähltem Haus
  const basements = $derived(Math.max(0, ...buildings.map((b) => basementLevels(b, ws.objects))));
  const aboveFloors = $derived([...new Set([...buildings, ...(building && !buildings.includes(building) ? [building] : [])].flatMap((b) => unitFloors(b)))].sort((a, b) => a - b));
  const floors = $derived(aboveFloors.length ? [...Array.from({ length: basements }, (_, i) => -(basements - i)), ...aboveFloors] : aboveFloors);
  const basement = $derived(plan.floor < 0 && floors.includes(plan.floor));
  /** je Haus: Wohnungen und Fläche des gewählten Geschosses (Übersicht) */
  // ---- alle Häuser auf einmal berechnen (nacheinander, wie je Haus in DetailedPlansCard) ----
  const allCurrent = $derived(buildings.length > 0 && buildings.every((b) => detailedPlans.isCurrent(b)));
  const anyRunning = $derived(buildings.some((b) => detailedPlans.running(b.id)));
  async function calcAll() {
    if (!$floorPlansAllowed) return openUpgrade('floor_plans');
    const todo = allCurrent ? buildings : buildings.filter((b) => !detailedPlans.isCurrent(b));
    for (const b of todo) {
      await detailedPlans.start(ws.projectId, b, 'normal', scenarioPrismsBody(ws.objects, b.id), {
        adopt: (nb) => ws.update(b.id, () => nb),
        current: () => ws.objects.find((o) => o.id === b.id) as BuildingObject | undefined,
        userProjectDefaults: ws.globalInputs
      });
    }
  }
  const houseRows = $derived(
    buildings.length > 1
      ? buildings.map((b) => {
          const f = extractFloor(b, plan.floor);
          const n = f?.units.length ?? 0;
          // Büro, Hotel/Wohnheim, Reihenhaus: Arbeitsplätze, Zimmer bzw. Häuser statt „0 WE“
          const g = (n && !(b.detailing.type === 'detailed' && b.detailing.blocks?.some((bl) => (bl as { floorFunctionIds?: string[] }).floorFunctionIds?.[plan.floor] === 'house'))) ? null : planFloorFigures(b, plan.floor);
          return g ? { b, n: g.n, nia: g.nia, kind: g.kind } : { b, n, nia: (f?.units ?? []).reduce((s, u) => s + u.nia, 0), kind: 'units' as const };
        })
      : []
  );
  $effect(() => {
    if (floors.length && !floors.includes(plan.floor)) plan.floor = aboveFloors[Math.min(1, aboveFloors.length - 1)];
  });
  const fp = $derived(building ? extractFloor(building, plan.floor) : null);
  /** Windmühlen-Punkthaus (Dok. 69 §13): eine Wohnung je Grundriss-Block */
  const pinwheel = $derived(!!building && !!pinwheelFan(building));
  /** Büro-Punkthaus (officeFan.ts): Bürogeschosse statt Wohnungen */
  const officeFan = $derived(!!building && officeFanBuilding(building));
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

  // Umweltdaten (Lärm, Sonne je Fassade) laden sich beim Öffnen eines Hauses von selbst – kostenlos und auf dem Server
  // zwischengespeichert; der eigene Knopf „Umweltdaten laden“ entfällt (Dok. 74 Stufe 5, Entscheidung F)
  $effect(() => {
    const b = building;
    if (!b || ws.readOnly || ws.shareToken || !$environmentAllowed) return;
    void environmentData.entries[b.id];
    environmentData.autoLoad(ws.projectId, b);
  });
  const envSummary = $derived.by(() => {
    const b = building;
    if (!b) return '';
    const e = environmentData.entries[b.id];
    if (!$environmentAllowed) return 'Pro';
    if (e?.status === 'loading') return t('Loading…');
    if (e?.status === 'error') return t('Error');
    if (environmentData.bandMode !== 'off') return environmentData.bandMode === 'noise' ? t('Noise') : t('Sun');
    return e?.status === 'done' ? t('Loaded') : '';
  });
</script>

{#if !buildings.length}
  <div class="empty">
    {#if fanOnly}
      <p class="empty-title">{t('No floor plans for this division yet')}</p>
      <p class="empty-text">{t('Point houses with more than four units per floor do not get floor plans yet. Make the outline smaller (about 600 m² at most) or generate the building again in the massing step.')}</p>
    {:else}
      <p class="empty-title">{t('No unit division yet')}</p>
      <p class="empty-text">{t('Generate buildings in the massing step – their unit division is the base for the floor plans.')}</p>
    {/if}
    <Button variant="primary" size="small" icon="step-design" onclick={() => ws.setStep('design')}>{t('To massing')}</Button>
  </div>
{:else}
  <div class="floor-head">
    <span class="hk-group-title">{t('Floor')}</span>
    <button class="sheet-toggle" class:on={plan.sheet} aria-pressed={plan.sheet} onclick={() => plan.setSheet(!plan.sheet)} use:tooltip={{ text: plan.sheet ? t('Show 3D model') : t('Show plan'), placement: 'top' }}>
      <Icon name={plan.sheet ? 'cube' : 'step-plans'} size={15} />{plan.sheet ? '3D' : t('Plan view')}
    </button>
  </div>
  {#if floors.length}
    <div class="floors" role="radiogroup" aria-label={t('Floor')} style:--n={Math.min(floors.length, 10)}>
      {#each floors as f (f)}
        <button role="radio" aria-checked={plan.floor === f} aria-label={floorLabel(f)} title={floorLabel(f)} class:on={plan.floor === f} onclick={() => ((plan.floor = f), (plan.unitKey = null))}>{f > 0 ? f : floorLabel(f)}</button>
      {/each}
    </div>
  {:else}
    <p class="hint">{t('This building has no apartments yet.')}</p>
  {/if}

  {#if buildings.length > 1}
  <!-- Nutzer 11.12.2026: keine Einzelansicht mehr – immer alle Häuser auf einem Blatt; die Wahl eines Hauses dreht den Plan dazu -->
  <div class="group">
    <div class="row-head">
      <span class="hk-group-title">{t('Houses')}</span>
    </div>
    <ul class="houses">
      {#each houseRows as h (h.b.id)}
        <li>
          <button class:on={h.b.id === building?.id} aria-pressed={h.b.id === building?.id} onclick={() => openHouse(h.b.id === building?.id ? null : h.b.id)}>
            <Icon name="building" size={16} />
            <span class="house-name">{objectLabel(h.b)}</span>
            {#if hasEdits(h.b.id)}<span class="edited">{t('Edited')}</span>{/if}
            <span class="house-n"><span class="hk-num">{h.n}</span> {h.kind === 'houses' ? t('houses (count)') : h.kind === 'rooms' ? t('rooms (count)') : h.kind === 'workplaces' ? t('WP') : h.kind === 'spaces' ? t('spaces (count)') : h.kind === 'areas' ? t('areas (count)') : t('units')}</span>
            <span class="house-a"><span class="hk-num">{formatNumber(h.nia, 0)}</span> <span class="hk-unit">m²</span></span>
          </button>
        </li>
      {/each}
    </ul>
    <!-- Nutzer 27.11.2026: Grundrisse auch für alle Häuser auf einmal berechnen -->
    <Button variant={allCurrent ? 'secondary' : 'primary'} icon={$floorPlansAllowed ? 'refresh' : 'lock'} stretch disabled={ws.readOnly || anyRunning || !buildings.length} onclick={calcAll}>
      {allCurrent ? t('Calculate all again') : t('Calculate all houses')}
    </Button>
    <p class="cost">{$floorPlansAllowed ? t('2 credits per building · unchanged sections come from the cache for free') : t('Available from the Studio plan')}</p>
  </div>
  {/if}
  {#if building && basement}
  <BasementCard {building} level={-plan.floor} />
  <CellarSwitch {building} />
  {:else if building}
  {#if building && plan.floor === 0}<GroundFloorCard {building} />{/if}
  {#if building && plan.floor === 0}<CellarSwitch {building} />{/if}
  <!-- Ablauf von oben nach unten (Dok. 74 Stufe 5): Wohnungsteilung → Grundrisse berechnen → Bearbeiten; Umwelt als Gruppe -->
  <!-- unit division of this floor -->
  <div class="group">
    <span class="hk-group-title">{t('Unit division')}</span>
    <!-- große Zahl wie im Mockup: Wohnungen des Geschosses, daneben die Fläche -->
    <div class="big"><strong>{fp?.units.length ?? 0}</strong><span>{t('units')}</span><span class="big-a">{formatNumber(totalNia, 0)} m²</span></div>
    <ul class="mix">
      {#each mix as [type, e] (type)}
        <li>
          <span class="mix-sw" style:background={unitTypeColor(type, order)} aria-hidden="true"></span>
          <span class="mix-name">{t(type)}</span>
          <span class="mix-n hk-num">{e.n}×</span>
        </li>
      {/each}
    </ul>
    <Button size="small" variant="ghost" icon="refresh" loading={busy} disabled={ws.readOnly || (building.footprint.type !== 'polyline' && !pinwheel)} onclick={redivide}>{t('Divide again')}</Button>
  </div>

  <DetailedPlansCard {building} projectId={ws.projectId} readOnly={ws.readOnly} {order} />
  {#if pinwheel && officeFan}
    <p class="hint">{t('Office point house: four office units around the core. All units of a floor are edited together in the plan editor; moving a partition wall changes both units.')}</p>
  {:else if pinwheel}
    <!-- Windmühle (Dok. 69 §13): Editor, Fassade aus dem Grundriss und Umweltwerte je Fassade arbeiten mit Hausabschnitten (detailing.blocks) -->
    <p class="hint">{t('Point house as a pinwheel: one floor plan per unit, the four units together form the floor. Each unit can be edited in the plan editor; the facade from the floor plan and facade values in the card “Environment” are not available for point houses yet.')}</p>
  {:else}
    <PlanEditorCard {building} readOnly={ws.readOnly} />
  {/if}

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
    {#if building}<UseFiguresCard {building} />{/if}
    <div class="lib"><Button size="small" variant="ghost" icon="layout" onclick={() => (libraryOpen = true)}>{t('Floor plan library')}</Button></div>
    {#if !pinwheel}
      <Disclosure id="fp-env" icon="sun" title={t('Environment')} summary={envSummary}>
        <EnvironmentCard {building} projectId={ws.projectId} readOnly={ws.readOnly} bare />
      </Disclosure>
    {/if}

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
    </Disclosure>
  </div>
  {/if}
{/if}

<PatternLibrary bind:open={libraryOpen} />

<style>
  /* Website-Sprache (18.11.2026): Haus- und Geschosswahl als Segmentschiene (#EEEEEE, gewählt weiß mit violettem
     Ring), Häuser als Zeilen zwischen Haarlinien statt Kästen, Werte in Geist Mono Variable, Abschnitte mit Haarlinie. */
  .empty {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    padding: 8px 0;
    gap: 8px;
  }
  .empty-title {
    font-size: var(--ui-fs-titel);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.01em;
    color: var(--tinte);
  }
  .empty-text {
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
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
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  /* gewähltes Haus (der Plan ist daran ausgerichtet) */
  .houses button.on {
    background: var(--salbei-2);
    box-shadow: inset 2px 0 0 var(--zustand);
  }
  .houses button :global(svg) {
    color: var(--tinte-2);
    flex: none;
  }
  .houses .edited {
    font-size: var(--p-schrift-11);
    padding: 1px 6px;
    border-radius: var(--r-marke);
    background: var(--ui-warn-soft);
    color: var(--ui-warn);
  }
  @media (hover: hover) and (pointer: fine) {
  .houses button:hover {
    background: var(--salbei-2);
  }
}
  .houses button:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .house-name {
    font-weight: var(--p-gewicht-betont);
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
  /* Geschosse als Raster gleich breiter Felder in Mono (Mockup `.project-floor-list`): gewählt gefüllt – eine Zeile, nichts springt */
  .floors {
    display: grid;
    grid-template-columns: repeat(var(--n, 7), minmax(0, 1fr));
    gap: 2px;
    margin-bottom: 16px;
  }
  .floors button {
    height: var(--h-bedien);
    padding: 0 4px;
    border: 1px solid var(--hairline);
    border-radius: var(--r-knopf);
    background: var(--white);
    color: var(--slate);
    font: var(--p-gewicht-normal) var(--p-schrift-12) var(--font-family-mono);
    white-space: nowrap;
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus), color var(--p-dauer-bedien) var(--p-kurve-aus), border-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .floors button:hover { background: var(--frost); color: var(--ink); }
}
  .floors button.on { background: var(--zustand); border-color: var(--zustand); color: var(--auf-zustand); }
  @media (hover: hover) and (pointer: fine) {
  .floors button.on:hover { background: var(--zustand); border-color: var(--zustand); color: var(--auf-zustand); }
}
  .floors button:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .floor-head,
  .row-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .floor-head {
    margin-bottom: 8px;
  }
  /* Ansicht Plan / 3D: Zweitknopf klein (weiß, Haarlinie var(--fog-75)), „3D“ ist ein Kürzel */
  .sheet-toggle {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    height: var(--h-bedien);
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    padding: 0 10px;
    border-radius: var(--r-knopf-s);
    border: 1px solid var(--fog);
    background: var(--white);
    font-weight: var(--p-gewicht-betont);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .sheet-toggle:hover {
    background: var(--frost);
  }
}
  /* gedrückt (Plan aus, 3D an): Petrol gefüllt wie ein gewähltes Bedienelement */
  .sheet-toggle.on {
    background: var(--zustand);
    border-color: var(--zustand);
    color: var(--auf-zustand);
  }
  .sheet-toggle:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .group {
    display: flex;
    flex-direction: column;
    gap: 12px;
    padding: 16px 16px 0;
    margin: 16px -16px 0;
    border-top: 1px solid var(--fog);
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
  .big { display: flex; align-items: baseline; gap: 8px; margin: 2px 0 4px; }
  .big strong { font-size: var(--p-schrift-32); font-weight: var(--p-gewicht-betont); line-height: 1; letter-spacing: -0.02em; color: var(--ink); font-variant-numeric: tabular-nums; }
  .big span { font-size: var(--p-schrift-12); color: var(--ink-60); }
  .big .big-a { margin-left: auto; font: var(--p-schrift-11) var(--font-family-mono); }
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
    grid-template-columns: 14px 1fr auto;
    align-items: center;
    gap: 8px;
    font-size: var(--fs-wert);
    color: var(--tinte);
    padding: 4px 0;
    border-bottom: 1px solid var(--linie-2);
  }
  .mix li:last-child {
    border-bottom: 0;
  }
  .mix-n {
    color: var(--tinte-2);
  }
  .mix-sw {
    width: 14px;
    height: 14px;
    border: 1px solid color-mix(in srgb, var(--graphite-100) 18%, transparent);
  }
  .dot {
    width: 9px;
    height: 9px;
    border-radius: var(--r-balken);
    display: inline-block;
    flex-shrink: 0;
  }
  .unit-card {
    padding-top: 12px;
    margin-top: 12px;
    border-top: 1px solid var(--linie-2);
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .unit-title {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .rooms li {
    display: grid;
    grid-template-columns: 14px 1fr auto auto;
    align-items: center;
    gap: 8px;
    font-size: var(--fs-wert);
    color: var(--tinte);
    padding: 2px 0;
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
    gap: 8px;
    text-align: left;
    font-size: var(--ui-fs-1);
    color: var(--ui-warn-text);
    padding: 2px 0;
  }
  .rules {
    margin-top: 12px;
    padding-top: 12px;
    border-top: 1px solid var(--linie-2);
    border-bottom: 1px solid var(--linie-2);
  }
  .lib {
    margin-bottom: 8px;
  }
  .hint,
  .cost {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    line-height: var(--p-zeile-klein);
  }
  .cost {
    margin: 8px 0 0;
  }
</style>
