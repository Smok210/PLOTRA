<script lang="ts">
  // Eignungsprofil (Dok. 60, Stufen 1 und 2): Reiter „Eignung“ der rechten Spalte im Schritt „Standort“ (Konzept §5).
  // Kopf: Profilwahl (Chips, Violett nur für die Wahl), darunter Ausschlussgründe als rote Leiste. Teilnoten als Balken 0–100 in
  // Tinte (keine Ampel), Datenbasis klein daneben, „vorläufig“ grau. Gesamtnote nur, wenn der Server sie freigibt, sonst der Grund.
  // Klick auf einen Teilbereich zeigt die Kriterien mit Wert, Beitrag, Kurve und Quelle; Lage- und Grünkriterien springen in die
  // passende Ansicht des Plans. Stufe 2: Planungsrecht und Baupotenzial als vierter Teilbereich, Lärm laut/ruhig, Prüfliste
  // Grundstück (offen / geprüft / Problem mit Notiz; „Problem“ steht in der roten Leiste und sperrt die Gesamtnote) und der Knopf
  // „Als Berichtsblatt übernehmen“ (Blatt „Eignungsprofil“ in den Präsentationsblättern, am Projekt gespeichert).
  // Stufe 5: fünf Profile. Entschlackt 20.11.2026 (Nutzer: zu viel Text, Quellen und Gewichtungen können entfallen): Profil als
  // Auswahlliste, je Teilbereich nur Name, Note, Balken; je Kriterium Name und Wert (Erläuterung als Tooltip). Gewichte, Beitrag,
  // Kurve, Datenbasis und Quelle stehen nur noch im Berichtsanhang; Quellen der Spalte im Dialog „Quellen und Hinweise“.
  // Prüfliste und Markt sind Klappblöcke. Projekte mit angepasster Gewichtung behalten Kennzeichen und „Standard wiederherstellen“.
  // Markt (Konzept §4.6, Entscheidung D): Kennzahlen ohne Note unter der Prüfliste – Grundstück, Viertel (1 km), Umgebung (10 km).
  import SitePanel from '../panels/SitePanel.svelte';
  import Button from '../../components/ui/Button.svelte';
  import Checkbox from '../../components/ui/Checkbox.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import IconButton from '../../components/ui/IconButton.svelte';
  import Select from '../../components/ui/Select.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { siteMap } from '../../lib/workspace/siteMap.svelte';
  import { suitability } from '../../lib/workspace/suitability.svelte';
  import {
    SUITABILITY_PROFILE_IDS,
    type ChecklistItemId,
    type ChecklistStatus,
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
    exclusionText,
    marketAreaColumns,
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
    profileLabel,
    subAreaLabel
  } from '../../lib/workspace/suitabilityText';
  import { notify } from '../../lib/stores/ui';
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
  /**
   * Grund ohne Gesamtnote: ungeprüfte Ausschlussgründe als klarer Satz mit nächstem Schritt (Abhaken unter „Ausschlussgründe“);
   * die übrigen Gründe wie bisher aus blockText
   */
  const reasonText = $derived.by(() => {
    if (!profile) return '';
    const ex = profile.blocks.flatMap((b) => (b.reason === 'exclusion' ? [b.criterion] : []));
    if (!ex.length) return blockText(profile.blocks);
    const list = ex.map((c) => criterionLabel(c)).join(', ');
    const own = canEdit
      ? t('No overall score until the exclusion reason is checked: {list}. Review it and tick “checked” under Exclusion reasons.', { list })
      : t('No overall score until the exclusion reason is checked: {list}. The project team confirms the check.', { list });
    const rest = blockText(profile.blocks.filter((b) => b.reason === 'checklist'));
    return rest ? `${own} ${rest}` : own;
  });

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

  /** angepasste Gewichtung des Projekts (Stufe 5): im Reiter nicht mehr einstellbar, nur Kennzeichen und „Standard wiederherstellen“ */
  const custom = $derived(suitability.customWeights);

  /* ---- Klappblöcke: Prüfliste und Markt, anfangs zu ---- */
  let clOpen = $state(false);
  let mkOpen = $state(false);
  const checkTotal = $derived(checklist.length + missingChecks.length);
  const checkOpen = $derived(openCount + missingChecks.filter((c) => !c.exclusion?.checked).length);
</script>

{#snippet criterion(c: SuitabilityCriterion)}
  <!-- eine Zeile je Kriterium: Name und Wert; Erläuterung als Tooltip, Kurve/Beitrag/Quelle nur im Berichtsanhang -->
  <!-- fehlender Wert: Strich, der Grund („Querungsdaten fehlen …“) als Tooltip -->
  <li class="crit" class:none={c.score === null} title={(c.missing ? criterionValue(c) : criterionDetail(c)) || undefined}>
    <span class="c-name">{criterionLabel(c.id)}</span>
    <span class="c-val hk-num" class:excl={c.exclusion?.kind === 'found'}>{c.missing ? '–' : criterionValue(c)}</span>
    {#if c.link && !c.missing && siteMap.map}
      <IconButton size="small" icon={linkIcon(c)} label={t('Show in the plan')} onclick={() => show(c)} />
    {:else}
      <span class="c-gap" aria-hidden="true"></span>
    {/if}
  </li>
{/snippet}

<div class="suit">
  <div class="head">
    <Select
      size="small"
      stretch
      ariaLabel={t('Use profile')}
      value={suitability.profileId}
      options={SUITABILITY_PROFILE_IDS.map((p) => ({ value: p, label: profileLabel(p) }))}
      onchange={(p) => void suitability.setProfile(p)}
    />
    {#if canEdit && profile}
      <!-- Berichtsblätter gehören zum Projekt (Server): nur mit Schreibrecht; der Anhang wird im Bericht als Blattchip gewählt -->
      <Button size="small" variant="secondary" icon={inReport ? 'check' : 'print'} selected={inReport} disabled={suitability.savingReport} aria-pressed={inReport} title={t('Three sheets: overview, location and environment, risks/planning law/market')} onclick={() => void toggleReport()}>
        {inReport ? t('In the report') : t('Add to report')}
      </Button>
    {/if}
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
            <span class="excl-text"><strong>{checklistLabel(i.id)}</strong>{#if i.note} · {i.note}{/if}</span>
          </div>
        {/each}
        {#each found as c (c.id)}
          <div class="excl-row" title={c.exclusion?.checked ? checkedText(c) : undefined}>
            <span class="excl-text"><strong>{criterionLabel(c.id)}</strong> · {exclusionText(c)}</span>
            {#if canEdit}
              <Checkbox checked={!!c.exclusion?.checked} disabled={suitability.saving === c.id} label={t('checked')} onchange={(v) => void suitability.setChecked(c.id, 'found', v)} />
            {:else}
              <small>{c.exclusion?.checked ? t('checked') : t('not checked')}</small>
            {/if}
          </div>
        {/each}
      </section>
    {/if}

    <div class="total" class:blocked={profile.score === null}>
      {#if profile.score !== null}
        <b class="t-score hk-num">{profile.score}</b><span class="t-of hk-num">/ 100</span>
      {:else}
        <span class="t-reason">{reasonText}</span>
      {/if}
      {#if custom}
        <!-- angepasste Gewichtung (früher im Reiter einstellbar): nur noch Kennzeichen und Rückweg zum Standard -->
        <span class="t-custom">{t('adjusted weighting')}</span>
        {#if canEdit}
          <Button size="small" variant="ghost" icon="undo" disabled={suitability.savingWeights} onclick={() => void suitability.resetWeights()}>{t('Restore default')}</Button>
        {/if}
      {/if}
    </div>

    <ul class="areas">
      {#each profile.subAreas as a (a.id)}
        <li class="area" class:prov={a.provisional} class:open={suitability.open_ === a.id}>
          <button type="button" class="a-head" aria-expanded={suitability.open_ === a.id} onclick={() => suitability.toggle(a.id)}>
            <span class="a-name">{subAreaLabel(a.id)}{#if a.provisional}<small>{t('provisional')}</small>{/if}</span>
            <span class="a-score hk-num">{a.score ?? '–'}</span>
            <Icon name="chevron-down" size={16} />
            <span class="a-bar" aria-hidden="true"><i style:width={barW(a)}></i></span>
          </button>
          {#if suitability.open_ === a.id}
            <ul class="crits">
              {#each a.criteria as c (c.id)}{@render criterion(c)}{/each}
            </ul>
            {#if a.id === 'planning'}
              <!-- Beleg: Planungsgrundlagen am Grundstück (§ 30/34/35, Pläne) – vorher im Steckbrief (Dok. 74 §12) -->
              <div class="basis"><SitePanel only="planning" /></div>
            {/if}
          {/if}
        </li>
      {/each}
    </ul>

    {#if checkTotal}
      <!-- Prüfliste Grundstück (Konzept §4.3) samt fehlender Auskünfte: zugeklappt, die Zahl der offenen Punkte steht im Kopf -->
      <section class="fold" class:open={clOpen} aria-label={t('Site checklist')}>
        <button type="button" class="fold-head" aria-expanded={clOpen} onclick={() => (clOpen = !clOpen)}>
          <span class="fold-title">{t('Site checklist')}</span>
          <small class="fold-sum hk-num">{t('{n} of {m} open', { n: checkOpen, m: checkTotal })}</small>
          <Icon name="chevron-down" size={16} />
        </button>
        {#if clOpen}
          <div class="cl">
            {#each missingChecks as c (c.id)}
              <div class="cl-item" title={c.exclusion?.checked ? checkedText(c) : criterionValue(c)}>
                <div class="cl-row">
                  <span class="cl-name">{t('{name} is missing', { name: missingInfoLabel(c.id) })}</span>
                  {#if canEdit}
                    <Checkbox checked={!!c.exclusion?.checked} disabled={suitability.saving === c.id} label={t('checked')} onchange={(v) => void suitability.setChecked(c.id, 'missing', v)} />
                  {:else}
                    <small class="cl-st">{c.exclusion?.checked ? t('checked') : t('open')}</small>
                  {/if}
                </div>
              </div>
            {/each}
            {#each groups as g (g.group)}
              <span class="cl-group">{checklistGroupLabel(g.group)}</span>
              {#each g.items as i (i.id)}
                <div class="cl-item" class:problem={i.status === 'problem'} title={i.updatedAt && i.status !== 'open' ? updatedText(i) : undefined}>
                  <div class="cl-row">
                    <span class="cl-name">{checklistLabel(i.id)}</span>
                    {#if canEdit}
                      <!-- ein Statusknopf je Punkt statt drei Segmente (Dok. 74 Stufe 4): Klick schaltet offen → geprüft → Problem -->
                      <button
                        type="button"
                        class="cl-status {i.status}"
                        disabled={suitability.savingItem === i.id}
                        aria-label={`${checklistLabel(i.id)}: ${checklistStatusLabel(i.status)}`}
                        title={t('Click to change the status')}
                        onclick={() => void suitability.setChecklist(i.id, STATUSES[(STATUSES.indexOf(i.status) + 1) % STATUSES.length])}
                      ><i aria-hidden="true"></i>{checklistStatusLabel(i.status)}</button>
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
                  {:else if i.note || (canEdit && i.status !== 'open')}
                    <!-- Notiz nur, wo es etwas festzuhalten gibt: vorhandene Notiz oder ein gesetzter Status -->
                    <div class="cl-foot">
                      {#if i.note}<small class="cl-note">{i.note}</small>{/if}
                      {#if canEdit}
                        <button type="button" class="cl-edit" onclick={() => startNote(i)}>{i.note ? t('Edit note') : t('Add note')}</button>
                      {/if}
                    </div>
                  {/if}
                </div>
              {/each}
            {/each}
          </div>
        {/if}
      </section>
    {/if}

    {#if data.market}
      {@const mkCols = marketAreaColumns(data.market)}
      {@const mkDistrict = marketDistrict(data.market.figures)}
      <!-- Markt (Konzept §4.6, Entscheidung D): Kennzahlen ohne Note, nicht in der Gewichtung; zugeklappt. Hinweise je Zeile als Tooltip,
           Quellen im Dialog „Quellen und Hinweise“ der Spalte -->
      <section class="fold" class:open={mkOpen} aria-label={t('Market')} data-testid="suitability-market">
        <button type="button" class="fold-head" aria-expanded={mkOpen} onclick={() => (mkOpen = !mkOpen)}>
          <span class="fold-title">{t('Market')}</span>
          <Icon name="chevron-down" size={16} />
        </button>
        {#if mkOpen}
          <!-- Belege: Bodenrichtwert mit Zeitreihe und Zensus der Zelle – vorher im Steckbrief (Dok. 74 §12) -->
          <div class="basis"><SitePanel only="land" /><SitePanel only="demography" /></div>
          <div class="mk">
            <table class="mk-tbl">
              <thead>
                <tr>
                  <th></th><th class="r">{t('Plot')}</th><th class="r">1 km</th><th class="r">10 km</th>
                  {#each mkCols as c (c.level)}<th class="r" title={c.title}>{c.label}</th>{/each}
                </tr>
              </thead>
              <tbody>
                <!-- Bodenrichtwert steht als Beleg mit Zeitreihe darüber (SitePanel „land“) – hier nicht noch einmal -->
                {#each marketGrid(data.market.figures).filter((f) => f.id !== 'land_value') as f (f.id)}
                  <tr class:none={!!f.missing} title={(!f.missing && marketHint(f)) || undefined}>
                    <td>{marketLabel(f.id)} <small class="u">{marketUnit(f)}</small></td>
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
                    <th>{data.market.area?.district ? data.market.area.district.name : t('County')}</th>
                    <th class="r">{data.market.area?.cityDistrict ? t('City') : t('County')}</th><th class="r">{t('Germany')}</th>
                  </tr>
                </thead>
                <tbody>
                  {#each mkDistrict as f (f.id)}
                    <tr class:none={!!f.missing} title={(!f.missing && marketHint(f)) || undefined}>
                      <!-- Jahrgang bzw. Zeitraum an der Einheit (eine Spalte weniger – der Reiter ist schmal) -->
                      <td>{marketLabel(f.id)} <small class="u">{marketUnit(f)}{#if marketVintage(f)} · {marketVintage(f)}{/if}</small></td>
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
          </div>
        {/if}
      </section>
    {/if}

    {#if inputsNote}<p class="hint">{inputsNote}</p>{/if}
  {/if}
</div>

<style>
  .basis {
    display: grid;
    gap: 12px;
    padding: 8px 0 4px;
  }
  .suit {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .hint {
    margin: 0;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-3);
    line-height: var(--p-zeile-klein);
  }
  .muted {
    margin: 0;
    color: var(--tinte-2);
  }
  .a-head:focus-visible,
  .fold-head:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  /* Ausschlussgründe: einzige rote Stelle */
  .excl {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 8px 12px;
    /* Fläche statt farbigem Rand links (Regel 02.12.2026) */
    border-radius: var(--r-kasten);
    background: var(--ui-danger-soft);
    color: var(--tinte);
  }
  .excl-title {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-weight: var(--p-gewicht-betont);
    color: var(--ui-danger);
    font-size: var(--ui-fs-1);
  }
  .excl-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    font-size: var(--fs-ui);
    line-height: var(--p-zeile-klein);
  }
  .excl-text {
    min-width: 0;
  }
  .total {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 4px 8px;
    padding: 12px 12px;
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: var(--white);
  }
  .t-score {
    font: var(--p-gewicht-betont) var(--p-schrift-24)/var(--p-zeile-titel) var(--font-family-sans);
    color: var(--tinte);
  }
  /* angepasste Gewichtung: Hinweis, keine Wertung (Tinte, Rahmen) */
  .t-custom {
    padding: 1px 6px;
    border: 1px solid var(--linie-knopf);
    border-radius: var(--r-marke);
    font-size: var(--p-schrift-11);
    color: var(--tinte-2);
  }
  .t-reason {
    flex-basis: 100%;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    line-height: var(--p-zeile-klein);
  }
  .head {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .head :global(.dropdown) {
    flex: 1;
    min-width: 0;
  }
  .t-of {
    font: var(--p-gewicht-normal) var(--p-schrift-12)/1 var(--font-family-mono);
    color: var(--ui-text-3);
  }
  .total :global(button) {
    margin-left: auto;
  }
  /* Klappblöcke (Prüfliste, Markt): Kopfzeile wie die Überschriften, Pfeil dreht beim Öffnen */
  .fold {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 8px;
    border-top: 1px solid var(--linie-2);
  }
  .fold-head {
    display: flex;
    align-items: center;
    gap: 8px;
    width: calc(100% + 8px);
    margin: 0 -4px;
    padding: 4px;
    border-radius: var(--r-knopf-s);
    text-align: left;
    color: var(--tinte);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .fold-head:hover {
    background: var(--hover);
  }
}
  .fold-title {
    flex: 1;
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
  }
  .fold-sum {
    font: var(--p-gewicht-normal) var(--p-schrift-11)/1 var(--font-family-mono);
    color: var(--ui-text-3);
  }
  .fold-head :global(svg) {
    flex: none;
    color: var(--ui-text-3);
    transition: transform var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .fold.open .fold-head :global(svg) {
    transform: rotate(180deg);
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
    grid-template-areas: 'name score chev' 'bar bar bar';
    align-items: center;
    column-gap: 8px;
    row-gap: 4px;
    text-align: left;
    border-radius: var(--r-knopf-s);
    color: var(--tinte);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  button.a-head:hover {
    background: var(--hover);
  }
}
  .a-name {
    grid-area: name;
    display: flex;
    align-items: baseline;
    gap: 8px;
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
  }
  .a-name small {
    font: var(--p-gewicht-normal) var(--p-schrift-11)/1 var(--font-family-sans);
    color: var(--ui-text-3);
  }
  .a-score {
    grid-area: score;
    font: var(--p-gewicht-betont) var(--p-text-ui)/1 var(--font-family-mono);
  }
  .a-head :global(svg) {
    grid-area: chev;
    color: var(--ui-text-3);
    transition: transform var(--p-dauer-bedien) var(--p-kurve-aus);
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
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto 24px;
    gap: 8px;
    align-items: center;
    min-height: var(--h-bedien);
    font-size: var(--fs-ui);
    color: var(--tinte);
  }
  .c-name {
    min-width: 0;
    color: var(--tinte-2);
  }
  .c-val {
    font: var(--p-gewicht-betont) var(--p-schrift-12)/var(--p-zeile-ui) var(--font-family-mono);
    text-align: right;
  }
  .c-val.excl {
    color: var(--ui-danger);
  }
  .crit.none .c-val {
    font-family: var(--font-family-sans);
    font-weight: var(--p-gewicht-normal);
    color: var(--ui-text-3);
  }
  /* Prüfliste */
  .cl {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .cl-group {
    margin-top: 8px;
    font-size: var(--p-schrift-11);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
  }
  .cl-item {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 8px 0;
    border-top: 1px solid var(--linie-2);
  }
  .cl-item.problem {
    border-left: 2px solid var(--ui-danger);
    padding-left: 8px;
  }
  .cl-row {
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    gap: 8px;
    font-size: var(--fs-ui);
    color: var(--tinte);
    line-height: var(--p-zeile-klein);
  }
  .cl-name {
    min-width: 0;
    display: flex;
    flex-direction: column;
    /* lange deutsche Wörter (Grundwasserstand, Baulastenverzeichnis) neben den drei Statusknöpfen trennen statt abschneiden */
    hyphens: auto;
    overflow-wrap: anywhere;
  }
  .cl-st {
    font-size: var(--p-schrift-11);
    color: var(--tinte-2);
  }
  .cl-item.problem .cl-st {
    color: var(--ui-danger);
  }
  .cl-status {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    padding: 2px 8px 2px 6px;
    border-radius: var(--r-knopf-s);
    font: inherit;
    font-size: var(--p-schrift-11);
    color: var(--tinte-2);
    box-shadow: inset 0 0 0 1px var(--linie);
    background: var(--white);
    white-space: nowrap;
    cursor: pointer;
  }
  .cl-status i {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    border: 1.5px solid var(--ui-text-3);
  }
  .cl-status.checked {
    color: var(--g-600);
  }
  .cl-status.checked i {
    background: var(--g-600);
    border-color: var(--g-600);
  }
  .cl-status.problem {
    color: var(--ui-warn-text);
  }
  .cl-status.problem i {
    background: var(--ui-warn);
    border-color: var(--ui-warn-line);
  }
  .cl-status:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .cl-seg {
    flex: none;
    display: inline-flex;
    border: 1px solid var(--linie);
    border-radius: var(--r-knopf);
    overflow: hidden;
    background: var(--white);
  }
  .seg {
    padding: 2px 8px;
    font-size: var(--p-schrift-11);
    color: var(--tinte-2);
    border-left: 1px solid var(--linie);
    transition:
      background-color var(--p-dauer-bedien) var(--p-kurve-aus),
      color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .seg:first-child {
    border-left: 0;
  }
  @media (hover: hover) and (pointer: fine) {
  .seg:hover:not(:disabled) {
    color: var(--tinte);
    background: var(--hover);
  }
}
  .seg:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: -2px;
  }
  /* gewähltes Segment: Petrol gefüllt; „Problem“ als einzige rote Wahl */
  .seg.on {
    background: var(--zustand);
    color: var(--auf-zustand);
    font-weight: var(--p-gewicht-betont);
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
    font-size: var(--p-schrift-11);
    color: var(--tinte-2);
    line-height: var(--p-zeile-klein);
  }
  .cl-edit {
    margin-left: auto;
    font-size: var(--p-schrift-11);
    color: var(--ui-text-3);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  @media (hover: hover) and (pointer: fine) {
  .cl-edit:hover {
    color: var(--tinte);
  }
}
  .cl-edit:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .cl-note-in {
    width: 100%;
    box-sizing: border-box;
    padding: 4px 8px;
    border: 1px solid var(--linie-knopf);
    border-radius: var(--r-knopf-s);
    font: inherit;
    font-size: var(--p-schrift-12);
    color: var(--tinte);
    background: var(--white);
  }
  .cl-note-in:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  /* Markt: Kennzahlen ohne Note, Zahlen ohne Einheit (Einheit am Namen), damit vier Spalten in die Spalte passen */
  .mk {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .mk-tbl {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--ui-fs-1);
  }
  .mk-tbl th {
    font-weight: var(--p-gewicht-betont);
    font-size: 10.5px;
    color: var(--ui-text-3);
    text-align: left;
    padding: 0 0 2px;
  }
  .mk-tbl td {
    padding: 4px 0;
    border-top: 1px solid var(--linie-2);
    vertical-align: top;
    line-height: var(--p-zeile-ui);
  }
  .mk-tbl .r {
    text-align: right;
    padding-left: 8px;
    white-space: nowrap;
  }
  .mk-tbl td.r {
    padding-left: 8px;
    font: var(--p-gewicht-normal) 10.5px/var(--p-zeile-ui) var(--font-family-mono);
  }
  .mk-tbl td.miss {
    font-family: inherit;
    white-space: normal;
    color: var(--ui-text-3);
  }
  .mk-tbl .u {
    font: var(--p-gewicht-normal) 10px/1 var(--font-family-mono);
    color: var(--ui-text-3);
  }
  .mk-tbl tr.none td:first-child {
    color: var(--ui-text-3);
  }
  @media (prefers-reduced-motion: reduce) {
    .seg,
    .a-head,
    .a-head :global(svg),
    .fold-head,
    .fold-head :global(svg) {
      transition: none;
    }
  }
</style>
