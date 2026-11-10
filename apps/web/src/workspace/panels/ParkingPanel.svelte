<script lang="ts">
  // Parking object settings: ground parking with layout, spot angle, drive aisle,
  // spot width/depth and max spots per middle row; parking house / underground / courtyard with storeys and area per spot.
  import Slider from '../../components/ui/Slider.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import Glyph from '../../components/ui/Glyph.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import { PARKING_ANGLES, PARKING_DEFAULTS, availableTypologies, minAisleWidth, type ParkingTypology } from '@plotra/engine/parking';
  import { getWorkspace } from '../../lib/workspace/context';
  import { groundParkingLayout, plannedGarageLayout } from '../../lib/workspace/parkingLayout';
  import { bestRamp } from '@plotra/engine/garage';
  import { t } from '../../lib/i18n/index.svelte';
  import { tooltip } from '../../lib/actions/tooltip';
  import { formatNumber } from '../../lib/util/math';
  import { polygonArea, polygonPerimeter, transformPoints } from '../../lib/util/geo';
  import type { PlotraObject, ParkingObject } from '../../lib/types';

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
  const angle = $derived(p.spotAngle ?? PARKING_DEFAULTS.spotAngle);
  // a garage planned by the generator counts the spots of its layout (per level × levels)
  const garage = $derived(!ground && p.garage ? p.garage : null);
  const perLevel = $derived(garage ? plannedGarageLayout(parking as PlotraObject).spots.length : 0);
  const levels = $derived(Math.max(1, Math.round(p.numberOfStoreys ?? 1)));
  const spots = $derived(
    ground ? (layout?.spotCount ?? 0) : garage ? perLevel * levels : Math.round((area * (p.numberOfStoreys ?? 1)) / Math.max(1, p.areaPerParkingSpot ?? 25))
  );
  const required = $derived(ws.objects.reduce((s, o) => s + (o.type === 'parking' ? Number((o as ParkingObject).properties.requiredSpots ?? 0) : 0), 0));
  const providedAll = $derived(
    ws.objects.reduce((s, o) => {
      if (o.type !== 'parking') return s;
      const q = (o as ParkingObject).properties;
      if (q.type === 'ground-parking') return s + groundParkingLayout(o).spotCount;
      if (q.garage) return s + plannedGarageLayout(o).spots.length * Math.max(1, Math.round(q.numberOfStoreys ?? 1));
      return s + Math.round((polygonArea(o.footprint.polygon) * (q.numberOfStoreys ?? 1)) / Math.max(1, q.areaPerParkingSpot ?? 25));
    }, 0)
  );

  /** place the ramp where it costs the fewest spots */
  function autoRamp() {
    if (!garage) return;
    const t0 = parking.transformation;
    const toW = (q: { x: number; y: number }[]) => transformPoints(q, t0);
    const r = bestRamp(world, garage.cores.map(toW), [], { spotWidth: p.spotWidth, spotDepth: p.spotDepth, aisleWidth: p.aisleWidth });
    if (!r.ramp) return;
    const rel = r.ramp.map((q) => ({ x: +(q.x - t0.position.x).toFixed(3), y: +(q.y - t0.position.y).toFixed(3) }));
    set({ garage: { ...garage, ramp: rel, spotsPerLevel: r.spots } });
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
  /** picking an angle also sets the spot depth and aisle of that angle */
  function setAngle(a: number) {
    const e = PARKING_ANGLES.find((x) => x.spotAngle === a);
    if (e) set({ spotAngle: e.spotAngle, spotDepth: e.spotDepth, aisleWidth: e.aisleWidth });
  }
</script>

<div class="parking">
  <p class="muted small">{t('An area designated for parking. The number of spaces depends on the area, the number of levels, and the area per parking spot.')}</p>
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
      <div class="row">
        <span class="lbl" use:tooltip={{ text: t('Spot angle'), description: t('Angle between the spots and the drive aisle. Angled spots need a one-way aisle.') }}><Glyph kind="spot" value={angle} size={18} />{t('Spot angle')}</span>
        <div class="chips" role="radiogroup" aria-label={t('Spot angle')}>
          {#each PARKING_ANGLES as a (a.spotAngle)}
            <button role="radio" aria-checked={angle === a.spotAngle} class:on={angle === a.spotAngle} disabled={locked} onclick={() => setAngle(a.spotAngle)}><Glyph kind="spot" value={a.spotAngle} size={18} /><span>{a.spotAngle}°</span></button>
          {/each}
        </div>
      </div>
      <Slider icon="aisle" label={t('Drive aisle width')} unit="m" value={Math.max(p.aisleWidth ?? PARKING_DEFAULTS.aisleWidth, minAisleWidth(angle))} min={minAisleWidth(angle)} max={10} step={0.1} decimals={1} disabled={locked} onchange={(v) => set({ aisleWidth: v })} />
      <Slider icon="spot-width" label={t('Spot width')} unit="m" value={p.spotWidth ?? PARKING_DEFAULTS.spotWidth} min={2} max={4} step={0.1} decimals={1} disabled={locked} onchange={(v) => set({ spotWidth: v })} />
      <Slider icon="spot-depth" label={t('Spot depth')} unit="m" value={p.spotDepth ?? PARKING_DEFAULTS.spotDepth} min={4} max={7} step={0.1} decimals={1} disabled={locked} onchange={(v) => set({ spotDepth: v })} />
      <Slider label={t('Max spots per middle row (0 = no limit)')} value={p.maxSpotsPerRow ?? 0} min={0} max={50} step={1} decimals={0} disabled={locked} onchange={(v) => set({ maxSpotsPerRow: v > 0 ? v : null })} />
    {/if}
  {:else}
    <Slider icon="floors" label={t('Number of storeys')} value={p.numberOfStoreys ?? 1} min={1} max={10} step={1} decimals={0} disabled={locked} onchange={(v) => set({ numberOfStoreys: v })} />
    {#if garage}
      <div class="garage">
        <div class="kv"><span>{t('Spots per level')}</span><b>{formatNumber(perLevel, 0)}</b></div>
        <div class="kv"><span>{t('Basement levels')}</span><b>{levels}</b></div>
        <div class="kv"><span>{t('Spots in the garage')}</span><b>{formatNumber(spots, 0)}</b></div>
        {#if required > 0}
          <div class="kv"><span>{t('Required (all parking)')}</span><b>{formatNumber(required, 0)}</b></div>
          <div class="kv" class:short={providedAll < required}><span>{t('Provided − required')}</span><b>{providedAll - required > 0 ? '+' : ''}{formatNumber(providedAll - required, 0)}</b></div>
        {/if}
      </div>
      <p class="muted small">{t('Move the ramp with its grip in the underground view; it snaps to the garage edge.')}</p>
      <button class="link" disabled={locked} onclick={autoRamp}>{t('Place ramp automatically')}</button>
    {:else}
      <Slider icon="area" label={t('Area per parking spot')} unit="m²" value={p.areaPerParkingSpot ?? 25} min={10} max={40} step={1} decimals={0} disabled={locked} onchange={(v) => set({ areaPerParkingSpot: v })} />
    {/if}
  {/if}
  <div class="info">
    <span title={t('Parking spots: {n}', { n: formatNumber(spots, 0) })}><Icon name="car" size={16} /><b class="hk-num">{formatNumber(spots, 0)}</b></span>
    <span title={t('Area: {value} m²', { value: formatNumber(area, 0) })}><Icon name="area" size={16} /><b class="hk-num">{formatNumber(area, 0)}</b> <span class="hk-unit">m²</span></span>
    <span title={t('Circumference: {value} m', { value: formatNumber(circumference, 0) })}><Icon name="dimension" size={16} /><b class="hk-num">{formatNumber(circumference, 0)}</b> <span class="hk-unit">m</span></span>
  </div>
</div>

<style>
  .parking {
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
  }
  .lbl {
    font-size: var(--fs-sm);
    color: var(--grey-700);
  }
  .chips {
    display: flex;
    gap: 2px;
    background: var(--grey-100);
    border-radius: var(--radius-sm);
    padding: 2px;
  }
  .chips button {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    gap: 1px;
    font-size: 11px;
    font-variant-numeric: tabular-nums;
    padding: 3px 6px;
    border-radius: var(--radius-xs);
    color: var(--grey-600);
  }
  .chips button.on {
    background: var(--white);
    color: var(--grey-900);
    box-shadow: var(--shadow-sm);
  }
  .info {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    background: var(--grey-100);
    border-radius: var(--radius-sm);
    padding: 0.5rem 0.75rem;
    font-size: var(--fs-xs);
    color: var(--grey-600);
    width: max-content;
  }
  .info > span {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .info b {
    font-weight: 600;
    color: var(--ui-text);
  }
  .lbl {
    display: inline-flex;
    align-items: center;
    gap: 8px;
  }
  .muted {
    color: var(--grey-500);
  }
  .garage {
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    background: var(--grey-100);
    border-radius: var(--radius-sm);
    padding: 0.5rem 0.75rem;
    font-size: var(--fs-sm);
  }
  .kv {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
    color: var(--grey-700);
  }
  .kv.short b {
    color: var(--red-600, #c0392b);
  }
  .link {
    align-self: flex-start;
    font-size: var(--fs-sm);
    color: var(--green-700, #2c7a6e);
    text-decoration: underline;
  }
  .small {
    font-size: var(--fs-xs);
  }
</style>
