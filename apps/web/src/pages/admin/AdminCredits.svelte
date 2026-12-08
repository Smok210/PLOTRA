<script lang="ts">
  // Verwaltung · Credits: Verbrauch und Gutschriften (credit_ledger) für 7/30/90 Tage, Verbrauch je Tag und Zweck, Nutzer an der
  // Credit-Grenze (abgewiesene Buchungen, 461) und alle Buchungen mit Filter nach Nutzer und Zweck.
  import Button from '../../components/ui/Button.svelte';
  import Select from '../../components/ui/Select.svelte';
  import { adminApi, type AdminCreditRow, type AdminCredits } from '../../lib/api/admin';
  import { PLAN_LABEL, fmtAgo, fmtDateTime, fmtNum, reasonLabel } from './adminTypes';

  const SEITE = 50;
  const start = new URLSearchParams(location.search);
  const startTage = Number(start.get('days'));
  let days = $state<7 | 30 | 90>(startTage === 7 || startTage === 90 ? startTage : 30);
  let q = $state(start.get('q') ?? '');
  let reason = $state('');
  let data = $state<AdminCredits | null>(null);
  let rows = $state<AdminCreditRow[]>([]);
  let zwecke = $state<string[]>([]);
  let laedt = $state(false);
  let error = $state('');

  let lauf = 0;
  async function laden(mehr = false) {
    const nr = ++lauf;
    laedt = true;
    try {
      const r = await adminApi.credits({ days, q: q.trim() || undefined, reason: reason || undefined, limit: SEITE, offset: mehr ? rows.length : 0 });
      if (nr !== lauf) return;
      data = r;
      rows = mehr ? [...rows, ...r.rows] : r.rows;
      if (!reason) zwecke = r.byReason.map((g) => g.reason);
      error = '';
    } catch (e) {
      if (nr === lauf) error = e instanceof Error ? e.message : String(e);
    } finally {
      if (nr === lauf) laedt = false;
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    void days;
    void reason;
    const text = q;
    clearTimeout(timer);
    timer = setTimeout(() => void laden(), text ? 300 : 0);
    return () => clearTimeout(timer);
  });

  const tage = $derived.by(() => {
    if (!data) return [];
    const map = new Map(data.byDay.map((d) => [d.day, d.used]));
    return Array.from({ length: days }, (_, i) => {
      const day = new Date(Date.now() - (days - 1 - i) * 86400_000).toISOString().slice(0, 10);
      return { day, used: map.get(day) ?? 0 };
    });
  });
  const maxTag = $derived(Math.max(1, ...tage.map((d) => d.used)));
  const maxZweck = $derived(Math.max(1, ...(data?.byReason.map((g) => g.used) ?? [1])));
  const tag = (d: string) => d.slice(5).split('-').reverse().join('.');
</script>

<div class="leiste">
  <span class="seg" role="group" aria-label="Zeitraum">
    {#each [7, 30, 90] as const as d (d)}
      <button type="button" class:on={days === d} onclick={() => (days = d)}>{d} Tage</button>
    {/each}
  </span>
  <input type="search" bind:value={q} placeholder="Nutzer (E-Mail)" aria-label="Nutzer suchen" />
  <Select
    bind:value={reason}
    size="small"
    ariaLabel="Zweck"
    options={[{ value: '', label: 'Alle Zwecke' }, ...zwecke.map((z) => ({ value: z, label: reasonLabel(z) }))]}
  />
  {#if laedt}<span class="muted">Lädt …</span>{/if}
</div>

{#if error}<p class="err">{error}</p>{/if}

{#if data}
  <div class="tiles">
    <div class="tile"><span class="l">Verbraucht</span><span class="v">{fmtNum(data.summary.used)}</span><span class="s">von {fmtNum(data.summary.users)} {data.summary.users === 1 ? 'Nutzer' : 'Nutzern'}</span></div>
    <div class="tile"><span class="l">Gutgeschrieben</span><span class="v">{fmtNum(data.summary.granted)}</span><span class="s">Tarife, Anpassungen, Testguthaben</span></div>
    <div class="tile" class:warn={data.summary.denials > 0}>
      <span class="l">An der Grenze</span><span class="v">{fmtNum(data.summary.denialUsers)}</span>
      <span class="s">{fmtNum(data.summary.denials)} abgewiesene Buchungen</span>
    </div>
  </div>

  <div class="grid">
    <section class="card">
      <h2>Verbrauch je Tag</h2>
      <div class="bars" role="img" aria-label="Verbrauch je Tag" style:gap={days > 30 ? '1px' : '3px'}>
        {#each tage as d (d.day)}<span class="bar" style:height="{(d.used / maxTag) * 100}%" title="{tag(d.day)}: {fmtNum(d.used)}"></span>{/each}
      </div>
      <div class="axis"><span>{tage[0] ? tag(tage[0].day) : ''}</span><span>heute</span></div>
    </section>
    <section class="card">
      <h2>Nach Zweck</h2>
      <ul class="rows">
        {#each data.byReason as g (g.reason)}
          <li>
            <span>{reasonLabel(g.reason)}</span><span class="track"><i style:width="{(g.used / maxZweck) * 100}%"></i></span>
            <b>{g.used ? `−${fmtNum(g.used)}` : ''}{g.used && g.granted ? ' · ' : ''}{g.granted ? `+${fmtNum(g.granted)}` : ''}</b>
          </li>
        {:else}<li class="muted">Keine Buchungen.</li>{/each}
      </ul>
    </section>
  </div>

  {#if data.denials.length}
    <section class="card wide">
      <h2>An der Credit-Grenze</h2>
      <p class="muted">Wollten etwas berechnen und hatten keine Credits mehr – häufigste zuerst. Gute Kandidaten für ein Upgrade.</p>
      <table>
        <thead><tr><th>Nutzer</th><th>Tarif</th><th class="r">Abgewiesen</th><th>Wofür</th><th>Zuletzt</th></tr></thead>
        <tbody>
          {#each data.denials as d (d.userId)}
            <tr>
              <td><a href="/admin/users?u={d.userId}">{d.email ?? d.userId}</a></td>
              <td>{d.plan ? (PLAN_LABEL[d.plan] ?? d.plan) : '–'}</td>
              <td class="r mono">{fmtNum(d.n)}</td>
              <td>{d.reasons.map(reasonLabel).join(', ')}</td>
              <td title={fmtDateTime(d.last)}>{fmtAgo(d.last)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </section>
  {/if}

  <section class="card wide">
    <h2>Buchungen · {fmtNum(rows.length)} von {fmtNum(data.total)}</h2>
    {#if rows.length}
      <table>
        <thead><tr><th>Zeit</th><th>Nutzer</th><th>Zweck</th><th>Topf</th><th class="r">Credits</th></tr></thead>
        <tbody>
          {#each rows as r (r.id)}
            <tr>
              <td title={fmtDateTime(r.time)}>{fmtDateTime(r.time)}</td>
              <td><a href="/admin/users?u={r.userId}">{r.email ?? r.userId}</a></td>
              <td>{reasonLabel(r.reason)}</td>
              <td>{r.pool === 'free' ? 'Gratis' : 'Lizenz'}</td>
              <td class="r mono" class:plus={r.amount > 0}>{r.amount > 0 ? '+' : ''}{fmtNum(r.amount)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
      {#if rows.length < data.total}
        <div class="mehr"><Button variant="secondary" size="small" loading={laedt} onclick={() => laden(true)}>Weitere laden</Button></div>
      {/if}
    {:else}<p class="muted">Keine Buchungen in diesem Zeitraum{q || reason ? ' für diesen Filter' : ''}.</p>{/if}
  </section>
{:else if !error}<p class="muted">Lädt …</p>{/if}

<style>
  .leiste {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-bottom: 16px;
  }
  .leiste input {
    height: 32px;
    padding: 0 10px;
    border: 1px solid var(--linie);
    border-radius: var(--p-radius-bedien);
    background: var(--white);
    color: var(--tinte);
    font: inherit;
    font-size: var(--p-schrift-13);
  }
  .leiste input {
    min-width: 220px;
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
    padding: 6px 10px;
    color: var(--tinte-2);
  }
  .seg button.on {
    background: var(--zustand);
    color: var(--auf-zustand);
  }
  .seg button:focus-visible {
    outline: 2px solid var(--focus-ring-color);
  }
  .tiles {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
    gap: 12px;
    margin-bottom: 12px;
  }
  .tile,
  .card {
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: var(--white);
    padding: 12px 16px;
    min-width: 0;
  }
  .tile {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .tile.warn {
    background: var(--ui-warn-soft);
  }
  .card {
    overflow-x: auto;
  }
  .wide {
    margin-bottom: 12px;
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
    margin-bottom: 12px;
  }
  h2 {
    margin: 0 0 12px;
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .bars {
    height: 120px;
    display: flex;
    align-items: flex-end;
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
    grid-template-columns: minmax(80px, 160px) 1fr auto;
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
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--p-schrift-13);
    color: var(--tinte);
  }
  th {
    text-align: left;
    font-weight: var(--p-gewicht-betont);
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
    padding: 0 8px 8px 0;
    border-bottom: 1px solid var(--linie);
  }
  td {
    padding: 8px 8px 8px 0;
    border-bottom: 1px solid var(--frost-50);
  }
  td a {
    color: var(--v-500);
  }
  .r {
    text-align: right;
  }
  .mono {
    font-family: var(--font-family-mono);
    font-size: var(--p-schrift-12);
  }
  .plus {
    color: var(--ui-ok);
  }
  .mehr {
    display: flex;
    justify-content: center;
    margin-top: 12px;
  }
  .muted {
    color: var(--tinte-2);
    font-size: var(--p-schrift-13);
    margin: 0 0 8px;
  }
  .err {
    color: var(--tinte);
    padding-left: 8px;
    border-left: 2px solid var(--sunrise-100);
  }
</style>
