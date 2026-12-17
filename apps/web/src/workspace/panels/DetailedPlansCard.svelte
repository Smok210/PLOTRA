<script lang="ts">
  // Detaillierte Grundrisse (Pro) im Schritt „Grundrisse“: Landesrecht, Berechnung starten, Fortschritt,
  // Variantenwahl je Abschnitt, Prüfbefunde und Räume der gewählten Wohnung. Gerechnet wird auf dem Server.
  // Typengrundrisse je Hausabschnitt: erst nach der Abschnittswahl (Liste, Plan oder Viewport; sectionFocus) als
  // maßstäbliche Vorschauen mit echten Wänden, alle im gleichen Maßstab (planThumbs.ts).
  import { untrack } from 'svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import { tooltip } from '../../lib/actions/tooltip';
  import Button from '../../components/ui/Button.svelte';
  import Select from '../../components/ui/Select.svelte';
  import Disclosure from '../../components/ui/Disclosure.svelte';
  import Callout from '../../components/ui/Callout.svelte';
  import { highRiseBlocks, HIGH_RISE_LIMIT, type HighRiseBlock } from '../../lib/workspace/highRise';
  import { highRiseLawOf, highRiseTier } from '../../lib/workspace/highRiseLaw';
  import Badge from '../../components/ui/Badge.svelte';
  import { type FreisitzShare, detailedPlans, type LegalState, type StreetNoiseSetting, type WindChoice } from '../../lib/workspace/detailedPlans.svelte';
  import { environmentData } from '../../lib/workspace/environmentData.svelte';
  import { ASSUMED_WIND_DEG, LAND_NAMES_DE, LAW_NAME, LEGAL_STATES, noiseFallbackActive, noiseMapFinding, noiseMapStateOf, noiseSourceOf, type LandCode } from '../../lib/workspace/siteDefaults';
  import { windCompassKey, windLine } from '../../lib/workspace/siteWind';
  import { plan } from '../../lib/workspace/planState.svelte';
  import { ZI_TO_UNIT } from '../../lib/workspace/floorPlanDto';
  import { unitTypeColor } from '../../lib/scene/SceneView';
  import { floorPlansAllowed } from '../../lib/stores/session';
  import { openUpgrade } from '../../lib/stores/ui';
  import { formatNumber } from '../../lib/util/math';
  import { t } from '../../lib/i18n/index.svelte';
  import type { BuildingObject } from '../../lib/types';
  import PlanThumb from '../PlanThumb.svelte';
  import { sectionFocus } from '../../lib/workspace/sectionFocus.svelte';
  import { getWorkspace } from '../../lib/workspace/context';
  import { scenarioPrismsBody } from '../../lib/scene/scenarioPrisms';
  import { commonFrame, fpVariantShape, mainAxisAngle, orient, shapeBounds, type ThumbShape } from '../../lib/workspace/planThumbs';
  import { effectivePlans } from '../../lib/workspace/effectivePlans.svelte';
  import { STAFFEL_BLOCK, isStaffelBlock } from '../../lib/workspace/groundBlock';
  import { findingKey, planEditor } from '../../lib/workspace/planEditor.svelte';
  import { isEditFinding } from '../../lib/workspace/planCheck';
  import { pinwheelFan, planBlockCount } from '../../lib/workspace/floorPlan';

  interface Props {
    building: BuildingObject;
    projectId: string;
    readOnly: boolean;
    order: string[];
  }
  let { building, projectId, readOnly, order }: Props = $props();
  const ws = getWorkspace();

  const pro = $derived($floorPlansAllowed);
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
  /** Befunde der Server-Prüfung, die durch die Bearbeitung entstanden sind (Dok. 52 E3); abgehakte nicht */
  const editFindings = $derived(
    selected.flatMap((s) => (s.edited ? (planEditor.checkOf(building.id, s.blockIndex)?.result?.findings ?? []).filter((f) => isEditFinding(f) && !planEditor.isDismissed(building.id, s.blockIndex, findingKey(f))).map((f) => ({ ...f, blockIndex: s.blockIndex })) : []))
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
    if (law.kind === 'nearest') return t('{law} (no state profile for {land} yet)', { law: lawName, land: law.landName ?? '' });
    if (law.kind === 'abroad') return t('{law} (location outside Germany)', { law: lawName });
    return t('{law} (location not detected)', { law: lawName });
  });
  const windDir = (deg: number) => t(windCompassKey(deg));
  /** Kurzformen für die eine Zeile „Erkannt“ (Dok. 74 Stufe 5) */
  const lawShort = $derived(law || lawOverridden ? lawName : t('Detecting building law …'));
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
  const windShort = $derived(wind.kind === 'none' ? t('Off') : wind.kind === 'pending' ? '…' : windDir(wind.deg));
  /** Zweitrichtung bei zweigipfliger Windrose (z. B. Tallagen): Hinweis, gerechnet wird mit der Hauptrichtung */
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

  // ---- Typengrundrisse des angewählten Abschnitts ----
  const blockCount = $derived(planBlockCount(building));
  /** Windmühlen-Punkthaus (Dok. 69 §13): ein Block je Wohnung – in der Liste „Wohnung n“ statt „Abschnitt n“ */
  const pinwheel = $derived(!!pinwheelFan(building));
  // Staffelgeschoss eines Abschnitts (Dok. 118): STAFFEL_BLOCK + Abschnitt
  const blockName = (i: number) => (isStaffelBlock(i) ? t('Set-back top floor, section {n}', { n: i - STAFFEL_BLOCK + 1 }) : pinwheel ? t('Unit {n}', { n: i + 1 }) : t('Section {n}', { n: i + 1 }));
  /** Regel UMW-L12: Befund der Teilung je Abschnitt (Wohnungen bzw. Schlafräume, die an der lauten Seite bleiben) */
  const noiseFindings = $derived(
    building.detailing.type === 'detailed'
      ? building.detailing.blocks.flatMap((bl, i) => (bl.teilung?.noise?.befund_de ? [{ blockIndex: i, text: bl.teilung.noise.befund_de }] : []))
      : []
  );
  /** angewählter Abschnitt; ein Gebäude mit nur einem Abschnitt ist selbst der Abschnitt */
  // Staffelgeschoss-Abschnitte (STAFFEL_BLOCK + i) liegen jenseits von blockCount – angewählt, wenn es den Plan dazu gibt
  const focus = $derived.by(() => {
    const i = sectionFocus.of(building.id);
    if (i !== null && (i < blockCount || (isStaffelBlock(i) && blocks.some((b) => b.blockIndex === i)))) return i;
    return blockCount === 1 ? 0 : null;
  });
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
  /**
   * Abschnitte über der Hochhausgrenze (Dok. 81 Phase B): vor der Berechnung ein Hinweis, dass PLOTRA sie mit Hochhauskern plant; ohne
   * Grundriss der Grund des Generators, ergänzt um die Formen, die ein Hochhaus trägt
   */
  const highRise = $derived(highRiseBlocks(building));
  /** Weg C (Dok. 81 Phase G): das Land kennt zwei Treppenräume bis 30 m und der Abschnitt liegt darunter */
  const wegCFor = (h: HighRiseBlock): boolean => {
    const ov = detailedPlans.overrides.state;
    return highRiseTier(h.level, highRiseLawOf(ov === 'SN' || ov === 'BY' ? ov : ov === 'MBO' ? null : (detailedPlans.law?.land ?? null))) === 'twoStairs';
  };
  const highRiseShort = (h: HighRiseBlock) => t('High-rise ({floors} storeys, {h} m): planned with high-rise core', { floors: h.floors, h: formatNumber(h.level, 1) });
  const highRiseText = (h: HighRiseBlock) => t('High-rise ({floors} storeys, top floor level {h} m, limit {limit} m): PLOTRA plans it with a high-rise core – without sprinkler at a gallery access and in central corridor sections up to about 28 m, otherwise with sprinkler. With up to {n} storeys the section stays below the limit.', { floors: h.floors, h: formatNumber(h.level, 1), limit: HIGH_RISE_LIMIT, n: h.maxFloors }) + (wegCFor(h) ? ` ${t('Up to 30 m, central corridors from 34 m long get two stairwells without sprinkler instead, gallery accesses from 40 m two stairwells with only one lift core, point houses a scissor stair with two stairwells in the core (state high-rise guideline).')}` : '');
  const highRiseMiss = (h: HighRiseBlock, reason: string | null) => reason?.startsWith('Hochhaus:') ? reason : `${t('High-rise ({floors} storeys, {h} m): no high-rise core fits', { floors: h.floors, h: formatNumber(h.level, 1) })}${reason ? ` ${reason}` : ''}`;
  /** Formen, die ein Hochhaus trägt – als Tooltip an der Warnung eines Abschnitts ohne Grundriss */
  const highRiseMissHint = (b: JobBlock): string | undefined => {
    const h = highRise.find((x) => x.blockIndex === b.blockIndex);
    return h ? t('High-rise ({floors} storeys, top floor level {h} m): no floor plan with high-rise core fits this section. A high-rise needs a gallery access 9.5–12 m deep, a central corridor section 28–34 m long and 15–18.5 m deep, or a point house 24 × 24 m.', { floors: h.floors, h: formatNumber(h.level, 1) }) : undefined;
  };
  function unplanned(b: JobBlock): string | null {
    if (b.plan?.variants.length) return null;
    const hr = highRise.find((h) => h.blockIndex === b.blockIndex);
    if (hr && b.status !== 'pending' && b.status !== 'running') return highRiseMiss(hr, b.plan?.notice_de ?? b.reason ?? null);
    if (b.plan) return b.plan.notice_de ?? t('no floor plan found');
    if (b.status === 'unsupported') return b.reason ?? t('not supported');
    if (b.status === 'failed') return b.reason ?? t('no floor plan found');
    return null;
  }

  function start(effort: 'fast' | 'normal') {
    if (!pro) return openUpgrade('floor_plans');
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

<section class="card">
  <div class="head">
    <span class="title">{t('Detailed floor plans')}</span>
    {#if !pro}<Badge tone="blue">Pro</Badge>{/if}
  </div>

  <!-- Erkannte Einstellungen: Landesrecht (Standort), Straßenlärm (Lärmkarte), Hauptwindrichtung (Annahme); „Ändern“ übersteuert -->
  <!-- Dok. 74 Stufe 5: eine Zeile statt Kasten; die ausführlichen Herkünfte stehen im Tooltip und beim Ändern -->
  <div class="detected-line">
    <span class="det-sum" use:tooltip={{ text: t('Detected'), description: `${t('Building law')}: ${lawText}\n${t('Street noise')}: ${noiseText}\n${t('Main wind direction')}: ${windText}`, placement: 'top' }}>
      <span class="teil" class:own={lawOverridden}>{lawShort}</span> · <span class="teil" class:own={noiseFallback}>{t('Noise')}</span> · <span class="teil" class:own={windOverridden}>{t('Wind')} {windShort}</span>{#if detailedPlans.freisitzShare === 0.5} · <span class="teil own">{t('Balconies ½')}</span>{/if}
    </span>
    <button type="button" class="link" aria-expanded={editing} aria-controls="fp-detected-edit" onclick={() => (editing = !editing)}>{editing ? t('Done') : t('Change')}</button>
  </div>
  {#if lawNote}
    <div class="warn">
      <Icon name="alert" size={13} />
      <div class="warn-text">
        <span>{lawNote}</span>
        {#if law && law.kind !== 'nearest' && law.kind !== 'abroad' && !readOnly}
          <!-- Land unbekannt: gleich hier wählen statt erst über „Ändern“ -->
          <Select
            ariaLabel={t('Building law')}
            size="small"
            stretch
            value={detailedPlans.overrides.state ?? null}
            placeholder={t('Choose federal state')}
            options={LEGAL_STATES.filter((s) => s !== 'MBO').map((s) => ({ value: s, label: `${LAND_NAMES_DE[s as LandCode]} · ${LAW_NAME[s]}` }))}
            onchange={(v: LegalState | null) => detailedPlans.setLegalState(v)}
          />
        {/if}
      </div>
    </div>
  {/if}

  {#if editing}
    <!-- Erläuterungen (Lärmkarte, Nebenwindrichtung) erst beim Ändern: sichtbar bleiben Zweck, Werte, Knopf und Kosten -->
    <div class="env" id="fp-detected-edit">
      <Select
        label={t('Building law')}
        size="small"
        stretch
        disabled={readOnly}
        value={detailedPlans.overrides.state ?? null}
        options={[
          { value: null, label: law ? t('automatic: {value}', { value: LAW_NAME[law.profile] }) : t('automatic') },
          ...LEGAL_STATES.filter((s) => s !== 'MBO').map((s) => ({ value: s, label: `${LAW_NAME[s]} · ${LAND_NAMES_DE[s as LandCode]}` })),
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
      <!-- Nutzer 13.12.2026: „Freisitze einstellbar zu 1/4 oder 1/2 der Wohnfläche anrechnen“ (§ 4 Nr. 4 WoFlV) -->
      <Select
        label={t('Balconies and loggias in the living area')}
        size="small"
        stretch
        disabled={readOnly}
        value={detailedPlans.freisitzShare}
        options={[
          { value: 0.25, label: t('one quarter (usual)') },
          { value: 0.5, label: t('one half (maximum)') }
        ]}
        onchange={(v: FreisitzShare) => detailedPlans.setFreisitzShare(v)}
      />
      {#if noiseFallback}
        <!-- Handschalter nur beim Rückfall: Lärmkarte nicht (oder nur teilweise) abrufbar -->
        <div class="wide">
          <Select
            label={t('Street noise')}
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
      {/if}
    </div>
  {/if}

  {#if running && job}
    <div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow={progressPct} aria-label={t('Calculating floor plans')}>
      <div class="bar"><span style:--anteil={progressPct / 100}></span></div>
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
              <span>{blockName(x.blockIndex)}</span>
              <span class="muted">{t('best so far')}: <span class="hk-num">{x.variant.metrics.wohnungen}</span> {t('units')} · <span class="hk-num">{formatNumber(x.variant.metrics.wohnflaecheM2, 0)}</span> m²</span>
            </li>
          {/each}
        </ul>
      {/if}
    </div>
  {:else}
    <!-- solange der Standort bestimmt wird, wartet die Berechnung: sonst liefe sie mit einem Landesrecht, das die Karte noch nicht zeigt -->
    <!-- Grünblau nur, wenn die Aktion auch ausführbar ist; ohne Pro kein leuchtender gesperrter Hauptknopf -->
    <Button variant={job && current || !pro ? 'secondary' : 'primary'} icon={pro ? 'refresh' : 'lock'} stretch disabled={readOnly || (detailedPlans.detecting && !lawOverridden)} onclick={() => start('normal')}>
      {job && current ? t('Calculate again') : t('Calculate floor plans')}
    </Button>
    <p class="cost">{pro ? t('{term} per building', { term: t('{n} credits', { n: 2 }) }) : t('Available from the Studio plan')}</p>
  {/if}

  {#if !running && !(job && current)}
    {#each highRise as h (h.blockIndex)}
      <Callout level="info"><span use:tooltip={{ text: blockName(h.blockIndex), description: highRiseText(h) }}><strong>{blockName(h.blockIndex)}:</strong> {highRiseShort(h)}</span></Callout>
    {/each}
  {/if}
  {#if stale}
    <p class="warn"><Icon name="alert" size={13} />{t('Changed – calculate again')}</p>
  {/if}
  <!-- Lernen aus Korrekturen (Dok. 52 §3): die gelernten Präferenzen wirken weiter, stehen aber nicht mehr als Hinweis im Panel
       (Nutzer 03.12.2026: „verwirrt“); einstellbar unter Einstellungen · Datenschutz -->
  <!-- eigene Wohnungsmuster des Büros (vom Assistenten entworfen), mit denen gerechnet wurde -->
  {#if served?.customPatterns?.length}
    <p class="own-patterns" title={served.customPatterns.join('\n')}><Icon name="layout" size={13} /><span>{t('Own unit patterns of the office: {n}', { n: served.customPatterns.length })}</span></p>
  {/if}

  <!-- Regel UMW-L12: Teilung nach Lärm und Laubengang-Fassung an der Lärmseite (Bewertung des Servers) -->
  {#if noiseFindings.length}
    <details class="noise-findings">
      <summary><Icon name="alert" size={13} /><span>{t('Noise in the division: {n} sections with remarks', { n: noiseFindings.length })}</span><span class="chev"><Icon name="chevron-down" size={12} /></span></summary>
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
    </div>
  {/if}

  {#if blocks.length}
    {#if selected.length}
    <div class="sum-row">
      <span><span class="hk-num">{totals.units}</span> {t('units')} · <span class="hk-num">{formatNumber(totals.wf, 0)}</span> <span class="hk-unit">m² {t('living area')}</span></span>
      <span class:bad={hard > 0}>{hard ? t('{n} hard findings', { n: hard }) : t('law checks passed')}</span>
    </div>
    {#if anyEdited}
      <p class="edited-note"><span class="edited-tag" title={t('Areas and unit count follow the edited plan. The grade is that of the original plan and is not recalculated.')}>{t('Edited')}</span></p>
    {/if}
    {/if}
    <ul class="blocks">
      {#each blocks as b (b.blockIndex)}
        {@const ci = entry?.choice[b.blockIndex] ?? 0}
        {@const why = unplanned(b)}
        {@const missHint = why !== null ? highRiseMissHint(b) : undefined}
        <li>
          {#if why !== null}
            <!-- Abschnitt ohne Plan: Warnung wie im Bereich Baukörper; ein Klick wählt den Abschnitt (zeigt ihn in Plan und 3D) -->
            <button type="button" class="sec-warn" class:on={focus === b.blockIndex} aria-pressed={focus === b.blockIndex} onclick={() => toggleSection(b.blockIndex)}>
              <Callout level="warning">{#if missHint}<span use:tooltip={{ text: blockName(b.blockIndex), description: missHint }}><strong>{blockName(b.blockIndex)}:</strong> <span lang="de">{why}</span></span>{:else}<strong>{blockName(b.blockIndex)}:</strong> <span lang="de">{why}</span>{/if}</Callout>
            </button>
          {:else}
            <button type="button" class="sec-row" class:on={focus === b.blockIndex} aria-pressed={focus === b.blockIndex} onclick={() => toggleSection(b.blockIndex)}>
              <span class="sec">{blockName(b.blockIndex)}{#if editedBlock(b.blockIndex)}<span class="edited-tag small">{t('Edited')}</span>{/if}{#if b.split}<span class="approx" title={t('Oblique corner: planned as two straight arms, the wedge at the outer corner stays free.')}> · {t('corner split')}</span>{/if}</span>
              {#if b.plan?.variants.length}
                <span class="muted">{t('Variant {i} of {n}', { i: ci + 1, n: b.plan.variants.length })}{#if b.plan.variants[ci] && !b.plan.variants[ci].conform} · <span class="bad">{t('not compliant')}</span>{/if}{#if b.gapM2}<span title={t('{n} m² of this storey stay without an apartment: no floor plan covers the whole outline.', { n: b.gapM2 })}> · {t('{n} m² unplanned', { n: b.gapM2 })}</span>{/if}</span>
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
        <span class="types-title">{t('Type plans')} <span class="muted">· {blockName(focusBlock.blockIndex)} · {t('same scale')}</span></span>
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
            <li class:hard={f.severity === 'error'} title={f.ref || undefined}>
              <span class="f-title">{f.category === 'law' ? t('Building law') : f.category === 'norm' ? t('Standards') : t('House rule')} · {blockName(f.blockIndex)}</span>
              <span class="f-msg" lang="de">{f.message_de}</span>
            </li>
          {/each}
        </ul>
      {/if}
      {#if findings.length && editFindings.length}<span class="f-head">{t('From the calculation')}</span>{/if}
      <ul class="findings">
        {#each findings as f, i (i)}
          <li class:hard={f.severity === 'hard'} title={f.refs.length ? f.refs.join(' · ') : undefined}>
            <span class="f-title">{f.title}{#if f.fromBase} <span class="f-base">· {t('original plan, section {n}', { n: f.blockIndex + 1 })}</span>{/if}</span>
            <span class="f-msg">{f.message}</span>
          </li>
        {/each}
      </ul>
    </Disclosure>
  {/if}
</section>

<style>
  .own-patterns {
    display: flex;
    gap: 4px;
    align-items: flex-start;
    font-size: var(--ui-fs-1);
    color: var(--grey-500);
    margin: 4px 0 0;
    line-height: var(--p-zeile-klein);
  }
  /* Website-Sprache (18.11.2026): Abschnitt zwischen Haarlinien, „Erkannt“ als Salbei-Kasten (br-erkannt),
     Werte Geist Mono Variable, gewählter Abschnitt/Typplan mit Fliederhauch und violetter Kante, Verstoß gelborange. */
  .live {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 8px;
    margin-top: 8px;
  }
  .live-n {
    display: flex;
    flex-direction: column;
    gap: 1px;
    padding: 8px 0;
    font-size: var(--p-schrift-11);
    color: var(--tinte-2);
  }
  .live-n .hk-num {
    font-size: var(--p-text-ui);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.02em;
    color: var(--tinte);
  }
  .interim {
    list-style: none;
    margin: 8px 0 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    font-size: var(--ui-fs-1);
  }
  .interim li {
    display: flex;
    justify-content: space-between;
    gap: 8px;
    padding: 4px 0;
    border-bottom: 1px solid var(--linie-2);
  }
  @media (prefers-reduced-motion: no-preference) {
    .interim li {
      animation: appear var(--p-dauer-flaeche) var(--p-kurve-aus) both;
    }
  }
  @keyframes appear {
    from { opacity: 0; transform: translateY(6px); }
  }
  /* Abschnitt statt Karte: Haarlinie oben, kein Rahmen, keine Fläche */
  .card {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 12px;
    margin-top: 12px;
    border-top: 1px solid var(--linie-2);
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
    gap: 8px;
    font-weight: var(--p-gewicht-betont);
    font-size: var(--fs-ui);
    letter-spacing: -0.005em;
    color: var(--tinte);
  }
  .hint,
  .cost,
  .muted {
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
    color: var(--tinte-2);
  }
  /* „Erkannt“ wie `.br-erkannt`: Salbei hell, Radius 8, Name links gedämpft, Wert rechts; von Hand gesetzte Werte 600 */
  .detected-line {
    display: flex;
    align-items: baseline;
    gap: 8px;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  .det-sum {
    flex: 1;
    min-width: 0;
  }
  /* Umbruch nur zwischen den Teilen („Wind aus Westen“ bleibt zusammen); „Ändern“ steht oben rechts */
  .det-sum .teil {
    white-space: nowrap;
  }
  .detected-line .link {
    align-self: flex-start;
    flex: none;
  }
  .warn-text {
    display: flex;
    flex-direction: column;
    gap: 8px;
    min-width: 0;
    flex: 1;
  }
  .det-sum .own {
    color: var(--v-500);
  }
  /* Die erkannten Werte sind Sätze, keine Zahlen: Name als kleine gedämpfte Zeile, Satz darunter in voller Breite
     (nebeneinander bliebe dem Satz im 252-px-Panel nur eine schmale Spalte mit 4–5 Umbrüchen) */
  .det-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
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
    border-radius: var(--r-balken);
    background: var(--segment);
    overflow: hidden;
  }
  /* 02.12.2026: Fortschritt per transform statt width (kein Layout je Schritt), 240 ms mit der Kurve „aus“ */
  .progress .bar span {
    display: block;
    height: 100%;
    border-radius: var(--r-balken);
    background: var(--zustand);
    transform: scaleX(var(--anteil, 0));
    transform-origin: 0 50%;
    transition: transform var(--p-dauer-wechsel) var(--p-kurve-aus);
  }
  .progress .row {
    margin-top: 8px;
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  /* Textlink: Violett 600, Unterstreichung erst bei Hover */
  .link {
    border: 0;
    background: none;
    font: inherit;
    font-size: var(--fs-wert);
    font-weight: var(--p-gewicht-betont);
    color: var(--v-500);
    cursor: pointer;
  }
  @media (hover: hover) and (pointer: fine) {
  .link:hover {
    text-decoration: underline;
    text-underline-offset: 3px;
  }
}
  .link:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
    border-radius: var(--r-marke);
  }
  .warn {
    display: flex;
    gap: 8px;
    align-items: flex-start;
    font-size: var(--ui-fs-1);
    line-height: var(--p-zeile-klein);
    color: var(--ui-warn-text);
  }
  .warn :global(svg) {
    flex: none;
    margin-top: 2px;
  }
  .noise-findings {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
  }
  /* eigener Aufklapper statt Browser-Dreieck: Hinweis-Symbol gelborange, Chevron rechts wie bei Disclosure */
  .noise-findings summary {
    display: flex;
    align-items: flex-start;
    gap: 8px;
    line-height: var(--p-zeile-klein);
    list-style: none;
    cursor: pointer;
    padding: 2px 0;
    border-radius: var(--r-knopf-s);
  }
  .noise-findings summary::-webkit-details-marker {
    display: none;
  }
  @media (hover: hover) and (pointer: fine) {
  .noise-findings summary:hover {
    color: var(--tinte);
  }
}
  .noise-findings summary:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .noise-findings summary > :global(svg:first-child) {
    flex: none;
    margin-top: 1px;
    color: var(--ui-warn);
  }
  .noise-findings .chev {
    display: flex;
    align-self: center;
    margin-left: auto;
    color: var(--tinte-2);
    transition: transform var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .noise-findings[open] .chev {
    transform: rotate(180deg);
  }
  @media (prefers-reduced-motion: reduce) {
    .noise-findings .chev {
      transition: none;
    }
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
    gap: 8px;
    padding-top: 12px;
    border-top: 1px solid var(--linie-2);
  }
  .noise-alt .title {
    font-size: var(--fs-wert);
    font-weight: var(--p-gewicht-betont);
  }
  .sum-row {
    font-size: var(--ui-fs-1);
    color: var(--tinte-2);
    padding-top: 8px;
    border-top: 1px solid var(--linie-2);
  }
  .bad {
    color: var(--ui-danger);
  }
  .blocks,
  .rooms,
  .findings {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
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
    padding: 8px 8px;
    border: 0;
    border-radius: var(--r-knopf-s);
    background: none;
    font: inherit;
    font-size: var(--fs-wert);
    text-align: left;
    cursor: pointer;
    flex-wrap: wrap;
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus), box-shadow var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .sec-row .sec {
    flex: none;
    font-weight: var(--p-gewicht-betont);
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
    /* Radius wie der Warnkasten (Callout), sonst steht die Auswahlkontur an den Ecken ab */
    border-radius: var(--r-kasten);
    background: none;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .sec-warn.on {
    box-shadow: 0 0 0 1px var(--ui-warn-line);
  }
  @media (hover: hover) and (pointer: fine) {
  .sec-row:hover {
    background: var(--salbei-2);
  }
}
  /* gewählte Zeile: Petrol-Tönung ohne Kante */
  .sec-row.on {
    background: var(--wahl-zeile);
  }
  .sec-row:focus-visible,
  .sec-warn:focus-visible,
  .type-card:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .types {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding-top: 12px;
    border-top: 1px solid var(--linie-2);
  }
  .types-title {
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .types-title .muted {
    font-weight: var(--p-gewicht-normal);
  }
  .type-grid {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    gap: 8px;
  }
  /* Typplan: weiße Fläche mit Haarlinie; gewählt = Auswahlrahmen (Kante violett, Fliederhauch) */
  .type-card {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 4px;
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: var(--white);
    font: inherit;
    text-align: left;
    cursor: pointer;
    transition: border-color var(--p-dauer-bedien) var(--p-kurve-aus), background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  .type-card:hover {
    border-color: var(--linie-knopf);
  }
}
  /* gewählte Karte: weiße Fläche mit Petrol-Kante */
  .type-card.on {
    border-color: transparent;
    background: var(--white);
    box-shadow: var(--wahl-kante);
  }
  .type-meta {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 2px 2px;
    font-size: var(--p-schrift-11);
    color: var(--tinte-2);
  }
  .type-n {
    font: var(--p-gewicht-betont) var(--p-schrift-11) var(--font-family-mono);
    color: var(--tinte);
    font-variant-numeric: tabular-nums;
  }
  .grade {
    margin-left: auto;
    font: var(--p-gewicht-betont) var(--p-schrift-11) var(--font-family-mono);
    color: var(--tinte);
  }
  .grade.bad {
    color: var(--ui-danger);
  }
  .sec {
    color: var(--tinte);
  }
  .approx {
    color: var(--tinte-2);
    font-size: var(--ui-fs-1);
  }
  .unit {
    padding-top: 12px;
    border-top: 1px solid var(--linie-2);
  }
  .dot {
    width: 9px;
    height: 9px;
    border-radius: var(--r-balken);
  }
  .rooms {
    margin-top: 8px;
    gap: 0;
  }
  .rooms li {
    display: flex;
    justify-content: space-between;
    padding: 4px 0;
    font-size: var(--fs-wert);
    color: var(--tinte-2);
    border-bottom: 1px solid var(--linie-2);
  }
  .rooms li:last-child {
    border-bottom: 0;
  }
  .findings li {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: var(--ui-fs-1);
    padding: 4px 0;
    border-bottom: 1px solid var(--linie-2);
  }
  .findings li.hard .f-title {
    color: var(--ui-danger);
  }
  .f-title {
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .f-msg {
    color: var(--tinte-2);
  }
  .f-head {
    display: block;
    margin: 4px 0;
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-betont);
    color: var(--ui-text-2);
  }
  .f-base {
    font-weight: var(--p-gewicht-normal);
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
    margin-left: 4px;
    border-radius: var(--r-marke);
    background: var(--ui-warn-soft);
    color: var(--ui-warn);
    font-size: var(--ui-fs-1);
    font-weight: var(--p-gewicht-betont);
    white-space: nowrap;
  }
  .edited-note .edited-tag {
    margin-left: 0;
  }
  .edited-tag.small {
    font-size: var(--p-schrift-11);
    padding: 0 4px;
  }
</style>
