<script lang="ts">
  // Generative Zone: Subdivide, Typologien, GFA⇄FAR (gekoppelt), Floors/SCR, Avg. floors (3–15), Priorities,
  // Unit distribution (Σ 100), Parking, Warnung, Generate → POST /compute/generate-on-parcel/:evaluationId.
  import Select from '../../components/ui/Select.svelte';
  import Slider from '../../components/ui/Slider.svelte';
  import { PARKING_ANGLES, minAisleWidth } from '@plotra/engine/parking';
  import RangeSlider from '../../components/ui/RangeSlider.svelte';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import NumberStepper from '../../components/ui/NumberStepper.svelte';
  import Button from '../../components/ui/Button.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import Glyph from '../../components/ui/Glyph.svelte';
  import Callout from '../../components/ui/Callout.svelte';
  import Toggle from '../../components/ui/Toggle.svelte';
  import UnitDistributionTable from './UnitDistributionTable.svelte';
  import ParkingDemandCard from './ParkingDemandCard.svelte';
  import { parkingRuleById } from '@plotra/engine/parkingRules';
  import { garageRuleOf, minAisleByRule } from '@plotra/engine/garageRules';
  import PictoPicker from '../../components/ui/PictoPicker.svelte';
  import Disclosure from '../../components/ui/Disclosure.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { farFromGfa, gfaFromFar, targetRange, validateTargets, validateUnitDistribution } from '../../lib/far';
  import { centroid, footprintPolygon, pointInPolygon, polygonArea, transformPoints } from '../../lib/util/geo';
  import { formatNumber, normalizeNumberInput } from '../../lib/util/math';
  import { persisted, notify } from '../../lib/stores/ui';
  import { tooltip } from '../../lib/actions/tooltip';
  import type { GenerateOnParcelInputs, Roof, ZoneObject } from '../../lib/types';
  import { ROOF_DEFAULTS, defaultRoof } from '../../lib/scene/roofs';
  import { siteTargets } from '../../lib/workspace/report';
  import { suitability } from '../../lib/workspace/suitability.svelte';
  import { modePreset } from '../../lib/modes/presets';
  import { DENSITY_IDS, DENSITY_SCENARIOS, MIX_PROPOSAL_IDS, applyDensity, applyMixProposal, matchingDensity, matchingMixProposal, type DensityId, type MixProposalId } from '../../lib/modes/generatorPresets';
  import { t } from '../../lib/i18n/index.svelte';
  import { currentVariantIndex, formatFar, shapeSummary } from '../../lib/workspace/variantHistory';

  let { zone }: { zone: ZoneObject } = $props();
  const ws = getWorkspace();

  // Eingaben der Zone (Arbeitsmodi Stufe 3): gespeicherte Ziele der Variante (Server; einmal aus dem alten Browserwert übernommen),
  // sonst – neue Generierung – die Voreinstellung des Arbeitsmodus (lib/modes/generatorPresets.ts)
  function restore(): GenerateOnParcelInputs {
    return ws.generatorInputsFor(zone.id, suitability.data?.profile ?? null).inputs;
  }
  let inputs = $state<GenerateOnParcelInputs>(restore());
  let lastZone = zone.id;
  $effect(() => {
    if (zone.id !== lastZone) {
      lastZone = zone.id;
      inputs = restore();
    }
  });

  // Voreinstellung des Modus (Dok. 61 §5.3): Entwicklung drei Mix-Vorschläge, Städtebau Dichteszenarien; Entwurf wählt die
  // Typologie wie bisher. Alles bleibt danach frei einstellbar.
  const genPreset = $derived(modePreset(ws.project?.effectiveMode).generator);
  const mixPick = $derived(matchingMixProposal(inputs));
  const densityPick = $derived(matchingDensity(inputs));
  const MIX_LABEL = $derived<Record<MixProposalId, string>>({ compact: t('Compact'), balanced: t('Balanced'), family: t('Family') });
  const DENSITY_LABEL = $derived<Record<DensityId, string>>({ low: t('Low'), medium: t('Medium'), high: t('High') });
  function pickMix(id: MixProposalId) {
    inputs = applyMixProposal(inputs, id);
  }
  function pickDensity(id: DensityId) {
    inputs = applyDensity(inputs, id);
  }
  const presetTag = $derived(genPreset === 'yield' && mixPick ? `mix:${mixPick}` : genPreset === 'density' && densityPick ? `density:${densityPick}` : undefined);

  const secondary = persisted<'floors' | 'scr'>('secondaryTarget', 'floors');
  let showDetails = $state(false);

  const area = $derived(polygonArea(footprintPolygon(zone.footprint)));
  const range = $derived(targetRange(inputs, area));
  const gfa = $derived(gfaFromFar(inputs.targetFloorAreaRatio, area));
  const messages = $derived(validateTargets(inputs, area));
  const errors = $derived(messages.filter((m) => m.level === 'error'));
  const unitError = $derived(validateUnitDistribution(inputs.targetUnitDistribution.targetDistribution));
  const zonePoly = $derived(transformPoints(footprintPolygon(zone.footprint), zone.transformation));
  const hasBuildings = $derived(
    ws.objects.some((o) => o.type === 'building' && pointInPolygon(centroid(transformPoints(footprintPolygon(o.footprint), o.transformation)), zonePoly))
  );
  const busy = $derived(ws.computing === 'generate');
  const locked = $derived(ws.readOnly);
  // Variantenverlauf (Dok. 66 P5): letzte Generierungen dieser Zone, neueste zuerst; Klick setzt sie wieder ein
  const variants = $derived(ws.variantHistory[zone.id] ?? []);
  const currentVariant = $derived(currentVariantIndex(variants, ws.objects));
  const variantTime = (at: number) => new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });

  const TYPES: [keyof GenerateOnParcelInputs, string, string][] = [
    ['pointHouseBuildings', 'Point', 'point'],
    ['slabBuildings', 'Slab', 'slab'],
    ['lShapedBuildings', 'L-shaped', 'lshape'],
    ['uShapedBuildings', 'U-shaped', 'ushape'],
    ['oShapedBuildings', 'O-shaped', 'oshape'],
    ['solitaireBuildings', 'Solitaire', 'solitaire']
  ];

  // GFA ⇄ FAR gekoppelt: GFA = FAR × Zonenfläche
  function setGfa(v: string) {
    const n = Number(normalizeNumberInput(v));
    if (!Number.isFinite(n) || n < 0) return;
    inputs.targetFloorAreaRatio = +farFromGfa(n, area).toFixed(2);
  }
  function setFar(v: number) {
    inputs.targetFloorAreaRatio = Math.max(0, +v.toFixed(2));
  }
  function setScr(lo: number, hi: number) {
    // SCR-Modus: Geschosse = FAR / SCR
    const far = inputs.targetFloorAreaRatio;
    if (hi > 0) inputs.averageNumberOfFloorsMin = Math.max(1, Math.round(far / hi));
    if (lo > 0) inputs.averageNumberOfFloorsMax = Math.max(inputs.averageNumberOfFloorsMin, Math.round(far / lo));
  }
  function setNum(key: 'averageNumberOfFloorsMin' | 'averageNumberOfFloorsMax' | 'maxHeight', v: string) {
    const n = Number(normalizeNumberInput(v));
    if (Number.isFinite(n)) (inputs as any)[key] = n;
  }
  /** Beschriftung ohne „[m]“: die Einheit steht im Panel als Suffix am Feld, Klammern nur in Tabellenköpfen */
  const lbl = (key: string) => t(key).replace(/\s*\[[^\]]*\]\s*$/, '');

  // Rückmeldung unter „Generieren“ aus allen vorhandenen Prüfungen: GRZ der Zone gegen den Zielbereich
  // (gleiche Rechnung wie Auswerten › Kennzahlen) und Abstandsflächen
  const scrIssue = $derived.by(() => {
    if (!hasBuildings) return '';
    const z = ws.stats.statisticsZones.find((s) => s.zoneId === zone.id);
    const v = z?.ratios.siteCoverageRatio;
    const tg = siteTargets(ws.objects, ws.savedZoneInputs, zone.id);
    if (v === undefined || !tg) return '';
    const f = (x: number) => formatNumber(x, 2);
    if (v > tg.scrMax + 1e-9) return t('{label} {d} above the maximum {m}', { label: t('SCR'), d: f(v - tg.scrMax), m: f(tg.scrMax) });
    if (v < tg.scrMin - 1e-9) return t('{label} {d} below the minimum {m}', { label: t('SCR'), d: f(tg.scrMin - v), m: f(tg.scrMin) });
    return '';
  });

  /** Zahl im Feld: deutsches Komma, ganze Zahlen ohne Nachkommastelle */
  const fieldNum = (v: number, d = 1) => formatNumber(v, Number.isInteger(v) ? 0 : d);

  // parking mode → parkingSolution (+ planned parking); the courtyard rule stays selectable
  type ParkingMode = 'garage' | 'surface' | 'both' | 'courtyard';
  const parkingMode = $derived<ParkingMode>(
    inputs.plannedParking === false || inputs.parkingSolution.includes('underCourtyardParking')
      ? 'courtyard'
      : inputs.parkingSolution.includes('groundParking') && inputs.parkingSolution.includes('undergroundParking')
        ? 'both'
        : inputs.parkingSolution.includes('groundParking')
          ? 'surface'
          : 'garage'
  );
  function setParkingMode(m: ParkingMode) {
    inputs.plannedParking = m !== 'courtyard';
    inputs.parkingSolution =
      m === 'courtyard' ? ['underCourtyardParking', 'undergroundParking'] : m === 'both' ? ['groundParking', 'undergroundParking'] : m === 'surface' ? ['groundParking'] : ['undergroundParking'];
  }
  const pl = $derived(inputs.parkingLayout ?? { spotAngle: 90, spotWidth: 2.5, spotDepth: 5, aisleWidth: 6.5 });
  // Mindestmaß der Fahrgasse nach der Garagenverordnung des Landes (ohne eigenes Maßwerk: Muster-Garagenverordnung)
  const garage = $derived(garageRuleOf(inputs.garageLand));
  const garageLaw = $derived(`${garage.fallback ? 'M-GarVO' : garage.rule.short}${garage.rule.refs?.spotAisle && !garage.fallback ? ` ${garage.rule.refs.spotAisle}` : ''}`);
  const garageMin = $derived(inputs.garageLand ? minAisleByRule(garage.geometry, pl.spotWidth ?? 2.5, pl.spotAngle ?? 90) : null);
  function setParkingLayout(patch: Partial<NonNullable<GenerateOnParcelInputs['parkingLayout']>>) {
    inputs.parkingLayout = { ...pl, ...patch };
  }

  async function generate() {
    // Abstandsflächen may reach the street middle: classify the zone edges from the cadastral parcels first
    const z = inputs.setbackRules?.enabled ? await ws.ensureStreetEdges(zone) : zone;
    // the parking mode shown decides (saved inputs from before planned parking have no flag)
    const snap = { ...($state.snapshot(inputs) as GenerateOnParcelInputs), plannedParking: parkingMode !== 'courtyard' };
    await ws.generateOnParcel(z, snap, presetTag);
  }

  function clearZone() {
    const keep = ws.objects.filter((o) => {
      if (!['building', 'parking', 'tree'].includes(o.type) || o.properties.isLocked || (o.type === 'tree' && o.properties.planted)) return true;
      const c = 'footprint' in o && o.footprint ? centroid(transformPoints(footprintPolygon(o.footprint), o.transformation)) : o.transformation.position;
      return !pointInPolygon(c, zonePoly);
    });
    const n = ws.objects.filter((o) => o.type === 'building' && !keep.includes(o)).length;
    ws.commit(keep);
    // Rückmeldung, weil der Textknopf ohne Rückfrage löscht; Rückgängig bleibt über die Kopfzeile bzw. Ctrl/⌘ + Z
    notify.info(t('{n} buildings removed. Undo with Ctrl/⌘ + Z.', { n }), t('Zone cleared'));
  }
  // angezeigte Bezeichnung der Symbolwahlen: Option unter Zeiger/Fokus, sonst die gewählte (aus PictoPicker)
  let shapeName = $state<string | undefined>();
  let modeName = $state<string | undefined>();
  let roofName = $state<string | undefined>();
</script>

<div class="gz">
  {#if genPreset === 'yield'}
    <!-- 0 · Entwicklung: drei Mix-Vorschläge (höchste Ausnutzung im zulässigen Rahmen; Vorauswahl nach dem Eignungsprofil) -->
    <div class="group preset" data-preset="yield">
      <span class="hk-group-title" use:tooltip={{ text: t('Mix proposals'), description: t('Highest yield within the limits: setback areas kept, below the high-rise limit. Pick one of three unit mixes; everything stays adjustable below.') }}>{t('Mix proposals')}</span>
      <SegmentedControl label={t('Mix proposals')} stretch value={(mixPick ?? '') as MixProposalId} onchange={(v) => pickMix(v)} options={MIX_PROPOSAL_IDS.map((id) => ({ value: id, label: MIX_LABEL[id] }))} />
    </div>
  {:else if genPreset === 'density'}
    <!-- 0 · Städtebau: Dichteszenarien, Baukörper als Volumen (Grundrisse nur auf Wunsch) -->
    <div class="group preset" data-preset="density">
      <span class="hk-group-title" use:tooltip={{ text: t('Density scenario'), description: t('Sets FAR, average storeys and coverage. The result is building volumes; detailed floor plans are only calculated on request.') }}>{t('Density scenario')}</span>
      <SegmentedControl label={t('Density scenario')} stretch value={(densityPick ?? '') as DensityId} onchange={(v) => pickDensity(v)} options={DENSITY_IDS.map((id) => ({ value: id, label: `${DENSITY_LABEL[id]} · ${formatNumber(DENSITY_SCENARIOS[id].far, 1)}` }))} />
    </div>
  {/if}
  <!-- 1 · Form: how and with which shapes the zone is built (pictograms instead of drop-downs) -->
  <div class="group">
    <div class="group-head"><span class="hk-group-title">{t('Building shapes')}</span>
      <IconButton icon="gear" size="small" label={t('Typology details')} selected={showDetails} onclick={() => (showDetails = !showDetails)} />
    </div>
    <PictoPicker
      label={t('Typologies')}
      compact
      values={TYPES.filter(([k]) => !!inputs[k]).map(([k]) => k as string)}
      bind:shown={shapeName}
      options={TYPES.map(([k, l, ic]) => ({ value: k as string, icon: ic, label: t(l) }))}
      disabled={locked}
      ontoggle={(k, on) => ((inputs as any)[k] = on)}
    />
    <p class="hint">{shapeName ? shapeName : TYPES.some(([k]) => !!inputs[k]) ? TYPES.filter(([k]) => !!inputs[k]).map(([, l]) => t(l)).join(', ') : t('None selected lets PLOTRA mix shapes.')}</p>
    <div class="box-head">
      <span class="mini-lbl" use:tooltip={{ text: t('Laubengang'), description: t('Gallery access at 9.5–12 m depth: units side by side, entered from an open gallery. Below 11 m it is used automatically, also at the corners; each wing has its gallery on one side, chosen for noise and daylight (living rooms and bedrooms towards the quiet or sunny side), and the wing that runs through to the outer corner keeps it on the courtyard side. From 11 m the corners are stair-core corner modules and the galleries face the street.') }}>{t('Laubengang')}</span>
      <Toggle checked={inputs.laubengang === true} label={t('Laubengang')} hideLabel disabled={locked} onchange={(v) => (inputs.laubengang = v ? true : undefined)} />
    </div>
    {#if showDetails}
      <div class="grid2">
        <label class="mini"><span class="ml">{lbl('Slab depth [m]')}</span><span class="fld"><input type="number" min="6" max="30" bind:value={inputs.slabDepth} /><span class="u">m</span></span></label>
        <label class="mini"><span class="ml">{lbl('L depth [m]')}</span><span class="fld"><input type="number" min="6" max="30" bind:value={inputs.lDepth} /><span class="u">m</span></span></label>
        <label class="mini"><span class="ml">{lbl('U depth [m]')}</span><span class="fld"><input type="number" min="6" max="30" bind:value={inputs.uDepth} /><span class="u">m</span></span></label>
        <label class="mini"><span class="ml">{lbl('O depth [m]')}</span><span class="fld"><input type="number" min="6" max="30" bind:value={inputs.oDepth} /><span class="u">m</span></span></label>
      </div>
      <Select
        ariaLabel={t('Point house size')}
        stretch
        size="small"
        bind:value={inputs.pointHouseVariant}
        options={[
          { value: 'pointHouse16m', label: t('Point house {n} m', { n: 16 }) },
          { value: 'pointHouse17m', label: t('Point house {n} m', { n: 17 }) },
          { value: 'pointHouse18m', label: t('Point house {n} m', { n: 18 }) }
        ]}
      />
    {/if}
    <div class="pair-row">
      <div class="pair-col">
        <span class="hk-group-title">{t('Zone')}</span>
        <PictoPicker
          label={t('Generation mode')}
          compact
          value={inputs.siteDivisionActive ? 'subdivide' : 'whole'}
          bind:shown={modeName}
          options={[
            { value: 'whole', icon: 'mode-whole', label: t('Whole zone') },
            { value: 'subdivide', icon: 'mode-subdivide', label: t('Subdivide'), hint: t('Split the zone into blocks with streets') }
          ]}
          disabled={locked}
          onchange={(v) => (inputs.siteDivisionActive = v === 'subdivide')}
        />
        <span class="pick-name">{modeName}</span>
      </div>
      <div class="pair-col roof">
        <span class="hk-group-title">{t('Roof')}</span>
        <PictoPicker
          label={t('Roof of generated buildings')}
          compact
          value={(inputs.roof?.type ?? 'flat') as string}
          bind:shown={roofName}
          options={[
            { value: 'flat', icon: 'roof-flat', label: t('Flat') },
            { value: 'gable', icon: 'roof-gable', label: t('Gable') },
            { value: 'truncatedGable', icon: 'roof-truncated', label: t('Truncated gable') },
            { value: 'monopitch', icon: 'roof-mono', label: t('Pulpet') }
          ]}
          disabled={locked}
          onchange={(v) => (inputs.roof = defaultRoof(v as Roof['type']))}
        />
        <span class="pick-name">{roofName}</span>
      </div>
    </div>
    {#if inputs.siteDivisionActive}
      <div class="grid2">
        <label class="mini"><span class="ml">{lbl('Street width [m]')}</span><span class="fld"><input type="number" min="0" bind:value={inputs.streetWidth} /><span class="u">m</span></span></label>
        <label class="mini"><span class="ml">{lbl('Block side [m]')}</span><span class="fld"><input type="number" min="0" bind:value={inputs.typicalBlockSideLengthTop} /><span class="u">m</span></span></label>
      </div>
    {/if}
    {#if inputs.roof && inputs.roof.type !== 'flat'}
      {#snippet pitchGlyph()}<Glyph kind="pitch" value={(inputs.roof as any)?.angle ?? 0} roof={(inputs.roof?.type ?? 'gable') as any} size={22} />{/snippet}
      <Slider
        label={t('Roof pitch')}
        unit="°"
        lead={pitchGlyph}
        value={inputs.roof.angle}
        min={ROOF_DEFAULTS.minAngle}
        max={ROOF_DEFAULTS.maxAngle}
        step={1}
        decimals={0}
        onchange={(v) => (inputs.roof = { ...(inputs.roof as any), angle: v })}
      />
    {/if}
  </div>

  <!-- 2 · Target: the one number that matters most, large -->
  <div class="group target">
    <span class="hk-group-title">{t('Target')}</span>
    <div class="far">
      <label class="far-lbl" for="far-in">{t('FAR')}</label>
      <input id="far-in" class="far-num" inputmode="decimal" value={formatNumber(inputs.targetFloorAreaRatio, 1)} onchange={(e) => setFar(Number(normalizeNumberInput((e.currentTarget as HTMLInputElement).value)))} disabled={locked} />
      <input id="gfa-in" class="gfa-num" aria-label={t('GFA [m²]')} inputmode="decimal" value={formatNumber(gfa, 0)} onchange={(e) => setGfa((e.currentTarget as HTMLInputElement).value)} disabled={locked} />
      <span class="hk-unit">{t('m² GFA')}</span>
    </div>
    <Slider value={inputs.targetFloorAreaRatio} min={0.1} max={8} step={0.1} showInput={false} oninput={setFar} disabled={locked} />

    <div class="height-head">
      <span class="metric-lbl">{$secondary === 'floors' ? t('Avg. floors') : t('SCR')}</span>
      <SegmentedControl
        label={t('Secondary target')}
        variant="toggle"
        value={$secondary}
        onchange={(v) => secondary.set(v)}
        options={[
          { value: 'floors', label: t('Floors') },
          { value: 'scr', label: t('SCR') }
        ]}
      />
    </div>
    {#if $secondary === 'floors'}
      <div class="metric">
        <span class="pair">
          <input class="num sm" aria-label={t('Minimum average floors')} value={formatNumber(inputs.averageNumberOfFloorsMin, 1)} onchange={(e) => setNum('averageNumberOfFloorsMin', (e.currentTarget as HTMLInputElement).value)} />
          <span class="dash">–</span>
          <input class="num sm" aria-label={t('Maximum average floors')} value={formatNumber(inputs.averageNumberOfFloorsMax, 1)} onchange={(e) => setNum('averageNumberOfFloorsMax', (e.currentTarget as HTMLInputElement).value)} />
        </span>
        <span class="ro-note">{t('Ø {a}–{b} m', { a: formatNumber(range.avgFloorHeightBot, 0), b: formatNumber(range.avgFloorHeightTop, 0) })}</span>
      </div>
      <RangeSlider label={t('Avg. floors')} min={1} max={20} bind:low={inputs.averageNumberOfFloorsMin} bind:high={inputs.averageNumberOfFloorsMax} />
    {:else}
      <div class="metric">
        <span class="pair"><span class="ro">{formatNumber(range.scrBot, 2)}</span><span class="dash">–</span><span class="ro">{formatNumber(range.scrTop, 2)}</span></span>
        <span class="ro-note">{formatNumber(range.footprintAreaBot, 0)}–{formatNumber(range.footprintAreaTop, 0)} m²</span>
      </div>
      <RangeSlider
        label={t('SCR')}
        min={0.05}
        max={1}
        step={0.01}
        low={Math.min(1, range.scrBot)}
        high={Math.min(1, range.scrTop)}
        onchange={(lo, hi) => setScr(lo, hi)}
      />
    {/if}
    <div class="metric">
      <label class="metric-lbl" for="maxh">{lbl('Max. height [m]')}</label>
      <span class="fld-row"><input id="maxh" class="num" inputmode="decimal" value={fieldNum(inputs.maxHeight)} onchange={(e) => setNum('maxHeight', (e.currentTarget as HTMLInputElement).value)} /><span class="hk-unit">m</span></span>
    </div>
    {#each messages as m, i (i)}
      <Callout level={m.level}>{m.text}</Callout>
    {/each}
  </div>

  <!-- 3 · Rules and preferences: collapsed, each with a one-line summary -->
  <div class="rules">
    <Disclosure id="gz-setbacks" icon="setback" title={t('Setback areas')} summary={inputs.setbackRules!.enabled ? `${formatNumber(inputs.setbackRules!.factor, 2)} H · ${t('min.')} ${formatNumber(inputs.setbackRules!.minDepth, 1)} m` : t('Off')}>
      <div class="box-head">
        <span class="mini-lbl" use:tooltip={{ text: t('Setback areas'), description: t('Keeps the setback area of every wall (factor × wall height, at least the minimum) on the plot or up to the street middle, free of other areas and of the neighbours\' areas. Not modelled: Baulast, 16 m privilege.') }}>{t('Keep setback areas')}</span>
        <Toggle checked={inputs.setbackRules!.enabled} label={t('Keep setback areas')} hideLabel disabled={locked} onchange={(v) => (inputs.setbackRules = { ...inputs.setbackRules!, enabled: v })} />
      </div>
      {#if inputs.setbackRules!.enabled}
        {@const halves = zone.properties.streetHalfWidths ?? []}
        <p class="hint">
          {#if !halves.length}{t('Street sides are detected when generating: cadastral traffic parcels (Saxony) overlaid with the road centrelines of the map; other edges count as neighbour plots.')}
          {:else if halves.some((h) => h > 0)}{t('Street sides: {n} of {total} edges (areas may reach the street middle, ½ width {widths} m). Other edges: neighbour plots.', { n: halves.filter((h) => h > 0).length, total: halves.length, widths: halves.filter((h) => h > 0).map((h) => formatNumber(h, 1)).join(' / ') })}
          {:else}{t('No street side found – all {n} edges border neighbour plots.', { n: halves.length })}{/if}
        </p>
        <div class="box-head">
          <span
            class="mini-lbl"
            use:tooltip={{
              text: t('Overlap within one building'),
              description: t('Setback areas of the same building may overlap, and buildings on a shared underground garage count as one building. Note: by its wording § 6 (3) SächsBO forbids overlaps also within one building, except for walls at more than 75° – check with the approval practice.')
            }}>{t('Overlap within one building')}</span
          >
          <Toggle
            checked={ws.setbackOverlap}
            label={t('Overlap within one building')}
            hideLabel
            disabled={locked}
            onchange={(v) => {
              ws.setSetbackOverlap(v);
              inputs.setbackRules = { ...inputs.setbackRules!, overlapSameBuilding: v };
            }}
          />
        </div>
        <!-- Vorbauten (Dok. 68 §5.5): nach Landesrecht außer Betracht, nur auf Wunsch -->
        <div class="box-head">
          <span
            class="mini-lbl"
            use:tooltip={{
              text: t('Leave projections out'),
              description: t('Bays and other projections that stand at most 1.50 m in front of the wall, take at most a third of its width and keep 2 m to the neighbour boundary are left out of the setback areas (§ 6 (6) no. 2 MBO/SächsBO). Other states differ: Bavaria only subordinate, single-storey projections of at most 5 m each; NRW and Thuringia 1.60 m; Baden-Württemberg 5 m wide; Hamburg 2.50 m to the boundary. Check with the approval practice.')
            }}>{t('Leave projections out')}</span
          >
          <Toggle checked={ws.setbackProjections} label={t('Leave projections out')} hideLabel disabled={locked} onchange={(v) => ws.setSetbackProjections(v)} />
        </div>
        {#if ws.setbackProjections && ws.setbacks?.projectionRule}
          <p class="mini-note">
            {t('{n} projection(s) left out ({law}).', { n: ws.setbacks.projections?.length ?? 0, law: ws.setbacks.projectionRule.law })}
            {#if !ws.setbacks.projectionRule.exact}{t('Rule of the MBO used as an approximation for this state.')}{/if}
          </p>
        {/if}
        <!-- Grenzbebauung (Nutzer 20.11.2026): an Nachbargrenzen ohne Abstand bauen, wie im geschlossenen Block -->
        <div class="box-head">
          <span
            class="mini-lbl"
            use:tooltip={{
              text: t('Build on the neighbour boundary'),
              description: t('Closed development (e.g. perimeter blocks): walls standing on a boundary to a neighbour plot need no setback area there, and neighbours\' firewalls on that boundary throw none onto the plot (§ 6 (1) sentence 3 MBO/SächsBO). Only if the development plan or the surroundings call for it.')
            }}>{t('Build on the neighbour boundary')}</span
          >
          <Toggle
            checked={!!zone.properties.boundaryBuilding}
            label={t('Build on the neighbour boundary')}
            hideLabel
            disabled={locked}
            onchange={(v) => ws.update(zone.id, (o) => ({ ...o, properties: { ...o.properties, boundaryBuilding: v } }) as typeof o)}
          />
        </div>
        <div class="grid2">
          <label class="mini"><span class="ml"><Glyph kind="setback" value={inputs.setbackRules!.factor} size={18} />{t('Factor × H')}</span><input type="number" min="0.2" max="1" step="0.05" bind:value={inputs.setbackRules!.factor} /></label>
          <label class="mini"><span class="ml">{lbl('Min. depth [m]')}</span><span class="fld"><input type="number" min="0" max="10" step="0.5" bind:value={inputs.setbackRules!.minDepth} /><span class="u">m</span></span></label>
        </div>
      {/if}
    </Disclosure>

    <Disclosure id="gz-context" icon="context" title={t('Surroundings')} summary={[inputs.alignToContext !== false ? t('Lines') : '', inputs.contextHeights !== false ? t('Heights') : ''].filter(Boolean).join(' · ') || t('Off')}>
      <div class="box-head">
        <span class="mini-lbl" use:tooltip={{ text: t('Take up building lines'), description: t('Street facades step back to the line of the neighbouring buildings along the same street, where the setback areas allow it.') }}>{t('Take up building lines')}</span>
        <Toggle checked={inputs.alignToContext !== false} label={t('Take up building lines')} hideLabel disabled={locked} onchange={(v) => (inputs.alignToContext = v)} />
      </div>
      <div class="box-head">
        <span class="mini-lbl" use:tooltip={{ text: t('Stagger heights'), description: t('Section heights follow the neighbouring buildings (±3 storeys around the height from the target FAR); setback areas are re-checked.') }}>{t('Stagger heights')}</span>
        <Toggle checked={inputs.contextHeights !== false} label={t('Stagger heights')} hideLabel disabled={locked} onchange={(v) => (inputs.contextHeights = v)} />
      </div>
    </Disclosure>

    <Disclosure id="gz-distribution" icon="accent" title={t('Distribution')} summary={inputs.accentShape === 'point' ? t('High point as point house') : (inputs.heightAccent ?? 0.3) > 0.05 ? t('With high point') : t('even')}>
      <div class="dist">
        <span class="mini-lbl" use:tooltip={{ text: t('Coverage'), description: t('Little footprint and taller buildings, or much footprint and lower buildings – for the same target floor area.') }}>{t('Coverage')}</span>
        <div class="ends-row">
          <span class="end" use:tooltip={{ text: t('little, taller') }}><Glyph kind="coverage" value={0.05} size={22} /></span>
          <Slider value={inputs.coverage ?? 0.5} min={0} max={1} step={0.05} showInput={false} disabled={locked} oninput={(v) => (inputs.coverage = v)} onchange={(v) => (inputs.coverage = v)} />
          <span class="end" use:tooltip={{ text: t('much, lower') }}><Glyph kind="coverage" value={0.95} size={22} /></span>
        </div>
      </div>
      <div class="dist">
        <span class="mini-lbl" use:tooltip={{ text: t('Height accent'), description: t('How often and how strongly a high point appears: one section at a corner or street rises towards the max. storeys, the others are lowered to keep the floor area. Every click on Generate gives a new variant.') }}>{t('Height accent')}</span>
        <div class="ends-row">
          <span class="end" use:tooltip={{ text: t('even') }}><Glyph kind="skyline" value={0} size={22} /></span>
          <Slider value={inputs.heightAccent ?? 0.3} min={0} max={1} step={0.05} showInput={false} disabled={locked} oninput={(v) => (inputs.heightAccent = v)} onchange={(v) => (inputs.heightAccent = v)} />
          <span class="end" use:tooltip={{ text: t('accentuated') }}><Glyph kind="skyline" value={1} size={22} /></span>
        </div>
      </div>
      <div class="dist">
        <span class="mini-lbl" use:tooltip={{ text: t('Height gradient'), description: t('Storeys rise across the zone (direction drawn per click); neighbouring sections differ by at most one storey. The target floor area keeps priority. Without a setting a weak gradient appears now and then.') }}>{t('Height gradient')}</span>
        <div class="ends-row">
          <span class="end" use:tooltip={{ text: t('even') }}><Glyph kind="skyline" value={0} size={22} /></span>
          <Slider value={inputs.heightGradient ?? 0.2} min={0} max={1} step={0.05} showInput={false} disabled={locked} oninput={(v) => (inputs.heightGradient = v)} onchange={(v) => (inputs.heightGradient = v)} />
          <span class="end" use:tooltip={{ text: t('rising') }}><Glyph kind="skyline" value={0.6} size={22} /></span>
        </div>
      </div>
      <div class="box-head">
        <span class="mini-lbl" use:tooltip={{ text: t('Protect existing trees'), description: t('Existing trees from tree registers, laser scans and maps stay free: no building within the crown plus 1.5 m (DIN 18920). Estimated trees of wooded areas are not protected. Hidden trees count as removed.') }}>{t('Protect existing trees')}</span>
        <Toggle checked={inputs.protectTrees !== false} label={t('Protect existing trees')} hideLabel disabled={locked} onchange={(v) => (inputs.protectTrees = v ? undefined : false)} />
      </div>
      <div class="box-head">
        <span class="mini-lbl" use:tooltip={{ text: t('Passages'), description: t('Generate may open courtyard rings and long buildings with a passage (at least 8 m or the gable distance) and set split-off rows back by 2–4 m.') }}>{t('Passages')}</span>
        <Toggle checked={inputs.openings !== false} label={t('Passages')} hideLabel disabled={locked} onchange={(v) => (inputs.openings = v ? undefined : false)} />
      </div>
      <div class="dist">
        <span
          class="mini-lbl"
          use:tooltip={{
            text: t('Plasticity'),
            description: t('Facade projections and recesses at unit boundaries, as measured in Swiss housing: light – one unit per section steps 0.9 m forward, alternating sides (about one step per 20–25 m); strong – additionally one unit steps 1.0 m back for a balcony niche (about one step per 10 m). No unit changes by more than 10 %; projections stay within 1.50 m and a third of the facade, so they can count as Vorbauten.')
          }}>{t('Plasticity')}</span
        >
        <SegmentedControl
          label={t('Plasticity')}
          stretch
          value={inputs.plasticity ?? 'off'}
          onchange={(v) => (inputs.plasticity = v === 'off' ? undefined : (v as 'light' | 'strong'))}
          options={[
            { value: 'off', label: t('Off') },
            { value: 'light', label: t('Slight') },
            { value: 'strong', label: t('Strong') }
          ]}
        />
      </div>
      <div class="box-head">
        <span class="mini-lbl" use:tooltip={{ text: t('High point as point house'), description: t('The high point is split off the block as a free-standing point house with a rectangular or square footprint and an inner core, deepened towards the courtyard where the Abstandsflächen allow it.') }}>{t('High point as point house')}</span>
        <Toggle checked={inputs.accentShape === 'point'} label={t('High point as point house')} hideLabel disabled={locked} onchange={(v) => (inputs.accentShape = v ? 'point' : 'section')} />
      </div>
      <div class="box-head">
        <span class="mini-lbl" use:tooltip={{ text: t('Stay below high-rise limit'), description: t('Top floor level at most 22 m above ground (SächsBO § 2 (4) No. 1); above it high-rise rules apply, e.g. a second structural escape route.') }}>{t('Stay below high-rise limit')}</span>
        <Toggle checked={!!inputs.stayBelowHighRise} label={t('Stay below high-rise limit')} hideLabel disabled={locked} onchange={(v) => (inputs.stayBelowHighRise = v)} />
      </div>
    </Disclosure>

    <Disclosure id="gz-priorities" icon="target" title={t('Priorities')} summary={inputs.volumePriority === 'targetsAndSkyViewFactor' ? t('+ Sky View') : inputs.volumePriority === 'targetsAndDirectSun' ? t('+ Sun hours') : t('Targets')}>
      <PictoPicker
        label={t('Priorities')}
        value={(inputs.volumePriority ?? 'targets') as string}
        options={[
          { value: 'targets', icon: 'target', label: t('Targets') },
          { value: 'targetsAndSkyViewFactor', icon: 'sky', label: t('Sky'), hint: t('Targets + Sky View Factor') },
          { value: 'targetsAndDirectSun', icon: 'sun', label: t('Sun'), hint: t('Targets + Direct Sun Hours') }
        ]}
        disabled={locked}
        onchange={(v) => (inputs.volumePriority = v as any)}
      />
    </Disclosure>

    <Disclosure id="gz-units" icon="units" title={t('Unit mix')} summary={unitError ? t('Check') : `${inputs.targetUnitDistribution.targetDistribution.length} ${t('types')}`} tone={unitError ? 'warn' : 'default'}>
      <UnitDistributionTable
        spans={ws.unitAreaSpans}
        target={inputs.targetUnitDistribution.targetDistribution}
        onchange={(d) => (inputs.targetUnitDistribution = { targetDistribution: d })}
      />
    </Disclosure>

    <Disclosure id="gz-parking" icon="parking" title={t('Parking')} summary={`${formatNumber(inputs.targetParkingRatio, 2)} / ${t('unit')}${inputs.parkingDemand ? ` · ${parkingRuleById(inputs.parkingDemand.ruleId)?.name ?? ''}` : ''}`}>
      <PictoPicker
        label={t('Parking solution')}
        compact
        value={parkingMode}
        options={[
          { value: 'garage', icon: 'park-garage', label: t('Underground garage') },
          { value: 'surface', icon: 'park-surface', label: t('Surface parking') },
          { value: 'both', icon: 'park-both', label: t('Surface + underground garage') },
          { value: 'courtyard', icon: 'park-courtyard', label: t('Under courtyard') }
        ]}
        disabled={locked}
        onchange={(v) => setParkingMode(v as ParkingMode)}
      />
      <ParkingDemandCard bind:inputs {locked} />
      {#if !inputs.parkingDemand}
        <Slider label={t('Parking ratio')} unit={t('spots/unit')} value={inputs.targetParkingRatio} min={0} max={2} step={0.05} decimals={2} onchange={(v) => (inputs.targetParkingRatio = v)} />
      {/if}
      {#if parkingMode !== 'courtyard'}
        {#if parkingMode !== 'surface'}
          <div class="metric">
            <span class="mini-lbl" use:tooltip={{ text: t('Max. basement levels'), description: t('The underground garage gets as many levels as the demand needs, at most this many; a shortfall is reported.') }}>{t('Max. basement levels')}</span>
            <NumberStepper value={inputs.maxUndergroundLevels ?? 2} onchange={(v) => (inputs.maxUndergroundLevels = v)} min={1} max={6} size="sm" label={t('Max. basement levels')} />
          </div>
        {/if}
        {#if parkingMode === 'garage'}
          <p class="hint">{t('The underground garage gets the arrangement with the most spots (perpendicular or angled, aisles along or across). Aisle widths follow the garage regulation of the state; cores never stand in a drive aisle. The arrangement can be changed on the garage.')}</p>
        {:else}
          <div class="chips-row">
            <span class="mini-lbl plain"><Glyph kind="spot" value={pl.spotAngle ?? 90} size={18} />{t('Spot angle')}</span>
            <div class="chips" role="radiogroup" aria-label={t('Spot angle')}>
              {#each PARKING_ANGLES as a (a.spotAngle)}
                <button role="radio" aria-checked={pl.spotAngle === a.spotAngle} class:on={pl.spotAngle === a.spotAngle} disabled={locked} onclick={() => setParkingLayout({ spotAngle: a.spotAngle, spotDepth: a.spotDepth, aisleWidth: Math.max(a.minAisleWidth, a.spotAngle === 90 ? 6.5 : a.aisleWidth) })}><Glyph kind="spot" value={a.spotAngle} size={18} /><span>{a.spotAngle}°</span></button>
              {/each}
            </div>
          </div>
        {/if}
        <Slider label={t('Drive aisle width')} unit="m" value={pl.aisleWidth ?? 6.5} min={parkingMode === 'garage' ? 5.5 : minAisleWidth(pl.spotAngle ?? 90)} max={10} step={0.1} decimals={1} onchange={(v) => setParkingLayout({ aisleWidth: v })} />
        {#if garageMin !== null && parkingMode !== 'surface'}
          <p class="hint" class:warn={(pl.aisleWidth ?? 6.5) < garageMin - 0.005}>
            {t('Minimum aisle width by {law}: {min} m for {w} m wide spots', { law: garageLaw, min: formatNumber(garageMin, 2), w: formatNumber(pl.spotWidth ?? 2.5, 2) })}
          </p>
        {/if}
        <Slider label={t('Spot width')} unit="m" value={pl.spotWidth ?? 2.5} min={2} max={4} step={0.1} decimals={1} onchange={(v) => setParkingLayout({ spotWidth: v })} />
        <Slider label={t('Spot depth')} unit="m" value={pl.spotDepth ?? 5} min={4} max={7} step={0.1} decimals={1} onchange={(v) => setParkingLayout({ spotDepth: v })} />
      {:else}
        <p class="hint">{t('A maximum of 1 will be used per parcel')}</p>
      {/if}
    </Disclosure>
  </div>

  {#if area < 400}
    <Callout level="error">{t('This zone is below 400 m² and cannot be used for generation. You can still draw buildings on it manually.')}</Callout>
  {/if}

  <!-- Hinweis, Knopf, Ergebnis und Entfernen in einer haftenden Fußzeile: die Rückmeldung steht dort, wo generiert wird -->
  <div class="footer">
    {#if hasBuildings}
      <p class="note">{t('Generating replaces the planned buildings in this zone. Existing buildings that are shown stay and are built around – hide them to demolish them (also in Google 3D).')}</p>
    {/if}
    <Button variant="primary" stretch loading={busy} disabled={locked || errors.length > 0 || !!unitError || area < 400} onclick={generate}>{t('Generate')}</Button>
    {#if variants.length >= 2 && !locked}
      <!-- Verlauf der letzten Generierungen: Nummer, Formen, GFZ; die eingesetzte ist markiert, Klick stellt eine frühere wieder her -->
      <div class="variants">
        <span class="hk-group-title" use:tooltip={{ text: t('Recent generations'), description: t('The last results of Generate on this zone. Click one to put it back (undo with Ctrl/⌘ + Z). Kept until the page is reloaded.') }}>{t('Recent generations')}</span>
        <ul>
          {#each variants as v, i (v.nr)}
            <li>
              <button
                type="button"
                class:on={i === currentVariant}
                aria-pressed={i === currentVariant}
                disabled={busy}
                use:tooltip={{ text: t('{n} buildings · BGF {gfa} m²', { n: v.buildings, gfa: v.gfa === undefined ? '–' : formatNumber(v.gfa) }), description: t('Generated at {time} · seed {seed}', { time: variantTime(v.at), seed: v.seed }) }}
                onclick={() => ws.restoreVariant(zone.id, i)}
              >
                <span class="v-nr">{v.nr}</span>
                <span class="v-shape">{shapeSummary(v.shapes)}</span>
                <span class="v-far">{t('FAR')} {formatFar(v.far)}</span>
              </button>
            </li>
          {/each}
        </ul>
      </div>
    {/if}
    {#if hasBuildings}
      <!-- Ergebnis der Prüfungen (laufen im Hintergrund) direkt unter „Generieren“, mit Weg zu Auswerten -->
      <!-- je Prüfung eine Zeile; Warnfarbe nur an der Zeile, die verletzt ist -->
      <div class="result" role="status">
        {#if scrIssue}<span class="bad">{scrIssue}</span>{/if}
        {#if ws.setbacksLoading && !ws.setbacks}<span>{t('Checking…')}</span>
        {:else if ws.setbacks?.violations}<span class="bad">{t('Setback areas: {n} wall(s) violate', { n: ws.setbacks.violations })}</span>
        {:else if ws.setbacks}<span>{t('Setback areas kept')}</span>{/if}
        {#if ws.setbacks?.notes}<span>{t('Note: {n} area(s) reach past the street middle', { n: ws.setbacks.notes })}</span>{/if}
      </div>
      <div class="result-actions">
        {#if !locked}
          <button type="button" class="text-link remove" onclick={clearZone}>{t('Remove buildings from zone')}</button>
        {/if}
        <button type="button" class="text-link review" onclick={() => ws.setStep('review')}>{t('Review')}<Icon name="chevron-right" size={14} /></button>
      </div>
    {/if}
  </div>
</div>

<style>
  /* Website-Sprache (18.11.2026): Abschnitte zwischen Haarlinien (s-fp-gruppe), Feldnamen DM Sans gedämpft,
     Zahlenfelder und Werte in DM Mono, gewählte Chips mit Fliederhauch und violettem Innenring. */
  .gz {
    display: flex;
    flex-direction: column;
    gap: 14px;
  }
  .group {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .group + .group,
  .rules {
    padding-top: 14px;
    border-top: 1px solid var(--linie-2);
  }
  .group-head,
  .box-head,
  .height-head {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
  }
  .pair-row {
    display: grid;
    grid-template-columns: 2fr 4fr;
    gap: 10px;
    margin-top: 6px;
  }
  .pair-col {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
  }
  .target {
    padding: 0;
  }
  .far {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .far-lbl {
    font-size: var(--fs-wert);
    font-weight: 500;
    color: var(--tinte-2);
  }
  /* Ein Feldstil für GFZ, BGF, Geschosse und Max. Höhe: Haarlinie, Radius 6, 32 px; Wert in DM Mono rechts */
  .far-num,
  .gfa-num,
  .num {
    box-sizing: border-box;
    height: 32px;
    padding: 0 8px;
    border: 1px solid var(--linie);
    border-radius: var(--r-knopf-s);
    background: #fff;
    color: var(--tinte);
    font: 500 var(--fs-wert) var(--font-family-mono);
    text-align: right;
    font-variant-numeric: tabular-nums;
    transition: border-color 160ms var(--kurve), box-shadow 160ms var(--kurve);
  }
  .far-num:hover:not(:disabled),
  .gfa-num:hover:not(:disabled),
  .num:hover:not(:disabled) {
    border-color: var(--linie-knopf);
  }
  .far-num:focus,
  .gfa-num:focus,
  .num:focus {
    outline: none;
    border-color: var(--v-500);
    box-shadow: 0 0 0 3px var(--v-100);
  }
  .far-num:disabled,
  .gfa-num:disabled,
  .num:disabled {
    background: var(--segment);
    border-color: transparent;
    color: var(--ui-text-3);
  }
  .far-num {
    width: 4rem;
  }
  .gfa-num {
    margin-left: auto;
    width: 5.5rem;
  }
  .far :global(.hk-unit) {
    white-space: nowrap;
    font-size: 11.5px;
  }
  .height-head {
    margin-top: 6px;
  }
  .metric-lbl {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-size: var(--fs-wert);
    font-weight: 500;
    color: var(--tinte-2);
  }
  .mini-note {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    line-height: 1.45;
    margin: -2px 0 4px;
  }
  .mini-lbl {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: var(--fs-ui);
    color: var(--tinte);
    cursor: help;
  }
  .mini-lbl.plain {
    cursor: default;
  }
  .ml {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .ends-row {
    display: grid;
    grid-template-columns: 22px 1fr 22px;
    align-items: center;
    gap: 8px;
  }
  .end {
    display: inline-flex;
    color: var(--tinte-2);
  }
  .hint {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    line-height: 1.45;
  }
  .hint.warn {
    color: var(--ui-warn-text);
  }
  .pick-name {
    font-size: 11.5px;
    color: var(--tinte-2);
  }
  .result {
    display: flex;
    flex-direction: column;
    font-size: var(--ui-fs-1);
    line-height: 1.45;
    color: var(--tinte-2);
    font-variant-numeric: tabular-nums;
  }
  .result .bad {
    color: var(--ui-warn-text);
  }
  .result-actions {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 12px;
  }
  .text-link.review {
    margin-left: auto;
  }
  .note {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    line-height: 1.45;
  }
  /* Textlink: Violett 600, Unterstreichung erst bei Hover, Chevron schiebt sich 3 px nach rechts */
  .text-link {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    font-size: var(--fs-wert);
    font-weight: 600;
    color: var(--v-500);
    white-space: nowrap;
  }
  .text-link :global(svg) {
    transition: transform 200ms var(--kurve);
  }
  .text-link:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
  .text-link:hover :global(svg) {
    transform: translateX(3px);
  }
  .text-link:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 2px;
    border-radius: var(--r-marke);
  }
  /* leiser Entfernen-Link: Tinte 2 mit dauerhafter, dezenter Unterstreichung (gleich wie im Gebäude-Inspector) */
  .text-link.remove {
    color: var(--tinte-2);
    font-weight: 500;
    text-decoration: underline;
    text-decoration-color: var(--linie-knopf);
    text-underline-offset: 3px;
  }
  .text-link.remove:hover {
    color: var(--tinte);
    text-decoration-color: currentColor;
  }
  .metric {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
  }
  .pair {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .dash {
    color: var(--ui-text-3);
  }
  .ro-note {
    font: 400 11.5px var(--font-family-mono);
    color: var(--tinte-2);
    font-variant-numeric: tabular-nums;
  }
  .num {
    width: 4.75rem;
  }
  .num.sm {
    width: 3.6rem;
  }
  .ro {
    min-width: 3.2rem;
    text-align: right;
    font: 500 var(--fs-wert) var(--font-family-mono);
    padding: 6px 8px;
    background: var(--segment);
    border-radius: var(--r-knopf-s);
    color: var(--tinte-2);
    font-variant-numeric: tabular-nums;
  }
  .grid2 {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .mini {
    display: flex;
    flex-direction: column;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    gap: 4px;
  }
  /* Feld mit Einheit als Suffix (DM Mono, gedämpft) */
  .fld {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  .fld .u {
    font: 400 11.5px var(--font-family-mono);
    color: var(--tinte-2);
  }
  .fld-row {
    display: inline-flex;
    align-items: center;
    gap: 6px;
  }
  .mini input {
    flex: 1;
    min-width: 0;
    height: 32px;
    box-sizing: border-box;
    border: 1px solid var(--linie);
    border-radius: var(--r-knopf-s);
    padding: 0 8px;
    background: #fff;
    font: 500 var(--fs-wert) var(--font-family-mono);
    color: var(--tinte);
    text-align: right;
    font-variant-numeric: tabular-nums;
    transition: border-color 160ms var(--kurve), box-shadow 160ms var(--kurve);
  }
  .mini input:hover {
    border-color: var(--linie-knopf);
  }
  .mini input:focus {
    outline: none;
    border-color: var(--v-500);
    box-shadow: 0 0 0 3px var(--v-100);
  }
  .rules {
    border-bottom: 1px solid var(--linie-2);
  }
  /* haftende Fußzeile mit dem einen Hauptknopf des Panels, Haarlinie oben */
  .footer {
    display: flex;
    flex-direction: column;
    gap: 8px;
    position: sticky;
    bottom: -18px;
    z-index: 1;
    background: var(--panel);
    padding: 12px 0 6px;
    margin-top: -6px;
  }
  .dist {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .chips-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .chips {
    display: flex;
    gap: 2px;
  }
  .chips button {
    display: inline-flex;
    flex-direction: column;
    align-items: center;
    gap: 1px;
    font: 500 11.5px var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    padding: 3px 6px;
    border-radius: var(--r-knopf-s);
    color: var(--tinte-2);
    transition: background-color 160ms var(--kurve), color 160ms var(--kurve);
  }
  .chips button:hover:not(:disabled) {
    background: var(--hover);
    color: var(--tinte);
  }
  .chips button.on {
    background: var(--v-50);
    box-shadow: inset 0 0 0 1px var(--v-500);
    color: var(--v-500);
  }
  .chips button:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 2px;
  }
  /* Variantenverlauf: kompakte Zeilen wie die Chips (Fliederhauch + violetter Innenring = eingesetzt), ab 5 Zeilen scrollbar */
  .variants {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .variants ul {
    display: flex;
    flex-direction: column;
    gap: 1px;
    max-height: 124px;
    overflow-y: auto;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .variants button {
    display: grid;
    grid-template-columns: 22px 1fr auto;
    align-items: center;
    gap: 6px;
    width: 100%;
    height: 24px;
    padding: 0 6px;
    border-radius: var(--r-knopf-s);
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    text-align: left;
    transition: background-color 160ms var(--kurve), color 160ms var(--kurve);
  }
  .variants button:hover:not(:disabled) {
    background: var(--hover);
    color: var(--tinte);
  }
  .variants button.on {
    background: var(--v-50);
    box-shadow: inset 0 0 0 1px var(--v-500);
    color: var(--v-500);
  }
  .variants button:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 2px;
  }
  .v-nr,
  .v-far {
    font: 500 11.5px var(--font-family-mono);
    font-variant-numeric: tabular-nums;
  }
  .v-shape {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
</style>
