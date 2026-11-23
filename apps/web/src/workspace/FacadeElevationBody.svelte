<script lang="ts">
  // Berichtsblatt „Fassadenansichten“ (Dok. 76 §12): links die Ansichten eines Gebäudes in einem gemeinsamen, druckgenauen Maßstab
  // (die beiden Längsseiten untereinander, darunter die Stirnseiten), rechts Fensterflächenanteil je Himmelsrichtung und
  // Ansichtsfläche je Material. Seite 1400 × 990 px = A3 bzw. A4 quer.
  import Icon from '../components/ui/Icon.svelte';
  import { elevationSvg, niceScale, type ElevationView } from '../lib/scene/facadeElevation';
  import { matOf } from '../lib/scene/facadeDesign';
  import type { Compass } from '../lib/scene/facadeStats';
  import type { FacadeReportBuilding } from '../lib/workspace/facadeReport';
  import { objectLabel } from '../lib/workspace/factory';
  import { formatNumber } from '../lib/util/math';
  import { t } from '../lib/i18n/index.svelte';

  let { fr, format, idPrefix }: { fr: FacadeReportBuilding; format: 'a3' | 'a4'; idPrefix: string } = $props();

  const ELEVATION: Record<Compass, () => string> = {
    N: () => t('North elevation'),
    NE: () => t('North-east elevation'),
    E: () => t('East elevation'),
    SE: () => t('South-east elevation'),
    S: () => t('South elevation'),
    SW: () => t('South-west elevation'),
    W: () => t('West elevation'),
    NW: () => t('North-west elevation'),
  };
  const SIDE: Record<Compass, () => string> = { N: () => t('N'), NE: () => t('NE'), E: () => t('E'), SE: () => t('SE'), S: () => t('S'), SW: () => t('SW'), W: () => t('W'), NW: () => t('NW') };

  // Zeichenfläche links (px): Seitenbreite 1400 − Ränder 96 − rechte Spalte 360 − Abstand 32
  const W = 912;
  const H = 800;
  const CAP = 24;
  const GAP = 10;
  const MARGIN = 64;
  /** mm Papier je px der Seite */
  const mmPerPx = $derived((format === 'a3' ? 420 : 297) / 1400);
  const long = $derived(fr.views.slice(0, 2));
  const short = $derived(fr.views.slice(2, 4));
  const width = (v: ElevationView) => v.x1 - v.x0 + 2;
  const hM = $derived(Math.max(...fr.views.map((v) => v.parapetTop)) + 1.5);
  const rows = $derived((long.length ? long.length : 0) + (short.length ? 1 : 0));
  /** Maßstab: gemeinsam für alle Ansichten, nächster üblicher Wert, auf dem Papier genau */
  const scale = $derived.by(() => {
    const rowPx = (H - rows * (CAP + GAP)) / Math.max(1, rows) - 26;
    let k = rowPx / hM;
    for (const v of long) k = Math.min(k, (W - MARGIN - 8) / width(v));
    for (const v of short) k = Math.min(k, ((short.length > 1 ? (W - GAP) / 2 : W) - MARGIN - 8) / width(v));
    // 1 m sind k px = k · mmPerPx mm Papier
    return niceScale(1, Math.max(1e-6, k * mmPerPx));
  });
  const pxPerM = $derived(1000 / (scale * mmPerPx));
  const rowH = $derived(Math.ceil(hM * pxPerM + 26));
  const svg = (v: ElevationView, w: number, i: number) => elevationSvg(v, { pxPerM, width: w, height: rowH, margin: MARGIN, idPrefix: `${idPrefix}-${i}` });

  const S = $derived(fr.stats);
  const pct = (v: number) => formatNumber(v * 100, 0);
  const n0 = (v: number) => formatNumber(v, 0);
  const matTotal = $derived(S.materials.reduce((a, m) => a + m.area, 0));
</script>

<div class="fe" data-testid="report-facade">
  <section class="fe-draw">
    {#each long as v, i (v.compass)}
      <figure>
        <figcaption><strong>{ELEVATION[v.compass]()}</strong><span>{t('Scale 1:{n}', { n: scale })}</span></figcaption>
        <div class="fe-svg" style:height="{rowH}px">{@html svg(v, W, i)}</div>
      </figure>
    {/each}
    {#if short.length}
      <div class="fe-row">
        {#each short as v, i (v.compass)}
          <figure>
            <figcaption><strong>{ELEVATION[v.compass]()}</strong><span>{t('Scale 1:{n}', { n: scale })}</span></figcaption>
            <div class="fe-svg" style:height="{rowH}px">{@html svg(v, short.length > 1 ? (W - GAP) / 2 : W, i + 2)}</div>
          </figure>
        {/each}
      </div>
    {/if}
    <p class="hint small">{t('Heights in m above ground level (±0.00); ground assumed level. Openings in structural dimensions.')}</p>
  </section>
  <aside class="fe-side">
    <div class="hero">
      <span class="hero-l"><Icon name="building" size={20} />{objectLabel(fr.building)}</span>
      <span class="hero-v">{pct(S.total.share)}<small>% {t('window share')}</small></span>
    </div>
    <section class="blk">
      <h3>{t('Per side')}</h3>
      <table class="tbl">
        <thead><tr><th></th><th class="r">{t('Facade')} m²</th><th class="r">{t('Window')} m²</th><th class="r">%</th></tr></thead>
        <tbody>
          {#each S.sides as s (s.compass)}
            <tr><td>{SIDE[s.compass]()}</td><td class="r">{n0(s.facade)}</td><td class="r">{n0(s.windows)}</td><td class="r"><span class="bar" style:--w="{Math.min(1, s.share / 0.6) * 100}%"></span>{pct(s.share)}</td></tr>
          {/each}
        </tbody>
        <tfoot><tr><td>{t('Total')}</td><td class="r">{n0(S.total.facade)}</td><td class="r">{n0(S.total.windows)}</td><td class="r">{pct(S.total.share)}</td></tr></tfoot>
      </table>
    </section>
    <section class="blk">
      <h3>{t('Materials')}<span class="aside">m²</span></h3>
      <ul class="mats">
        {#each S.materials.slice(0, 7) as m (m.mat)}
          <li><i style:background={matOf(m.mat).color}></i><span>{t(matOf(m.mat).label)}</span><b class="num">{n0(m.area)}</b><small class="num">{pct(m.area / Math.max(1e-6, matTotal))} %</small></li>
        {/each}
      </ul>
    </section>
    {#if !fr.withPlans}<p class="hint small">{t('No floor plans yet: wall layer and roof without openings.')}</p>{/if}
  </aside>
</div>

<style>
  .fe {
    flex: 1;
    min-height: 0;
    display: flex;
    gap: 32px;
    padding: 18px 0 14px;
  }
  .fe-draw {
    width: 912px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
    min-height: 0;
  }
  .fe-row {
    display: flex;
    gap: 10px;
  }
  .fe-row figure {
    flex: 1;
    min-width: 0;
  }
  figure {
    margin: 0;
  }
  figcaption {
    display: flex;
    align-items: baseline;
    gap: 12px;
    height: 24px;
    font-size: 14px;
    border-bottom: 1px solid var(--ui-line);
  }
  figcaption span {
    color: var(--ui-text-2);
    font-size: 13px;
  }
  .fe-svg :global(svg) {
    display: block;
  }
  .hint {
    color: var(--ui-text-2);
    margin: auto 0 0;
    font-size: 13px;
  }
  .fe-side {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  .fe-side > .blk {
    padding-top: 18px;
    border-top: 1px solid var(--ui-line);
  }
  .hero {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }
  .hero-l {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    color: var(--ui-text-2);
    font-size: 15px;
  }
  .hero-v {
    font-size: 54px;
    font-weight: 600;
    line-height: 1.1;
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.02em;
  }
  .hero-v small {
    font-size: 0.32em;
    font-weight: 500;
    letter-spacing: 0;
    color: var(--ui-text-2);
    margin-left: 0.3em;
  }
  .blk {
    display: flex;
    flex-direction: column;
    gap: 10px;
  }
  h3 {
    display: flex;
    align-items: center;
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }
  h3 .aside {
    margin-left: auto;
    font-weight: 500;
    font-size: 13px;
    color: var(--ui-text-2);
  }
  .tbl {
    width: 100%;
    border-collapse: collapse;
    font-size: 14px;
  }
  .tbl th,
  .tbl td {
    padding: 5px 0;
    border-bottom: 1px solid var(--ui-line);
    text-align: left;
    font-weight: 500;
  }
  .tbl th {
    color: var(--ui-text-2);
    font-size: 13px;
  }
  .tbl tfoot td {
    font-weight: 600;
    border-bottom: none;
  }
  .r {
    text-align: right !important;
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
  }
  .bar {
    display: inline-block;
    width: 54px;
    height: 8px;
    margin-right: 8px;
    border-radius: 2px;
    background: linear-gradient(to right, var(--ui-accent-strong) var(--w), var(--ui-line) var(--w));
  }
  .mats {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 7px;
    font-size: 14px;
  }
  .mats li {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .mats i {
    width: 18px;
    height: 12px;
    border-radius: 2px;
    box-shadow: inset 0 0 0 1px rgba(0, 0, 0, 0.18);
    flex-shrink: 0;
  }
  .mats span {
    flex: 1;
  }
  .mats small {
    width: 44px;
    text-align: right;
    color: var(--ui-text-2);
  }
  .num {
    font-family: var(--font-family-num);
    font-variant-numeric: tabular-nums;
  }
</style>
