<script lang="ts">
  // Verwaltung · Übersicht: Kennzahlen (Nutzer, Aktivität, Projekte, Renderings, Credits) und Anmeldungen der letzten 30 Tage.
  import { adminApi, type AdminOverview } from '../../lib/api/admin';
  import { PLAN_LABEL, fmtNum } from './adminTypes';

  let o = $state<AdminOverview | null>(null);
  let error = $state('');
  $effect(() => {
    adminApi.overview().then(
      (r) => (o = r),
      (e) => (error = e instanceof Error ? e.message : String(e))
    );
  });
  // 30 Tage, auch Tage ohne Anmeldung
  const days = $derived.by(() => {
    if (!o) return [];
    const map = new Map(o.signups.map((s) => [s.day, s.n]));
    return Array.from({ length: 30 }, (_, i) => {
      const d = new Date(Date.now() - (29 - i) * 86400_000).toISOString().slice(0, 10);
      return { day: d, n: map.get(d) ?? 0 };
    });
  });
  const maxDay = $derived(Math.max(1, ...days.map((d) => d.n)));
  const plans = $derived(o ? Object.entries(o.users.byPlan).sort((a, b) => b[1] - a[1]) : []);
  const maxPlan = $derived(Math.max(1, ...plans.map((p) => p[1])));
</script>

{#if error}<p class="err">{error}</p>{/if}
{#if o}
  <div class="tiles">
    <div class="tile"><span class="l">Nutzer</span><span class="v">{fmtNum(o.users.total)}</span><span class="s">+{fmtNum(o.users.new7)} in 7 Tagen · +{fmtNum(o.users.new30)} in 30</span></div>
    <div class="tile"><span class="l">Aktiv</span><span class="v">{fmtNum(o.users.active7)}</span><span class="s">in 7 Tagen · {fmtNum(o.users.active30)} in 30</span></div>
    <div class="tile"><span class="l">Projekte</span><span class="v">{fmtNum(o.projects.total)}</span><span class="s">+{fmtNum(o.projects.new30)} in 30 Tagen · {fmtNum(o.projects.variants)} Varianten</span></div>
    <div class="tile"><span class="l">Renderings (30 Tage)</span><span class="v">{fmtNum(o.renders.total30)}</span><span class="s">≈ {o.renders.costUsd30.toLocaleString('de-DE', { style: 'currency', currency: 'USD' })} Kosten</span></div>
    <div class="tile"><span class="l">Credits verbraucht (30 Tage)</span><span class="v">{fmtNum(o.credits.used30)}</span><span class="s">{o.users.banned ? `${fmtNum(o.users.banned)} Konten gesperrt/inaktiv` : 'keine Konten gesperrt'}</span></div>
  </div>

  <div class="grid">
    <section class="card">
      <h2>Anmeldungen, letzte 30 Tage</h2>
      <div class="bars" role="img" aria-label="Anmeldungen je Tag">
        {#each days as d (d.day)}
          <span class="bar" style:height="{(d.n / maxDay) * 100}%" title="{d.day}: {d.n}"></span>
        {/each}
      </div>
      <div class="axis"><span>{days[0]?.day.slice(5).split('-').reverse().join('.')}</span><span>heute</span></div>
    </section>
    <section class="card">
      <h2>Nutzer nach Tarif</h2>
      <ul class="rows">
        {#each plans as [k, v] (k)}
          <li><span>{PLAN_LABEL[k] ?? k}</span><span class="track"><i style:width="{(v / maxPlan) * 100}%"></i></span><b>{fmtNum(v)}</b></li>
        {/each}
      </ul>
    </section>
    <section class="card">
      <h2>Credits nach Zweck, 30 Tage</h2>
      {#if o.credits.byReason30.length}
        <ul class="rows">
          {#each o.credits.byReason30 as r (r.reason)}
            <li><span>{r.reason}</span><span class="track"><i style:width="{(r.used / Math.max(1, o.credits.byReason30[0].used)) * 100}%"></i></span><b>{fmtNum(r.used)}</b></li>
          {/each}
        </ul>
      {:else}<p class="muted">Noch nichts verbraucht.</p>{/if}
    </section>
  </div>
{:else if !error}<p class="muted">Lädt …</p>{/if}

<style>
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
    gap: 12px;
    margin-bottom: 20px;
  }
  .tile,
  .card {
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: var(--white);
    padding: 14px 16px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }
  .l {
    font-size: 12.5px;
    color: var(--tinte-2);
  }
  .v {
    font: 500 28px/1.1 var(--font-family-mono);
    color: var(--tinte);
  }
  .s {
    font-size: 12px;
    color: var(--tinte-2);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
    gap: 12px;
  }
  h2 {
    margin: 0 0 10px;
    font-size: 14px;
    font-weight: 600;
    color: var(--tinte);
  }
  .bars {
    height: 120px;
    display: flex;
    align-items: flex-end;
    gap: 3px;
  }
  .bar {
    flex: 1;
    min-height: 2px;
    background: var(--tinte);
    border-radius: 2px 2px 0 0;
  }
  .axis {
    display: flex;
    justify-content: space-between;
    font-size: 11.5px;
    color: var(--tinte-2);
    margin-top: 4px;
  }
  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 6px;
  }
  .rows li {
    display: grid;
    grid-template-columns: minmax(80px, 140px) 1fr auto;
    align-items: center;
    gap: 10px;
    font-size: 13px;
    color: var(--tinte);
  }
  .rows li span:first-child {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .track {
    height: 8px;
    background: var(--frost-50);
    border-radius: 4px;
    overflow: hidden;
  }
  .track i {
    display: block;
    height: 100%;
    background: var(--tinte);
  }
  b {
    font: 500 12.5px var(--font-family-mono);
  }
  .muted {
    color: var(--tinte-2);
    font-size: 13px;
    margin: 0;
  }
  .err {
    color: var(--sunrise-100);
  }
</style>
