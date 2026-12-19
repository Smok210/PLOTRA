<script lang="ts">
  // Grundstücks-Steckbrief im rechten Panel (Nutzer 17.12.2026): vor dem ersten Baukörper zeigt das Panel, was Plotra über das
  // Grundstück schon weiß – Potenzial (Überschlag), Planungsrecht, Grundstück, Umgebung und Risiken – statt nur der Fläche.
  // Links stehen die Karten (was ich sehe), rechts die Fakten (was es bedeutet); das Kartensymbol je Abschnitt schaltet die passende
  // Karte links ein. Fehlende Werte bleiben als Zeile mit Grund stehen, damit das Panel beim Nachladen nicht springt.
  import KpiGrid, { type Kpi } from '../../components/panel/KpiGrid.svelte';
  import PanelSection from '../../components/panel/PanelSection.svelte';
  import Rows from '../../components/panel/Rows.svelte';
  import Row from '../../components/panel/Row.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { bplan } from '../../lib/workspace/bplan.svelte';
  import { siteMap } from '../../lib/workspace/siteMap.svelte';
  import { siteAnalysis } from '../../lib/workspace/siteAnalysis.svelte';
  import { suitability } from '../../lib/workspace/suitability.svelte';
  import { surroundingsOf } from '../../lib/workspace/bplanCompare';
  import { roman } from '../../lib/workspace/bplanForm';
  import { plotPotential, storeysFromContext } from '../../lib/workspace/plotPotential';
  import { normalizeContextBuildings } from '../../lib/scene/contextData';
  import type { Point2 } from '../../lib/types';
  import { criterionValue, marketValue, missingLabel } from '../../lib/workspace/suitabilityText';
  import type { CriterionId, SuitabilityCriterion } from '../../lib/workspace/suitabilityTypes';
  import type { CatalogSceneLayer, ImportedSceneLayer } from '../../lib/scene/layers/sceneLayers.svelte';
  import { formatNumber } from '../../lib/util/math';
  import { notify } from '../../lib/stores/ui';
  import { t, tServer } from '../../lib/i18n/index.svelte';

  let { area, plot }: { area: number; plot: Point2[] } = $props();
  const ws = getWorkspace();

  $effect(() => {
    if (!ws.projectId) return;
    bplan.open(ws.projectId);
    siteAnalysis.open(ws.projectId, ws.evaluationId || null);
    if (!ws.shareToken) suitability.open(ws.projectId, ws.evaluationId || null, !ws.readOnly);
  });

  /* ---------- Planungsrecht und Potenzial ---------- */
  const zone = $derived(bplan.activeZone);
  const paragraph = $derived(siteAnalysis.analysis?.planning?.hint.paragraph);
  const base = $derived(siteMap.projectId === ws.projectId ? siteMap.map?.base : undefined);
  const fromPlan = $derived(base ? surroundingsOf(base) : null);
  // ohne Geschosszahlen im Standort-Plan: Geschosse der geladenen Umgebungsgebäude aus ihrer Höhe
  const fromContext = $derived.by(() => {
    if (fromPlan?.storeysMedian !== undefined) return null;
    const list = ws.contextBuildings.entities.filter((e) => !(e as { hidden?: boolean }).hidden);
    return list.length ? storeysFromContext(plot, normalizeContextBuildings(list, ws.referencePoint)) : null;
  });
  const around = $derived(fromPlan?.storeysMedian !== undefined ? fromPlan : (fromContext ?? fromPlan));
  const pot = $derived(plotPotential(area, zone, around));

  const m2 = (v: number) => formatNumber(Math.round(v / 10) * 10, 0);
  const kpis = $derived.by<Kpi[]>(() => {
    const out: Kpi[] = [{ value: formatNumber(area, 0), unit: 'm²', label: t('Site') }];
    if (!pot) return out;
    const est = pot.assumed.length > 0 || pot.basis === 'surroundings';
    out.push(
      { value: `≈ ${m2(pot.gfa)}`, unit: 'm²', label: t('Floor area'), sub: `${t('FAR')} ${formatNumber(pot.gfz, 1)}`, title: est ? t('Estimate: values not fixed by a zoning plan are assumed') : undefined },
      { value: `≈ ${m2(pot.footprint)}`, unit: 'm²', label: t('Footprint'), sub: `${t('GRZ')} ${formatNumber(pot.grz, pot.grz * 10 === Math.round(pot.grz * 10) ? 1 : 2)}${pot.assumed.includes('grz') ? '*' : ''}`, title: pot.assumed.includes('grz') ? t('* GRZ assumed (general residential area)') : undefined },
      { value: pot.units[0] === pot.units[1] ? `≈ ${pot.units[0]}` : `${pot.units[0]}–${pot.units[1]}`, label: t('Units'), sub: pot.storeys ? `${roman(pot.storeys)}${pot.assumed.includes('storeys') ? ` · ${t('as surroundings')}` : ''}` : undefined }
    );
    return out;
  });
  const potBasis = $derived(
    !pot
      ? ''
      : pot.basis === 'bplan'
        ? pot.assumed.length
          ? t('Estimate · zoning plan, partly assumed')
          : t('Estimate · zoning plan')
        : t('Estimate · § 34, surroundings')
  );
  const potNote = $derived.by(() => {
    if (pot) return '';
    if (bplan.status === 'loading' || siteMap.status === 'loading') return t('being calculated');
    return t('No zoning plan and no storey data in the surroundings yet.');
  });

  const basisText = $derived.by(() => {
    if (zone) return zone.name ? `§ 30 · ${zone.name}` : '§ 30';
    if (paragraph === '34') return t('§ 34 · inner area');
    if (paragraph === '35') return t('§ 35 · outer area');
    if (paragraph === '30') return t('§ 30 · zoning plan');
    return siteAnalysis.analysis ? t('unknown') : t('being calculated');
  });
  const storeysText = $derived.by(() => {
    if (zone?.storeys) return zone.storeysMin && zone.storeysMin !== zone.storeys ? `${roman(zone.storeysMin)}–${roman(zone.storeys)}` : roman(zone.storeys);
    if (around?.storeysMin !== undefined && around.storeysMax !== undefined)
      return around.storeysMin === around.storeysMax ? roman(around.storeysMax) : `${roman(around.storeysMin)}–${roman(around.storeysMax)}`;
    return undefined;
  });

  /* ---------- Werte aus dem Eignungsprofil (alle Profile rechnen dieselben Messwerte) ---------- */
  const criteria = $derived.by(() => {
    const map = new Map<CriterionId, SuitabilityCriterion>();
    for (const p of Object.values(suitability.data?.profiles ?? {})) for (const a of p.subAreas) for (const c of a.criteria) if (!map.has(c.id) || (map.get(c.id)!.missing && !c.missing)) map.set(c.id, c);
    return map;
  });
  const waiting = $derived(suitability.status === 'loading' || suitability.status === 'running' || suitability.status === 'idle');
  function val(id: CriterionId): string {
    const c = criteria.get(id);
    if (!c) return waiting ? t('being calculated') : '–';
    return criterionValue(c);
  }
  const warnOf = (id: CriterionId) => {
    const c = criteria.get(id);
    return !!c && !c.missing && (c.exclusion?.kind === 'found' || (c.score !== null && c.score < 40));
  };

  const landValue = $derived(suitability.data?.market?.figures.find((f) => f.id === 'land_value'));
  const landText = $derived.by(() => {
    if (!landValue) return waiting ? t('being calculated') : '–';
    if (landValue.missing || landValue.value == null) return marketValue(landValue);
    return `${formatNumber(landValue.value, 0)} €/m²`;
  });
  const landTotal = $derived(landValue && !landValue.missing && landValue.value ? landValue.value * area : 0);
  const widthText = $derived.by(() => {
    const c = criteria.get('plot_width');
    if (!c || c.missing || c.value === null) return c?.missing ? missingLabel(c.missing) : undefined;
    const d = Number(c.note?.depth ?? 0);
    return d > 0 ? `${formatNumber(c.value, 0)} × ${formatNumber(d, 0)} m` : `${formatNumber(c.value, 0)} m`;
  });
  /** Hochwasser kurz (die lange Klasse steht im Standort-Reiter) */
  const floodText = $derived.by(() => {
    const c = criteria.get('flood');
    if (!c || c.missing) return val('flood');
    const k = c.valueClass;
    if (k === 'designated') return t('ÜSG designated');
    if (k === 'hq100' || k === 'hq100-open') return 'HQ100';
    if (k === 'extreme') return 'HQextrem';
    if (k === 'none') return t('not affected');
    return val('flood');
  });
  const sunText = $derived.by(() => {
    const c = criteria.get('sun_march');
    if (!c || c.missing || c.value === null) return '';
    return `${formatNumber(c.value * 100, 0)} % ≥ ${formatNumber(Number(c.note?.minHours ?? 0), 0)} h`;
  });
  const stop = $derived(criteria.get('stop'));
  const stopText = $derived(stop && !stop.missing && stop.target?.name ? `${val('stop')} · ${stop.target.name}` : val('stop'));

  /* ---------- passende Karte links einschalten ---------- */
  const layers = $derived(ws.sceneLayers);
  const MATCH: Record<'planning' | 'value' | 'noise' | 'flood', RegExp> = {
    planning: /(^|-)bplan$|xplan/,
    value: /^boris-/,
    noise: /^germany-road-noise-lden$|^uba-noise$/,
    flood: /-uesg(-|$)|^flood$/
  };
  const MAP_NAME: Record<keyof typeof MATCH, () => string> = {
    planning: () => t('Zoning plans'),
    value: () => t('Land value'),
    noise: () => t('Road noise'),
    flood: () => t('Flood')
  };
  function layerFor(kind: keyof typeof MATCH): { imp?: ImportedSceneLayer; cat?: CatalogSceneLayer } | null {
    if (!layers) return null;
    const re = MATCH[kind];
    const imp = layers.imported.find((l) => l.available && re.test(l.layerId));
    if (imp) return { imp };
    const cat = layers.catalogue.find((c) => c.status === 'data' && re.test(c.id));
    return cat ? { cat } : null;
  }
  const isOn = (kind: keyof typeof MATCH) => {
    const l = layerFor(kind);
    return !!l?.imp && !!layers?.getState(l.imp.projectLayerId).visible;
  };
  async function toggleLayer(kind: keyof typeof MATCH) {
    const l = layerFor(kind);
    if (!l || !layers) return;
    if (l.imp) layers.setVisible(l.imp.projectLayerId, !layers.getState(l.imp.projectLayerId).visible);
    else if (l.cat) {
      try {
        await layers.activate(l.cat);
      } catch (e) {
        notify.error(tServer((e as Error)?.message) || t('Failed to load layer image “{name}”.', { name: l.cat.displayName }));
      }
    }
  }
</script>

{#snippet mapToggle(kind: keyof typeof MATCH)}
  {#if layerFor(kind) && !ws.readOnly}
    <IconButton size="small" icon={kind === 'flood' ? 'flood' : 'layers'} label={`${isOn(kind) ? t('Hide map') : t('Show map')}: ${MAP_NAME[kind]()}`} selected={isOn(kind)} pressed={isOn(kind)} onclick={() => void toggleLayer(kind)} />
  {/if}
{/snippet}

<div class="brief" data-testid="plot-brief">
  <div class="pot">
    <KpiGrid items={kpis} label={t('Building potential')} />
    {#if pot}<p class="note">{potBasis}</p>{:else if potNote}<p class="note">{potNote}</p>{/if}
  </div>

  <PanelSection title={t('Planning law')}>
    {#snippet aside()}{@render mapToggle('planning')}{/snippet}
    <Rows>
      <Row label={t('Legal basis')} value={basisText} />
      {#if zone?.grz}<Row label={t('GRZ')} value={formatNumber(zone.grz, 2)} />{/if}
      {#if zone?.gfz}<Row label={t('FAR')} value={formatNumber(zone.gfz, 2)} />{/if}
      {#if storeysText}<Row label={zone ? t('Full storeys') : t('Storeys in the surroundings')} value={storeysText} />{/if}
    </Rows>
  </PanelSection>

  <PanelSection title={t('Plot')}>
    {#snippet aside()}{@render mapToggle('value')}{/snippet}
    <Rows>
      <Row label={t('Land value')} value={landText} hint={landValue?.note?.year ? t('Standard land value {year}', { year: landValue.note.year }) : undefined} />
      {#if landTotal}<Row label={t('Land value × area')} value={`≈ ${formatNumber(Math.round(landTotal / 10_000) / 100, 2)} Mio. €`} />{/if}
      {#if widthText}<Row label={t('Width × depth')} value={widthText} />{/if}
      {#if criteria.get('frontage') && !criteria.get('frontage')!.missing}<Row label={t('Street frontage')} value={val('frontage')} />{/if}
    </Rows>
  </PanelSection>

  <PanelSection title={t('Surroundings and risks')}>
    {#snippet aside()}{@render mapToggle('noise')}{@render mapToggle('flood')}{/snippet}
    <Rows>
      <Row label={t('Noise (Lden)')} value={val('noise_lden')} warn={warnOf('noise_lden')} />
      <Row label={t('Flood')} value={floodText} warn={warnOf('flood')} />
      <Row label={t('Public transport')} value={stopText} />
      {#if criteria.get('transit_frequency') && !criteria.get('transit_frequency')!.missing}<Row label={t('Frequency 7–9 am')} value={val('transit_frequency')} />{/if}
      {#if sunText}<Row label={t('Sun on 21 March')} value={sunText} hint={t('Share of the site with at least this many hours of sun on 21 March')} />{/if}
    </Rows>
  </PanelSection>
</div>

<style>
  .brief {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }
  .pot {
    display: flex;
    flex-direction: column;
    gap: var(--p-abstand-zeile);
  }
  .note {
    margin: 0;
    font-size: var(--p-text-klein, 12px);
    color: var(--tinte-2);
  }
</style>
