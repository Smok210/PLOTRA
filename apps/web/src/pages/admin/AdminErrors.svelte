<script lang="ts">
  // Verwaltung · Serverfehler: unerwartete Fehler der API (Antwort 500), dauerhaft abgelegt (lib/serverErrors.ts der API).
  // Oben gruppiert nach Meldung und Pfad (häufigste zuerst), darunter die neuesten einzeln mit Stack zum Aufklappen.
  import Button from '../../components/ui/Button.svelte';
  import { adminApi, type AdminErrors } from '../../lib/api/admin';
  import { notify } from '../../lib/stores/ui';
  import { fmtAgo, fmtDateTime, fmtNum } from './adminTypes';

  let days = $state<1 | 7 | 30>(7);
  let data = $state<AdminErrors | null>(null);
  let error = $state('');
  let busy = $state(false);

  async function laden() {
    try {
      data = await adminApi.errors(days);
      error = '';
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
  $effect(() => {
    void days;
    void laden();
    const t = setInterval(() => void laden(), 60_000);
    return () => clearInterval(t);
  });

  async function leeren() {
    if (!confirm('Alle abgelegten Serverfehler löschen? Das lässt sich nicht rückgängig machen.')) return;
    busy = true;
    try {
      const r = await adminApi.clearErrors();
      notify.success(`${r.deleted} Einträge gelöscht.`);
      await laden();
    } catch (e) {
      notify.error(e instanceof Error ? e.message : String(e));
    } finally {
      busy = false;
    }
  }
</script>

<div class="leiste">
  <span class="seg" role="group" aria-label="Zeitraum">
    {#each [1, 7, 30] as const as d (d)}
      <button type="button" class:on={days === d} onclick={() => (days = d)}>{d === 1 ? '24 Std.' : `${d} Tage`}</button>
    {/each}
  </span>
  {#if data?.total}
    <Button variant="ghost" size="small" icon="trash" loading={busy} onclick={leeren}>Alle löschen</Button>
  {/if}
</div>

{#if error}<p class="err">{error}</p>{/if}

{#if data}
  <div class="tiles">
    <div class="tile" class:warn={data.count24 > 0}>
      <span class="l">Letzte 24 Stunden</span><span class="v">{fmtNum(data.count24)}</span><span class="s">{data.count24 ? 'unerwartete Fehler' : 'keine Fehler'}</span>
    </div>
    <div class="tile">
      <span class="l">Im Zeitraum</span><span class="v">{fmtNum(data.total)}</span><span class="s">in {fmtNum(data.groups.length)} {data.groups.length === 1 ? 'Gruppe' : 'Gruppen'}</span>
    </div>
  </div>

  {#if data.total === 0}
    <p class="muted">Keine Serverfehler {days === 1 ? 'in den letzten 24 Stunden' : `in den letzten ${days} Tagen`}.</p>
  {:else}
    <section class="card">
      <h2>Häufigste</h2>
      <table>
        <thead><tr><th class="r">Anzahl</th><th>Meldung</th><th>Pfad</th><th>Zuletzt</th><th class="r">Nutzer</th></tr></thead>
        <tbody>
          {#each data.groups as g (g.message + g.method + g.path)}
            <tr>
              <td class="r mono">{fmtNum(g.n)}</td>
              <td class="msg">{g.message}</td>
              <td class="mono">{g.method} {g.path}</td>
              <td title={fmtDateTime(g.last)}>{fmtAgo(g.last)}</td>
              <td class="r">{fmtNum(g.users)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </section>

    <section class="card">
      <h2>Neueste</h2>
      <ul class="liste">
        {#each data.rows as r (r.id)}
          <li>
            <details>
              <summary>
                <span class="zeit" title={fmtDateTime(r.time)}>{fmtAgo(r.time)}</span>
                <span class="mono pfad">{r.method} {r.path}</span>
                <span class="msg">{r.message}</span>
              </summary>
              <dl>
                <dt>Zeit</dt><dd>{fmtDateTime(r.time)}</dd>
                <dt>Nutzer</dt><dd>{#if r.userId}<a href="/admin/users?u={r.userId}">{r.email ?? r.userId}</a>{:else}–{/if}</dd>
                <dt>Stand</dt><dd class="mono">{r.revision ?? '–'}</dd>
              </dl>
              {#if r.stack}<pre>{r.stack}</pre>{/if}
            </details>
          </li>
        {/each}
      </ul>
    </section>
  {/if}
  <p class="muted small">Pfade ohne Abfrage, IDs als :id. Es bleiben die letzten 2000 Fehler; aktualisiert sich jede Minute.</p>
{:else if !error}<p class="muted">Lädt …</p>{/if}

<style>
  .leiste {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 16px;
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
    margin-bottom: 12px;
    overflow-x: auto;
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
  h2 {
    margin: 0 0 12px;
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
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
    vertical-align: top;
  }
  .r {
    text-align: right;
  }
  .mono {
    font-family: var(--font-family-mono);
    font-size: var(--p-schrift-12);
  }
  .msg {
    overflow-wrap: anywhere;
  }
  .liste {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .liste li {
    border-bottom: 1px solid var(--frost-50);
  }
  summary {
    display: grid;
    grid-template-columns: 90px minmax(140px, 260px) 1fr;
    gap: 12px;
    padding: 8px 0;
    font-size: var(--p-schrift-13);
    color: var(--tinte);
    cursor: pointer;
  }
  summary .pfad {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .zeit {
    color: var(--tinte-2);
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 4px 12px;
    margin: 4px 0 8px;
    font-size: var(--p-schrift-12);
  }
  dt {
    color: var(--tinte-2);
  }
  dd {
    margin: 0;
  }
  dd a {
    color: var(--v-500);
  }
  pre {
    margin: 0 0 12px;
    padding: 12px 12px;
    border-radius: var(--p-radius-flaeche);
    background: var(--frost-25);
    font: var(--p-schrift-11)/var(--p-zeile-text) var(--font-family-mono);
    color: var(--tinte);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    max-height: 320px;
    overflow: auto;
  }
  .muted {
    color: var(--tinte-2);
    font-size: var(--p-schrift-13);
    margin: 0;
  }
  .small {
    font-size: var(--p-schrift-12);
    margin-top: 4px;
  }
  .err {
    color: var(--tinte);
    padding-left: 8px;
    border-left: 2px solid var(--sunrise-100);
  }
  @media (max-width: 640px) {
    summary {
      grid-template-columns: 1fr;
      gap: 2px;
    }
  }
</style>
