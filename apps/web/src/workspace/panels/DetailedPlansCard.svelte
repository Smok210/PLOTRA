<script lang="ts">
  // Detaillierte Grundrisse (Pro) im Schritt „Grundrisse“: Landesrecht, Berechnung starten, Fortschritt,
  // Variantenwahl je Abschnitt, Prüfbefunde und Räume der gewählten Wohnung. Gerechnet wird auf dem Server.
  // Typengrundrisse je Hausabschnitt: erst nach der Abschnittswahl (Liste, Plan oder Viewport; sectionFocus) als
  // maßstäbliche Vorschauen mit echten Wänden, alle im gleichen Maßstab (planThumbs.ts).
  import { untrack } from 'svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import Button from '../../components/ui/Button.svelte';
  import Select from '../../components/ui/Select.svelte';
  import Disclosure from '../../components/ui/Disclosure.svelte';
  import Callout from '../../components/ui/Callout.svelte';
  import { detailedPlans, type LegalState, type StreetNoiseSetting, type WindChoice } from '../../lib/workspace/detailedPlans.svelte';
  import { environmentData } from '../../lib/workspace/environmentData.svelte';
  import { ASSUMED_WIND_DEG, LAW_NAME, noiseFallbackActive, noiseMapFinding, noiseMapStateOf, noiseSourceOf } from '../../lib/workspace/siteDefaults';
  import { windCompassKey, windLine } from '../../lib/workspace/siteWind';
  import { plan } from '../../lib/workspace/planState.svelte';
  import { ZI_TO_UNIT } from '../../lib/workspace/floorPlanDto';
  import { unitTypeColor } from '../../lib/scene/SceneView';
  import { planType } from '../../lib/stores/session';
  import { openUpgrade } from '../../lib/stores/ui';
  import { formatNumber } from '../../lib/util/math';
  import { t } from '../../lib/i18n/index.svelte';
  import type { BuildingObject } from '../../lib/types';
  import PlanThumb from '../PlanThumb.svelte';
  import LearnedHint from '../../components/learning/LearnedHint.svelte';
  import { sectionFocus } from '../../lib/workspace/sectionFocus.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { scenarioPrismsBody } from '../../lib/scene/scenarioPrisms';
  import { commonFrame, fpVariantShape, mainAxisAngle, orient, shapeBounds, type ThumbShape } from '../../lib/workspace/planThumbs';
  import { effectivePlans } from '../../lib/workspace/effectivePlans.svelte';
  import { planEditor } from '../../lib/workspace/planEditor.svelte';
  import { isEditFinding } from '../../lib/workspace/planCheck';

  interface Props {
    building: BuildingObject;
    projectId: string;
    readOnly: boolean;
    order: string[];
  }
  let { building, projectId, readOnly, order }: Props = $props();
  const ws = getWorkspace();

  const pro = $derived($planType === 'PRO' || $planType === 'TRIAL');
  const entry = $derived(detailedPlans.entries[building.id]);
  const job = $derived(entry?.job ?? null);
  const running = $derived(job?.status === 'queued' || job?.status === 'running');
  const current = $derived(detailedPlans.isCurrent(building));
  const stale = $derived(!!job && !current && !running);
  const blocks = $derived(job && current ? job.blocks : []);
  /**
   * gewählte Grundrisse, wie sie gelten (effectivePlans): bearbeitete Abschnitte mit dem gespeicherten Stand und neu berechneten
   * Kennzahlen (Wohnfläche je Wohnung und gesamt, Wohnungen, Mix). Note und Befunde des Generators bleiben die der Ausgangsfassung.
   */
  const selected = $derived(effectivePlans(building));
  const anyEdited = $derived(selected.some((s) => s.edited));
  const editedBlock = (i: number) => selected.find((s) => s.blockIndex === i && s.edited) ?? null;
  /** Befunde der Server-Prüfung, die durch die Bearbeitung entstanden sind (Dok. 52 E3) */
  const editFindings = $derived(
    selected.flatMap((s) => (s.edited ? (planEditor.checkOf(building.id, s.blockIndex)?.result?.findings ?? []).filter(isEditFinding).map((f) => ({ ...f, blockIndex: s.blockIndex })) : []))
  );
  // Grundriss → 3D und Kennzahlen: übernimmt der Arbeitsbereich (Workspace.svelte), auch wenn diese Karte nicht angezeigt wird
  /** Zwischenstände während der Berechnung (beste Variante bisher je Abschnitt) */
  const interim = $derived(running ? detailedPlans.previews(building) : []);
  const findings = $derived(selected.flatMap((s) => (s.variant.findings ?? []).map((f) => ({ ...f, blockIndex: s.blockIndex, fromBase: s.edited }))));
  const hard = $derived(findings.filter((f) => f.severity === 'hard').length + editFindings.filter((f) => f.severity === 'error').length);
  const totals = $derived(selected.reduce((a, s) => ({ units: a.units + s.variant.metrics.wohnungen, wf: a.wf + s.variant.metrics.wohnflaecheM2 }), { units: 0, wf: 0 }));
  const unit = $derived.by(() => {
    const m = /^fp:(\d+):(\d+)$/.exec(plan.unitKey ?? '');
    if (!m) return null;
    const s = selected.find((x) => x.blockIndex === Number(m[1]));
    return s?.variant.units.find((u) => u.index === Number(m[2])) ?? null;
  });
  const progressPct = $derived.by(() => {
    if (!job || !running) return 0;
    const todo = job.blocks.filter((b) => b.status !== 'unsupported');
    const done = todo.filter((b) => ['done', 'cached', 'failed', 'cancelled'].includes(b.status)).length;
    const p = job.progress && job.progress.jobsTotal ? job.progress.jobsDone / job.progress.jobsTotal : 0;
    return Math.round(((done + (job.status === 'running' ? p : 0)) / Math.max(1, todo.length)) * 100);
  });
  // ---- Erkannte Einstellungen (Nutzer 17.11.2026): Landesrecht aus dem Standort, Lärm aus der Lärmkarte, Wind als Annahme ----
  // Keine Pflichtauswahl mehr: eine Zeile nennt die Werte, mit denen gerechnet wird; „Ändern“ öffnet die Übersteuerung.
  $effect(() => {
    const ref = ws?.referencePoint;
    const id = projectId;
    untrack(() => void detailedPlans.setSite(id, ref));
  });
  let editing = $state(false);
  const law = $derived(detailedPlans.law);
  /** Name des Gesetzes in der Zeile: SächsBO, BayBO; die Musterbauordnung ausgeschrieben */
  const lawName = $derived(detailedPlans.legalState === 'MBO' ? t('Model Building Code') : LAW_NAME[detailedPlans.legalState]);
  const lawOverridden = $derived(detailedPlans.overrides.state !== undefined);
  const lawText = $derived.by(() => {
    if (lawOverridden) return t('{law} (set manually)', { law: lawName });
    if (!law) return t('Detecting building law …');
    if (law.kind === 'exact') return t('{law} (from the location)', { law: lawName });
    if (law.kind === 'nearest') return t('{law} (no state profile for {land} yet)', { law: lawName, land: law.landName ?? '' });
    if (law.kind === 'abroad') return t('{law} (location outside Germany)', { law: lawName });
    return t('{law} (location not detected)', { law: lawName });
  });
  /** Hinweis, wenn nicht nach dem Recht des Standorts gerechnet wird (nur ohne Übersteuerung – dann hat der Nutzer gewählt) */
  const lawNote = $derived.by(() => {
    if (lawOverridden || !law || law.kind === 'exact') return null;
    if (law.kind === 'nearest') return t('There is no building-law profile for {land} yet – the calculation uses the Model Building Code (MBO), which the state building codes follow. Individual rules of {land} may differ.', { land: law.landName ?? '' });
    if (law.kind === 'abroad') return t('The site is outside Germany – the calculation uses {law}.', { law: lawName });
    return t('The federal state of the site could not be determined – the calculation uses {law}. You can change it.', { law: lawName });
  });
  const windDir = (deg: number) => t(windCompassKey(deg));
  const windOverridden = $derived(detailedPlans.overrides.wind !== undefined);
  /**
   * Hauptwindrichtung (Nutzer 17.11.2026: aus Daten): zum aktuellen Ergebnis die Meldung des Servers, sonst seine Auskunft für den
   * Standort (Windrosen der DWD-Stationen am Bezugspunkt); ohne Station in der Nähe die Annahme, ausdrücklich so benannt.
   */
  const wind = $derived(windLine(detailedPlans.overrides.wind, job && current ? job.settings : null, detailedPlans.siteWind, ASSUMED_WIND_DEG));
  const windText = $derived.by(() => {
    const w = wind;
    if (w.kind === 'none') return t('no wind rule (set manually)');
    if (w.kind === 'manual') return t('{dir} (set manually)', { dir: windDir(w.deg) });
    if (w.kind === 'pending') return t('Determining the wind direction …');
    if (w.kind === 'assumed') return t('{dir} (assumed)', { dir: windDir(w.deg) });
    const v = { dir: windDir(w.deg), station: w.station, km: w.distanceKm, period: w.from === w.to ? `${w.from}` : `${w.from}–${w.to}` };
    return w.stations > 1 ? t('{dir} (wind roses of {n} DWD stations, nearest: {station}, {km} km, {period})', { ...v, n: w.stations }) : t('{dir} (wind rose of DWD station {station}, {km} km, {period})', v);
  });
  /** Zweitrichtung bei zweigipfliger Windrose (z. B. Tallagen): Hinweis, gerechnet wird mit der Hauptrichtung */
  const windNote = $derived(wind.kind === 'station' && wind.secondaryFromDeg !== undefined ? t('The wind here also often blows {dir}. The calculation uses the main direction – you can change it.', { dir: windDir(wind.secondaryFromDeg) }) : null);
  /** Quellenvermerk des DWD unmittelbar an der Angabe (CC BY 4.0, Wortlaut vom Server) */
  const windAttribution = $derived(wind.kind === 'station' ? wind.attribution : '');
  const windAuto = $derived(wind.kind === 'station' || wind.kind === 'assumed' ? wind.deg : (detailedPlans.siteWind?.windFromDeg ?? ASSUMED_WIND_DEG));
  const noiseLevel = (s: StreetNoiseSetting) =>
    s === 'quiet' ? t('quiet street') : s === 'moderate' ? t('moderate (noise level range III)') : s === 'loud' ? t('loud (noise level range IV)') : s === 'very_loud' ? t('very loud (noise level range V and above)') : t('Standard (street loud, courtyard quiet)');
  /**
   * Herkunft des Lärms (Nutzer 17.11.2026: Straße immer nach der Lärmkarte): zum aktuellen Ergebnis die Meldung des Servers (er fragt
   * die Lärmkarte bei jeder Berechnung ab), sonst nach den in der Karte „Umwelt“ geladenen Daten; ohne geladene Daten „wird beim
   * Berechnen abgefragt“. Zeigt die Karte nichts, gilt ihr Wert (unter 55 dB) – die Angabe von Hand ist nur der Rückfall.
   */
  const envCurrent = $derived(environmentData.isCurrent(building));
  const mapState = $derived(envCurrent ? noiseMapStateOf(environmentData.of(building)) : null);
  const served = $derived(job && current ? job.settings : null);
  const noiseSource = $derived(noiseSourceOf(served?.noiseSource, mapState, detailedPlans.streetNoise !== 'auto'));
  /** Stand der Karte zur angezeigten Herkunft: vom Ergebnis, sonst aus den geladenen Umweltdaten */
  const noiseMap = $derived(served ? (served.noiseMap ?? null) : envCurrent ? (environmentData.of(building)?.noise ?? null) : null);
  const noiseFallback = $derived(noiseFallbackActive(noiseSource));
  const noiseFinding = $derived(noiseMapFinding(noiseMap));
  const fallbackLevel = $derived(detailedPlans.streetNoise === 'auto' ? t('street assumed loud') : noiseLevel(detailedPlans.streetNoise));
  const noiseText = $derived(
    noiseSource === 'map'
      ? noiseFinding === 'below'
        ? t('below 55 dB according to the noise map')
        : noiseFinding === 'unmapped'
          ? t('not mapped on this street – below 55 dB according to the noise map')
          : t('from the noise map')
      : noiseSource === 'pending'
        ? t('from the noise map (queried when calculating)')
        : noiseSource === 'partial'
          ? t('noise map only partly available – fallback for the other street sides: {level}', { level: fallbackLevel })
          : noiseSource === 'manual'
            ? t('noise map not available – fallback, set manually: {level}', { level: fallbackLevel })
            : t('noise map not available – fallback: street assumed loud, courtyard quiet')
  );
  /** Einschränkung der Lärmkarte außerhalb der Ballungsräume (Dok. 46): die Bewertung folgt trotzdem der Karte */
  const noiseNote = $derived(
    noiseSource === 'map' && noiseFinding === 'unmapped'
      ? t('Outside the mapped agglomerations the noise map only covers major roads, major railways and major airports. The street is rated by the map (below 55 dB); a single facade can be corrected in the card “Environment”.')
      : null
  );

  // ---- Typengrundrisse des angewählten Abschnitts ----
  const blockCount = $derived(building.detailing.type === 'detailed' ? building.detailing.blocks.length : 0);
  /** Regel UMW-L12: Befund der Teilung je Abschnitt (Wohnungen bzw. Schlafräume, die an der lauten Seite bleiben) */
  const noiseFindings = $derived(
    building.detailing.type === 'detailed'
      ? building.detailing.blocks.flatMap((bl, i) => (bl.teilung?.noise?.befund_de ? [{ blockIndex: i, text: bl.teilung.noise.befund_de }] : []))
      : []
  );
  /** angewählter Abschnitt; ein Gebäude mit nur einem Abschnitt ist selbst der Abschnitt */
  const focus = $derived(sectionFocus.of(building.id, blockCount) ?? (blockCount === 1 ? 0 : null));
  /** ausgerichtete Zeichnungen je Abschnitt und Variante (Hauptachse aus der ersten Variante des Abschnitts) */
  const thumbs = $derived.by(() => {
    const m = new Map<number, ThumbShape[]>();
    for (const b of blocks) {
      const vs = b.plan?.variants ?? [];
      if (!vs.length) continue;
      const raw = vs.map(fpVariantShape);
      const ang = mainAxisAngle(raw[0].outline);
      m.set(b.blockIndex, raw.map((r) => orient(r, ang)));
    }
    return m;
  });
  /** ein Rahmen über alle Abschnitte: gleicher Maßstab auch beim Wechsel des Abschnitts */
  const frame = $derived(commonFrame([...thumbs.values()].flat().map(shapeBounds), 16 / 10));
  const focusBlock = $derived(focus === null ? null : (blocks.find((b) => b.blockIndex === focus) ?? null));
  function toggleSection(i: number) {
    sectionFocus.set(building.id, focus === i && blockCount > 1 ? null : i);
  }

  const statusText = (s: string) => (s === 'cancelled' ? t('cancelled') : s === 'pending' ? t('waiting') : s === 'running' ? t('calculating …') : '');

  type JobBlock = NonNullable<typeof job>['blocks'][number];
  /**
   * Abschnitt ohne Plan (nicht unterstützt, gescheitert oder fertig ohne Variante): Grund als Warnung – gestaltet wie die Warnungen
   * im Bereich Baukörper (Callout „warning“, Nutzer 17.11.2026), nicht als neutrale Zeile. null = Abschnitt hat einen Plan oder
   * wartet/rechnet noch.
   */
  function unplanned(b: JobBlock): string | null {
    if (b.plan?.variants.length) return null;
    if (b.plan) return b.plan.notice_de ?? t('no floor plan found');
    if (b.status === 'unsupported') return b.reason ?? t('not supported');
    if (b.status === 'failed') return b.reason ?? t('no floor plan found');
    return null;
  }

  function start(effort: 'fast' | 'normal') {
    if (!pro) return openUpgrade('feature_gate');
    void detailedPlans.start(projectId, building, effort, ws ? scenarioPrismsBody(ws.objects, building.id) : [], {
      // Regel UMW-L12: Teilung nach Lärm vom Server übernehmen – als eigener Schritt (rückgängig zu machen), nur wenn das Gebäude seit
      // der Anfrage unverändert ist
      adopt: ws ? (nb) => ws.update(building.id, () => nb) : undefined,
      current: ws ? () => ws.objects.find((o) => o.id === building.id) as BuildingObject | undefined : undefined,
      userProjectDefaults: ws?.globalInputs
    });
  }

  /** Regel UMW-L12: Laubengang-Fassung an der Lärmseite übernehmen (rückgängig zu machen; die Grundrisse sind danach neu zu rechnen) */
  function adoptNoiseAlternative() {
    const alt = entry?.noiseAlternative;
    if (!ws || !alt) return;
    ws.update(building.id, () => alt.building);
    detailedPlans.entries[building.id] = { ...entry!, noiseAlternative: null };
  }
</script>

<div class="card">
  <div class="head">
    <span class="title"><Icon name="step-plans" size={15} />{t('Detailed floor plans')}</span>
    {#if !pro}<span class="badge">Pro</span>{/if}
  </div>
  <p class="hint">{t('Rooms, walls, doors and windows per section, checked against state building law and funding rules.')}</p>

  <!-- Erkannte Einstellungen: Landesrecht (Standort), Straßenlärm (Lärmkarte), Hauptwindrichtung (Annahme); „Ändern“ übersteuert -->
  <div class="detected">
    <div class="det-head">
      <span class="det-title">{t('Detected')}</span>
      <button type="button" class="link" aria-expanded={editing} aria-controls="fp-detected-edit" onclick={() => (editing = !editing)}>{editing ? t('Done') : t('Change')}</button>
    </div>
    <ul class="det-list">
      <li><span class="det-k">{t('Building law')}</span><span class="det-v" class:own={lawOverridden}>{lawText}</span></li>
      <li><span class="det-k">{t('Street noise')}</span><span class="det-v" class:own={noiseFallback}>{noiseText}</span></li>
      <li><span class="det-k">{t('Main wind direction')}</span><span class="det-v" class:own={windOverridden}>{windText}</span></li>
    </ul>
  </div>
  {#if lawNote}
    <p class="warn"><Icon name="alert" size={13} /><span>{lawNote}</span></p>
  {/if}
  {#if noiseNote}
    <p class="hint">{noiseNote}</p>
  {/if}
  {#if windNote}
    <p class="hint">{windNote}</p>
  {/if}
  {#if windAttribution}
    <p class="hint attribution">{windAttribution}</p>
  {/if}

  {#if editing}
    <div class="env" id="fp-detected-edit">
      <Select
        label={t('Building law')}
        size="small"
        stretch
        disabled={readOnly}
        value={detailedPlans.overrides.state ?? null}
        options={[
          { value: null, label: law ? t('automatic: {value}', { value: LAW_NAME[law.profile] }) : t('automatic') },
          { value: 'SN', label: 'SächsBO' },
          { value: 'BY', label: 'BayBO' },
          { value: 'MBO', label: t('Model Building Code (MBO)') }
        ]}
        onchange={(v: LegalState | null) => detailedPlans.setLegalState(v)}
      />
      <Select
        label={t('Main wind direction')}
        size="small"
        stretch
        disabled={readOnly}
        value={windOverridden ? detailedPlans.windFromDeg : 'auto'}
        options={[
          { value: 'auto', label: t('automatic: {value}', { value: windDir(windAuto) }) },
          { value: null, label: t('no wind rule') },
          { value: 0, label: t('from the north') },
          { value: 45, label: t('from the north-east') },
          { value: 90, label: t('from the east') },
          { value: 135, label: t('from the south-east') },
          { value: 180, label: t('from the south') },
          { value: 225, label: t('from the south-west') },
          { value: 270, label: t('from the west') },
          { value: 315, label: t('from the north-west') }
        ]}
        onchange={(v: WindChoice) => detailedPlans.setWindFromDeg(v)}
      />
      {#if noiseFallback}
        <!-- Handschalter nur beim Rückfall: Lärmkarte nicht (oder nur teilweise) abrufbar -->
        <div class="wide">
          <Select
            label={t('Street noise while the noise map is not available (fallback)')}
            size="small"
            stretch
            disabled={readOnly}
            value={detailedPlans.streetNoise}
            options={[
              { value: 'auto', label: t('Standard (street loud, courtyard quiet)') },
              { value: 'quiet', label: t('quiet street') },
              { value: 'moderate', label: t('moderate (noise level range III)') },
              { value: 'loud', label: t('loud (noise level range IV)') },
              { value: 'very_loud', label: t('very loud (noise level range V and above)') }
            ]}
            onchange={(v: StreetNoiseSetting) => detailedPlans.setStreetNoise(v)}
          />
        </div>
        <p class="hint wide">{t('Only used for facades the noise map could not be queried for. As soon as the noise map answers, its values apply – including “not mapped” (below 55 dB).')}</p>
      {:else}
        <p class="hint wide">{t('Street noise always follows the noise map: where nothing is mapped, the map value applies (below 55 dB Lden, 50 dB at night) – no assumed loud street. Single facades can be corrected in the card “Environment”.')}</p>
      {/if}
      <p class="hint wide">{t('Street noise acts on the street side of closed perimeter blocks: bedrooms go to the quiet side, living rooms may face the street. The wind direction keeps balconies out of the wind.')}</p>
    </div>
  {/if}

  {#if running && job}
    <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={progressPct} aria-label={t('Calculating floor plans')}>
      <div class="bar"><span style:width="{progressPct}%"></span></div>
      <div class="row">
        <span>{job.status === 'queued' && job.position > 1 ? t('In queue (position {n})', { n: job.position }) : t('Calculating floor plans … {p} %', { p: progressPct })}</span>
        <button class="link" onclick={() => detailedPlans.cancel(building.id)}>{t('Cancel')}</button>
      </div>
      {#if job.progress}
        <div class="live">
          <div class="live-n"><span class="hk-num">{formatNumber(job.progress.checked ?? 0, 0)}</span><span>{t('candidates checked')}</span></div>
          <div class="live-n"><span class="hk-num">{formatNumber(job.progress.found ?? 0, 0)}</span><span>{t('variants found')}</span></div>
          <div class="live-n"><span class="hk-num">{formatNumber((job.progress.elapsedMs ?? 0) / 1000, 0)} s</span><span>{t('running')}</span></div>
        </div>
      {/if}
      {#if interim.length}
        <ul class="interim">
          {#each interim as x (x.blockIndex)}
            <li>
              <span>{t('Section {n}', { n: x.blockIndex + 1 })}</span>
              <span class="muted">{t('best so far')}: <span class="hk-num">{x.variant.metrics.wohnungen}</span> {t('units')} · <span class="hk-num">{formatNumber(x.variant.metrics.wohnflaecheM2, 0)}</span> m²</span>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {:else}
    <!-- solange der Standort bestimmt wird, wartet die Berechnung: sonst liefe sie mit einem Landesrecht, das die Karte noch nicht zeigt -->
    <Button variant={job && current ? 'secondary' : 'primary'} size="small" icon={pro ? 'refresh' : 'lock'} stretch disabled={readOnly || (detailedPlans.detecting && !lawOverridden)} onclick={() => start('normal')}>
      {job && current ? t('Calculate again') : t('Calculate floor plans')}
    </Button>
    <p class="cost">{pro ? t('2 credits per building · unchanged sections come from the cache for free') : t('Available from the Pro plan')}</p>
  {/if}

  {#if stale}
    <p class="warn"><Icon name="alert" size={13} />{t('The building or the settings have changed – calculate the floor plans again.')}</p>
  {/if}
  <!-- Lernen aus Korrekturen (Dok. 52 §3): gelernte Präferenzen dieser Berechnung -->
  <LearnedHint learned={served?.learned} />

  <!-- Regel UMW-L12: Teilung nach Lärm und Laubengang-Fassung an der Lärmseite (Bewertung des Servers) -->
  {#if job?.noiseTeilung?.blocks?.length}
    <p class="hint">{t('Noise-based division: sections {list} were divided with the noise levels (bedrooms to the quiet side).', { list: job.noiseTeilung.blocks.map((i) => i + 1).join(', ') })}</p>
  {/if}
  {#if noiseFindings.length}
    <details class="noise-findings">
      <summary>{t('Noise in the division: {n} sections with remarks', { n: noiseFindings.length })}</summary>
      <ul>
        {#each noiseFindings as f (f.blockIndex)}
          <li><span class="muted">{t('Section {n}', { n: f.blockIndex + 1 })}:</span> <span lang="de">{f.text}</span></li>
        {/each}
      </ul>
    </details>
  {/if}
  {#if !entry?.noiseAlternative && job?.noiseTeilung?.alternative && !job.noiseTeilung.alternative.selected}
    <div class="noise-alt">
      <span class="title">{t('Gallery access on the noisy side')}</span>
      <p class="hint" lang="de">{job.noiseTeilung.alternative.summary_de}</p>
    </div>
  {/if}
  {#if entry?.noiseAlternative && !readOnly}
    <div class="noise-alt">
      <span class="title">{t('Gallery access on the noisy side')}</span>
      <p class="hint" lang="de">{entry.noiseAlternative.summary_de}</p>
      <Button variant="secondary" size="small" stretch onclick={adoptNoiseAlternative}>{t('Adopt gallery-access version')}</Button>
      <p class="hint">{t('Replaces the building (can be undone). Calculate the floor plans afterwards – only then does it show whether every section gets a plan.')}</p>
    </div>
  {/if}

  {#if blocks.length}
    {#if selected.length}
    <div class="sum-row">
      <span><span class="hk-num">{totals.units}</span> {t('units')} · <span class="hk-num">{formatNumber(totals.wf, 0)}</span> <span class="hk-unit">m² {t('living area')}</span></span>
      <span class:bad={hard > 0}>{hard ? t('{n} hard findings', { n: hard }) : t('law checks passed')}</span>
    </div>
    {#if anyEdited}
      <p class="edited-note"><span class="edited-tag">{t('Edited')}</span> {t('Areas and unit count follow the edited plan. The grade is that of the original plan and is not recalculated.')}</p>
    {/if}
    {/if}
    <ul class="blocks">
      {#each blocks as b (b.blockIndex)}
        {@const ci = entry?.choice[b.blockIndex] ?? 0}
        {@const why = unplanned(b)}
        <li>
          {#if why !== null}
            <!-- Abschnitt ohne Plan: Warnung wie im Bereich Baukörper; ein Klick wählt den Abschnitt (zeigt ihn in Plan und 3D) -->
            <button type="button" class="sec-warn" class:on={focus === b.blockIndex} aria-pressed={focus === b.blockIndex} onclick={() => toggleSection(b.blockIndex)}>
              <Callout level="warning"><strong>{t('Section {n}', { n: b.blockIndex + 1 })}:</strong> <span lang="de">{why}</span></Callout>
            </button>
          {:else}
            <button type="button" class="sec-row" class:on={focus === b.blockIndex} aria-pressed={focus === b.blockIndex} onclick={() => toggleSection(b.blockIndex)}>
              <span class="sec">{t('Section {n}', { n: b.blockIndex + 1 })}{#if editedBlock(b.blockIndex)}<span class="edited-tag small">{t('Edited')}</span>{/if}{#if b.split}<span class="approx" title={t('Oblique corner: planned as two straight arms, the wedge at the outer corner stays free.')}> · {t('corner split')}</span>{/if}</span>
              {#if b.plan?.variants.length}
                <span class="muted">{t('Variant {i} of {n}', { i: ci + 1, n: b.plan.variants.length })}{#if b.plan.variants[ci] && !b.plan.variants[ci].conform} · <span class="bad">{t('not compliant')}</span>{/if}</span>
              {:else}
                <span class="muted">{statusText(b.status)}</span>
              {/if}
            </button>
          {/if}
        </li>
      {/each}
    </ul>

    {#if focusBlock?.plan?.variants.length}
      {@const shapes = thumbs.get(focusBlock.blockIndex) ?? []}
      <div class="types">
        <span class="types-title">{t('Type plans')} <span class="muted">· {t('Section {n}', { n: focusBlock.blockIndex + 1 })} · {t('same scale')}</span></span>
        <div class="type-grid" role="radiogroup" aria-label={t('Type plans')}>
          {#each focusBlock.plan.variants as v, i (v.key)}
            {@const on = (entry?.choice[focusBlock.blockIndex] ?? 0) === i}
            {@const ed = editedBlock(focusBlock.blockIndex)}
            {@const isEd = !!ed && ed.base.key === v.key}
            {@const m = isEd ? ed!.variant.metrics : v.metrics}
            <button type="button" role="radio" aria-checked={on} class="type-card" class:on class:bad={!v.conform}
              title={`${m.wohnungen} ${t('units')} · ${formatNumber(m.wohnflaecheM2, 0)} m² · ${t('score')} ${v.grade}${isEd ? ` · ${t('Edited – grade of the original plan, not recalculated')}` : ''}`}
              onclick={() => detailedPlans.choose(building.id, focusBlock.blockIndex, i)}>
              {#if shapes[i]}<PlanThumb shape={shapes[i]} {frame} {order} label={`${t('Variant')} ${i + 1}`} bar={i === 0} />{/if}
              <span class="type-meta">
                <span class="type-n">{i + 1}</span>
                <span><span class="hk-num">{m.wohnungen}</span> {t('units')} · <span class="hk-num">{formatNumber(m.wohnflaecheM2, 0)}</span> m²</span>
                <span class="grade" class:bad={!v.conform}>{v.grade}{#if isEd}<span class="edited-tag small" title={t('Edited – grade of the original plan, not recalculated')}>{t('edited')}</span>{/if}</span>
              </span>
            </button>
          {/each}
        </div>
      </div>
    {:else if focus === null && blocks.some((b) => b.plan?.variants.length)}
      <p class="hint"><Icon name="info" size={13} /> {t('Select a section – in the list, in the plan or in the 3D view – to see its type plans.')}</p>
    {/if}
  {/if}

  {#if unit}
    <div class="unit">
      <div class="row-head">
        <span class="unit-title"><span class="dot" style:background={unitTypeColor(ZI_TO_UNIT[unit.unitType], order)}></span>{t(ZI_TO_UNIT[unit.unitType])}</span>
        <span class="muted"><span class="hk-num">{formatNumber(unit.woflvM2, 1)}</span> <span class="hk-unit">m² WoFlV</span></span>
      </div>
      <ul class="rooms">
        {#each unit.rooms as r, i (i)}
          <li><span>{r.label}</span><span><span class="hk-num">{formatNumber(r.areaM2, 1)}</span> <span class="hk-unit">m²</span></span></li>
        {/each}
        {#each unit.freisitze as f, i (i)}
          <li><span>{f.kind === 'loggia' ? t('Loggia') : t('Balcony')}</span><span><span class="hk-num">{formatNumber(f.areaM2, 1)}</span> <span class="hk-unit">m²</span></span></li>
        {/each}
      </ul>
    </div>
  {/if}

  {#if findings.length || editFindings.length}
    <Disclosure id="fp-findings" icon="step-check" title={t('Check report')} summary={t('{n} notes', { n: findings.length + editFindings.length })} tone={hard ? 'warn' : 'default'}>
      {#if editFindings.length}
        <span class="f-head">{t('Arising from the edit')}</span>
        <ul class="findings">
          {#each editFindings as f, i (i)}
            <li class:hard={f.severity === 'error'}>
              <span class="f-title">{f.category === 'law' ? t('Building law') : t('House rule')} · {t('Section {n}', { n: f.blockIndex + 1 })}</span>
              <span class="f-msg" lang="de">{f.message_de}</span>
              {#if f.ref}<span class="f-ref">{f.ref}</span>{/if}
            </li>
          {/each}
        </ul>
      {/if}
      {#if findings.length && editFindings.length}<span class="f-head">{t('From the calculation')}</span>{/if}
      <ul class="findings">
        {#each findings as f, i (i)}
          <li class:hard={f.severity === 'hard'}>
            <span class="f-title">{f.title}{#if f.fromBase} <span class="f-base">· {t('original plan, section {n}', { n: f.blockIndex + 1 })}</span>{/if}</span>
            <span class="f-msg">{f.message}</span>
            {#if f.refs.length}<span class="f-ref">{f.refs.join(' · ')}</span>{/if}
          </li>
        {/each}
      </ul>
    </Disclosure>
  {/if}
</div>

<style>
  .live {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 6px;
    margin-top: 8px;
  }
  .live-n {
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 6px 8px;
    border-radius: 8px;
    background: var(--ui-sunken);
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  .live-n .hk-num {
    font-size: var(--ui-fs-3, 15px);
    font-weight: 600;
    color: var(--ui-text);
    transition: color 300ms;
  }
  .interim {
    list-style: none;
    margin: 8px 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
    font-size: var(--ui-fs-1);
  }
  .interim li {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    animation: appear 400ms var(--ui-ease, ease-out);
  }
  @keyframes appear {
    from { opacity: 0; transform: translateY(-3px); }
  }
  .card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px;
    margin-bottom: 16px;
    border: 1px solid var(--ui-line);
    border-radius: var(--ui-r);
    background: var(--ui-surface);
  }
  .head,
  .row,
  .row-head,
  .sum-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .title,
  .unit-title {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-weight: 600;
    font-size: var(--ui-fs-2);
    color: var(--ui-text);
  }
  .badge {
    font-size: var(--ui-fs-1);
    font-weight: 600;
    padding: 1px 8px;
    border-radius: 999px;
    color: var(--ui-accent-ink);
    background: var(--ui-accent-soft);
  }
  .hint,
  .cost,
  .muted {
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  /* erkannte Einstellungen: ruhige, vertiefte Fläche mit drei Zeilen; von Hand gesetzte Werte in der Textfarbe (nicht farbig) */
  .detected {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 8px 10px;
    border-radius: 8px;
    background: var(--ui-sunken);
    font-size: var(--ui-fs-1);
  }
  .det-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .det-title {
    font-weight: 600;
    color: var(--ui-text);
  }
  .det-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 3px;
  }
  .det-list li {
    display: flex;
    justify-content: space-between;
    gap: 10px;
  }
  .det-k {
    flex: none;
    color: var(--ui-text-2);
  }
  .det-v {
    min-width: 0;
    text-align: right;
    color: var(--ui-text);
  }
  .det-v.own {
    font-weight: 600;
  }
  .env {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .env .wide {
    grid-column: 1 / -1;
  }
  .progress .bar {
    height: 6px;
    border-radius: 999px;
    background: var(--ui-sunken);
    overflow: hidden;
  }
  .progress .bar span {
    display: block;
    height: 100%;
    background: var(--ui-accent);
    transition: width 400ms var(--ui-ease);
  }
  .progress .row {
    margin-top: 6px;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  .link {
    border: 0;
    background: none;
    font: inherit;
    color: var(--ui-accent-ink);
    cursor: pointer;
    text-decoration: underline;
  }
  .warn {
    display: flex;
    gap: 6px;
    align-items: flex-start;
    font-size: var(--ui-fs-1);
    color: var(--ui-warn, #8a6d1f);
  }
  .warn :global(svg) {
    flex: none;
    margin-top: 1px;
  }
  .noise-findings {
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  .noise-findings ul {
    margin: 4px 0 0;
    padding-left: 16px;
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .noise-alt {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 6px;
    border-top: 1px solid var(--ui-line);
  }
  .noise-alt .title {
    font-size: var(--ui-fs-1);
    font-weight: 600;
  }
  .sum-row {
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
    padding-top: 4px;
    border-top: 1px solid var(--ui-line);
  }
  .bad {
    color: var(--ui-danger, #a33a3a);
  }
  .blocks,
  .rooms,
  .findings {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .blocks {
    gap: 2px;
  }
  .sec-row {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 5px 8px;
    border: 1px solid transparent;
    border-radius: 7px;
    background: none;
    font: inherit;
    font-size: var(--ui-fs-2);
    text-align: left;
    cursor: pointer;
    flex-wrap: wrap;
  }
  .sec-row .sec {
    flex: none;
  }
  .sec-row .muted {
    flex: 1 1 12rem;
    min-width: 0;
    text-align: right;
  }
  /* Abschnitt ohne Plan: die Warnung selbst ist die Zeile (Callout), die Auswahl zeigt nur ein Ring in der Warnfarbe */
  .sec-warn {
    display: block;
    width: 100%;
    padding: 0;
    border: 0;
    border-radius: var(--radius-md);
    background: none;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .sec-warn.on {
    box-shadow: 0 0 0 2px var(--ui-warn);
  }
  .sec-row:hover {
    background: var(--ui-sunken);
  }
  .sec-row.on {
    border-color: var(--ui-select, var(--ui-accent-line));
    background: var(--ui-accent-soft);
  }
  .types {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding-top: 6px;
    border-top: 1px solid var(--ui-line);
  }
  .types-title {
    font-size: var(--ui-fs-2);
    font-weight: 600;
    color: var(--ui-text);
  }
  .types-title .muted {
    font-weight: 400;
  }
  .type-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 6px;
  }
  .type-card {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 4px;
    border: 1px solid var(--ui-line);
    border-radius: var(--ui-r);
    background: var(--ui-sunken);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .type-card:hover {
    border-color: var(--ui-accent-line);
  }
  .type-card.on {
    border-color: var(--ui-select, var(--ui-accent-line));
    box-shadow: inset 0 0 0 1px var(--ui-select, var(--ui-accent-line));
    background: var(--ui-accent-soft);
  }
  .type-meta {
    display: flex;
    align-items: center;
    gap: 6px;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  .type-n {
    font-weight: 600;
    color: var(--ui-text);
    font-variant-numeric: tabular-nums;
  }
  .grade {
    margin-left: auto;
    font-weight: 600;
    color: var(--ui-text);
  }
  .sec {
    color: var(--ui-text);
  }
  .approx {
    color: var(--ui-text-2);
    font-size: var(--ui-fs-1);
  }
  .unit {
    padding-top: 6px;
    border-top: 1px solid var(--ui-line);
  }
  .dot {
    width: 10px;
    height: 10px;
    border-radius: 3px;
  }
  .rooms {
    margin-top: 6px;
    gap: 3px;
  }
  .rooms li {
    display: flex;
    justify-content: space-between;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  .findings li {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: var(--ui-fs-1);
    padding-left: 8px;
    border-left: 2px solid var(--ui-line);
  }
  .findings li.hard {
    border-left-color: var(--ui-danger, #a33a3a);
  }
  .f-title {
    font-weight: 600;
    color: var(--ui-text);
  }
  .f-msg {
    color: var(--ui-text-2);
  }
  .f-head {
    display: block;
    margin: 4px 0;
    font-size: var(--ui-fs-1);
    font-weight: 600;
    color: var(--ui-text-2);
  }
  .f-base {
    font-weight: 400;
    color: var(--ui-text-2);
  }
  .edited-note {
    margin: 0;
    font-size: var(--ui-fs-1);
    color: var(--ui-text-2);
  }
  .edited-tag {
    display: inline-block;
    padding: 0 6px;
    margin-left: 6px;
    border-radius: 999px;
    background: var(--ui-warn-soft);
    color: var(--ui-warn);
    font-size: var(--ui-fs-1);
    font-weight: 600;
    white-space: nowrap;
  }
  .edited-note .edited-tag {
    margin-left: 0;
  }
  .edited-tag.small {
    font-size: 10px;
    padding: 0 5px;
  }
  .f-ref {
    font-family: var(--font-family-mono);
    color: var(--ui-text-2);
    opacity: 0.8;
  }
</style>
