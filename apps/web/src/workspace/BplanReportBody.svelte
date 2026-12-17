<script lang="ts">
  // Berichtsblatt „Vorhaben und Abweichungen“ (Dok. 75 §4.4): links Soll und Ist je Festsetzung, rechts Plan, Vorschrift und Frist.
  // Höchstens acht Zeilen, keine Fließtexte (Blattregeln Dok. 61). Die Maße sind die der Berichtsblätter (A3 quer).
  import { bplan } from '../lib/workspace/bplan.svelte';
  import { bplanBasisText } from '../lib/workspace/bplanSheet';
  import { consentDeadline } from '../lib/workspace/bplanScenario';
  import type { CompareKey, CompareRow, Surroundings } from '../lib/workspace/bplanCompare';
  import { roman } from '../lib/workspace/bplanForm';
  import { formatNumber } from '../lib/util/math';
  import { t, intlLocale } from '../lib/i18n/index.svelte';

  /** part (Bericht 17.12.2026: Entscheidungsvorlage auf einem Blatt): nur die Tabelle (`main`) oder nur Grundlage/Frist (`side`) */
  let { rows, around = null, part = 'all' }: { rows: CompareRow[]; around?: Surroundings | null; part?: 'all' | 'main' | 'side' } = $props();
  const zone = $derived(bplan.activeZone);
  const rec = $derived(bplan.record);
  const basis = $derived(zone ? 'plan' : 'surroundings');
  const basisText = $derived(bplanBasisText(basis, rows));
  const deadline = $derived(rec?.consent?.requestedAt ? consentDeadline(rec.consent.requestedAt, rec.consent.participationDays ?? 0) : null);
  const day = (isoDay: string) => new Date(`${isoDay}T12:00:00`).toLocaleDateString(intlLocale(), { day: '2-digit', month: '2-digit', year: 'numeric' });

  const LABEL: Record<CompareKey, () => string> = {
    grz: () => t('GRZ'),
    gr: () => t('Footprint'),
    gfz: () => t('GFZ'),
    gf: () => t('Floor area'),
    storeys: () => t('Full storeys'),
    eaves: () => t('Eaves height'),
    ridge: () => t('Ridge height'),
    height: () => t('Building height'),
    footprint: () => t('Footprint per building'),
    window: () => t('Within the building window'),
  };
  const num = (r: CompareRow, v: number) => (r.key === 'storeys' ? roman(v) : `${formatNumber(v, r.decimals)}${r.unit ? ' ' + r.unit : ''}`);
  const target = (r: CompareRow) => (r.targetMin !== undefined && r.targetMin !== r.target ? `${num(r, r.targetMin)}–${num(r, r.target)}` : r.mandatory || r.key === 'window' ? num(r, r.target) : t('up to {v}', { v: num(r, r.target) }));
  function delta(r: CompareRow): string {
    if (r.state === 'open') return '–';
    if (r.state === 'kept') return t('kept');
    const d = r.delta ?? 0;
    const sign = d > 0 ? '+' : '−';
    return r.unit === '' && r.key !== 'storeys' && r.deltaPct !== undefined ? `${sign}${formatNumber(Math.abs(r.deltaPct), 0)} %` : `${sign}${r.key === 'storeys' ? Math.abs(d) : `${formatNumber(Math.abs(d), r.decimals)} ${r.unit}`}`;
  }
  /** Skala je Zeile: der größere von Soll und Ist liegt bei rund 90 % der Breite – so bleibt auch eine große Überschreitung ablesbar */
  const pos = (v: number, r: CompareRow) => `${Math.max(0, Math.min(100, (v / (Math.max(r.target, r.actual ?? 0) * 1.1)) * 100))}%`;
</script>

<div class="bp" class:dense={part !== 'all'} data-testid="report-bplan">
  {#if part !== 'side'}
  <section class="bp-main">
    <table>
      <thead>
        <tr>
          <th></th>
          <th class="r">{zone ? t('Provision') : t('Surroundings')}</th>
          <th class="r">{t('Design')}</th>
          <th class="bar"></th>
          <th class="r">{t('Deviation')}</th>
        </tr>
      </thead>
      <tbody>
        {#each rows.slice(0, 8) as r (r.key)}
          <tr class={r.state}>
            <th scope="row">{LABEL[r.key]()}{#if r.mandatory}<small>{t('mandatory')}</small>{/if}</th>
            <td class="r">{target(r)}</td>
            <td class="r ist">{r.actual === undefined ? '–' : num(r, r.actual)}</td>
            <td class="bar">
              {#if r.actual !== undefined && r.target > 0}
                <span class="track"><i class="fill" style:width={pos(r.actual, r)}></i><i class="mark" style:left={pos(r.target, r)}></i></span>
              {/if}
            </td>
            <td class="r d">{delta(r)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
    <p class="legend"><i class="k-fill"></i>{t('Design')}<i class="k-mark"></i>{zone ? t('Provision') : t('upper end of the surroundings')}</p>
  </section>
  {/if}

  {#if part !== 'main'}
  <section class="bp-side">
    <div class="blk">
      <h3>{zone ? t('Zoning plan') : t('Surroundings')}</h3>
      {#if zone}
        <dl>
          {#if rec?.planName}<div><dt>{t('Plan data')}</dt><dd>{rec.planName}</dd></div>{/if}
          {#if rec?.stage || rec?.date}<div><dt>{t('Plan status')}</dt><dd>{[rec?.stage, rec?.date].filter(Boolean).join(' · ')}</dd></div>{/if}
          <div><dt>{t('Zoning district')}</dt><dd>{zone.name}{#if zone.landUse && !zone.name.includes(zone.landUse)} · {zone.landUse}{/if}{#if zone.buildingMode} · {{ open: t('open'), closed: t('closed'), deviating: t('deviating') }[zone.buildingMode]}{/if}</dd></div>
          {#if rec?.baunvo}<div><dt>BauNVO</dt><dd>{rec.baunvo}</dd></div>{/if}
        </dl>
        {#if !zone.confirmed}<p class="warn">{t('Values not yet checked against the plan.')}</p>{/if}
      {:else if around}
        <dl>
          <div><dt>{t('Compared with')}</dt><dd>{t('{n} buildings in the block and across the street, {l} with a storey count.', { n: around.count, l: around.withLevels })}</dd></div>
          <div><dt>{t('Planning law')}</dt><dd>§ 34 BauGB</dd></div>
        </dl>
      {/if}
    </div>

    {#if basisText}
      <div class="blk">
        <h3>{t('Legal basis for the deviation')}</h3>
        <p>{basisText}</p>
      </div>
    {/if}

    {#if deadline}
      <div class="blk">
        <h3>{t('Consent of the municipality')}</h3>
        <dl>
          <div><dt>{t('Request received on')}</dt><dd>{day(rec?.consent?.requestedAt ?? '')}</dd></div>
          <div><dt>{t('Deadline')}</dt><dd><strong>{day(deadline.end)}</strong></dd></div>
          {#if rec?.consent?.conditions}<div><dt>{t('Conditions of the municipality')}</dt><dd>{rec.consent.conditions}</dd></div>{/if}
        </dl>
      </div>
    {/if}

    {#if part === 'all'}<p class="ref">{t('PLOTRA shows deviations, not whether they are permissible. Building regulations of the state (setback areas, parking, fire safety) apply unchanged.')}</p>{/if}
  </section>
  {/if}
</div>

<style>
  .bp {
    flex: 1;
    min-width: 0;
    display: flex;
    gap: 64px;
    padding-top: 16px;
  }
  .bp-main {
    flex: 1;
    min-width: 0;
  }
  .bp.dense {
    padding-top: 0;
    flex: none;
  }
  .bp.dense .bp-side {
    width: auto;
    flex: 1;
  }
  .bp.dense tbody th,
  .bp.dense td {
    padding: 12px 0;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-variant-numeric: tabular-nums;
  }
  thead th {
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--ui-text-2);
    padding: 0 0 10px;
    border-bottom: 1px solid var(--ui-line-strong);
    text-align: left;
  }
  tbody th {
    text-align: left;
    font-size: var(--p-schrift-16);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    padding: 16px 0;
  }
  tbody th small {
    display: block;
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-normal);
    color: var(--ui-text-2);
  }
  td {
    padding: 16px 0;
    font: var(--p-gewicht-betont) var(--p-schrift-18)/var(--p-zeile-eng) var(--font-family-mono);
    color: var(--ui-text-2);
  }
  tbody tr {
    border-bottom: 1px solid var(--ui-line);
  }
  .r {
    text-align: right;
    padding-left: 16px;
    white-space: nowrap;
  }
  td.ist {
    color: var(--tinte);
  }
  .bar {
    width: 30%;
    padding-left: 24px;
  }
  .track {
    position: relative;
    display: block;
    height: 10px;
    border-radius: var(--r-balken);
    background: var(--grey-200, var(--fog-25));
  }
  .fill {
    position: absolute;
    inset: 0 auto 0 0;
    border-radius: var(--r-balken);
    background: var(--v-300, var(--fog-100));
  }
  tr.over .fill,
  tr.under .fill {
    background: var(--ui-warn);
  }
  .mark {
    position: absolute;
    top: -5px;
    bottom: -5px;
    width: 2px;
    margin-left: -1px;
    background: var(--tinte);
  }
  td.d {
    font-size: var(--p-schrift-16);
  }
  tr.kept td.d,
  tr.open td.d {
    font-family: inherit;
    font-weight: var(--p-gewicht-normal);
    font-size: var(--p-schrift-15);
  }
  tr.over td.d,
  tr.under td.d {
    color: var(--ui-warn-text);
    font-weight: var(--p-gewicht-betont);
  }
  .legend {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 16px 0 0;
    font-size: var(--p-schrift-13);
    color: var(--ui-text-2);
  }
  .k-fill {
    width: 18px;
    height: 8px;
    border-radius: var(--r-balken);
    background: var(--v-300, var(--fog-100));
  }
  .k-mark {
    width: 2px;
    height: 16px;
    margin-left: 12px;
    background: var(--tinte);
  }
  .bp-side {
    width: 560px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 24px;
  }
  h3 {
    margin: 0 0 10px;
    font-size: var(--p-schrift-15);
    font-weight: var(--p-gewicht-betont);
    color: var(--ui-text);
  }
  dl {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  dl div {
    display: grid;
    grid-template-columns: 150px minmax(0, 1fr);
    gap: 12px;
    font-size: var(--p-schrift-15);
    line-height: var(--p-zeile-klein);
  }
  dt {
    color: var(--ui-text-2);
  }
  dd {
    margin: 0;
    color: var(--tinte);
  }
  .blk p {
    margin: 0;
    font-size: var(--p-schrift-15);
    line-height: var(--p-zeile-klein);
    color: var(--tinte);
  }
  .warn {
    margin-top: 8px !important;
    color: var(--ui-warn-text) !important;
  }
  .ref {
    margin: auto 0 0;
    font-size: var(--p-schrift-13);
    line-height: var(--p-zeile-klein);
    color: var(--ui-text-2);
  }
</style>
