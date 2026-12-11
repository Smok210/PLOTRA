<script lang="ts">
  // Parking object settings: ground parking with layout, spot angle, drive aisle,
  // spot width/depth and max spots per middle row; parking house / underground / courtyard with storeys and area per spot.
  import Disclosure from '../../components/ui/Disclosure.svelte';
  import Slider from '../../components/ui/Slider.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import Glyph from '../../components/ui/Glyph.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import { PARKING_ANGLES, PARKING_DEFAULTS, availableTypologies, minAisleWidth, type ParkingTypology } from '@plotra/engine/parking';
  import { getWorkspace } from '../../lib/workspace/context';
  import { groundParkingLayout, plannedGarageLevels, streetEdgesOf } from '../../lib/workspace/parkingLayout';
  import { GARAGE_ARRANGEMENTS, bestRamp, garageArrangements, garageLayout, garageSizeProps, rampOnStreet } from '@plotra/engine/garage';
  import { t } from '../../lib/i18n/index.svelte';
  import { tooltip } from '../../lib/actions/tooltip';
  import { formatNumber } from '../../lib/util/math';
  import { polygonArea, polygonPerimeter, transformPoints } from '../../lib/util/geo';
  import type { BuildingObject, PlotraObject, ParkingObject } from '../../lib/types';
  import { planEditor } from '../../lib/workspace/planEditor.svelte';
  import { garageIdUnder } from '../../lib/workspace/basementPlan';
  import { planSpotDelta } from '../../lib/workspace/planSpots.svelte';

  let { parking }: { parking: ParkingObject } = $props();
  const ws = getWorkspace();
  const p = $derived(parking.properties);
  const ground = $derived(p.type === 'ground-parking');
  const locked = $derived(!!p.isLocked || ws.readOnly);
  const world = $derived(transformPoints(parking.footprint.polygon, parking.transformation));
  const area = $derived(polygonArea(parking.footprint.polygon));
  const circumference = $derived(polygonPerimeter(parking.footprint.polygon));
  const layout = $derived(ground ? groundParkingLayout(parking as PlotraObject) : null);
  const layoutProps = $derived({ spotWidth: p.spotWidth, spotDepth: p.spotDepth, aisleWidth: p.aisleWidth, maxSpotsPerRow: p.maxSpotsPerRow, spotAngle: p.spotAngle, typology: p.typology ?? null });
  const typologies = $derived(ground ? availableTypologies(world, layoutProps) : { available: [], automatic: null });
  // shown typology: the chosen one if it is available, else the automatic one
  const typology = $derived<ParkingTypology | null>(p.typology && typologies.available.includes(p.typology) ? p.typology : typologies.automatic);
  // Tiefgarage: eigener Winkel (garage.angle), leer = automatisch – jeder Abschnitt wählt seinen Winkel (Nutzer 02.12.2026)
  const angle = $derived(p.garage && !ground ? (p.garage.angle ?? 90) : (p.spotAngle ?? PARKING_DEFAULTS.spotAngle));
  const autoAngle = $derived(!ground && !!p.garage && p.garage.angle == null);
  // a garage planned by the generator counts the spots of its layout (per level × levels)
  const garage = $derived(!ground && p.garage ? p.garage : null);
  // per level: the full layout (deeper levels); the 1st basement loses the spots under the cellar zone (= UG plan)
  const garageLv = $derived(garage ? plannedGarageLevels(parking as PlotraObject, ws.objects) : null);
  const perLevel = $derived(garageLv?.rest.spots.length ?? 0);
  const levels = $derived(Math.max(1, Math.round(p.numberOfStoreys ?? 1)));
  // im UG-Grundriss bearbeitete Stellplätze (Zugang/Abgang je Haus) der Tiefgarage unter dem Haus zurechnen (Nutzer 10.12.2026)
  const editedDelta = $derived.by(() => {
    const m = new Map<string, number>();
    for (const o of ws.objects) {
      if (o.type !== 'building') continue;
      const d = planSpotDelta(o as BuildingObject, ws.objects);
      if (!d) continue;
      const g = garageIdUnder(o as BuildingObject, ws.objects);
      if (g) m.set(g, (m.get(g) ?? 0) + d);
    }
    return m;
  });
  const garageDelta = $derived(garage ? (editedDelta.get(parking.id) ?? 0) : 0);
  /** Stellplätze dieser Garage im UG-Grundriss bearbeitet (Hinweis „bearbeitet“; die Zahl folgt dem Plan auch ohne Bearbeitung) */
  const garageEdited = $derived(garage && ws.objects.some((o) => o.type === 'building' && planEditor.spotDelta(o.id) !== 0 && garageIdUnder(o as BuildingObject, ws.objects) === parking.id));
  const spots = $derived(
    ground ? (layout?.spotCount ?? 0) : garage ? Math.max(0, (garageLv?.spots ?? 0) + garageDelta) : Math.round((area * (p.numberOfStoreys ?? 1)) / Math.max(1, p.areaPerParkingSpot ?? 25))
  );
  const required = $derived(ws.objects.reduce((s, o) => s + (o.type === 'parking' ? Number((o as ParkingObject).properties.requiredSpots ?? 0) : 0), 0));
  // Herleitung des Bedarfs nach Ortsrecht (vom Generator am ersten Parkobjekt der Zone abgelegt)
  const demands = $derived(ws.objects.flatMap((o) => (o.type === 'parking' && (o as ParkingObject).properties.demand ? [(o as ParkingObject).properties.demand!] : [])));
  const providedAll = $derived(
    ws.objects.reduce((s, o) => {
      if (o.type !== 'parking') return s;
      const q = (o as ParkingObject).properties;
      if (q.type === 'ground-parking') return s + groundParkingLayout(o).spotCount;
      if (q.garage) return s + (plannedGarageLevels(o, ws.objects)?.spots ?? 0);
      return s + Math.round((polygonArea(o.footprint.polygon) * (q.numberOfStoreys ?? 1)) / Math.max(1, q.areaPerParkingSpot ?? 25));
    }, 0) + [...editedDelta.values()].reduce((a, b) => a + b, 0)
  );

  /** place the ramp where it costs the fewest spots – only at a street edge (Zufahrt aus dem Straßenraum) */
  function autoRamp() {
    if (!garage) return;
    const t0 = parking.transformation;
    const toW = (q: { x: number; y: number }[]) => transformPoints(q, t0);
    const r = bestRamp(world, garage.cores.map(toW), streetEdgesOf(ws.objects), { ...garageSizeProps(p), arrangement: garage.arrangement ?? null, land: garage.land ?? null, maxSpotsPerRow: p.maxSpotsPerRow ?? null, spotAngle: garage.angle ?? null });
    if (!r.ramp) return;
    const rel = r.ramp.map((q) => ({ x: +(q.x - t0.position.x).toFixed(3), y: +(q.y - t0.position.y).toFixed(3) }));
    set({ garage: { ...garage, ramp: rel, spotsPerLevel: r.spots } });
  }

  // Aufstellung der Tiefgarage (Nutzer 20.11.2026): senkrecht oder schräg, Fahrgassen längs oder quer zur langen Seite –
  // jede mit ihrer Platzzahl je Ebene; „Automatisch“ nimmt die mit den meisten Plätzen
  const arrangementInfo = $derived.by(() => {
    if (!garage) return { list: [], auto: null as ReturnType<typeof garageLayout> | null };
    const t0 = parking.transformation;
    const ramp = garage.ramp ? transformPoints(garage.ramp, t0) : null;
    const cores = garage.cores.map((k) => transformPoints(k, t0));
    const props = { ...garageSizeProps(p), land: garage.land ?? null, maxSpotsPerRow: p.maxSpotsPerRow ?? null, spotAngle: garage.angle ?? null };
    // Aufstellungen des gewählten Stellplatzwinkels (Fahrgassen längs oder quer); Winkel „Automatisch“: alle
    const all = garageArrangements(world, cores, ramp, props);
    const own = garage.angle == null ? all : all.filter((a) => a.angle === garage.angle);
    return { list: own.length ? own : all, auto: garageLayout(world, cores, ramp, props) };
  });
  const arrangements = $derived(arrangementInfo.list);
  const autoKey = $derived(arrangementInfo.auto?.arrangement ?? null);
  // Zufahrt nur aus dem Straßenraum: liegt die gespeicherte Rampe an einer Kante ohne Straße (Nachbargrundstück)?
  const rampOffStreet = $derived(!!garage?.ramp && !rampOnStreet(transformPoints(garage.ramp, parking.transformation), streetEdgesOf(ws.objects)));
  const autoN = $derived(arrangementInfo.auto?.spots.length ?? 0);
  const bestN = $derived(Math.max(0, ...arrangements.map((a) => a.spots)));
  function setArrangement(key: string | null) {
    if (!garage) return;
    const n = key ? (arrangements.find((a) => a.key === key)?.spots ?? garage.spotsPerLevel) : autoN;
    set({ garage: { ...garage, arrangement: key, spotsPerLevel: n } });
  }

  const TYPO: Record<ParkingTypology, { label: string; tooltip: string }> = {
    perimeter: { label: 'Perimeter', tooltip: 'A row along every edge with a drive aisle inside it, and double rows in the middle.' },
    'double-rows': { label: 'Double rows', tooltip: 'Back-to-back rows with drive aisles between them that open onto the sides.' },
    'single-row': { label: 'Single row', tooltip: 'One row of spots along the long side, reached from outside the area.' },
    parallel: { label: 'Parallel', tooltip: 'Kerbside spots of 2 × 6 m parallel to the long side, as along a street.' }
  };

  function set(patch: Partial<ParkingObject['properties']>) {
    ws.update(parking.id, (x) => ({ ...x, properties: { ...x.properties, ...patch } }) as PlotraObject);
  }
  /** picking an angle also sets the spot depth and aisle of that angle; a garage then chooses its aisles automatically at that angle */
  function setAngle(a: number) {
    const e = PARKING_ANGLES.find((x) => x.spotAngle === a);
    if (!e) return;
    if (garage) {
      const keepArr = garage.arrangement && Number(garage.arrangement.split('-')[0]) === a;
      set({ spotDepth: e.spotDepth, aisleWidth: e.aisleWidth, garage: { ...garage, angle: a, ...(keepArr ? {} : { arrangement: null }) } });
    } else set({ spotAngle: e.spotAngle, spotDepth: e.spotDepth, aisleWidth: e.aisleWidth });
  }
  /** Tiefgarage: Winkel automatisch – jeder Abschnitt wählt seinen eigenen */
  function setAutoAngle() {
    if (!garage) return;
    const d = PARKING_ANGLES.find((x) => x.spotAngle === 90)!;
    set({ spotDepth: d.spotDepth, aisleWidth: Math.max(p.aisleWidth ?? 0, minAisleWidth(90)), garage: { ...garage, angle: null, arrangement: null } });
  }
  // Maßstufe der Tiefgarage (Dok. 116, Nutzer 10.12.2026): Mindestmaß des Landes, Empfehlung, Komfort oder eigene Maße; leer = Empfehlung
  type SizeLevel = 'min' | 'standard' | 'comfort' | 'custom';
  const LEVELS: { key: SizeLevel; label: string; tip: string }[] = [
    { key: 'min', label: 'Legal minimum', tip: 'Smallest spots and aisles the state garage regulation allows (e.g. 2.30 m spots with a 6.50 m aisle).' },
    { key: 'standard', label: 'Recommended', tip: 'Market standard: 2.50 × 5.00 m spots, aisle at least 6.00 m; spots next to a wall or column 0.10 m wider per side.' },
    { key: 'comfort', label: 'Comfort', tip: 'EAR comfort sizes: 2.70 × 5.20 m spots, aisle at least 6.50 m; 2.85 m next to a wall or column, 2.90 m between two.' },
    { key: 'custom', label: 'Custom', tip: 'Spot width, depth and aisle set by hand; never below the state regulation.' }
  ];
  const level = $derived<SizeLevel>(garage ? (garage.sizeLevel ?? 'standard') : 'custom');
  const gsize = $derived(garage ? garageSizeProps(p) : null);
  function setLevel(l: SizeLevel) {
    if (!garage) return;
    // „Eigene“: mit den Maßen der bisherigen Stufe beginnen
    set({ ...(l === 'custom' && gsize ? { spotWidth: gsize.spotWidth, spotDepth: gsize.spotDepth, aisleWidth: gsize.aisleWidth } : {}), garage: { ...garage, sizeLevel: l } });
  }
  /** ein Regler verstellt: bei einer Stufe wird daraus „Eigene“ mit den Maßen der Stufe als Ausgang */
  function setSize(patch: Partial<ParkingObject['properties']>) {
    if (garage && level !== 'custom' && gsize) set({ spotWidth: gsize.spotWidth, spotDepth: gsize.spotDepth, aisleWidth: gsize.aisleWidth, ...patch, garage: { ...garage, sizeLevel: 'custom' } });
    else set(patch);
  }
  // Winkel der Tiefgarage: die Aufstellungen der Engine (90°, 75°, 60°, 45°); ebenerdig alle Winkel des Parken-Tools
  const GARAGE_ANGLES = new Set<number>(GARAGE_ARRANGEMENTS.map((k) => k.angle));
  const angles = $derived(garage ? PARKING_ANGLES.filter((a) => GARAGE_ANGLES.has(a.spotAngle)) : PARKING_ANGLES);
</script>

{#snippet sizes()}
      <!-- Stellplatzmaße in einer Gruppe (Dok. 74 Stufe 3): Winkel, Gasse, Breite, Tiefe, Reihenlänge -->
      <Disclosure id="pk-sizes" icon="spot-width" title={t('Spot sizes')} summary={`${autoAngle ? t('Automatic') : `${angle}°`} · ${formatNumber(gsize?.spotWidth ?? p.spotWidth ?? PARKING_DEFAULTS.spotWidth, 2)} × ${formatNumber(gsize?.spotDepth ?? p.spotDepth ?? PARKING_DEFAULTS.spotDepth, 2)} m`}>
      {#if garage}
        <div class="row">
          <span class="lbl" use:tooltip={{ text: t('Size standard'), description: t('Spot and aisle sizes from the garage regulation of the state and the EAR recommendations. Spots next to a wall, core or column get the wider size of bounded spots.') }}>{t('Size standard')}</span>
          <div class="chips" role="radiogroup" aria-label={t('Size standard')}>
            {#each LEVELS as l (l.key)}
              <button role="radio" aria-checked={level === l.key} class:on={level === l.key} disabled={locked} onclick={() => setLevel(l.key)} use:tooltip={{ text: t(l.label), description: t(l.tip) }}><span>{t(l.label)}</span></button>
            {/each}
          </div>
        </div>
        {#if gsize?.edgeWidths}<p class="muted small">{t('Next to a wall or column {one} m, between two {both} m', { one: formatNumber(gsize.edgeWidths.one, 2), both: formatNumber(gsize.edgeWidths.both, 2) })}{#if gsize.edgeWidths.end} · {t('end spot at the wall {e} m', { e: formatNumber(gsize.edgeWidths.end, 2) })}{/if}{#if gsize.sizeVariants?.length}{#if gsize.sizeVariants.every((v) => v.spotWidth === gsize.spotWidth)} · {t('aisle {a} or {b} m, whichever gives more spots', { a: formatNumber(gsize.aisleWidth ?? 6, 2), b: gsize.sizeVariants.map((v) => formatNumber(v.aisleWidth, 2)).join(' / ') })}{:else} · {t('spot/aisle {pairs} m calculated, whichever gives more spots', { pairs: [{ spotWidth: gsize.spotWidth ?? 2.5, aisleWidth: gsize.aisleWidth ?? 6.5 }, ...gsize.sizeVariants].map((v) => `${formatNumber(v.spotWidth, 2)}/${formatNumber(v.aisleWidth, 2)}`).join(', ') })}{/if}{/if}</p>{/if}
        <div class="row">
          <span class="lbl" use:tooltip={{ text: t('Column grid'), description: t('Columns in the joint after every three spots, set back from the aisle (short span). Spots next to a column get the wider size of bounded spots. Without columns the spot count is optimistic.') }}>{t('Column grid')}</span>
          <div class="chips" role="radiogroup" aria-label={t('Column grid')}>
            {#each [{ key: 'short', label: 'Short span' }, { key: 'none', label: 'Without' }] as c (c.key)}
              <button role="radio" aria-checked={(garage.columns ?? 'short') === c.key} class:on={(garage.columns ?? 'short') === c.key} disabled={locked} onclick={() => set({ garage: { ...garage, columns: c.key as 'short' | 'none' } })}><span>{t(c.label)}</span></button>
            {/each}
          </div>
        </div>
      {/if}
      <div class="row">
        <span class="lbl" use:tooltip={{ text: t('Spot angle'), description: t('Angle between the spots and the drive aisle. Angled spots need a one-way aisle.') }}><Glyph kind="spot" value={angle} size={18} />{t('Spot angle')}</span>
        <div class="chips" role="radiogroup" aria-label={t('Spot angle')}>
          {#if garage}
            <button role="radio" aria-checked={autoAngle} class:on={autoAngle} disabled={locked} onclick={setAutoAngle} use:tooltip={{ text: t('Automatic'), description: t('Each section of the garage chooses the angle with the most spots.') }}><span>{t('Auto')}</span></button>
          {/if}
          {#each angles as a (a.spotAngle)}
            <button role="radio" aria-checked={!autoAngle && angle === a.spotAngle} class:on={!autoAngle && angle === a.spotAngle} disabled={locked} onclick={() => setAngle(a.spotAngle)}><Glyph kind="spot" value={a.spotAngle} size={18} /><span>{a.spotAngle}°</span></button>
          {/each}
        </div>
      </div>
      {#if gsize && angle === 90}
        <Slider label={t('Drive aisle width')} unit="m" value={gsize.aisleWidth ?? 6} min={5} max={10} step={0.05} decimals={2} disabled={locked} onchange={(v) => setSize({ aisleWidth: v })} />
      {:else}
        <Slider label={t('Drive aisle width')} unit="m" value={Math.max(p.aisleWidth ?? PARKING_DEFAULTS.aisleWidth, minAisleWidth(angle))} min={minAisleWidth(angle)} max={10} step={0.1} decimals={1} disabled={locked} onchange={(v) => setSize({ aisleWidth: v })} />
      {/if}
      <Slider label={t('Spot width')} unit="m" value={gsize?.spotWidth ?? p.spotWidth ?? PARKING_DEFAULTS.spotWidth} min={2} max={4} step={0.05} decimals={2} disabled={locked} onchange={(v) => setSize({ spotWidth: v })} />
      <Slider label={t('Spot depth')} unit="m" value={gsize?.spotDepth ?? p.spotDepth ?? PARKING_DEFAULTS.spotDepth} min={4} max={7} step={0.05} decimals={2} disabled={locked} onchange={(v) => setSize({ spotDepth: v })} />
      <Slider label={t('Max spots per middle row (0 = no limit)')} value={p.maxSpotsPerRow ?? 0} min={0} max={50} step={1} decimals={0} disabled={locked} onchange={(v) => set({ maxSpotsPerRow: v > 0 ? v : null })} />
      </Disclosure>
{/snippet}

<div class="parking">
  {#if ground}
    {#if typologies.available.length > 1 && typology}
      <div class="row" use:tooltip={{ text: t(TYPO[typology].label), description: t(TYPO[typology].tooltip) }}>
        <SegmentedControl
          label={t('Layout')}
          value={typology}
          onchange={(v) => set({ typology: v })}
          options={typologies.available.map((v) => ({ value: v, label: t(TYPO[v].label) }))}
        />
      </div>
    {/if}
    {#if typology !== 'parallel'}
      {@render sizes()}
    {/if}
  {:else}
    <Slider label={t('Number of storeys')} value={p.numberOfStoreys ?? 1} min={1} max={10} step={1} decimals={0} disabled={locked} onchange={(v) => set({ numberOfStoreys: v })} />
    {#if garage}
      <!-- dieselben Stellplatzparameter wie das Parken-Tool (Nutzer 02.12.2026) -->
      {@render sizes()}
      <div class="garage">
        <div class="kv"><span>{t('Spots per level')}</span><b>{formatNumber(perLevel, 0)}</b></div>
        <div class="kv"><span>{t('Basement levels')}</span><b>{levels}</b></div>
        <div class="kv"><span>{t('Spots in the garage')}</span><b>{formatNumber(spots, 0)}{#if garageEdited}<span class="ed"> · {t('edited')}</span>{/if}</b></div>
        {#if required > 0}
          <div class="kv"><span>{t('Required (all parking)')}</span><b>{formatNumber(required, 0)}</b></div>
          {#each demands as d (d.ruleId)}
            <div class="kv sub"><span>{t('Demand by {rule}', { rule: d.ruleName })}</span><b>{formatNumber(d.required, 0)}</b></div>
            {#each d.steps.filter((s) => s.kind !== 'cap') as s (s.id)}
              <div class="kv sub"><span>{s.kind === 'base' ? t('Base figure') : s.label}{s.pct !== undefined && s.kind !== 'base' ? ` (${formatNumber(s.pct, 0)} %)` : ''}</span><b>{s.kind === 'base' ? '' : s.delta > 0 ? '+' : '−'}{formatNumber(Math.abs(s.kind === 'base' ? s.spots : s.delta), 1)}</b></div>
            {/each}
          {/each}
          <div class="kv" class:short={providedAll < required}><span>{t('Provided − required')}</span><b>{providedAll - required > 0 ? '+' : ''}{formatNumber(providedAll - required, 0)}</b></div>
        {/if}
      </div>
      {#if arrangements.length}
        <div class="arr" role="radiogroup" aria-label={t('Spot arrangement')}>
          <span class="lbl" use:tooltip={{ text: t('Spot arrangement'), description: t('Perpendicular or angled spots, drive aisles along or across the long side. Angled spots need one-way aisles. The figure is the number of spots per level.') }}>{t('Spot arrangement')}</span>
          <button role="radio" class="opt" aria-checked={!garage.arrangement} class:on={!garage.arrangement} disabled={locked} onclick={() => setArrangement(null)}>
            <span class="name">{t('Automatic')}{#if autoKey && autoKey.includes('+')}<span class="muted"> · {t('two areas')}</span>{:else if autoKey && autoKey !== 'ring'}<span class="muted"> · {autoKey.split('-')[0]}° {autoKey.endsWith('long') ? t('along') : t('across')}</span>{/if}</span>
            <b class="hk-num">{formatNumber(autoN, 0)}</b>
          </button>
          {#each arrangements as a (a.key)}
            <button role="radio" class="opt" aria-checked={garage.arrangement === a.key} class:on={garage.arrangement === a.key} class:best={a.spots === bestN && a.spots > 0} disabled={locked || a.spots === 0} onclick={() => setArrangement(a.key)}>
              <span class="name"><Glyph kind="spot" value={a.angle} size={16} /><span>{a.key === 'netz' ? t('Aisle network') : `${a.angle}° · ${a.dir === 'long' ? t('aisles along the long side') : t('aisles across')}`}<span class="sub">{a.key === 'netz' ? `${t('two-way, ramp into an aisle')} · ` : ''}{t('aisle {m} m', { m: formatNumber(a.aisle, 2) })}{a.angle < 90 ? ` · ${t('one-way')}` : ''}{a.deadEnds ? ` · ${t('{n} dead end(s)', { n: a.deadEnds })}` : ''}</span></span></span>
              <b class="hk-num">{formatNumber(a.spots, 0)}</b>
            </button>
          {/each}
        </div>
      {/if}
      {#if garageLv && (garageLv.rest.deadEnds ?? 0) > 0}<p class="muted small">{t('{n} drive aisle(s) are reached from one end only (dead end): provide a turning area at the end.', { n: garageLv.rest.deadEnds ?? 0 })}</p>{/if}
      {#if garageLv && garageLv.displaced > 0}<p class="muted small">{t('{n} parking spaces of the garage layout give way to the cellar zone here.', { n: garageLv.displaced })}</p>{/if}
      {#if rampOffStreet}<p class="small warn">{t('The ramp does not start at a street – the access would cross a neighbouring plot. Place it automatically or move it to a street edge.')}</p>{/if}
      <p class="muted small">{t('Move the ramp with its grip in the underground view; it snaps to the garage edge.')}</p>
      <button class="link" disabled={locked} onclick={autoRamp}>{t('Place ramp automatically')}</button>
    {:else}
      <Slider label={t('Area per parking spot')} unit="m²" value={p.areaPerParkingSpot ?? 25} min={10} max={40} step={1} decimals={0} disabled={locked} onchange={(v) => set({ areaPerParkingSpot: v })} />
    {/if}
  {/if}
  <div class="info">
    <span title={t('Parking spots: {n}', { n: formatNumber(spots, 0) })}><Icon name="car" size={16} /><b class="hk-num">{formatNumber(spots, 0)}</b></span>
    <span title={t('Area: {value} m²', { value: formatNumber(area, 0) })}><Icon name="area" size={16} /><b class="hk-num">{formatNumber(area, 0)}</b> <span class="hk-unit">m²</span></span>
    <span title={t('Circumference: {value} m', { value: formatNumber(circumference, 0) })}><Icon name="dimension" size={16} /><b class="hk-num">{formatNumber(circumference, 0)}</b> <span class="hk-unit">m</span></span>
  </div>
</div>

<style>
  .ed { font-weight: 400; color: var(--tinte-2); }
  /* Website-Sprache (18.11.2026): Winkelwahl als Segmentschiene, Garagenwerte als Wertzeilen (Geist Mono Variable), keine Kästen. */
  .parking {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .lbl {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: var(--fs-ui);
    color: var(--tinte);
  }
  .chips {
    display: flex;
    gap: 0;
    background: var(--segment);
    border-radius: var(--r-knopf);
    padding: 2px;
  }
  .chips button {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    gap: 1px;
    font: var(--p-gewicht-betont) var(--p-schrift-12) var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    padding: 2px 6px;
    border-radius: var(--r-knopf);
    color: var(--tinte-2);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus), color var(--p-dauer-bedien) var(--p-kurve-aus), box-shadow var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .chips button:hover:not(:disabled) {
    color: var(--tinte);
  }
}
  .chips button.on {
    background: var(--white);
    color: var(--tinte);
    box-shadow: var(--wahl-kante);
  }
  .chips button:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .info {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    padding-top: 12px;
    border-top: 1px solid var(--linie-2);
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .info > span {
    display: inline-flex;
    align-items: center;
    gap: 4px;
  }
  .info b {
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .muted {
    color: var(--tinte-2);
  }
  .garage {
    display: flex;
    flex-direction: column;
    font-size: var(--fs-wert);
  }
  .kv {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 8px 0;
    border-bottom: 1px solid var(--linie-2);
    color: var(--tinte-2);
  }
  .kv:last-child {
    border-bottom: 0;
  }
  .kv b {
    font: 500 var(--fs-wert) var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    color: var(--tinte);
  }
  .kv.short b {
    color: var(--ui-danger);
  }
  .link {
    align-self: flex-start;
    font-size: var(--fs-wert);
    font-weight: var(--p-gewicht-betont);
    color: var(--v-500);
  }
  @media (hover: hover) and (pointer: fine) {
  .link:hover:not(:disabled) {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
}
  .link:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
    border-radius: var(--r-marke);
  }
  .small {
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
  }
  .arr {
    display: flex;
    flex-direction: column;
    gap: 1px;
  }
  .arr .lbl {
    margin-bottom: 4px;
  }
  .opt {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 4px 8px;
    border-radius: var(--r-knopf-s);
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    text-align: left;
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus), color var(--p-dauer-bedien) var(--p-kurve-aus), box-shadow var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .opt .name {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .opt b {
    font: 500 var(--fs-wert) var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    color: var(--tinte);
  }
  .opt .sub {
    display: block;
    font-size: var(--p-schrift-11);
    color: var(--tinte-2);
  }
  .opt.best b {
    color: var(--v-500);
  }
  @media (hover: hover) and (pointer: fine) {
  .opt:hover:not(:disabled) {
    background: var(--segment);
    color: var(--tinte);
  }
}
  .opt.on {
    background: var(--white);
    color: var(--tinte);
    box-shadow: var(--wahl-kante);
  }
  .opt:disabled {
    opacity: 0.45;
  }
  .opt:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .warn {
    color: var(--ui-danger);
  }
  .kv.sub {
    padding-left: 12px;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
</style>
