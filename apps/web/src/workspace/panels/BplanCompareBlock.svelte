<script lang="ts">
  // Soll-Ist-Vergleich in der Statistik (Dok. 75 §4.1): Festsetzungen des maßgeblichen Baugebiets gegen den Entwurf; ohne
  // Bebauungsplan der Rahmen der Umgebung (Baublock und gegenüberliegende Straßenseite, § 34 BauGB). Die App zeigt nur die
  // Abweichung und verweist auf den Bauturbo – sie wertet nicht, ob die Abweichung zulässig ist.
  import Button from '../../components/ui/Button.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { bplan } from '../../lib/workspace/bplan.svelte';
  import { siteMap } from '../../lib/workspace/siteMap.svelte';
  import { siteAnalysis } from '../../lib/workspace/siteAnalysis.svelte';
  import { compareSurroundings, compareZone, deviations, surroundingsOf, type CompareKey, type CompareRow } from '../../lib/workspace/bplanCompare';
  import { designFigures, windowsLocal } from '../../lib/workspace/bplanDesign';
  import { roman } from '../../lib/workspace/bplanForm';
  import { formatNumber } from '../../lib/util/math';
  import { t } from '../../lib/i18n/index.svelte';
  import FixWithAgent from '../agent/FixWithAgent.svelte';
  import { tooltip } from '../../lib/actions/tooltip';

  const ws = getWorkspace();
  $effect(() => {
    if (ws.projectId) {
      bplan.open(ws.projectId);
      siteAnalysis.open(ws.projectId, ws.evaluationId || null);
    }
  });

  const design = $derived(designFigures(ws.stats, ws.objects, windowsLocal(bplan.record?.windows, ws.referencePoint)));
  const zone = $derived(bplan.activeZone);
  const paragraph = $derived(siteAnalysis.analysis?.planning?.hint.paragraph);
  const base = $derived(siteMap.projectId === ws.projectId ? siteMap.map?.base : undefined);
  const around = $derived(!zone && base ? surroundingsOf(base) : null);
  const rows = $derived<CompareRow[]>(zone ? compareZone(zone, design) : around ? compareSurroundings(around, design) : []);
  const off = $derived(deviations(rows));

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
  /** Anfrage an den Assistenten: alle Abweichungen mit Soll und Ist (Dok. 88 §14) */
  const fixPrompt = $derived.by(() => {
    const list = rows
      .filter((r) => r.state === 'over' || r.state === 'under')
      .map((r) => `${LABEL[r.key]()}: ${t('target {target}, design {actual}', { target: target(r), actual: r.actual === undefined ? '–' : num(r, r.actual) })}`)
      .join('; ');
    return zone
      ? t('The design deviates from the zoning plan ({zone}): {list}. Adjust the design so that it keeps the provisions, keep as much floor area as possible, and show me the change.', { zone: zone.name, list })
      : t('The design deviates from the surroundings (§ 34 BauGB): {list}. Adjust the design so that it fits into the surroundings, keep as much floor area as possible, and show me the change.', { list });
  });
  function delta(r: CompareRow): string {
    if (r.state === 'open') return '–';
    if (r.state === 'kept') return t('kept');
    const d = r.delta ?? 0;
    const sign = d > 0 ? '+' : '−';
    const abs = r.key === 'storeys' ? String(Math.abs(d)) : `${formatNumber(Math.abs(d), r.decimals)}${r.unit ? ' ' + r.unit : ''}`;
    // Verhältniszahlen in Prozent, Maße und Geschosse als Betrag
    return r.unit === '' && r.key !== 'storeys' && r.deltaPct !== undefined ? `${sign}${formatNumber(Math.abs(r.deltaPct), 0)} %` : `${sign}${abs}`;
  }
</script>

{#if zone || (around && around.count > 0) || paragraph === '30'}
  <section class="block" aria-label={zone ? t('Zoning plan') : t('Surroundings')}>
    <h3>
      {zone ? t('Zoning plan') : around?.count ? t('Surroundings') : t('Zoning plan')}
      {#if zone}
        <span class="aside" class:warn={off > 0} use:tooltip={{ text: zone.name, description: off > 0 ? t('Deviations from the plan are possible with the consent of the municipality under § 31 (3) or § 246e BauGB (until 31 December 2030). PLOTRA shows the deviation, not whether it is permissible.') : undefined }}>
          {zone.name}{#if rows.length}{' · '}{off ? t('{n} deviations', { n: off }) : t('kept')}{/if}
        </span>
      {:else if around?.count}
        <span class="aside" class:warn={off > 0} use:tooltip={{ text: t('{n} buildings in the block and across the street, {l} with a storey count.', { n: around.count, l: around.withLevels }), description: off > 0 ? t('Deviating from the surroundings is possible for housing with the consent of the municipality under § 34 (3b) BauGB. PLOTRA shows the deviation, not whether it is permissible.') : undefined }}>§ 34 BauGB{#if off}{' · '}{t('{n} deviations', { n: off })}{/if}</span>
      {/if}
    </h3>

    {#if rows.length}
      <!-- je Größe zwei Zeilen: Name und Abweichung, darunter Soll und Ist (das Panel ist zu schmal für vier Spalten) -->
      <dl class="cmp">
        {#each rows as r (r.key)}
          <div class="r {r.state}">
            <dt>{LABEL[r.key]()}</dt>
            <dd class="d">{#if r.state === 'over' || r.state === 'under'}<Icon name="alert" size={12} />{/if}{delta(r)}</dd>
            <dd class="vals">
              <span>{zone ? (r.mandatory ? t('mandatory') : t('Provision')) : t('Surroundings')} <b>{target(r)}</b></span>
              <span>{t('Design')} <b>{r.actual === undefined ? '–' : num(r, r.actual)}</b></span>
            </dd>
          </div>
        {/each}
      </dl>
    {/if}

    {#if zone}
      {#if !rows.length}<p class="note">{t('No provisions on the extent of use entered for this zone yet.')}</p>{/if}
      {#if !zone.confirmed}<p class="note warn"><Icon name="alert" size={13} />{t('Values not yet checked against the plan.')}</p>{/if}
    {:else if !around?.count}
      <p class="note">{t('A zoning plan applies – enter its provisions.')}</p>
    {/if}

    <div class="actions">
      {#if off > 0}<FixWithAgent prompt={fixPrompt} />{/if}
      <Button size="small" variant="ghost" icon={zone ? 'pencil' : 'plus'} onclick={() => (bplan.dialogOpen = true)}>{zone ? t('Provisions') : t('Enter zoning plan')}</Button>
    </div>
  </section>
{/if}

<style>
  /* wie `.block` in StatisticsPanel: Haarlinie über die Panelbreite, Abstand 16, Inhalt 12 */
  .block {
    display: flex;
    flex-direction: column;
    gap: var(--p-abstand-zeile);
    margin: var(--p-abstand-gruppe) calc(-1 * var(--p-abstand-gruppe)) 0;
    padding: var(--p-abstand-gruppe) var(--p-abstand-gruppe) 0;
    border-top: 1px solid var(--fog);
  }
  h3 {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 0 0 2px;
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.005em;
    color: var(--tinte);
  }
  .aside {
    margin-left: auto;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-normal);
    color: var(--tinte-2);
  }
  .aside.warn {
    color: var(--ui-warn-text);
  }
  .cmp {
    margin: 0;
    display: flex;
    flex-direction: column;
  }
  .r {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    column-gap: 12px;
    row-gap: 2px;
    align-items: baseline;
    padding: 8px 0;
  }
  .r + .r {
    border-top: 1px solid var(--linie-2);
  }
  dt {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: var(--fs-ui);
    color: var(--tinte);
  }
  dd {
    margin: 0;
  }
  .d {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    font: var(--p-gewicht-betont) var(--p-schrift-12)/var(--p-zeile-ui) var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    color: var(--tinte-2);
  }
  .r.kept .d,
  .r.open .d {
    font-family: inherit;
    font-weight: var(--p-gewicht-normal);
    font-size: var(--ui-fs-1);
  }
  .r.over .d,
  .r.under .d {
    color: var(--ui-warn-text);
  }
  .r.over .d :global(svg),
  .r.under .d :global(svg) {
    color: var(--ui-warn);
  }
  .vals {
    grid-column: 1 / -1;
    display: flex;
    flex-wrap: wrap;
    gap: 2px 12px;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .vals b {
    font: var(--p-gewicht-betont) var(--p-schrift-12)/var(--p-zeile-ui) var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    color: var(--tinte);
  }
  .note {
    margin: 0;
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
  }
  .note.warn {
    display: flex;
    align-items: center;
    gap: 4px;
    color: var(--ui-warn-text);
  }
  .note.warn :global(svg) {
    color: var(--ui-warn);
  }
  .actions {
    display: flex;
  }
</style>
