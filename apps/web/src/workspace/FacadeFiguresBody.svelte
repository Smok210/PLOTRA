<script lang="ts">
  // Berichtsblatt „Fenster und Belichtung“ (Dok. 76 §12): links Fenster und Türen nach Typ und Format je Gebäude, rechts die
  // Belichtung der Aufenthaltsräume gegen die Landesbauordnung (Fensterfläche Rohbaumaß / Grundfläche) mit den Räumen darunter.
  import Icon from '../components/ui/Icon.svelte';
  import { GROUP_LABEL } from '../lib/scene/facadeDesign';
  import type { DaylightLaw } from '../lib/workspace/daylightLaw';
  import type { FacadeReportBuilding } from '../lib/workspace/facadeReport';
  import { objectLabel } from '../lib/workspace/factory';
  import { formatNumber } from '../lib/util/math';
  import { t } from '../lib/i18n/index.svelte';

  let { list, law }: { list: FacadeReportBuilding[]; law: DaylightLaw } = $props();

  const ROOM: Record<string, string> = { WOHNEN: 'Living room', WOHNKUECHE: 'Kitchen-living room', ESSEN: 'Dining', SCHLAFEN: 'Bedroom', ZIMMER: 'Room' };
  const FORMAT_ROWS = 22;
  const ROOM_ROWS = 16;

  const formats = $derived(
    list.flatMap((fr) =>
      fr.stats.formats.map((f) => ({ building: objectLabel(fr.building), id: fr.building.id, ...f }))
    )
  );
  const rooms = $derived(list.flatMap((fr) => fr.daylight.map((r) => ({ ...r, building: objectLabel(fr.building), id: fr.building.id, multi: new Set(fr.daylight.map((x) => x.blockIndex)).size > 1 }))));
  const below = $derived(rooms.filter((r) => !r.ok).sort((a, b) => a.ratio - b.ratio));
  const withPlans = $derived(list.some((fr) => fr.withPlans));
  // Fenster an lauten Fassaden (Dok. 76 §14): nur wenn Lärmdaten vorliegen
  const loud = $derived({
    known: list.some((fr) => fr.stats.loud.known),
    count: list.reduce((n, fr) => n + fr.stats.loud.count, 0),
    area: list.reduce((n, fr) => n + fr.stats.loud.area, 0),
    total: list.reduce((n, fr) => n + fr.stats.formats.filter((f) => !f.group.startsWith('door')).reduce((k, f) => k + f.count, 0), 0),
  });
  const share = $derived(Math.abs(law.ratio - 0.1) < 1e-9 ? t('one tenth') : t('one eighth'));
  const m2 = (v: number) => formatNumber(v, 2);
  const roomName = (r: { type: string; unit: number | null; blockIndex: number; multi: boolean }) =>
    [r.multi ? t('Section {n}', { n: r.blockIndex + 1 }) : '', r.unit ? t('Unit {n}', { n: r.unit }) : '', t(ROOM[r.type] ?? 'Room')].filter(Boolean).join(' · ');
</script>

<div class="ff" data-testid="report-facade-figures">
  <section class="ff-main">
    <h3>{t('Windows and doors by format')}<span class="aside">{t('structural opening')}</span></h3>
    <table class="tbl">
      <thead><tr>{#if list.length > 1}<th>{t('Building')}</th>{/if}<th>{t('Type')}</th><th class="r">{t('Width')} m</th><th class="r">{t('Height')} m</th><th class="r">{t('Number')}</th><th class="r">m²</th></tr></thead>
      <tbody>
        {#each formats.slice(0, FORMAT_ROWS) as f (`${f.id}|${f.group}|${f.w}|${f.h}`)}
          <tr>{#if list.length > 1}<td>{f.building}</td>{/if}<td>{t(GROUP_LABEL[f.group] ?? f.group)}</td><td class="r">{m2(f.w)}</td><td class="r">{m2(f.h)}</td><td class="r">{f.count}</td><td class="r">{formatNumber(f.area, 0)}</td></tr>
        {/each}
      </tbody>
      <tfoot><tr>{#if list.length > 1}<td></td>{/if}<td>{t('Total')}</td><td></td><td></td><td class="r">{formats.reduce((a, f) => a + f.count, 0)}</td><td class="r">{formatNumber(formats.reduce((a, f) => a + f.area, 0), 0)}</td></tr></tfoot>
    </table>
    {#if formats.length > FORMAT_ROWS}<p class="hint">{t('{n} more formats – see “Design facade” in the app.', { n: formats.length - FORMAT_ROWS })}</p>{/if}
    {#if !formats.length}<p class="hint">{t('No floor plans yet: wall layer and roof without openings.')}</p>{/if}
  </section>
  <aside class="ff-side">
    <div class="hero" class:bad={below.length > 0}>
      <span class="hero-l"><Icon name="sun" size={20} />{t('Habitable rooms below the minimum')}</span>
      <span class="hero-v">{below.length}<small>/ {rooms.length}</small></span>
    </div>
    <section class="blk">
      <h3>{t('Rule')}</h3>
      <p class="rule">{t('Window area at least {share} of the floor area', { share })} <span class="law">{law.law}</span></p>
      {#if !law.exact}<p class="hint">{t('No value for this state on file: model building code used as an approximation.')}</p>{/if}
    </section>
    {#if rooms.length}
      <section class="blk">
        <h3>{below.length ? t('Rooms below the minimum') : t('All habitable rooms reach the minimum.')}<span class="aside">{t('per standard floor')}</span></h3>
        {#if below.length}
          <table class="tbl">
            <thead><tr><th>{t('Room')}</th><th class="r">{t('Room area')} m²</th><th class="r">{t('Window')} m²</th><th class="r">%</th></tr></thead>
            <tbody>
              {#each below.slice(0, ROOM_ROWS) as r, i (`${r.id}|${r.blockIndex}|${i}`)}
                <tr><td>{#if list.length > 1}<small>{r.building}</small> {/if}{roomName(r)}</td><td class="r">{m2(r.area)}</td><td class="r">{m2(r.window)}</td><td class="r bad">{formatNumber(r.ratio * 100, 1)}</td></tr>
              {/each}
            </tbody>
          </table>
          {#if below.length > ROOM_ROWS}<p class="hint">{t('{n} more rooms below the minimum.', { n: below.length - ROOM_ROWS })}</p>{/if}
        {/if}
      </section>
    {:else if !withPlans}
      <p class="hint">{t('Calculate floor plans to check the daylight of the rooms.')}</p>
    {/if}
    {#if loud.known}
      <section class="blk">
        <h3>{t('Windows on loud facades')}<span class="aside">{t('noise level range IV and above')}</span></h3>
        <p class="rule">{t('{n} of {total} windows, {a} m²', { n: loud.count, total: loud.total, a: formatNumber(loud.area, 0) })}</p>
      </section>
    {/if}
  </aside>
</div>

<style>
  .ff {
    flex: 1;
    min-height: 0;
    display: flex;
    gap: 40px;
    padding: 22px 0 16px;
  }
  .ff-main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .ff-side {
    width: 470px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  .ff-side > .blk {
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
  .hero.bad .hero-v {
    color: var(--ui-danger, #b3261e);
  }
  .hero-v small {
    font-size: 0.42em;
    font-weight: 500;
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
  .rule {
    margin: 0;
    font-size: 15px;
  }
  .law {
    color: var(--ui-text-2);
    margin-left: 6px;
  }
  .hint {
    color: var(--ui-text-2);
    margin: 0;
    font-size: 13px;
  }
  .tbl {
    width: 100%;
    border-collapse: collapse;
    font-size: 14px;
  }
  .tbl th,
  .tbl td {
    padding: 5px 8px 5px 0;
    border-bottom: 1px solid var(--ui-line);
    text-align: left;
    font-weight: 500;
  }
  .tbl th {
    color: var(--ui-text-2);
    font-size: 13px;
  }
  .tbl td small {
    color: var(--ui-text-2);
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
  .bad {
    color: var(--ui-danger, #b3261e);
  }
</style>
