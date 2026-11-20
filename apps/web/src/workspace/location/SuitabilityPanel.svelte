<script lang="ts">
  // Eignungsprofil (Dok. 60, Stufen 1 und 2): Reiter „Eignung“ der rechten Spalte im Schritt „Standort“ (Konzept §5).
  // Kopf: Profilwahl (Chips, Violett nur für die Wahl), darunter Ausschlussgründe als rote Leiste. Teilnoten als Balken 0–100 in
  // Tinte (keine Ampel), Datenbasis klein daneben, „vorläufig“ grau. Gesamtnote nur, wenn der Server sie freigibt, sonst der Grund.
  // Klick auf einen Teilbereich zeigt die Kriterien mit Wert, Beitrag, Kurve und Quelle; Lage- und Grünkriterien springen in die
  // passende Ansicht des Plans. Stufe 2: Planungsrecht und Baupotenzial als vierter Teilbereich, Lärm laut/ruhig, Prüfliste
  // Grundstück (offen / geprüft / Problem mit Notiz; „Problem“ steht in der roten Leiste und sperrt die Gesamtnote) und der Knopf
  // „Als Berichtsblatt übernehmen“ (Blatt „Eignungsprofil“ in den Präsentationsblättern, am Projekt gespeichert).
  // Stufe 5: fünf Profile; „Gewichte anpassen“ (Schreibrecht) zeigt je Teilbereich und Kriterium einen kleinen Zähler (Schritt 5,
  // Eingabewert) mit dem normierten Anteil; „Standard wiederherstellen“; Kennzeichen „angepasste Gewichtung“ an der Gesamtnote.
  // Markt (Konzept §4.6, Entscheidung D): Kennzahlen ohne Note unter der Prüfliste – Grundstück, Viertel (1 km), Umgebung (10 km).
  import Button from '../../components/ui/Button.svelte';
  import Checkbox from '../../components/ui/Checkbox.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import NumberStepper from '../../components/ui/NumberStepper.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { siteMap } from '../../lib/workspace/siteMap.svelte';
  import { suitability } from '../../lib/workspace/suitability.svelte';
  import {
    SUITABILITY_PROFILE_IDS,
    WEIGHT_MAX,
    WEIGHT_STEP,
    type ChecklistItemId,
    type ChecklistStatus,
    type CriterionId,
    type SubAreaId,
    type SuitabilityChecklistItem,
    type SuitabilityCriterion,
    type SuitabilitySubArea
  } from '../../lib/workspace/suitabilityTypes';
  import {
    blockText,
    checklistGroupLabel,
    checklistLabel,
    checklistStatusLabel,
    criterionDetail,
    criterionLabel,
    criterionValue,
    curveText,
    exclusionText,
    marketAreaColumns,
    marketAreaText,
    marketCompare,
    marketDistrict,
    marketGrid,
    marketHint,
    marketLabel,
    marketPlain,
    marketUnit,
    marketValue,
    marketVintage,
    missingInfoLabel,
    pointsText,
    profileLabel,
    subAreaLabel,
    weightingNote
  } from '../../lib/workspace/suitabilityText';
  import { notify } from '../../lib/stores/ui';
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
  const checklist = $derived(data?.checklist ?? []);
  const problems = $derived(checklist.filter((i) => i.status === 'problem'));
  /** Kriterien, deren fehlende Auskunft in der Prüfliste bestätigt wird (Altlasten) – dort, nicht doppelt hier */
  const viaChecklist = $derived(new Set(checklist.map((i) => i.criterion).filter(Boolean)));
  const missingChecks = $derived(crits.filter((c) => c.exclusion?.kind === 'missing' && !viaChecklist.has(c.id)));
  const groups = $derived.by(() => {
    const out: { group: SuitabilityChecklistItem['group']; items: SuitabilityChecklistItem[] }[] = [];
    for (const i of checklist) {
      const last = out[out.length - 1];
      if (last?.group === i.group) last.items.push(i);
      else out.push({ group: i.group, items: [i] });
    }
    return out;
  });
  const openCount = $derived(checklist.filter((i) => i.status === 'open').length);
  const canEdit = $derived(suitability.canEdit);

  /* ---- Prüfliste: Status und Notiz ---- */
  const STATUSES: ChecklistStatus[] = ['open', 'checked', 'problem'];
  let editNote = $state<ChecklistItemId | null>(null);
  let noteDraft = $state('');
  function startNote(i: SuitabilityChecklistItem) {
    editNote = i.id;
    noteDraft = i.note ?? '';
  }
  function saveNote(i: SuitabilityChecklistItem) {
    if (editNote !== i.id) return;
    editNote = null;
    const v = noteDraft.trim();
    if (v !== (i.note ?? '')) void suitability.setChecklist(i.id, i.status, v);
  }
  function noteKey(e: KeyboardEvent, i: SuitabilityChecklistItem) {
    if (e.key === 'Enter') {
      e.preventDefault();
      saveNote(i);
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      editNote = null;
    }
  }
  const updatedText = (i: SuitabilityChecklistItem) =>
    i.updatedBy ? t('{status} by {name} on {date}', { status: checklistStatusLabel(i.status), name: i.updatedBy, date: date(i.updatedAt) }) : t('{status} on {date}', { status: checklistStatusLabel(i.status), date: date(i.updatedAt) });

  /* ---- Berichtsblatt ---- */
  const inReport = $derived(suitability.inReport); // ausdrücklich gewählt, sonst Berichtsvorlage des Modus (Dok. 61 §5.4)
  async function toggleReport() {
    const on = !inReport;
    if (await suitability.setReport(on)) {
      if (on) notify.success(t('The suitability profile is now in the presentation sheets: overview, location and environment, risks/planning law/market.'), t('Report sheets added'));
      else notify.info(t('The suitability sheets were removed from the presentation sheets.'));
    }
  }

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
      siteMap.setView(c.id === 'stop' || c.id === 'transit_frequency' ? 'network' : 'reach');
      siteMap.detailTab = 'view';
      return;
    }
    siteMap.setView('reach');
    const poi = siteMap.map?.pois.find((p) => p.id === c.target!.poiId);
    if (poi && !siteMap.groups.includes(poi.group)) siteMap.toggleGroup(poi.group);
    // selectPoi stellt den Reiter auf „Ansicht“ (gewähltes Ziel mit Weg)
    siteMap.selectPoi(c.target.poiId);
  }
  const linkIcon = (c: SuitabilityCriterion) => (c.link === 'layers' ? 'view-layers' : (c.id === 'stop' || c.id === 'transit_frequency') && !c.target ? 'view-network' : 'view-reach');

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

  /* ---- Gewichte (Stufe 5, Entscheidung B) ---- */
  const editW = $derived(canEdit && suitability.editWeights);
  const custom = $derived(suitability.customWeights);
  const subShares = $derived(profile ? suitability.shares('sub') : {});
  /** Anteile je Kriterium (nur aufgeklappter Teilbereich) */
  const critShares = $derived(profile && suitability.open_ ? suitability.shares('crit', suitability.open_) : {});
  /** kleinster erlaubter Wert: die letzte Zahl über 0 einer Ebene bleibt über 0 */
  function minFor(kind: 'sub' | 'crit', id: string, level: string[]): number {
    const others = level.filter((x) => x !== id).reduce((s, x) => s + (kind === 'sub' ? suitability.inputWeight('sub', x as SubAreaId) : suitability.inputWeight('crit', x as CriterionId)), 0);
    return others > 0 ? 0 : WEIGHT_STEP;
  }
</script>

{#snippet weightRow(kind: 'sub' | 'crit', id: SubAreaId | CriterionId, label: string, level: string[], share: number | undefined, changed: boolean)}
  <div class="w-row" class:changed>
    <small>{t('Weight')}</small>
    <NumberStepper
      size="sm"
      value={kind === 'sub' ? suitability.inputWeight('sub', id as SubAreaId) : suitability.inputWeight('crit', id as CriterionId)}
      min={minFor(kind, id, level)}
      max={WEIGHT_MAX}
      step={WEIGHT_STEP}
      label={t('Weight of {name}', { name: label })}
      onchange={(v) => suitability.setWeight(kind, id, v)}
    />
    <small class="w-share hk-num">= {share ?? 0} %</small>
  </div>
{/snippet}

{#snippet criterion(c: SuitabilityCriterion)}
  <li class="crit" class:none={c.score === null}>
    <div class="c-main">
      <span class="c-name">{criterionLabel(c.id)}<small class="hk-num">{t('weight {n}', { n: editW ? (critShares[c.id] ?? c.weight) : c.weight })}</small></span>
      <span class="c-val hk-num" class:excl={c.exclusion?.kind === 'found'}>{criterionValue(c)}</span>
      <span class="c-pts hk-num" title={t('Contribution to the sub-score')}>{c.points !== null && c.maxPoints !== null ? `${pointsText(c.points)} / ${pointsText(c.maxPoints)}` : '–'}</span>
    </div>
    {#if editW}
      {@render weightRow('crit', c.id, criterionLabel(c.id), Object.keys(critShares), critShares[c.id], suitability.inputWeight('crit', c.id) !== c.defaultWeight)}
    {/if}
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
    <div class="h-row">
      <h3>{t('Suitability profile')}</h3>
      {#if canEdit && profile}
        <!-- Berichtsblätter gehören zum Projekt (Server): nur mit Schreibrecht -->
        <span class="rep">
          <Button size="small" variant="secondary" icon={inReport ? 'check' : 'print'} selected={inReport} disabled={suitability.savingReport} aria-pressed={inReport} title={t('Three sheets: overview, location and environment, risks/planning law/market')} onclick={() => void toggleReport()}>
            {inReport ? t('In the report') : t('Add to report')}
          </Button>
          <!-- Anhang (alle Kriterien, Prüfliste, Gewichte, Quellen) nur auf Wunsch; Wahl je Gerät, auch als Blattchip im Bericht -->
          {#if inReport}
            <label class="annex" title={t('Annex with all criteria, the site checklist, weights, market figures and all sources')}>
              <input type="checkbox" checked={suitability.annex} onchange={(e) => suitability.setAnnex(e.currentTarget.checked)} />
              {t('with annex')}
            </label>
          {/if}
        </span>
      {/if}
    </div>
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
    {#if found.length || problems.length}
      <!-- Ausschlussgründe: rot, nicht verrechnet; sperren die Gesamtnote bis zur Prüfung. Prüflistenpunkte mit „Problem“ ebenso -->
      <section class="excl" aria-label={t('Exclusion reasons')}>
        <span class="excl-title"><Icon name="alert" size={14} />{found.length + problems.length === 1 ? t('Exclusion reason') : t('Exclusion reasons')}</span>
        {#each problems as i (i.id)}
          <div class="excl-row">
            <span class="excl-text"><strong>{t('Site checklist')}</strong> · {checklistLabel(i.id)}{#if i.note}: {i.note}{/if}</span>
            <small>{t('problem')}</small>
          </div>
        {/each}
        {#each found as c (c.id)}
          <div class="excl-row">
            <span class="excl-text"><strong>{criterionLabel(c.id)}</strong> · {exclusionText(c)}</span>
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
      {#if custom}<span class="t-custom" title={weightingNote({ customWeights: true })}>{t('adjusted weighting')}</span>{/if}
      <small class="t-data hk-num">{t('Data {pct}', { pct: pct(profile.dataBasis) })}</small>
      {#if profile.score === null}<span class="t-reason">{blockText(profile.blocks)}</span>{/if}
    </div>

    <ul class="areas">
      {#each profile.subAreas as a (a.id)}
        <li class="area" class:prov={a.provisional} class:open={suitability.open_ === a.id}>
          <button type="button" class="a-head" aria-expanded={suitability.open_ === a.id} onclick={() => suitability.toggle(a.id)}>
            <span class="a-name">{subAreaLabel(a.id)}<small class="hk-num">{t('weight {n}', { n: editW ? (subShares[a.id] ?? a.weight) : a.weight })}</small></span>
            <span class="a-score hk-num">{a.score ?? '–'}</span>
            <span class="a-bar" aria-hidden="true"><i style:width={barW(a)}></i></span>
            <small class="a-data hk-num">{t('Data {pct}', { pct: pct(a.dataBasis) })}{#if a.provisional} · {t('provisional')}{/if}</small>
            <Icon name="chevron-down" size={16} />
          </button>
          {#if editW}
            {@render weightRow('sub', a.id, subAreaLabel(a.id), Object.keys(subShares), subShares[a.id], suitability.inputWeight('sub', a.id) !== a.defaultWeight)}
          {/if}
          {#if suitability.open_ === a.id}
            <ul class="crits">
              {#each a.criteria as c (c.id)}{@render criterion(c)}{/each}
            </ul>
          {/if}
        </li>
      {/each}
    </ul>

    {#if canEdit || custom}
      <div class="w-bar">
        {#if canEdit}
          <Button size="small" variant="secondary" icon="sliders" selected={suitability.editWeights} aria-pressed={suitability.editWeights} onclick={() => (suitability.editWeights = !suitability.editWeights)}>
            {suitability.editWeights ? t('Done') : t('Adjust weights')}
          </Button>
          {#if custom}
            <Button size="small" variant="ghost" icon="undo" disabled={suitability.savingWeights} onclick={() => void suitability.resetWeights()}>{t('Restore default')}</Button>
          {/if}
        {/if}
        {#if editW}<small class="w-hint">{t('Weights are normalised to 100 per level; open a sub-area for its criteria. Weights do not lift exclusion reasons.')}</small>{/if}
      </div>
    {/if}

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

    {#if checklist.length}
      <!-- Prüfliste Grundstück (Konzept §4.3): was keine Karte liefern kann; „Problem“ sperrt wie ein Ausschlussgrund -->
      <section class="cl" aria-label={t('Site checklist')}>
        <span class="hk-group-title">{t('Site checklist')}<small class="hk-num">{t('{n} of {m} open', { n: openCount, m: checklist.length })}</small></span>
        {#each groups as g (g.group)}
          <span class="cl-group">{checklistGroupLabel(g.group)}</span>
          {#each g.items as i (i.id)}
            <div class="cl-item" class:problem={i.status === 'problem'}>
              <div class="cl-row">
                <span class="cl-name">
                  {checklistLabel(i.id)}
                  {#if i.blocksWhenOpen && i.status === 'open'}<small>{t('blocks the overall score while open')}</small>{/if}
                </span>
                {#if canEdit}
                  <span class="cl-seg" role="radiogroup" aria-label={checklistLabel(i.id)}>
                    {#each STATUSES as st (st)}
                      <button
                        type="button"
                        role="radio"
                        aria-checked={i.status === st}
                        class="seg {st}"
                        class:on={i.status === st}
                        disabled={suitability.savingItem === i.id}
                        onclick={() => i.status !== st && void suitability.setChecklist(i.id, st)}>{checklistStatusLabel(st)}</button
                      >
                    {/each}
                  </span>
                {:else}
                  <small class="cl-st">{checklistStatusLabel(i.status)}</small>
                {/if}
              </div>
              {#if editNote === i.id}
                <!-- svelte-ignore a11y_autofocus -->
                <input
                  class="cl-note-in"
                  type="text"
                  maxlength="280"
                  autofocus
                  placeholder={t('Short note (source, date, result)')}
                  aria-label={t('Note on {item}', { item: checklistLabel(i.id) })}
                  bind:value={noteDraft}
                  onblur={() => saveNote(i)}
                  onkeydown={(e) => noteKey(e, i)}
                />
              {:else if i.note || canEdit}
                <div class="cl-foot">
                  {#if i.note}<small class="cl-note">{i.note}</small>{/if}
                  {#if canEdit}
                    <button type="button" class="cl-edit" onclick={() => startNote(i)}>{i.note ? t('Edit note') : t('Add note')}</button>
                  {/if}
                </div>
              {/if}
              {#if i.updatedAt && i.status !== 'open'}<small class="excl-by">{updatedText(i)}</small>{/if}
            </div>
          {/each}
        {/each}
      </section>
    {/if}

    {#if data.market}
      {@const mkCols = marketAreaColumns(data.market)}
      {@const mkDistrict = marketDistrict(data.market.figures)}
      {@const mkArea = marketAreaText(data.market)}
      <!-- Markt (Konzept §4.6, Entscheidung D): Kennzahlen ohne Note, nicht in der Gewichtung; Gemeinde/Kreis aus der Zensus-Datenbank
           (nur mit Zugang auf dem Server), Kreiswerte aus INKAR mit Jahrgang -->
      <section class="mk" aria-label={t('Market')} data-testid="suitability-market">
        <span class="hk-group-title">{t('Market')}<small>{t('figures without score')}</small></span>
        <table class="mk-tbl">
          <thead>
            <tr>
              <th></th><th class="r">{t('Plot')}</th><th class="r">1 km</th><th class="r">10 km</th>
              {#each mkCols as c (c.level)}<th class="r" title={c.title}>{c.label}</th>{/each}
            </tr>
          </thead>
          <tbody>
            {#each marketGrid(data.market.figures) as f (f.id)}
              <tr class:none={!!f.missing}>
                <td>{marketLabel(f.id)} <small class="u">{marketUnit(f)}</small>{#if !f.missing && marketHint(f)}<small class="mk-hint">{marketHint(f)}</small>{/if}</td>
                {#if f.missing}
                  <td class="r miss" colspan={3 + mkCols.length}>{marketValue(f)}</td>
                {:else}
                  <td class="r hk-num">{marketPlain(f, f.value)}</td>
                  <td class="r hk-num">{f.id === 'land_value' ? '' : marketPlain(f, f.km)}</td>
                  <td class="r hk-num">{f.id === 'land_value' ? '' : marketPlain(f, marketCompare(f, 'region'))}</td>
                  {#each mkCols as c (c.level)}<td class="r hk-num">{f.id === 'land_value' ? '' : marketPlain(f, marketCompare(f, c.level))}</td>{/each}
                {/if}
              </tr>
            {/each}
          </tbody>
        </table>
        {#if mkDistrict.length}
          <table class="mk-tbl" data-testid="suitability-market-district">
            <thead>
              <tr>
                <th>{data.market.area?.district ? t('County {name} (INKAR)', { name: data.market.area.district.name }) : t('County (INKAR)')}</th>
                <th class="r">{data.market.area?.cityDistrict ? t('City') : t('County')}</th><th class="r">{t('Germany')}</th>
              </tr>
            </thead>
            <tbody>
              {#each mkDistrict as f (f.id)}
                <tr class:none={!!f.missing}>
                  <!-- Jahrgang bzw. Zeitraum an der Einheit (eine Spalte weniger – der Reiter ist schmal) -->
                  <td>{marketLabel(f.id)} <small class="u">{marketUnit(f)}{#if marketVintage(f)} · {marketVintage(f)}{/if}</small>{#if !f.missing && marketHint(f)}<small class="mk-hint">{marketHint(f)}</small>{/if}</td>
                  {#if f.missing}
                    <td class="r miss" colspan="2">{marketValue(f)}</td>
                  {:else}
                    <td class="r hk-num">{marketPlain(f, f.value)}</td>
                    <td class="r hk-num">{marketPlain(f, marketCompare(f, 'germany'))}</td>
                  {/if}
                </tr>
              {/each}
            </tbody>
          </table>
        {/if}
        <small class="mk-note">
          {t('Census 2022 grid cells; Germany: net cold rent {v} €/m². Not part of the scores.', { v: formatNumber(marketCompare(data.market.figures.find((x) => x.id === 'rent')!, 'germany') ?? 7.28, 2) })}
          {#if mkArea}{mkArea}.{/if}
          {#if data.market.sources.length}{t('Sources')}: {[...new Set(data.market.sources.map((x) => `${x.attribution}${x.stand ? ` (${x.stand})` : ''}, ${x.license}`))].join(' · ')}{/if}
        </small>
      </section>
    {/if}

    {#if inputsNote}<p class="hint">{inputsNote}</p>{/if}

    <footer class="src">
      <span>{t('Orientation for project development from public data. Does not replace an expert report, a valuation or information from the authorities.')}</span>
      <span>{weightingNote({ customWeights: custom })}</span>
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
  .rep {
    display: inline-flex;
    align-items: center;
    gap: 10px;
  }
  .annex {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    font-size: var(--ui-fs-1, 12px);
    color: var(--ui-text-2);
    cursor: pointer;
    white-space: nowrap;
  }
  .annex input {
    margin: 0;
    accent-color: var(--tinte);
  }
  .h-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 6px 8px;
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
  /* angepasste Gewichtung: Hinweis, keine Wertung (Tinte, Rahmen) */
  .t-custom {
    padding: 1px 7px;
    border: 1px solid var(--linie-knopf);
    border-radius: 999px;
    font-size: 11px;
    color: var(--tinte-2);
  }
  .w-bar {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 8px;
  }
  .w-hint {
    flex-basis: 100%;
    font-size: 11px;
    line-height: 1.4;
    color: var(--ui-text-3);
  }
  .w-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 0 6px;
  }
  .crit .w-row {
    padding: 2px 0;
  }
  .w-row small {
    font-size: 11px;
    color: var(--ui-text-3);
  }
  .w-row.changed small:first-child {
    color: var(--tinte);
    font-weight: 600;
  }
  .w-share {
    font-family: var(--font-family-mono);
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
  /* Prüfliste */
  .cl {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .cl .hk-group-title {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }
  .cl .hk-group-title small {
    font: 400 10.5px/1 var(--font-family-mono);
    color: var(--ui-text-3);
    text-transform: none;
    letter-spacing: 0;
  }
  .cl-group {
    margin-top: 6px;
    font-size: 11px;
    font-weight: 600;
    color: var(--tinte-2);
  }
  .cl-item {
    display: flex;
    flex-direction: column;
    gap: 3px;
    padding: 6px 0;
    border-top: 1px solid var(--linie-2);
  }
  .cl-item.problem {
    border-left: 3px solid var(--ui-danger);
    padding-left: 8px;
  }
  .cl-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    font-size: var(--fs-ui);
    color: var(--tinte);
    line-height: 1.35;
  }
  .cl-name {
    min-width: 0;
    display: flex;
    flex-direction: column;
    /* lange deutsche Wörter (Grundwasserstand, Baulastenverzeichnis) neben den drei Statusknöpfen trennen statt abschneiden */
    hyphens: auto;
    overflow-wrap: anywhere;
  }
  .cl-name small {
    font-size: 11px;
    color: var(--ui-text-3);
  }
  .cl-st {
    font-size: 11.5px;
    color: var(--tinte-2);
  }
  .cl-item.problem .cl-st {
    color: var(--ui-danger);
  }
  .cl-seg {
    flex: none;
    display: inline-flex;
    border: 1px solid var(--linie);
    border-radius: 999px;
    overflow: hidden;
    background: #fff;
  }
  .seg {
    padding: 2px 8px;
    font-size: 11px;
    color: var(--tinte-2);
    border-left: 1px solid var(--linie);
    transition:
      background-color 160ms var(--kurve),
      color 160ms var(--kurve);
  }
  .seg:first-child {
    border-left: 0;
  }
  .seg:hover:not(:disabled) {
    color: var(--tinte);
    background: var(--hover);
  }
  .seg:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: -2px;
  }
  /* Violett nur für die Wahl; „Problem“ als einzige rote Wahl */
  .seg.on {
    background: var(--v-50);
    color: var(--v-500);
    font-weight: 600;
  }
  .seg.problem.on {
    background: var(--ui-danger-soft);
    color: var(--ui-danger);
  }
  .cl-foot {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }
  .cl-note {
    font-size: 11.5px;
    color: var(--tinte-2);
    line-height: 1.4;
  }
  .cl-edit {
    margin-left: auto;
    font-size: 11px;
    color: var(--ui-text-3);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  .cl-edit:hover {
    color: var(--tinte);
  }
  .cl-edit:focus-visible {
    outline: 2px solid var(--v-500);
    outline-offset: 1px;
  }
  .cl-note-in {
    width: 100%;
    box-sizing: border-box;
    padding: 4px 8px;
    border: 1px solid var(--linie-knopf);
    border-radius: var(--r-reiter);
    font: inherit;
    font-size: 12px;
    color: var(--tinte);
    background: #fff;
  }
  .cl-note-in:focus {
    outline: 2px solid var(--v-500);
    outline-offset: 0;
  }
  /* Markt: Kennzahlen ohne Note, Zahlen ohne Einheit (Einheit am Namen), damit vier Spalten in die Spalte passen */
  .mk {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .mk .hk-group-title {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
    gap: 8px;
  }
  .mk .hk-group-title small {
    font-size: 10.5px;
    font-weight: 400;
    color: var(--ui-text-3);
    text-transform: none;
    letter-spacing: 0;
  }
  .mk-tbl {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--ui-fs-1);
  }
  .mk-tbl th {
    font-weight: 500;
    font-size: 10.5px;
    color: var(--ui-text-3);
    text-align: left;
    padding: 0 0 2px;
  }
  .mk-tbl td {
    padding: 4px 0;
    border-top: 1px solid var(--linie-2);
    vertical-align: top;
    line-height: 1.3;
  }
  .mk-tbl .r {
    text-align: right;
    padding-left: 8px;
    white-space: nowrap;
  }
  .mk-tbl td.r {
    padding-left: 6px;
    font: 400 10.5px/1.3 var(--font-family-mono);
  }
  .mk-tbl td.miss {
    font-family: inherit;
    white-space: normal;
    color: var(--ui-text-3);
  }
  .mk-tbl .u {
    font: 400 10px/1 var(--font-family-mono);
    color: var(--ui-text-3);
  }
  .mk-hint {
    display: block;
    margin-top: 1px;
    font-size: 10.5px;
    line-height: 1.3;
    color: var(--ui-text-3);
  }
  .mk-tbl tr.none td:first-child {
    color: var(--ui-text-3);
  }
  .mk-note {
    font-size: 10.5px;
    line-height: 1.4;
    color: var(--ui-text-3);
    /* lange Quellenadressen (BKG-Datenquellen) umbrechen statt über den Rand laufen */
    overflow-wrap: anywhere;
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
    .seg,
    .a-head,
    .a-head :global(svg) {
      transition: none;
    }
  }
</style>
