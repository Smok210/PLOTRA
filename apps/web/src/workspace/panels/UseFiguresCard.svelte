<script lang="ts">
  // Kennzahlen der Nutzungen ohne Grundriss-Tiefe (Dok. 121 §14.2): Hotel, Büro, Rechenzentrum … sind bis N1/N2 Baukörper;
  // im Grundriss-Schritt zeigt diese Karte für das Haus BGF, NUF und Leitgröße je Nutzung.
  import { getWorkspace } from '../../lib/workspace/context';
  import { t } from '../../lib/i18n/index.svelte';
  import { formatNumber } from '../../lib/util/math';
  import { lodgingFindings, officeFindings, plannedOffice, plannedRooms, useOf, useRows } from '@plotra/engine/uses';
  import type { BuildingObject } from '../../lib/types';
  import SegmentedControl from '../../components/ui/SegmentedControl.svelte';
  import { lodgingGroupOf, lodgingMixOf, officeFitOutOf, planCheckSummary, planVariantRanking } from '../../lib/workspace/officeFloorModel';
  import { programPlanOf } from '../../lib/program/programPlan';
  import { officeFanBuilding } from '../../lib/workspace/floorPlan';
  import { officeWings } from '@plotra/engine/officeRooms';

  let { building }: { building: BuildingObject } = $props();
  const ws = getWorkspace();

  const rows = $derived.by(() => {
    const s = ws.stats.buildings.find((x) => x.buildingId === building.id);
    if (!s) return [];
    return useRows([{ building: building as never, gfa: s.gfa, nia: s.nia, units: s.units }]).filter((r) => useOf(r.use)?.depth === 'massing' && r.use !== 'commercial');
  });
  const fn = (id: string) => ws.buildingFunctions.find((f) => f.id === id);
  // Beherbergung (Dok. 121 N1): geplante Zimmer, davon barrierefrei, längster Rettungsweg/Stichflur und Befunde
  const planned = $derived(plannedRooms(building as never));
  const findings = $derived(lodgingFindings([building as never]));
  const findingText = (f: (typeof findings)[number]) =>
    f.kind === 'bf'
      ? t('Only {p} % barrier-free rooms (at least 10 %).', { p: Math.round(f.value * 100) })
      : f.kind === 'stich'
        ? t('Dead-end corridor {m} m (at most 15 m).', { m: Math.round(f.value) })
        : f.kind === 'route'
          ? t('Escape route {m} m (at most 35 m).', { m: Math.round(f.value) })
          : (f.kind as string) === 'hh60'
          ? t('High-rise of {m} m: above 60 m every floor needs two safety stairwells.', { m: Math.round(f.value) })
          : t('{n} guest beds: a second stair in the other direction is needed.', { n: Math.round(f.value) });
  // Büro (N2): Zonenplan, Mieteinheiten ≤ 400 m², Rettungsweg
  const office = $derived(plannedOffice(building as never));
  const oFindings = $derived(officeFindings([building as never]));
  const FORM: Record<string, string> = { '2B': 'cellular offices', '3B': 'combi offices', OS: 'open space' };
  // Ausbau (Blockrand-Referenz Dok. 121): dieselbe Struktur aus Kernen, Fluren und Stützen als Zellenbüros oder Open Space
  // Mit Raumprogramm (N6) belegt das Programm die Räume – der Schalter wirkt dann nicht
  const programmed = $derived(!!programPlanOf(ws.objects)?.layouts.get(building.id)?.size);
  const fit = $derived(officeFitOutOf(building) ?? {});
  const fitOut = $derived(fit['*'] ?? 'auto');
  /** Ausbau setzen: `key` = `*` (ganzes Haus) oder `w:<Flügel>`; 'auto' entfernt den Eintrag */
  const setFit = (key: string, v: string) =>
    ws.update(building.id, (o) => {
      const b = o as BuildingObject;
      const { officeFitOut: _, ...rest } = b.properties;
      const next: Record<string, 'cells' | 'open'> = { ...fit };
      if (v === 'cells' || v === 'open') next[key] = v;
      else delete next[key];
      b.properties = Object.keys(next).length ? { ...rest, officeFitOut: next } : (rest as BuildingObject['properties']);
      return b;
    });
  // Flügel (Dok. 121 Blockrand): Himmelsrichtung im Objektsystem, für die Anzeige um die Drehung des Gebäudes gedreht
  const wings = $derived.by(() => {
    const md = building.detailing.type === 'detailed' ? (building.detailing.meshDatas as unknown as object[] | undefined) : undefined;
    return md?.length ? officeWings(md as never) : [];
  });
  const WING_LABEL = ['East wing', 'North-east wing', 'North wing', 'North-west wing', 'West wing', 'South-west wing', 'South wing', 'South-east wing'];
  const wingLabel = (angle: number) => t(WING_LABEL[Math.round((((angle + (building.transformation.rotation ?? 0)) % 360) + 360) % 360 / 45) % 8]!);
  let perWing = $state(false);
  // Zimmermix (16.12.2026): Anteil der Zimmer, die paarweise zu Suiten bzw. Zweier-Apartments werden (Grundrisse im Plan)
  const mix = $derived(lodgingMixOf(building));
  const grouped = $derived(lodgingGroupOf(building) > 0);
  /** Zweier-Anteil setzen; 'group' wählt die Flurgemeinschaft als ganze Variante (Variantenvergleich: Einzelzimmer + Gruppenküchen) */
  const setMix = (v: number | 'group') =>
    ws.update(building.id, (o) => {
      const b = o as BuildingObject;
      const { lodgingMix: _, lodgingGroup: g, ...rest } = b.properties as BuildingObject['properties'] & { lodgingMix?: number; lodgingGroup?: number };
      b.properties = (v === 'group' ? { ...rest, lodgingGroup: 6 } : { ...rest, ...(g ? { lodgingGroup: g } : {}), ...(v > 0 ? { lodgingMix: v } : {}) }) as BuildingObject['properties'];
      return b;
    });
  /** Wohnheim-Küche (15.12.2026): Pantry je Zimmer oder Flurgemeinschaft (Gruppenküche je 6 Zimmer), unabhängig vom Zweier-Anteil */
  const setGroup = (on: boolean) =>
    ws.update(building.id, (o) => {
      const b = o as BuildingObject;
      const { lodgingGroup: _g, ...rest } = b.properties as BuildingObject['properties'] & { lodgingGroup?: number };
      b.properties = (on ? { ...rest, lodgingGroup: 6 } : rest) as BuildingObject['properties'];
      return b;
    });
  // Prüfung der Grundrisse (16.12.2026): Arbeitsplätze bzw. Zimmer und Befunde nach ASR über alle Geschosse
  const check = $derived(planCheckSummary(building));
  // Varianten vergleichen (wie die Wohnvarianten): erst auf Wunsch gerechnet – je Variante alle Geschosse
  let compare = $state(false);
  const ranking = $derived(compare ? planVariantRanking(building) : null);
  const FIT_LABEL: Record<string, string> = { auto: 'By depth', cells: 'Cellular', open: 'Open-plan' };
  const variantLabel = (v: string | number) => (v === 'group' ? t('Shared kitchens (groups of 6)') : typeof v === 'string' ? t(FIT_LABEL[v] ?? v) : v ? `${Math.round(v * 100)} %` : t('None'));
  const isCurrent = (v: string | number) => (v === 'group' ? grouped : typeof v === 'string' ? (fit['*'] ?? 'auto') === v && !Object.keys(fit).some((k) => k !== '*') : !grouped && Math.abs(mix - v) < 0.005);
  // Empfehlung je Flügel (Varianten je Abschnitt wie beim Wohnen): erst auf Wunsch, je Flügel drei Rechnungen über alle Geschosse
  const wingBest = $derived.by(() => {
    const m = new Map<string, string | number>();
    if (!perWing || wings.length < 2) return m;
    for (const w of wings) {
      const r = planVariantRanking(building, w.wing);
      const best = r?.find((x) => x.rank === 1);
      if (best) m.set(w.wing, best.value);
    }
    return m;
  });
  const applyVariant = (v: string | number) => (v === 'group' ? setMix('group') : typeof v === 'string' ? setFit('*', v) : setMix(v));
  const CHECK_TEXT: Record<string, string> = {
    asrArea: '{n} rooms below the minimum floor area (ASR A1.2)',
    roomArea: '{n} guest rooms below the minimum floor area (12 m² without bathroom)',
    asrMove: '{n} workplaces without the free movement area of 1.5 m² (ASR A1.2)',
    noSight: '{n} workplaces without a view to the outside (ASR A3.4)',
    noAccess: '{n} rooms without access from the corridor',
    unitNoCore: '{n} tenant units without direct stair access'
  };
  // Büro-Punkthaus (officeFan.ts): Bürogeschosse haben Grundrisse, auch ohne detaillierte Teilung
  const fanOffice = $derived(officeFanBuilding(building as never));
  const massingOnly = $derived(rows.some((r) => !planned.has(r.use) && !office.has(r.use) && !fanOffice));
  const lead = (r: (typeof rows)[number]) =>
    (useOf(r.use)?.leads ?? [])
      .filter((l) => r.leads[l.id] !== undefined)
      .map((l) => `${formatNumber(r.leads[l.id]!, l.decimals)}${l.unit === 'M2' ? ' m²' : l.unit === 'MW' ? ' MW' : ''} ${t(l.label)}`)
      .join(' · ');
</script>

{#if rows.length}
  <div class="use-figures">
    {#each rows as r (r.use)}
      <div class="row">
        <span class="sw" style:background={fn(r.use)?.color ?? 'transparent'} aria-hidden="true"></span>
        <span class="name">{t(fn(r.use)?.name ?? r.use)}</span>
        <span class="v hk-num">{formatNumber(r.gfa, 0)} m² {t('GFA')} · {formatNumber(r.nia, 0)} m² {t('NIA')}</span>
        {#if lead(r)}<span class="lead">{lead(r)}</span>{/if}
        {#if planned.get(r.use)}
          {@const p = planned.get(r.use)!}
          <span class="lead">{t('{n} barrier-free', { n: p.bf })} · {t('escape route ≤ {m} m', { m: Math.round(p.routeMax) })}</span>
          <div class="fit">
            <span class="wing-name">{t(r.use === 'student' ? 'Double apartments' : 'Suites')}</span>
            <SegmentedControl
              label={t(r.use === 'student' ? 'Double apartments' : 'Suites')}
              stretch
              value={String(mix)}
              onchange={(v) => setMix(Number(v))}
              options={[
                { value: '0', label: t('None') },
                // Wert aus dem Raumprogramm (Soll-Ist „Zimmermix übernehmen“) als eigene Stufe zwischen den festen
                ...(mix > 0 && mix !== 0.2 && mix !== 0.4 ? [{ value: String(mix), label: `${Math.round(mix * 100)} %` }] : []),
                { value: '0.2', label: '20 %' },
                { value: '0.4', label: '40 %' }
              ].sort((a, b) => Number(a.value) - Number(b.value))}
            />
          </div>
          {#if r.use === 'student'}
            <div class="fit">
              <span class="wing-name">{t('Kitchen')}</span>
              <SegmentedControl
                label={t('Kitchen')}
                stretch
                value={grouped ? 'group' : 'own'}
                onchange={(v) => setGroup(v === 'group')}
                options={[
                  { value: 'own', label: t('In each room') },
                  { value: 'group', label: t('Shared (per 6 rooms)') }
                ]}
              />
            </div>
          {/if}
        {/if}
        {#if office.get(r.use)}
          {@const o = office.get(r.use)!}
          <span class="lead">{o.forms.map((x) => t(FORM[x] ?? x)).join(', ')} · {t('{n} tenant units up to {a} m²', { n: o.units, a: formatNumber(o.unitMax, 0) })} · {t('escape route ≤ {m} m', { m: Math.round(o.routeMax) })}</span>
          {#if programmed}
            <span class="lead">{t('The rooms follow the room programme.')}</span>
          {:else}
          <div class="fit">
            <SegmentedControl
              label={t('Fit-out')}
              stretch
              value={fitOut}
              onchange={(v) => setFit('*', v)}
              options={[
                { value: 'auto', label: t('By depth') },
                { value: 'cells', label: t('Cellular') },
                { value: 'open', label: t('Open-plan') }
              ]}
            />
            {#if wings.length > 1}
              <button type="button" class="wing-toggle" aria-expanded={perWing} onclick={() => (perWing = !perWing)}>{t('Per wing')} {perWing ? '▴' : '▾'}</button>
              {#if perWing}
                {#each wings as w (w.wing)}
                  <div class="wing">
                    <span class="wing-name">{wingLabel(w.angle)} <span class="hk-num">{formatNumber(w.area, 0)} m²</span>{#if wingBest.get(w.wing)} <span class="muted">· {t('recommended')}: {variantLabel(wingBest.get(w.wing)!)}</span>{/if}</span>
                    <SegmentedControl
                      label={wingLabel(w.angle)}
                      stretch
                      value={fit[`w:${w.wing}`] ?? 'auto'}
                      onchange={(v) => setFit(`w:${w.wing}`, v)}
                      options={[
                        { value: 'auto', label: t('Like the house') },
                        { value: 'cells', label: t('Cellular') },
                        { value: 'open', label: t('Open-plan') }
                      ]}
                    />
                  </div>
                {/each}
              {/if}
            {/if}
          </div>
          {/if}
        {/if}
        {#if check && (office.get(r.use) || planned.get(r.use))}
          <span class="lead">{office.get(r.use) ? t('{n} workplaces in the floor plans', { n: check.workplaces }) : t('{n} rooms in the floor plans', { n: check.rooms })}</span>
          {#each Object.entries(check.findings) as [k, n] (k)}
            <span class="warn">{t(CHECK_TEXT[k] ?? k, { n: n ?? 0 })}</span>
          {/each}
          {#if !programmed}
            <div class="fit">
            <button type="button" class="wing-toggle" aria-expanded={compare} onclick={() => (compare = !compare)}>{t('Compare variants')} {compare ? '▴' : '▾'}</button>
            {#if compare && ranking}
              <ol class="ranking" data-testid="plan-variants">
                {#each [...ranking].sort((a, c) => a.rank - c.rank) as v (String(v.value))}
                  <li class:current={isCurrent(v.value)}>
                    <button type="button" onclick={() => applyVariant(v.value)} disabled={ws.readOnly || isCurrent(v.value)}>
                      <span class="hk-num">{v.rank}.</span>
                      <span>{variantLabel(v.value)}</span>
                      <span class="muted">{v.rank === 1 ? `${t(office.get(r.use) ? 'recommended' : 'most rooms')} · ` : ''}{office.get(r.use) ? t('{n} workplaces', { n: v.workplaces }) : t('{n} rooms', { n: v.rooms })} · {v.findings ? t('{n} findings', { n: v.findings }) : t('no findings')}</span>
                    </button>
                  </li>
                {/each}
              </ol>
            {/if}
            </div>
          {/if}
        {/if}
        {#each oFindings.filter((f) => f.use === r.use) as f (f.kind)}
          <span class="warn">{f.kind === 'route' ? t('Escape route {m} m (at most 35 m).', { m: Math.round(f.value) }) : (f.kind as string) === 'hh60' ? t('High-rise of {m} m: above 60 m every floor needs two safety stairwells.', { m: Math.round(f.value) }) : t('{n} tenant units without direct stair access need a protected corridor.', { n: f.value })}</span>
        {/each}
        {#each findings.filter((f) => f.use === r.use) as f (f.kind)}
          <span class="warn">{findingText(f)}</span>
        {/each}
      </div>
    {/each}
    {#if massingOnly}<p class="hint">{t('These floors are planned as massing for now; floor plans for this use follow in a later stage.')}</p>{/if}
  </div>
{/if}

<style>
  .use-figures {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .row {
    display: grid;
    grid-template-columns: 12px 1fr;
    column-gap: 8px;
    row-gap: 2px;
    font-size: var(--ui-fs-1);
  }
  .sw {
    width: 12px;
    height: 12px;
    border-radius: 3px;
    align-self: center;
    box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.12);
  }
  .name {
    color: var(--tinte);
  }
  .v,
  .lead {
    grid-column: 2;
    color: var(--tinte-2);
  }
  .fit {
    grid-column: 2;
    margin-top: 4px;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
.ranking {
    list-style: none;
    margin: 4px 0 0;
    padding: 0;
    display: grid;
    gap: 2px;
  }
  .ranking button {
    all: unset;
    display: grid;
    grid-template-columns: 1.5em auto 1fr;
    align-items: baseline;
    gap: 6px;
    width: 100%;
    box-sizing: border-box;
    padding: 4px 6px;
    border-radius: 8px;
    cursor: pointer;
    font-size: inherit;
  }
  .ranking button:hover:not(:disabled) {
    background: var(--hk-fog-50, rgba(0, 0, 0, 0.04));
  }
  .ranking li.current button {
    cursor: default;
    font-weight: 600;
  }
  .ranking .muted {
    opacity: 0.7;
    text-align: right;
  }
    .wing-toggle {
    align-self: flex-start;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    color: var(--tinte-2);
    cursor: pointer;
  }
  .wing-toggle:hover {
    color: var(--tinte);
  }
  .wing {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .wing-name {
    color: var(--tinte);
  }
  .wing-name .hk-num {
    color: var(--tinte-2);
  }
  .warn {
    grid-column: 2;
    color: var(--ui-warn-text);
  }
  .hint {
    margin: 0;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
</style>
