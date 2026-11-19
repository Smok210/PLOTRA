<script lang="ts">
  // Eignungsprofil (Dok. 60, Stufe 1): Reiter „Eignung“ der rechten Spalte im Schritt „Standort“ (Konzept §5).
  // Kopf: Profilwahl (Chips, Violett nur für die Wahl), darunter Ausschlussgründe als rote Leiste. Teilnoten als Balken 0–100 in
  // Tinte (keine Ampel), Datenbasis klein daneben, „vorläufig“ grau. Gesamtnote nur, wenn der Server sie freigibt, sonst der Grund.
  // Klick auf einen Teilbereich zeigt die Kriterien mit Wert, Beitrag, Kurve und Quelle; Lage- und Grünkriterien springen in die
  // passende Ansicht des Plans.
  import Checkbox from '../../components/ui/Checkbox.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { siteMap } from '../../lib/workspace/siteMap.svelte';
  import { suitability } from '../../lib/workspace/suitability.svelte';
  import { SUITABILITY_PROFILE_IDS, type SuitabilityCriterion, type SuitabilitySubArea } from '../../lib/workspace/suitabilityTypes';
  import { blockText, criterionDetail, criterionLabel, criterionValue, curveText, missingInfoLabel, pointsText, profileLabel, subAreaLabel } from '../../lib/workspace/suitabilityText';
  import { formatNumber } from '../../lib/util/math';
  import { t } from '../../lib/i18n/index.svelte';

  const ws = getWorkspace();

  $effect(() => {
    if (ws.projectId) suitability.open(ws.projectId, ws.evaluationId || null, !ws.readOnly && !ws.shareToken);
  });

  const data = $derived(suitability.data);
  const profile = $derived(suitability.profile);
  const crits = $derived(profile ? profile.subAreas.flatMap((a) => a.criteria) : []);
  const found = $derived(crits.filter((c) => c.exclusion?.kind === 'found'));
  const missingChecks = $derived(crits.filter((c) => c.exclusion?.kind === 'missing'));
  const canEdit = $derived(suitability.canEdit);

  const pct = (v: number) => `${formatNumber(v * 100, 0)} %`;
  const date = (iso?: string) => (iso ? new Date(iso).toLocaleDateString() : '');
  const checkedText = (c: SuitabilityCriterion) =>
    c.exclusion?.checkedBy ? t('checked by {name} on {date}', { name: c.exclusion.checkedBy, date: date(c.exclusion.checkedAt) }) : t('checked on {date}', { date: date(c.exclusion?.checkedAt) });

  /** in die passende Ansicht des Plans springen */
  function show(c: SuitabilityCriterion) {
    if (c.link === 'layers') {
      siteMap.setView('layers');
      if (!siteMap.sheets.includes('green')) siteMap.toggleSheet('green');
      siteMap.detailTab = 'view';
      return;
    }
    siteMap.setMode('walk');
    if (!c.target) {
      siteMap.setView(c.id === 'stop' ? 'network' : 'reach');
      siteMap.detailTab = 'view';
      return;
    }
    siteMap.setView('reach');
    const poi = siteMap.map?.pois.find((p) => p.id === c.target!.poiId);
    if (poi && !siteMap.groups.includes(poi.group)) siteMap.toggleGroup(poi.group);
    // selectPoi stellt den Reiter auf „Ansicht“ (gewähltes Ziel mit Weg)
    siteMap.selectPoi(c.target.poiId);
  }
  const linkIcon = (c: SuitabilityCriterion) => (c.link === 'layers' ? 'view-layers' : c.id === 'stop' && !c.target ? 'view-network' : 'view-reach');

  const inputsNote = $derived.by(() => {
    const i = data?.inputs;
    if (!i) return '';
    const notes: string[] = [];
    if (i.siteMap === 'running' || i.environment === 'running' || i.analysis === 'running') notes.push(t('Some data is still being calculated; the profile updates itself.'));
    if (i.environment === 'off') notes.push(t('Environmental services (noise map, hazards) are switched off on this server.'));
    else if (i.environment === 'failed') notes.push(t('Some environmental services did not answer; they are asked again later.'));
    if (i.siteMap === 'unavailable' || i.siteMap === 'failed') notes.push(t('Without an analysis plan the location criteria are missing.'));
    return notes.join(' ');
  });

  const barW = (a: SuitabilitySubArea) => `${Math.max(0, Math.min(100, a.score ?? 0))}%`;
</script>

{#snippet criterion(c: SuitabilityCriterion)}
  <li class="crit" class:none={c.score === null}>
    <div class="c-main">
      <span class="c-name">{criterionLabel(c.id)}<small class="hk-num">{t('weight {n}', { n: c.weight })}</small></span>
      <span class="c-val hk-num" class:excl={c.exclusion?.kind === 'found'}>{criterionValue(c)}</span>
      <span class="c-pts hk-num" title={t('Contribution to the sub-score')}>{c.points !== null && c.maxPoints !== null ? `${pointsText(c.points)} / ${pointsText(c.maxPoints)}` : '–'}</span>
    </div>
    {#if criterionDetail(c)}<small class="c-sub">{criterionDetail(c)}</small>{/if}
    {#if curveText(c)}<small class="c-curve hk-num">{curveText(c)}</small>{/if}
    <div class="c-foot">
      <small class="c-src">{c.source ? `${c.source.name}${c.source.stand ? ` · ${t('Status: {date}', { date: c.source.stand })}` : ''}` : ''}</small>
      {#if c.link && !c.missing && siteMap.map}
        <IconButton size="small" icon={linkIcon(c)} label={t('Show in the plan')} onclick={() => show(c)} />
      {/if}
    </div>
  </li>
{/snippet}

<div class="suit">
  <header class="h">
    <h3>{t('Suitability profile')}</h3>
    <small>{t('Sub-scores 0–100 per use from existing data, with open weights and data basis')}</small>
  </header>

  <div class="chips" role="radiogroup" aria-label={t('Use profile')}>
    {#each SUITABILITY_PROFILE_IDS as p (p)}
      <button type="button" class="chip" class:on={suitability.profileId === p} role="radio" aria-checked={suitability.profileId === p} onclick={() => void suitability.setProfile(p)}>
        {profileLabel(p)}
      </button>
    {/each}
  </div>

  {#if !data || !profile}
    <p class="muted">
      {#if suitability.status === 'unavailable'}{t('No site: draw a site boundary in the step “Site”.')}
      {:else if suitability.status === 'error'}{t('The suitability profile could not be loaded.')}
      {:else}{t('loading…')}{/if}
    </p>
  {:else}
    {#if found.length}
      <!-- Ausschlussgründe: rot, nicht verrechnet; sperren die Gesamtnote bis zur Prüfung -->
      <section class="excl" aria-label={t('Exclusion reasons')}>
        <span class="excl-title"><Icon name="alert" size={14} />{found.length === 1 ? t('Exclusion reason') : t('Exclusion reasons')}</span>
        {#each found as c (c.id)}
          <div class="excl-row">
            <span class="excl-text"><strong>{criterionLabel(c.id)}</strong> · {criterionValue(c)}</span>
            {#if canEdit}
              <Checkbox checked={!!c.exclusion?.checked} disabled={suitability.saving === c.id} label={t('checked')} onchange={(v) => void suitability.setChecked(c.id, 'found', v)} />
            {:else}
              <small>{c.exclusion?.checked ? t('checked') : t('not checked')}</small>
            {/if}
          </div>
          {#if c.exclusion?.checked}<small class="excl-by">{checkedText(c)}</small>{/if}
        {/each}
      </section>
    {/if}

    <div class="total" class:blocked={profile.score === null}>
      <span class="t-name">{profileLabel(profile.id)}{profile.score !== null ? ':' : ''}</span>
      {#if profile.score !== null}
        <b class="t-score hk-num">{profile.score}</b>
      {/if}
      <small class="t-data hk-num">{t('Data {pct}', { pct: pct(profile.dataBasis) })}</small>
      {#if profile.score === null}<span class="t-reason">{blockText(profile.blocks)}</span>{/if}
    </div>

    <ul class="areas">
      {#each profile.subAreas as a (a.id)}
        <li class="area" class:prov={a.provisional} class:later={a.later} class:open={suitability.open_ === a.id}>
          {#if a.later}
            <div class="a-head static">
              <span class="a-name">{subAreaLabel(a.id)}</span>
              <span class="a-later">{t('follows in stage 2')}</span>
            </div>
          {:else}
            <button type="button" class="a-head" aria-expanded={suitability.open_ === a.id} onclick={() => suitability.toggle(a.id)}>
              <span class="a-name">{subAreaLabel(a.id)}<small class="hk-num">{t('weight {n}', { n: a.weight })}</small></span>
              <span class="a-score hk-num">{a.score ?? '–'}</span>
              <span class="a-bar" aria-hidden="true"><i style:width={barW(a)}></i></span>
              <small class="a-data hk-num">{t('Data {pct}', { pct: pct(a.dataBasis) })}{#if a.provisional} · {t('provisional')}{/if}</small>
              <Icon name="chevron-down" size={16} />
            </button>
            {#if suitability.open_ === a.id}
              <ul class="crits">
                {#each a.criteria as c (c.id)}{@render criterion(c)}{/each}
              </ul>
            {/if}
          {/if}
        </li>
      {/each}
    </ul>

    {#if missingChecks.length}
      <!-- Kriterien, die Ausschlussgrund sein können, ohne Daten: Gesamtnote erst nach bestätigter Prüfung -->
      <section class="checks" aria-label={t('Open checks')}>
        <span class="hk-group-title">{t('Open checks')}</span>
        {#each missingChecks as c (c.id)}
          <div class="chk-row">
            <span class="chk-text">{t('{name} is missing', { name: missingInfoLabel(c.id) })}<small>{criterionValue(c)}</small></span>
            {#if canEdit}
              <Checkbox checked={!!c.exclusion?.checked} disabled={suitability.saving === c.id} label={t('checked')} onchange={(v) => void suitability.setChecked(c.id, 'missing', v)} />
            {:else}
              <small>{c.exclusion?.checked ? t('checked') : t('open')}</small>
            {/if}
          </div>
          {#if c.exclusion?.checked}<small class="excl-by">{checkedText(c)}</small>{/if}
        {/each}
      </section>
    {/if}

    {#if inputsNote}<p class="hint">{inputsNote}</p>{/if}

    <footer class="src">
      <span>{t('Orientation for project development from public data. Does not replace an expert report, a valuation or information from the authorities.')}</span>
      <span>{t('Standard weighting (stage 1, not adjustable yet). Missing data is left out of the weighting and named.')}</span>
      <span>{t('As of {date}', { date: date(data.computedAt) })}</span>
    </footer>
  {/if}
</div>

<style>
  .suit {
    display: flex;
    flex-direction: column;
    gap: 14px;
    min-height: 100%;
  }
  .h {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .h h3 {
    margin: 0;
    font-size: var(--fs-ui);
    font-weight: 600;
    color: var(--tinte);
  }
  .h small,
  .hint {
    margin: 0;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-3);
    line-height: 1.4;
  }
  .muted {
    margin: 0;
    color: var(--tinte-2);
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
  }
  .chip {
    padding: 3px 10px;
    border: 1px solid var(--linie);
    border-radius: 999px;
    background: #fff;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    transition:
      border-color 160ms var(--kurve),
      color 160ms var(--kurve),
      background-color 160ms var(--kurve);
  }
  .chip:hover {
    border-color: var(--linie-knopf);
    color: var(--tinte);
  }
  /* Violett nur für die Wahl */
  .chip.on {
    border-color: var(--v-500);
    background: var(--v-50);
    color: var(--v-500);
    font-weight: 600;
  }
  .chip:focus-visible,
  .a-head:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 1px;
  }
  /* Ausschlussgründe: einzige rote Stelle */
  .excl {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 8px 10px;
    border-left: 3px solid var(--ui-danger);
    border-radius: var(--r-kasten);
    background: var(--ui-danger-soft);
    color: var(--tinte);
  }
  .excl-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    color: var(--ui-danger);
    font-size: var(--ui-fs-1);
  }
  .excl-row,
  .chk-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 10px;
    font-size: var(--fs-ui);
    line-height: 1.4;
  }
  .excl-text,
  .chk-text {
    min-width: 0;
    display: flex;
    flex-direction: column;
  }
  .excl-text {
    display: block;
  }
  .chk-text small {
    font-size: 11.5px;
    color: var(--ui-text-3);
  }
  .excl-by {
    font-size: 11px;
    color: var(--ui-text-3);
  }
  .total {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 8px;
    padding: 10px 12px;
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: #fff;
  }
  .t-name {
    font-weight: 600;
    color: var(--tinte);
  }
  .t-score {
    font: 500 22px/1 var(--font-family-mono);
    color: var(--tinte);
  }
  .t-data {
    margin-left: auto;
    font: 400 11px/1.3 var(--font-family-mono);
    color: var(--ui-text-3);
  }
  .t-reason {
    flex-basis: 100%;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    line-height: 1.4;
  }
  .areas,
  .crits {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .area {
    border-bottom: 1px solid var(--linie-2);
  }
  .area:last-child {
    border-bottom: 0;
  }
  .a-head {
    width: calc(100% + 8px);
    margin: 0 -4px;
    padding: 8px 4px;
    box-sizing: border-box;
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto 16px;
    grid-template-areas: 'name score chev' 'bar bar bar' 'data data data';
    align-items: center;
    column-gap: 8px;
    row-gap: 4px;
    text-align: left;
    border-radius: var(--r-reiter);
    color: var(--tinte);
    transition: background-color 160ms var(--kurve);
  }
  button.a-head:hover {
    background: var(--hover);
  }
  .a-head.static {
    grid-template-columns: minmax(0, 1fr) auto;
    grid-template-areas: 'name later';
  }
  .a-name {
    grid-area: name;
    display: flex;
    align-items: baseline;
    gap: 6px;
    font-size: var(--fs-ui);
    font-weight: 500;
  }
  .a-name small,
  .c-name small {
    font: 400 10.5px/1 var(--font-family-mono);
    color: var(--ui-text-3);
  }
  .a-score {
    grid-area: score;
    font: 500 15px/1 var(--font-family-mono);
  }
  .a-head :global(svg) {
    grid-area: chev;
    color: var(--ui-text-3);
    transition: transform 160ms var(--kurve);
  }
  .area.open .a-head :global(svg) {
    transform: rotate(180deg);
  }
  .a-bar {
    grid-area: bar;
    height: 6px;
    border-radius: var(--r-balken);
    background: var(--segment);
    overflow: hidden;
  }
  .a-bar i {
    display: block;
    height: 100%;
    background: var(--tinte);
    border-radius: var(--r-balken);
  }
  .a-data {
    grid-area: data;
    font: 400 11px/1.3 var(--font-family-mono);
    color: var(--ui-text-3);
  }
  /* vorläufig: grau */
  .area.prov .a-score,
  .area.prov .a-name {
    color: var(--ui-text-3);
  }
  .area.prov .a-bar i {
    background: var(--kipp-aus);
  }
  .a-later {
    grid-area: later;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-3);
  }
  .area.later .a-name {
    color: var(--ui-text-3);
  }
  .crits {
    display: flex;
    flex-direction: column;
    padding: 0 0 8px;
  }
  .crit {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 7px 0;
    border-top: 1px solid var(--linie-2);
  }
  .c-main {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto auto;
    gap: 8px;
    align-items: baseline;
    font-size: var(--fs-ui);
    color: var(--tinte);
  }
  .c-name {
    display: flex;
    align-items: baseline;
    gap: 6px;
    min-width: 0;
  }
  .c-val {
    font: 500 12px/1.3 var(--font-family-mono);
    text-align: right;
  }
  .c-val.excl {
    color: var(--ui-danger);
  }
  .crit.none .c-val {
    font-family: var(--font-family-sans);
    font-weight: 400;
    color: var(--ui-text-3);
  }
  .c-pts {
    min-width: 62px;
    font: 400 11.5px/1.3 var(--font-family-mono);
    text-align: right;
    color: var(--tinte-2);
  }
  .c-sub {
    font-size: 11.5px;
    color: var(--tinte-2);
  }
  .c-curve {
    font: 400 10.5px/1.4 var(--font-family-mono);
    color: var(--ui-text-3);
  }
  .c-foot {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    min-height: 0;
  }
  .c-src {
    font-size: 10.5px;
    line-height: 1.35;
    color: var(--ui-text-3);
  }
  .checks {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .src {
    display: flex;
    flex-direction: column;
    gap: 2px;
    margin-top: auto;
    padding-top: 10px;
    border-top: 1px solid var(--linie-2);
    font-size: 11px;
    line-height: 1.45;
    color: var(--ui-text-3);
  }
  @media (prefers-reduced-motion: reduce) {
    .chip,
    .a-head,
    .a-head :global(svg) {
      transition: none;
    }
  }
</style>
