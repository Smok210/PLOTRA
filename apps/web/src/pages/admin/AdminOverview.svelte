<script lang="ts">
  // Verwaltung · Übersicht: Kennzahlen (Nutzer, Aktivität, Projekte, Renderings, Credits) und Anmeldungen der letzten 30 Tage.
  import { adminApi, type AdminNotification, type AdminOverview, type AdminSystem } from '../../lib/api/admin';
  import { PLAN_LABEL, fmtBytes, fmtNum } from './adminTypes';

  let o = $state<AdminOverview | null>(null);
  let error = $state('');
  $effect(() => {
    adminApi.overview().then(
      (r) => (o = r),
      (e) => (error = e instanceof Error ? e.message : String(e))
    );
  });
  // Hinweise zum Betrieb oben: Serverfehler, Sicherung, Speicher, Dienste, laufende Mitteilungen. Fehler beim Laden blenden sie nur aus.
  let sys = $state<AdminSystem | null>(null);
  let mitteilungen = $state<AdminNotification[]>([]);
  let offeneAnfragen = $state(0);
  let anGrenze = $state(0);
  $effect(() => {
    adminApi.system().then((r) => (sys = r), () => {});
    adminApi.notifications().then((r) => (mitteilungen = r.notifications), () => {});
    adminApi.requests('new').then((r) => (offeneAnfragen = r.open), () => {});
    adminApi.credits({ days: 7, limit: 1 }).then((r) => (anGrenze = r.summary.denialUsers), () => {});
  });
  type Hinweis = { art: 'bad' | 'warn' | 'info'; text: string; href: string; link: string };
  const hinweise = $derived.by(() => {
    const h: Hinweis[] = [];
    if (sys) {
      const fehler = sys.services.errors24 ?? 0;
      if (fehler) h.push({ art: 'bad', text: `${fmtNum(fehler)} Serverfehler in den letzten 24 Stunden`, href: '/admin/errors', link: 'Ansehen' });
      if (!sys.services.engine || !sys.services.floorplan)
        h.push({ art: 'bad', text: `${!sys.services.engine ? 'Baukörper-Engine' : 'Grundrissgenerator'} nicht verfügbar`, href: '/admin/system', link: 'System' });
      const alt = sys.backups.latest ? (Date.now() - new Date(sys.backups.latest.time).getTime()) / 3600_000 : null;
      if (alt === null) h.push({ art: 'warn', text: 'Noch keine Sicherung der Datenbank', href: '/admin/system', link: 'Sichern' });
      else if (alt > 26) h.push({ art: 'warn', text: `Letzte Sicherung vor ${Math.round(alt / 24)} Tagen`, href: '/admin/system', link: 'Sichern' });
      if (sys.storage.disk && sys.storage.disk.free / sys.storage.disk.total < 0.15)
        h.push({ art: 'warn', text: `Nur noch ${fmtBytes(sys.storage.disk.free)} Speicher frei`, href: '/admin/system', link: 'System' });
      if (!sys.services.mail) h.push({ art: 'warn', text: 'Mailversand nicht eingerichtet (keine Bestätigungs- und Passwort-Mails)', href: '/admin/system', link: 'System' });
    }
    if (offeneAnfragen)
      h.push({ art: 'info', text: `${offeneAnfragen === 1 ? 'Eine offene Anfrage' : `${offeneAnfragen} offene Anfragen`} (Demo oder Business-Tarif)`, href: '/admin/requests', link: 'Anfragen' });
    if (anGrenze)
      h.push({ art: 'info', text: `${anGrenze === 1 ? 'Ein Nutzer hatte' : `${anGrenze} Nutzer hatten`} in den letzten 7 Tagen keine Credits mehr`, href: '/admin/credits?days=7', link: 'Credits' });
    const aktiv = mitteilungen.filter((m) => m.state === 'active');
    if (aktiv.length) h.push({ art: 'info', text: `${aktiv.length === 1 ? 'Eine Mitteilung ist' : `${aktiv.length} Mitteilungen sind`} für alle Nutzer sichtbar`, href: '/admin/notifications', link: 'Mitteilungen' });
    return h;
  });

  // Zeitraum der Anmeldungen: 30 oder 90 Tage, auch Tage ohne Anmeldung
  let spanne = $state<30 | 90>(30);
  const days = $derived.by(() => {
    if (!o) return [];
    const map = new Map(o.signups.map((s) => [s.day, s.n]));
    return Array.from({ length: spanne }, (_, i) => {
      const d = new Date(Date.now() - (spanne - 1 - i) * 86400_000).toISOString().slice(0, 10);
      return { day: d, n: map.get(d) ?? 0 };
    });
  });
  const summe = $derived(days.reduce((a, d) => a + d.n, 0));
  const anteilBezahlt = $derived(o && o.users.total ? o.paid.total / o.users.total : 0);
  const maxDay = $derived(Math.max(1, ...days.map((d) => d.n)));
  const plans = $derived(o ? Object.entries(o.users.byPlan).sort((a, b) => b[1] - a[1]) : []);
  const maxPlan = $derived(Math.max(1, ...plans.map((p) => p[1])));
</script>

{#if error}<p class="err">{error}</p>{/if}
{#if hinweise.length}
  <ul class="hinweise">
    {#each hinweise as h (h.text)}
      <li class={h.art}><i></i><span>{h.text}</span><a href={h.href}>{h.link}</a></li>
    {/each}
  </ul>
{/if}
{#if o}
  <div class="tiles">
    <div class="tile"><span class="l">Nutzer</span><span class="v">{fmtNum(o.users.total)}</span><span class="s">+{fmtNum(o.users.new7)} in 7 Tagen · +{fmtNum(o.users.new30)} in 30</span></div>
    <div class="tile"><span class="l">Aktiv</span><span class="v">{fmtNum(o.users.active7)}</span><span class="s">in 7 Tagen · {fmtNum(o.users.active30)} in 30</span></div>
    <div class="tile"><span class="l">Projekte</span><span class="v">{fmtNum(o.projects.total)}</span><span class="s">{fmtNum(o.projects.active7 ?? 0)} bearbeitet in 7 Tagen · +{fmtNum(o.projects.new30)} neu in 30 · {fmtNum(o.projects.variants)} Varianten</span></div>
    <div class="tile"><span class="l">Renderings (30 Tage)</span><span class="v">{fmtNum(o.renders.total30)}</span><span class="s">≈ {o.renders.costUsd30.toLocaleString('de-DE', { style: 'currency', currency: 'USD' })} Kosten · <a href="/admin/renders">Ansehen</a></span></div>
    <div class="tile"><span class="l">Credits verbraucht (30 Tage)</span><span class="v">{fmtNum(o.credits.used30)}</span><span class="s">{fmtNum(o.floorPlans30)} Grundriss-Berechnungen</span></div>
    <div class="tile"><span class="l">Zahlende Kunden</span><span class="v">{fmtNum(o.paid.total)}</span><span class="s">{(anteilBezahlt * 100).toLocaleString('de-DE', { maximumFractionDigits: 1 })} % · {fmtNum(o.paid.trial)} im Test · {fmtNum(o.paid.churned)} gekündigt</span></div>
    <div class="tile"><span class="l">Konten gesperrt/inaktiv</span><span class="v">{fmtNum(o.users.banned)}</span><span class="s"><a href="/admin/users?status=BANNED">Gesperrte ansehen</a></span></div>
  </div>

  <div class="grid">
    <section class="card">
      <div class="h2row">
        <h2>Anmeldungen, letzte {spanne} Tage · {fmtNum(summe)}</h2>
        <span class="seg">
          <button type="button" class:on={spanne === 30} onclick={() => (spanne = 30)}>30</button>
          <button type="button" class:on={spanne === 90} onclick={() => (spanne = 90)}>90</button>
        </span>
      </div>
      <div class="bars" role="img" aria-label="Anmeldungen je Tag" style:gap={spanne > 30 ? "1px" : "3px"}>
        {#each days as d (d.day)}
          <span class="bar" style:height="{(d.n / maxDay) * 100}%" title="{d.day}: {d.n}"></span>
        {/each}
      </div>
      <div class="axis"><span>{days[0]?.day.slice(5).split('-').reverse().join('.')}</span><span>heute</span></div>
    </section>
    <section class="card">
      <h2>Meiste Credits, 30 Tage</h2>
      {#if o.topUsers30.length}
        <ul class="rows">
          {#each o.topUsers30 as u (u.id)}
            <li><a href="/admin/users?u={u.id}">{u.email}</a><span class="track"><i style:width="{(u.used / Math.max(1, o.topUsers30[0].used)) * 100}%"></i></span><b>{fmtNum(u.used)}</b></li>
          {/each}
        </ul>
      {:else}<p class="muted">Noch nichts verbraucht.</p>{/if}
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
  .hinweise {
    list-style: none;
    margin: 0 0 12px;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .hinweise li {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: var(--white);
    font-size: var(--p-schrift-13);
    color: var(--tinte);
  }
  .hinweise li.bad,
  .hinweise li.warn {
    background: var(--ui-warn-soft);
  }
  .hinweise i {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    flex-shrink: 0;
    background: var(--petrol-100);
  }
  .hinweise li.bad i {
    background: var(--sunrise-100);
  }
  .hinweise li.warn i {
    background: var(--sunrise-50, var(--sunrise-100));
  }
  .hinweise span {
    flex: 1;
    min-width: 0;
  }
  .hinweise a {
    flex-shrink: 0;
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
    gap: 12px;
    margin-bottom: 24px;
  }
  .tile,
  .card {
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: var(--white);
    padding: 12px 16px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    min-width: 0;
  }
  .l {
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
  }
  .v {
    font: var(--p-gewicht-betont) var(--p-schrift-28)/var(--p-zeile-titel) var(--font-family-mono);
    color: var(--tinte);
  }
  .s {
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
    gap: 12px;
  }
  h2 {
    margin: 0 0 12px;
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .h2row {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: 8px;
  }
  .seg {
    display: inline-flex;
    box-sizing: border-box;
    height: var(--h-bedien);
    border: 1px solid var(--linie);
    border-radius: var(--p-radius-bedien);
    overflow: hidden;
  }
  .seg button {
    all: unset;
    display: inline-flex;
    align-items: center;
    height: 100%;
    box-sizing: border-box;
    cursor: pointer;
    font-size: var(--p-schrift-12);
    padding: 2px 8px;
    color: var(--tinte-2);
  }
  .seg button.on {
    background: var(--zustand);
    color: var(--auf-zustand);
  }
  .seg button:focus-visible {
    outline: 2px solid var(--focus-ring-color);
  }
  a {
    color: var(--v-500);
  }
  .rows li a {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .bars {
    height: 120px;
    display: flex;
    align-items: flex-end;
    gap: 2px;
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
    font-size: var(--p-schrift-11);
    color: var(--tinte-2);
    margin-top: 4px;
  }
  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  .rows li {
    display: grid;
    grid-template-columns: minmax(80px, 140px) 1fr auto;
    align-items: center;
    gap: 12px;
    font-size: var(--p-schrift-13);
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
    border-radius: var(--p-radius-bedien);
    overflow: hidden;
  }
  .track i {
    display: block;
    height: 100%;
    background: var(--tinte);
  }
  b {
    font: var(--p-gewicht-betont) var(--p-schrift-12) var(--font-family-mono);
  }
  .muted {
    color: var(--tinte-2);
    font-size: var(--p-schrift-13);
    margin: 0;
  }
  .err {
    color: var(--tinte);
    padding-left: 8px;
    border-left: 2px solid var(--sunrise-100);
  }
</style>
