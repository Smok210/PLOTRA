<script lang="ts">
  // Berichtsblätter „Besonnungsstudie“ (Nutzer 03.12.2026): Blatt 1 (`part` shadows) die Schattenstände der vier Stichtage im
  // gewählten Rhythmus aus der aktuellen 3D-Ansicht – groß, damit die Verschattung lesbar ist; Folgeblatt (`part` maps)
  // Sonnenstunden und Himmelsanteil (VSC) aus demselben Standpunkt und die Gesamtbewertung. Seite 1400 × 990 px = A3 bzw.
  // A4 quer; die Einstellungen stehen auf Blatt 1 in einer Zeile, die nicht gedruckt wird.
  import Icon from '../components/ui/Icon.svelte';
  import Button from '../components/ui/Button.svelte';
  import SegmentedControl from '../components/ui/SegmentedControl.svelte';
  import Select from '../components/ui/Select.svelte';
  import { SUN_PALETTE, VSC_PALETTE } from '../lib/scene/sunAnalysis';
  import type { SunStudy } from '../lib/scene/sunStudyCapture';
  import { DAY_LABEL, GRADE_LABEL, LIMITS, MATRIX, matrixCell, STUDY_RHYTHMS, SUN_HOURS_DAY, dayDate, fmtClock, type Criterion, type StudySettings } from '../lib/workspace/sunStudy';
  import { VSC_MAX_PCT } from '@plotra/engine/sun';
  import { formatNumber } from '../lib/util/math';
  import { t } from '../lib/i18n/index.svelte';
  import CropImage, { FULL_CROP, type Crop } from './CropImage.svelte';

  let {
    part,
    study,
    progress,
    failed,
    settings,
    onsettings,
    onrerun,
    crop = FULL_CROP,
    oncrop
  }: {
    part: 'shadows' | 'maps';
    study: SunStudy | null;
    /** 0–1 während der Erstellung, sonst null */
    progress: number | null;
    failed: boolean;
    settings: StudySettings;
    onsettings: (s: StudySettings) => void;
    onrerun: () => void;
    /** Ausschnitt aller Bilder der Studie (Nutzer 18.12.2026: an einem Bild gewählt, gilt für alle) */
    crop?: Crop;
    oncrop?: (c: Crop) => void;
  } = $props();

  // ---- Raster der Schattenstände (Maße in lib/workspace/sunStudy.ts, wie die Aufnahmen) ----
  const LABEL_W = MATRIX.label;
  const GAP = MATRIX.gap;
  const cols = $derived(study?.times.length ?? 1);
  const cell = $derived(matrixCell(cols));
  const cellW = $derived(cell.w);
  const cellH = $derived(cell.h);

  const HOURS = Array.from({ length: 25 }, (_, h) => ({ value: h * 60, label: fmtClock(h * 60) }));
  const gradient = (p: string[]) => `linear-gradient(90deg, ${p.join(', ')})`;
  const pct = (v: number | null) => (v === null ? '–' : `${formatNumber(v * 100, 0)} %`);

  const CRITERION: Record<Criterion['key'], { label: () => string; rule: () => string }> = {
    facadeSun: { label: () => t('Facade sunlight'), rule: () => t('Facade points facing south (± 90°) with at least {h} h of sun on {date} (DIN EN 17037, BRE 209)', { h: formatNumber(LIMITS.facadeSunH, 1), date: dayDate(SUN_HOURS_DAY, study?.year ?? 2026) }) },
    groundSun: {
      label: () => t('Open space'),
      rule: () =>
        study?.figures.groundOnSite
          ? t('Open space on the site with at least {h} h of sun on {date} (BRE: half of the area)', { h: formatNumber(LIMITS.groundSunH, 0), date: dayDate(SUN_HOURS_DAY, study?.year ?? 2026) })
          : t('Open space in the view with at least {h} h of sun on {date} (BRE: half of the area)', { h: formatNumber(LIMITS.groundSunH, 0), date: dayDate(SUN_HOURS_DAY, study?.year ?? 2026) })
    },
    facadeVsc: { label: () => t('Sky component'), rule: () => t('Facade points with a vertical sky component of at least {pct} % (BRE 209)', { pct: formatNumber(LIMITS.vscPct, 0) }) }
  };
</script>

<div class="ss" data-testid={part === 'shadows' ? 'report-sun-study' : 'report-sun-study-maps'}>
  {#if study && part === 'shadows'}
    <section class="ss-matrix" style:--cell-w="{cellW}px" style:--cell-h="{cellH}px" style:--cols={cols} style:--label-w="{LABEL_W}px" style:--gap="{GAP}px">
      <div class="ss-grid">
        <span class="ss-corner">{t('Shadows')}</span>
        {#each study.times as m (m)}<span class="ss-time num">{fmtClock(m)}</span>{/each}
        {#each study.days as d, i (d.key)}
          <span class="ss-day"><strong>{t(DAY_LABEL[d.key])}</strong><small>{dayDate(d, study.year)}</small></span>
          {#each study.shots[i] as s (s.minutes)}
            {#if s.src}
              <CropImage class="ss-cell" src={s.src} alt={t('Shadows on {date} at {time}', { date: dayDate(d, study.year), time: fmtClock(s.minutes) })} {crop} onchange={oncrop} />
            {:else}
              <span class="ss-cell ss-night">{t('Sun below the horizon')}</span>
            {/if}
          {/each}
        {/each}
      </div>
    </section>
  {:else if study}
    <section class="ss-maps">
      <figure class="ss-map">
        <figcaption><strong>{t('Sunlight hours')}</strong><span>{dayDate(SUN_HOURS_DAY, study.year)} · {t('sunrise to sunset')}</span></figcaption>
        <CropImage class="ss-img" src={study.sunImg} alt={t('Sunlight hours')} {crop} onchange={oncrop} />
        <div class="ss-legend">
          <span class="num">0 h</span><i style:background={gradient(SUN_PALETTE)}></i><span class="num">{formatNumber(study.sunMax, 0)} h</span>
        </div>
        <p class="ss-figs">
          <span>{t('South facades ≥ {h} h', { h: formatNumber(LIMITS.facadeSunH, 1) })} <b class="num">{pct(study.figures.facadeSun)}</b></span>
          <span>{t('Mean')} <b class="num">{study.figures.facadeSunMean === null ? '–' : `${formatNumber(study.figures.facadeSunMean, 1)} h`}</b></span>
          <span>{t('Open space ≥ {h} h', { h: formatNumber(LIMITS.groundSunH, 0) })} <b class="num">{pct(study.figures.groundSun)}</b></span>
        </p>
      </figure>
      <figure class="ss-map">
        <figcaption><strong>{t('Sky component (VSC)')}</strong><span>{t('CIE overcast sky')}</span></figcaption>
        <CropImage class="ss-img" src={study.vscImg} alt={t('Sky component (VSC)')} {crop} onchange={oncrop} />
        <div class="ss-legend">
          <span class="num">0 %</span><i style:background={gradient(VSC_PALETTE)}></i><span class="num">{formatNumber(VSC_MAX_PCT, 1)} %</span>
        </div>
        <p class="ss-figs">
          <span>{t('Facades ≥ {pct} %', { pct: formatNumber(LIMITS.vscPct, 0) })} <b class="num">{pct(study.figures.facadeVsc)}</b></span>
          <span>{t('Mean')} <b class="num">{study.figures.facadeVscMean === null ? '–' : `${formatNumber(study.figures.facadeVscMean, 1)} %`}</b></span>
          <span class="muted">{t('Ground: sky view factor')}</span>
        </p>
      </figure>
    </section>
    <section class="ss-rating">
      <div class="ss-overall">
        <span class="s-label">{t('Overall rating')}</span>
        {#if study.rating.overall}
          <p class="ss-verdict g-{study.rating.overall}"><i></i>{t(GRADE_LABEL[study.rating.overall])}</p>
        {:else}
          <p class="ss-verdict">–</p>
        {/if}
      </div>
        <ul>
          {#each study.rating.criteria as c (c.key)}
            <li>
              <span class="ss-crit"><i class="g-{c.grade}"></i><strong>{CRITERION[c.key].label()}</strong><b class="num">{pct(c.value)}</b></span>
              <small>{CRITERION[c.key].rule()}</small>
            </li>
          {/each}
          {#if !study.rating.criteria.length}<li><small>{t('No buildings to rate yet.')}</small></li>{/if}
        </ul>
        <p class="ss-disclaimer">{t('Guide values from a simulation of the massing; not a formal daylight assessment.')}</p>
    </section>
  {:else}
    <div class="ss-wait">
      {#if failed}
        <p class="hint">{t('The sun study could not be created from the 3D view.')}</p>
      {:else}
        <p class="hint">{t('Creating the sun study from the current 3D view…')}</p>
        <div class="ss-bar"><i style:width="{Math.round((progress ?? 0) * 100)}%"></i></div>
      {/if}
    </div>
  {/if}

  <footer class="ss-foot">
    <p>
      {#if study}{t('Viewpoint: current 3D view in the map view. Times as standard time (UTC{off}), without daylight saving time.', { off: study.utc >= 0 ? `+${study.utc}` : `${study.utc}` })}{/if}
    </p>
    {#if part === 'shadows'}<div class="ss-tools no-print">
      <SegmentedControl
        label={t('Interval')}
        value={String(settings.every)}
        onchange={(v) => onsettings({ ...settings, every: Number(v) })}
        options={STUDY_RHYTHMS.map((h) => ({ value: String(h), label: t('{n} h', { n: h }) }))}
      />
      <Select ariaLabel={t('From')} value={settings.from} options={HOURS.slice(0, 24)} onchange={(v) => onsettings({ ...settings, from: v })} />
      <span aria-hidden="true">–</span>
      <Select ariaLabel={t('To')} value={settings.to} options={HOURS.slice(1)} onchange={(v) => onsettings({ ...settings, to: v })} />
      <Button variant="secondary" size="small" icon="refresh" loading={progress !== null} onclick={onrerun}>{t('Recreate from the current view')}</Button>
    </div>{/if}
  </footer>
</div>

<style>
  .ss {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 16px 0 0;
  }
  .ss-matrix {
    flex: 1;
    min-height: 0;
    display: flex;
    justify-content: center;
    align-items: center;
  }
  .ss-grid {
    display: grid;
    grid-template-columns: var(--label-w) repeat(var(--cols), var(--cell-w));
    gap: var(--gap);
    align-items: center;
  }
  .ss-corner,
  .ss-time {
    font-size: var(--p-schrift-12);
    color: var(--ui-text-2);
    height: 16px;
    line-height: 16px;
  }
  .ss-corner {
    font-weight: var(--p-gewicht-betont);
    color: var(--ui-text);
  }
  .ss-time {
    text-align: center;
    border-bottom: 1px solid var(--ui-line);
  }
  .ss-day {
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: var(--p-schrift-13);
    line-height: var(--p-zeile-eng);
  }
  .ss-day small {
    color: var(--ui-text-2);
    font-size: var(--p-schrift-12);
  }
  .ss-matrix :global(.ss-cell) {
    display: block;
    width: var(--cell-w);
    height: var(--cell-h);
    object-fit: cover;
    border-radius: 2px;
  }
  .ss-night {
    display: flex;
    align-items: center;
    justify-content: center;
    text-align: center;
    padding: 6px;
    box-sizing: border-box;
    background: var(--ui-sunken);
    color: var(--ui-text-2);
    font-size: var(--p-schrift-11);
  }
  /* Folgeblatt: beide Karten nebeneinander über die ganze Breite, die Bewertung als Band darunter */
  .ss-maps {
    flex: 1;
    min-height: 0;
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 24px;
  }
  figure {
    margin: 0;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  figcaption {
    display: flex;
    align-items: baseline;
    gap: 12px;
    font-size: var(--p-schrift-13);
    border-bottom: 1px solid var(--ui-line);
    padding-bottom: 4px;
  }
  figcaption span {
    color: var(--ui-text-2);
  }
  .ss-map :global(.ss-img) {
    flex: 1;
    min-height: 0;
    width: 100%;
    border-radius: 2px;
  }
  .ss-legend {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--p-schrift-11);
    color: var(--ui-text-2);
  }
  .ss-legend i {
    flex: 1;
    height: 8px;
    border-radius: 2px;
  }
  .ss-figs {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 16px;
    margin: 0;
    font-size: var(--p-schrift-12);
    color: var(--ui-text-2);
  }
  .ss-figs b {
    color: var(--ui-text);
    font-weight: var(--p-gewicht-betont);
  }
  .muted {
    color: var(--ui-text-2);
  }
  .ss-rating {
    display: grid;
    grid-template-columns: 280px 1fr;
    gap: 8px 24px;
    border-top: 1px solid var(--ui-line);
    padding-top: 16px;
  }
  .ss-overall {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .ss-rating ul {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 24px;
  }
  .ss-rating li {
    border-bottom: 0;
    padding-bottom: 0;
  }
  .ss-disclaimer {
    grid-column: 2;
  }
  .s-label {
    font-size: var(--p-schrift-12);
    color: var(--ui-text-2);
    text-transform: uppercase;
    letter-spacing: 0.06em;
  }
  .ss-verdict {
    display: flex;
    align-items: center;
    gap: 12px;
    margin: 0;
    font-size: var(--p-schrift-32);
    font-weight: var(--p-gewicht-betont);
    letter-spacing: -0.02em;
    line-height: var(--p-zeile-titel);
  }
  .ss-verdict i,
  .ss-crit i {
    display: inline-block;
    width: 14px;
    height: 14px;
    border-radius: 50%;
    flex-shrink: 0;
  }
  .ss-crit i {
    width: 10px;
    height: 10px;
  }
  .g-good i,
  i.g-good {
    background: var(--ui-ok);
  }
  .g-fair i,
  i.g-fair {
    background: var(--sunrise-50);
  }
  /* Marke: kein Rot/Grün – erfüllt Schiefer, Warnstufen in Sunrise (hell eingeschränkt, kräftig kritisch) */
  .g-poor i,
  i.g-poor {
    background: var(--sunrise-100);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  li {
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding-bottom: 6px;
    border-bottom: 1px solid var(--ui-line);
  }
  .ss-crit {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--p-schrift-13);
  }
  .ss-crit strong {
    flex: 1;
    font-weight: var(--p-gewicht-betont);
  }
  .ss-crit b {
    font-weight: var(--p-gewicht-betont);
  }
  li small {
    font-size: var(--p-schrift-11);
    color: var(--ui-text-2);
    line-height: var(--p-zeile-klein);
    padding-left: 18px;
  }
  .ss-disclaimer {
    margin: 0;
    font-size: var(--p-schrift-11);
    color: var(--ui-text-2);
    line-height: var(--p-zeile-klein);
  }
  .ss-wait {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
  }
  .ss-bar {
    width: 320px;
    height: 4px;
    border-radius: 2px;
    background: var(--ui-sunken);
    overflow: hidden;
  }
  .ss-bar i {
    display: block;
    height: 100%;
    background: var(--ui-text);
    transition: width var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .hint {
    color: var(--ui-text-2);
    margin: 0;
  }
  .ss-foot {
    display: flex;
    align-items: center;
    gap: 16px;
    min-height: 32px;
  }
  .ss-foot p {
    flex: 1;
    margin: 0;
    font-size: var(--p-schrift-11);
    color: var(--ui-text-2);
  }
  .ss-tools {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: var(--p-schrift-13);
  }
  .num {
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
  }
</style>
