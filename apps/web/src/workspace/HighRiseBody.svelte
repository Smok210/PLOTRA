<script lang="ts">
  import { PAL } from '../lib/palette.gen';
  // Berichtsblatt „Hochhaus“ (Dok. 77, Stufe 1): links die Anforderungen der strengsten Stufe mit Fundstelle, getrennt nach den
  // Wegen ohne und mit Sprinkler; rechts die Gebäude über der Grenze und die Geschosszahlen, an denen die Stufen wechseln.
  import Icon from '../components/ui/Icon.svelte';
  import { highRiseRequirements, strictestTier, tierLabel, type HighRiseBuilding, type HighRiseLaw, type LawText } from '../lib/workspace/highRiseLaw';
  import { formatNumber } from '../lib/util/math';
  import { heightComparison, type HighRisePlanSummary } from '../lib/workspace/highRiseChecks';
  import { t } from '../lib/i18n/index.svelte';

  let { list, law, plan = null }: { list: { id: string; label: string; hr: HighRiseBuilding }[]; law: HighRiseLaw; plan?: HighRisePlanSummary | null } = $props();
  const STATUS: Record<string, string> = { pass: 'met', warn: 'note', fail: 'not met', open: 'not checkable' };
  const ROUTE: Record<string, string> = { A: 'without sprinkler', B: 'with sprinkler', C: 'two stairwells', D: 'above 60 m' };

  const tier = $derived(strictestTier(list.map((x) => x.hr.tier)));
  const rows = $derived(tier ? highRiseRequirements(law, tier) : []);
  const above = $derived(tier === 'above');
  const top = $derived([...list].sort((a, b) => b.hr.level - a.hr.level)[0]);
  const tx = (x: LawText) => t(x.text, x.params);
  const BUILDING_ROWS = 8;
  /** Dok. 81 Phase F: Brandwände am Stoß an niedrige Abschnitte (Dok. 77 §7 Nr. 8) */
  const walls = $derived(list.flatMap((x) => x.hr.fireWalls.map((j) => ({ label: x.label, j }))));
  /** Fundstelle ohne den Namen der Richtlinie (steht im Spaltenkopf) */
  const nums = (ref: string) => ref.replace(`${law.short} Nr. `, '');
  /** Höhenvergleich des höchsten Gebäudes: gewählte Geschosse gegen die höchste Zahl unter der Grenze (Schätzung aus dem Regelgeschoss) */
  const cmp = $derived(plan?.perFloor && top && top.hr.floors > top.hr.marks.below ? heightComparison(plan.perFloor, top.hr.floors, top.hr.marks.below, top.hr.sectionsAbove) : null);

  // Dok. 81 Phase F: Skizze des Erdgeschosses (gebäudelokale Meter; längere Seite waagrecht)
  type P = { x: number; y: number };
  const ground = $derived(plan?.ground ?? null);
  /** Ansicht einer Skizze: Rahmen der Umrisse, längere Seite waagrecht */
  const viewOf = (outlines: P[][]) => {
    const pts = outlines.flat();
    const x0 = Math.min(...pts.map((p) => p.x)), x1 = Math.max(...pts.map((p) => p.x));
    const y0 = Math.min(...pts.map((p) => p.y)), y1 = Math.max(...pts.map((p) => p.y));
    const turn = y1 - y0 > x1 - x0;
    const w = turn ? y1 - y0 : x1 - x0, h = turn ? x1 - x0 : y1 - y0;
    const m = 1.5;
    return { turn, x0, y0, x1, y1, vb: `${-m} ${-m} ${w + 2 * m} ${h + 2 * m}` };
  };
  type View = ReturnType<typeof viewOf>;
  const gView = $derived(ground ? viewOf(ground.outlines) : null);
  const vp = (v: View, p: P): [number, number] => (v.turn ? [p.y - v.y0, p.x - v.x0] : [p.x - v.x0, v.y1 - p.y]);
  const vd = (v: View, r: P[]) => r.map((p, i) => { const [X, Y] = vp(v, p); return `${i ? 'L' : 'M'}${X.toFixed(2)} ${Y.toFixed(2)}`; }).join(' ') + 'Z';
  const gp = (p: P) => vp(gView!, p);
  const gd = (r: P[]) => vd(gView!, r);
  // Dok. 81 Phase F: Dachaufsicht mit den Aufbauten über den Hochhauskernen
  const roof = $derived(plan?.roof ?? null);
  const rView = $derived(roof ? viewOf(roof.outlines) : null);
  const RFILL: Record<string, string> = { treppe: PAL.fog50, aufzug: PAL.frost50, schacht: PAL.fog25 };
  const RLABEL: Record<string, string> = { treppe: 'Stairwell head', aufzug: 'Lift shaft head', schacht: 'Installation shaft' };
  const rKinds = $derived(roof ? [...new Set(roof.items.map((x) => x.kind))] : []);
  const GFILL: Record<string, string> = { foyer: PAL.frenchgray50, bmz: PAL.frenchgray75, muell: PAL.fog25, fahrrad: PAL.frost50, neben: PAL.frost50, ausgang: PAL.fog50 };
  const GLABEL: Record<string, string> = { foyer: 'Foyer', bmz: 'Fire alarm control room', muell: 'Waste room', fahrrad: 'Bicycle room', neben: 'Ancillary room', ausgang: 'Stairwell exit' };
  const gKinds = $derived(ground ? [...new Set(ground.rooms.map((r) => r.kind))] : []);
</script>

<div class="hh" data-testid="report-high-rise">
  <section class="hh-main">
    {#if plan && plan.rows.length}
      <h3>{t('Checked in the floor plan')}<span class="aside">{t('core {core}, {route}', { core: plan.core ?? '–', route: t(ROUTE[plan.route ?? ''] ?? '–') })}</span></h3>
      <table class="tbl" data-testid="report-high-rise-checks">
        <thead><tr><th></th><th>{t('Result')}</th><th>{t('Measured in the plan')}</th><th>{t('Source')} · {law.short} Nr.</th></tr></thead>
        <tbody>
          {#each plan.rows as r (r.id)}
            <tr>
              <td class="k">{t(r.label)}</td>
              <td><span class="st st-{r.status}">{t(STATUS[r.status] ?? '')}</span></td>
              <td class="msg">{r.message.replace(/^Kern core:\d+: /, '')}</td>
              <td class="law">{r.ref}</td>
            </tr>
          {/each}
        </tbody>
      </table>
      {#if plan.assumptions.length}<p class="hint">{t('Assumptions to be confirmed by the fire safety engineer:')} {plan.assumptions.join(' ')}</p>{/if}
    {:else}
    <h3>{t('What applies')}{#if tier}<span class="aside">{tx(tierLabel(tier, law))}</span>{/if}</h3>
    <table class="tbl">
      <thead>
        <tr>
          <th></th>
          {#if above}<th>{t('Requirement')}</th>{:else}<th>{t('Without sprinkler')}</th><th>{t('With sprinkler')}</th>{/if}
          <th>{t('Source')} · {law.short} Nr.</th>
        </tr>
      </thead>
      <tbody>
        {#each rows as r (r.id)}
          <tr>
            <td class="k">{t(r.title, r.titleParams)}</td>
            {#if above}
              <td>{r.sprinkler ? tx(r.sprinkler) : ''}</td>
            {:else if r.structural && !r.sprinkler}
              <td colspan="2">{tx(r.structural)}</td>
            {:else}
              <td>{r.structural ? tx(r.structural) : '–'}</td>
              <td>{r.sprinkler ? tx(r.sprinkler) : '–'}</td>
            {/if}
            <td class="law">{nums(r.ref)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
    {/if}
    {#if !law.exact}<p class="hint">{t('No high-rise directive of this state on file: the model directive (MHHR 2008) is used as an approximation.')}</p>{/if}
  </section>
  <aside class="hh-side">
    {#if top}
      <div class="hero">
        <span class="hero-l"><Icon name="building" size={20} />{t('Top floor level above ground')}</span>
        <span class="hero-v">{formatNumber(top.hr.level, 1)}<small>m</small></span>
      </div>
      <section class="blk">
        <h3>{t('Buildings above the high-rise limit')}</h3>
        <table class="tbl">
          <thead><tr><th>{t('Building')}</th><th class="r">{t('Floors')}</th><th class="r">m</th><th>{t('Height band')}</th></tr></thead>
          <tbody>
            {#each list.slice(0, BUILDING_ROWS) as x (x.id)}
              <tr><td>{x.label}</td><td class="r">{x.hr.floors}</td><td class="r">{formatNumber(x.hr.level, 1)}</td><td>{tx(tierLabel(x.hr.tier, law))}</td></tr>
            {/each}
          </tbody>
        </table>
        {#if list.some((x) => x.hr.sectionsAbove < x.hr.sections && !x.hr.fireWalls.length)}<p class="hint">{t('Lower sections of the same building count as high-rise too unless a fire wall separates them.')}</p>{/if}
      </section>
      {#if walls.length}
        <section class="blk" data-testid="report-high-rise-firewalls">
          <h3>{t('Fire walls to lower sections')}<span class="aside">{t('the lower part stays a building below the limit')}</span></h3>
          <table class="tbl">
            <thead><tr><th>{t('Building')}</th><th class="r">{t('Floors')}</th><th class="r">{t('Length')}</th><th class="r">{t('up to')}</th></tr></thead>
            <tbody>
              {#each walls.slice(0, BUILDING_ROWS) as w, i (i)}
                <tr><td>{w.label}</td><td class="r">{w.j.floorsHigh} | {w.j.floorsLow}</td><td class="r">{formatNumber(w.j.lengthM, 1)} m</td><td class="r">{formatNumber(w.j.lowRoofM, 1)} m</td></tr>
              {/each}
            </tbody>
          </table>
          <p class="hint">{t('Fire wall without openings, fire-resistant and non-combustible ({law} Nr. 3.2.4), up to the roof of the lower section; above it the outer wall of the high-rise. The typical floor plans the high-rise wall without windows on all storeys.', { law: law.short })}</p>
          <p class="hint">{t('Roof of the lower section within 5 m of the high-rise wall with the fire resistance of the high-rise floors, unless that wall has no openings there (building code).')}</p>
          {#if walls.some((w) => w.j.innerCorner)}<p class="hint">{t('Joint at an inner corner: one outer wall 5 m along from the fire wall without openings and fire-resistant (building code).')}</p>{/if}
        </section>
      {/if}
      {#if ground && gView}
        <section class="blk" data-testid="report-high-rise-ground">
          <h3>{t('Ground floor')}<span class="aside">{t('{n} of {m} apartments, entrance zone at the core', { n: ground.unitsGround, m: ground.unitsTypical })}</span></h3>
          <svg class="gsk" viewBox={gView.vb} role="img" aria-label={t('Ground floor')}>
            {#each ground.outlines as o, i (i)}<path d={gd(o)} fill={PAL.white} stroke="none" />{/each}
            {#each ground.circulation as c, i (i)}<path d={gd(c)} fill={PAL.frost50} stroke="none" />{/each}
            {#each ground.units as u, i (i)}{#if u.kept}<path d={gd(u.polygon)} fill={PAL.white} stroke={PAL.graphite50} stroke-width="0.6" vector-effect="non-scaling-stroke" />{/if}{/each}
            {#each ground.cores as c, i (i)}<path d={gd(c)} fill={PAL.fog50} stroke={PAL.graphite75} stroke-width="0.6" vector-effect="non-scaling-stroke" />{/each}
            {#each ground.rooms as r, i (i)}<path d={gd(r.polygon)} fill={GFILL[r.kind]} stroke={PAL.graphite75} stroke-width="0.8" vector-effect="non-scaling-stroke" />{/each}
            {#each ground.outlines as o, i (i)}<path d={gd(o)} fill="none" stroke={PAL.graphite100} stroke-width="1.4" vector-effect="non-scaling-stroke" />{/each}
            {#each ground.doors as dr, i (i)}
              {@const a = gp(dr.a)}{@const b = gp(dr.b)}
              <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} stroke={dr.kind === 'feuerwehr' ? PAL.graphite100 : dr.kind === 'treppe' ? PAL.graphite100 : PAL.white} stroke-width={dr.kind === 'feuerwehr' || dr.kind === 'treppe' ? 3 : 2.4} vector-effect="non-scaling-stroke" />
            {/each}
          </svg>
          <div class="glg">
            {#each gKinds as k (k)}<span><i style:background={GFILL[k]}></i>{t(GLABEL[k] ?? k)}</span>{/each}
            <span><i class="door fw"></i>{t('Fire brigade entrance')}</span>
            {#if ground.doors.some((x) => x.kind === 'treppe')}<span><i class="door tr"></i>{t('Stairwell exit')}</span>{/if}
          </div>
        </section>
      {/if}
      {#if roof && rView}
        {@const rv = rView}
        <section class="blk" data-testid="report-high-rise-roof">
          <h3>{t('Roof')}<span class="aside">{t('roof {a} m, structures up to {b} m above ground', { a: formatNumber(roof.roofTopM, 1), b: formatNumber(roof.topM, 1) })}</span></h3>
          <svg class="gsk" viewBox={rv.vb} role="img" aria-label={t('Roof')}>
            {#each roof.outlines as o, i (i)}<path d={vd(rv, o)} fill={PAL.white} stroke={PAL.graphite100} stroke-width="1.4" vector-effect="non-scaling-stroke" />{/each}
            {#each roof.items as r, i (i)}<path d={vd(rv, r.polygon)} fill={RFILL[r.kind]} stroke={PAL.graphite75} stroke-width="0.8" vector-effect="non-scaling-stroke" />{/each}
          </svg>
          <div class="glg">
            {#each rKinds as k (k)}<span><i style:background={RFILL[k]}></i>{t(RLABEL[k] ?? k)}</span>{/each}
          </div>
        </section>
      {/if}
      {#if cmp}
        <section class="blk" data-testid="report-high-rise-compare">
          <h3>{t('Is the height worth it?')}<span class="aside">{t('estimate from the typical floor')}</span></h3>
          <table class="tbl">
            <thead><tr><th></th><th class="r">{t('Floors')}</th><th class="r">{t('Apartments')}</th><th class="r">{t('Living area')}</th></tr></thead>
            <tbody>
              <tr><td>{t('Below the limit')}</td><td class="r">{cmp.below.floors}</td><td class="r">{cmp.below.units}</td><td class="r">{formatNumber(cmp.below.wf, 0)} m²</td></tr>
              <tr><td>{t('As planned')}</td><td class="r">{cmp.chosen.floors}</td><td class="r">{cmp.chosen.units}</td><td class="r">{formatNumber(cmp.chosen.wf, 0)} m²</td></tr>
              <tr><td class="k">{t('Difference')}</td><td class="r">+{cmp.chosen.floors - cmp.below.floors}</td><td class="r">{cmp.chosen.units - cmp.below.units >= 0 ? '+' : ''}{cmp.chosen.units - cmp.below.units}</td><td class="r">{cmp.chosen.wf - cmp.below.wf >= 0 ? '+' : ''}{formatNumber(cmp.chosen.wf - cmp.below.wf, 0)} m²</td></tr>
            </tbody>
          </table>
          <p class="hint">{t('The high-rise core and corridor take about {m} m² more over all floors than an ordinary core; below the limit three quarters of it would become living area (assumption).', { m: formatNumber(cmp.extraCoreM2, 0) })}</p>
        </section>
      {/if}
      <section class="blk">
        <h3>{t('Where the bands change')}<span class="aside">{t('at these storey heights')}</span></h3>
        <ul class="marks">
          <li><strong>{top.hr.marks.below}</strong>{t('storeys: not a high-rise')}</li>
          {#if top.hr.marks.twoStairs !== null}<li><strong>{top.hr.marks.twoStairs}</strong>{t('storeys: two ordinary stairwells still possible')}</li>{/if}
          <li><strong>{top.hr.marks.oneSafetyStair}</strong>{t('storeys: one safety stairwell is enough, sprinkler avoidable')}</li>
        </ul>
      </section>
      <section class="blk">
        <p class="hint">{plan?.core === 'K3-S' ? t('PLOTRA plans this high-rise without sprinkler with a scissor stair: two necessary stairwells in one shaft in the core, entrances on opposite sides of the corridor ring (up to 30 m); fire-fighting lift and second lift with lobby, two smoke doors in the ring, no pressurisation. Whether the scissor stair counts as two independent escape routes is to be agreed with the checking engineer. The table shows the values measured in the selected floor plans.') : plan?.route === 'C' ? t('PLOTRA plans this high-rise without sprinkler with two stairwells: two necessary stairwells, each with a lobby, at the ends of the central corridor (up to 30 m); fire-fighting lift and second lift with lobby at one of them, smoke door in the corridor between them, no pressurisation. Apartments are fire cells with a 1 m parapet or projecting slab per storey. The table shows the values measured in the selected floor plans.') : plan?.route === 'A' ? t('PLOTRA plans this high-rise without sprinkler: safety stairwell and fire-fighting lift at the open gallery, second lift with lobby, no pressurisation. Apartments are fire cells with a 1 m parapet or projecting slab per storey. The table shows the values measured in the selected floor plans.') : plan ? t('PLOTRA plans this high-rise with sprinkler: safety stairwell with lobby, fire-fighting lift and second lift, necessary corridor. The table shows the values measured in the selected floor plans.') : t('Floor plans with high-rise core are calculated in step 4. Until then this sheet lists what the design has to provide.')}</p>
      </section>
    {/if}
  </aside>
</div>

<style>
  .hh {
    flex: 1;
    min-height: 0;
    display: flex;
    gap: 36px;
    padding: 18px 0 12px;
  }
  .hh-main {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .hh-side {
    width: 380px;
    flex-shrink: 0;
    display: flex;
    flex-direction: column;
    gap: 20px;
  }
  .hh-side > .blk {
    padding-top: 18px;
    border-top: 1px solid var(--ui-line);
  }
  h3 {
    margin: 0;
    font-size: 16px;
    font-weight: 600;
    display: flex;
    align-items: baseline;
    gap: 10px;
  }
  .aside {
    font-size: 13px;
    font-weight: 500;
    color: var(--ui-text-2);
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
  .tbl {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }
  .tbl th,
  .tbl td {
    padding: 4px 14px 4px 0;
    border-bottom: 1px solid var(--ui-line);
    text-align: left;
    vertical-align: top;
    font-weight: 500;
    line-height: 1.3;
  }
  .tbl th {
    color: var(--ui-text-2);
    font-size: 13px;
  }
  .tbl td.k {
    font-weight: 600;
    white-space: nowrap;
  }
  .tbl td.law {
    color: var(--ui-text-2);
    font-size: 12.5px;
    white-space: nowrap;
    padding-right: 0;
  }
  .r {
    text-align: right;
    font-variant-numeric: tabular-nums;
  }
  .marks {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 14px;
  }
  .marks strong {
    display: inline-block;
    min-width: 2.2em;
    font-variant-numeric: tabular-nums;
  }
  .tbl td.msg {
    font-weight: 400;
    color: var(--ui-text-2);
  }
  .st {
    display: inline-block;
    padding: 0 7px;
    border-radius: 2px;
    font-size: 12px;
    font-weight: 600;
    border: 1px solid currentColor;
    white-space: nowrap;
  }
  .st-pass {
    color: var(--ui-success, var(--graphite-100));
  }
  .st-warn {
    color: var(--ui-warning, var(--graphite-100));
  }
  .st-fail {
    color: var(--ui-danger, var(--graphite-100));
  }
  .st-open {
    color: var(--ui-text-2);
  }
  .gsk {
    width: 100%;
    max-height: 190px;
  }
  .glg {
    display: flex;
    flex-wrap: wrap;
    gap: 4px 12px;
    font-size: 12px;
    color: var(--ui-text-2);
  }
  .glg span {
    display: inline-flex;
    align-items: center;
    gap: 5px;
  }
  .glg i {
    width: 12px;
    height: 10px;
    border: 1px solid var(--graphite-75);
  }
  .glg i.door {
    height: 0;
    border: 0;
    border-top: 3px solid;
  }
  .glg i.fw {
    border-top-color: var(--graphite-100);
  }
  .glg i.tr {
    border-top-color: var(--graphite-100);
  }
  .hint {
    margin: 0;
    color: var(--ui-text-2);
    font-size: 13px;
    line-height: 1.4;
  }
</style>
