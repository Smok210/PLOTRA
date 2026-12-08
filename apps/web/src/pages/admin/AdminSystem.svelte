<script lang="ts">
  // Verwaltung · System: Dienste, ausgerollter Stand, Prozess, Speicher, Datenbestand und Sicherungen (mit „Jetzt sichern“).
  // Aktualisiert sich alle 30 s, solange der Abschnitt offen ist.
  import Button from '../../components/ui/Button.svelte';
  import { adminApi, type AdminBackup, type AdminMetrics, type AdminSystem } from '../../lib/api/admin';
  import { notify } from '../../lib/stores/ui';
  import { fmtAgo, fmtBytes, fmtDateTime, fmtDuration, fmtNum } from './adminTypes';

  let s = $state<AdminSystem | null>(null);
  let backups = $state<AdminBackup[]>([]);
  let metrics = $state<AdminMetrics | null>(null);
  let mailBusy = $state(false);
  async function testmail() {
    mailBusy = true;
    try {
      const r = await adminApi.mailTest();
      if (r.ok) notify.success(`Testmail an ${r.to} verschickt (Absender ${r.from}).`);
      else notify.error(r.error ?? 'Testmail nicht verschickt.');
    } catch (e) {
      notify.error(e instanceof Error ? e.message : String(e));
    } finally {
      mailBusy = false;
    }
  }
  let sortierung = $state<'zeit' | 'p95' | 'n'>('zeit');
  const endpunkte = $derived(
    metrics ? [...metrics.rows].sort((a, b) => (sortierung === 'p95' ? b.p95 - a.p95 : sortierung === 'n' ? b.n - a.n : b.totalMs - a.totalMs)).slice(0, 15) : []
  );
  const maxMinute = $derived(Math.max(1, ...(metrics?.perMinute ?? [1])));
  const ms = (v: number) => (v >= 1000 ? `${(v / 1000).toLocaleString('de-DE', { maximumFractionDigits: 1 })} s` : `${Math.round(v)} ms`);
  let busy = $state(false);
  let error = $state('');
  async function laden() {
    try {
      const [a, b, m] = await Promise.all([adminApi.system(), adminApi.backups(), adminApi.metrics().catch(() => null)]);
      s = a;
      backups = b.backups;
      metrics = m;
      error = '';
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
  $effect(() => {
    void laden();
    const t = setInterval(() => void laden(), 30_000);
    return () => clearInterval(t);
  });
  async function sichern() {
    busy = true;
    try {
      backups = (await adminApi.backupNow()).backups;
      notify.success('Sicherung erstellt');
      void laden();
    } catch (e) {
      notify.error(e instanceof Error ? e.message : String(e));
    } finally {
      busy = false;
    }
  }
  const TABLES: Record<string, string> = {
    users: 'Nutzer',
    projects: 'Projekte',
    variants: 'Varianten',
    renders: 'Renderings',
    files: 'Dateien',
    sessionsOpen: 'Offene Sitzungen',
    shareLinks: 'Aktive Freigaben',
    floorplanCache: 'Grundrisse im Speicher'
  };
  const zensus = (st: string) => ({ ok: 'verbunden', 'not-configured': 'nicht eingerichtet', unchecked: 'noch nicht geprüft', error: 'Fehler' })[st] ?? st;
  const backupAlt = $derived(s?.backups.latest ? (Date.now() - new Date(s.backups.latest.time).getTime()) / 3600_000 : null);
  const diskUsed = $derived(s?.storage.disk ? 1 - s.storage.disk.free / s.storage.disk.total : 0);
</script>

{#if error}<p class="err">{error}</p>{/if}
{#if s}
  <div class="grid">
    <section class="card">
      <h2>Dienste</h2>
      <ul class="status">
        <li><i class:ok={s.services.engine} class:bad={!s.services.engine}></i>Baukörper-Engine<span>{s.services.engine ? 'bereit' : 'fehlt'}</span></li>
        <li><i class:ok={s.services.floorplan} class:bad={!s.services.floorplan}></i>Grundrissgenerator<span>{s.services.floorplan ? 'bereit' : 'fehlt'}</span></li>
        <li><i class:ok={s.services.floorplanQueue === 0} class:warn={s.services.floorplanQueue > 0}></i>Warteschlange Grundrisse<span>{fmtNum(s.services.floorplanQueue)}</span></li>
        <li><i class:ok={!!s.services.enginePool} class:warn={!s.services.enginePool}></i>Rechen-Pool<span>{s.services.enginePool ? `${s.services.enginePool.size} Prozesse` : 'aus'}</span></li>
        <li><i class:ok={s.services.zensusDb.state === 'ok'} class:warn={s.services.zensusDb.state !== 'ok'}></i>Zensus-Datenbank<span>{zensus(s.services.zensusDb.state)}</span></li>
        <li>
          <i class:ok={s.services.mail} class:bad={!s.services.mail}></i>Mailversand<span>{s.services.mail ? 'eingerichtet' : 'nicht eingerichtet'}</span>
          <button type="button" class="mini" disabled={mailBusy} onclick={testmail}>{mailBusy ? 'Sendet …' : 'Testmail'}</button>
        </li>
        <li>
          <i class:ok={!s.services.errors24} class:warn={!!s.services.errors24}></i><a href="/admin/errors">Serverfehler, 24 Std.</a><span>{fmtNum(s.services.errors24 ?? 0)}</span>
        </li>
      </ul>
    </section>

    <section class="card">
      <h2>Server</h2>
      <dl>
        <dt>Ausgerollter Stand</dt><dd class="mono">{s.revision ?? '–'}</dd>
        <dt>Läuft seit</dt><dd>{fmtDuration(s.process.uptimeSec)}</dd>
        <dt>Node.js</dt><dd class="mono">{s.process.node}</dd>
        <dt>Speicher API</dt><dd>{fmtBytes(s.process.rss)} (Heap {fmtBytes(s.process.heapUsed)})</dd>
        <dt>Last (1/5/15 Min.)</dt><dd class="mono">{s.process.load.map((l) => l.toFixed(2)).join(' / ')} · {s.process.cpus} Kerne</dd>
        <dt>Arbeitsspeicher frei</dt><dd>{fmtBytes(s.process.hostMemory.free)} von {fmtBytes(s.process.hostMemory.total)}</dd>
      </dl>
    </section>

    <section class="card">
      <h2>Speicher</h2>
      <dl>
        <dt>Datenbank</dt><dd>{fmtBytes(s.storage.db.bytes)}{#if s.storage.db.wal}&nbsp;+ {fmtBytes(s.storage.db.wal)} Protokoll{/if}</dd>
        <dt>Dateien</dt><dd>{fmtBytes(s.storage.files.bytes)} · {fmtNum(s.storage.files.files)}{s.storage.files.partial ? '+' : ''} Dateien</dd>
        {#if s.storage.disk}
          <dt>Datenträger</dt>
          <dd>
            {fmtBytes(s.storage.disk.free)} frei von {fmtBytes(s.storage.disk.total)}
            <span class="bar" class:voll={diskUsed > 0.85}><i style:width="{diskUsed * 100}%"></i></span>
          </dd>
        {/if}
      </dl>
    </section>

    <section class="card">
      <h2>Datenbestand</h2>
      <dl>
        {#each Object.entries(s.tables) as [k, v] (k)}<dt>{TABLES[k] ?? k}</dt><dd class="mono">{fmtNum(v)}</dd>{/each}
      </dl>
    </section>
  </div>

  {#if metrics}
    <section class="card wide">
      <div class="head">
        <div>
          <h2>Anfragen an die API, letzte Stunde</h2>
          <p class="muted">
            {fmtNum(metrics.total)} Anfragen · {fmtNum(metrics.errors4xx)} mit 4xx ·
            <span class:warnTxt={metrics.errors5xx > 0}>{fmtNum(metrics.errors5xx)} mit 5xx</span> · gemessen seit {fmtAgo(metrics.since)} (Neustart leert die Werte)
          </p>
        </div>
        <span class="seg" role="group" aria-label="Sortierung">
          <button type="button" class:on={sortierung === 'zeit'} onclick={() => (sortierung = 'zeit')}>Gesamtzeit</button>
          <button type="button" class:on={sortierung === 'p95'} onclick={() => (sortierung = 'p95')}>Langsamste</button>
          <button type="button" class:on={sortierung === 'n'} onclick={() => (sortierung = 'n')}>Häufigste</button>
        </span>
      </div>
      <div class="minuten" role="img" aria-label="Anfragen je Minute">
        {#each metrics.perMinute as n, i (i)}<span style:height="{(n / maxMinute) * 100}%" title="vor {59 - i} Min.: {n}"></span>{/each}
      </div>
      {#if endpunkte.length}
        <table>
          <thead><tr><th>Endpunkt</th><th class="r">Anzahl</th><th class="r">Median</th><th class="r">95 %</th><th class="r">Max</th><th class="r">4xx</th><th class="r">5xx</th></tr></thead>
          <tbody>
            {#each endpunkte as e (e.key)}
              <tr>
                <td class="mono">{e.key}</td><td class="r mono">{fmtNum(e.n)}</td><td class="r mono">{ms(e.p50)}</td>
                <td class="r mono" class:warnTxt={e.p95 > 2000}>{ms(e.p95)}</td><td class="r mono">{ms(e.max)}</td>
                <td class="r mono">{e.s4xx || ''}</td><td class="r mono" class:warnTxt={e.s5xx > 0}>{e.s5xx || ''}</td>
              </tr>
            {/each}
          </tbody>
        </table>
      {:else}<p class="muted">Noch keine Anfragen gemessen.</p>{/if}
    </section>
  {/if}

  <section class="card wide">
    <div class="head">
      <div>
        <h2>Sicherungen</h2>
        <p class="muted">
          Nächtlich um 3:15 Uhr und auf Knopfdruck; die letzten 14 Stände bleiben.
          {#if backupAlt !== null && backupAlt > 26}<b class="warnTxt">Letzte Sicherung ist älter als einen Tag.</b>{/if}
        </p>
      </div>
      <Button variant="secondary" size="small" icon="download" loading={busy} onclick={sichern}>Jetzt sichern</Button>
    </div>
    {#if backups.length}
      <table>
        <thead><tr><th>Stand</th><th>Datei</th><th class="r">Größe</th></tr></thead>
        <tbody>
          {#each backups as b (b.name)}
            <tr><td>{fmtDateTime(b.time)} <span class="muted">({fmtAgo(b.time)})</span></td><td class="mono">{b.name}</td><td class="r mono">{fmtBytes(b.bytes)}</td></tr>
          {/each}
        </tbody>
      </table>
    {:else}<p class="muted">Keine Sicherungen gefunden.</p>{/if}
  </section>
  <p class="muted small">Stand {fmtDateTime(s.time)} · aktualisiert sich alle 30 Sekunden.</p>
{:else if !error}<p class="muted">Lädt …</p>{/if}

<style>
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(300px, 1fr));
    gap: 12px;
    margin-bottom: 12px;
  }
  .card {
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: var(--white);
    padding: 12px 16px;
    min-width: 0;
    /* breite Tabellen (Leistungsdaten, Sicherungen) scrollen in der Karte statt die Seite zu verbreitern */
    overflow-x: auto;
  }
  .wide {
    margin-bottom: 12px;
  }
  .minuten {
    height: 48px;
    display: flex;
    align-items: flex-end;
    gap: 1px;
    margin: 4px 0 12px;
  }
  .minuten span {
    flex: 1;
    min-height: 1px;
    background: var(--tinte);
    border-radius: 1px 1px 0 0;
  }
  .seg {
    display: inline-flex;
    box-sizing: border-box;
    height: var(--h-bedien);
    border: 1px solid var(--linie);
    border-radius: var(--p-radius-bedien);
    overflow: hidden;
    flex-shrink: 0;
  }
  .seg button {
    all: unset;
    display: inline-flex;
    align-items: center;
    height: 100%;
    box-sizing: border-box;
    cursor: pointer;
    font-size: var(--p-schrift-12);
    padding: 4px 8px;
    color: var(--tinte-2);
  }
  .seg button.on {
    background: var(--zustand);
    color: var(--auf-zustand);
  }
  .seg button:focus-visible {
    outline: 2px solid var(--focus-ring-color);
  }
  h2 {
    margin: 0 0 12px;
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .status {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
    font-size: var(--p-schrift-13);
    color: var(--tinte);
  }
  .status li {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .mini {
    all: unset;
    cursor: pointer;
    font-size: var(--p-schrift-12);
    padding: 1px 6px;
    border: 1px solid var(--linie);
    border-radius: var(--p-radius-bedien);
    color: var(--tinte);
  }
  .mini:disabled {
    opacity: 0.6;
    cursor: default;
  }
  .mini:focus-visible {
    outline: 2px solid var(--focus-ring-color);
  }
  .status span {
    margin-left: auto;
    color: var(--tinte-2);
    font-size: var(--p-schrift-13);
  }
  .status i {
    width: 8px;
    height: 8px;
    border-radius: 50%;
    background: var(--fog-75);
    flex-shrink: 0;
  }
  .status a {
    color: inherit;
  }
  .status i.ok {
    background: var(--petrol-100);
  }
  .status i.warn {
    background: var(--sunrise-50, var(--sunrise-100));
  }
  .status i.bad {
    background: var(--sunrise-100);
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 8px 12px;
    margin: 0;
    font-size: var(--p-schrift-13);
  }
  dt {
    color: var(--tinte-2);
  }
  dd {
    margin: 0;
    color: var(--tinte);
    text-align: right;
    overflow-wrap: anywhere;
  }
  .mono {
    font-family: var(--font-family-mono);
    font-size: var(--p-schrift-12);
  }
  .bar {
    display: block;
    height: 6px;
    margin-top: 4px;
    border-radius: var(--p-radius-bedien);
    background: var(--frost-50);
    overflow: hidden;
  }
  .bar i {
    display: block;
    height: 100%;
    background: var(--tinte);
  }
  .bar.voll i {
    background: var(--sunrise-100);
  }
  .head {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 12px;
    margin-bottom: 8px;
  }
  .head h2 {
    margin-bottom: 2px;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--p-schrift-13);
  }
  th {
    text-align: left;
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte-2);
    font-size: var(--p-schrift-12);
    padding: 8px 8px;
    border-bottom: 1px solid var(--linie);
  }
  td {
    padding: 8px 8px;
    border-bottom: 1px solid var(--linie-2, var(--linie));
    color: var(--tinte);
  }
  .r {
    text-align: right;
  }
  .muted {
    color: var(--tinte-2);
    font-size: var(--p-schrift-12);
    margin: 0;
  }
  .small {
    font-size: var(--p-schrift-12);
  }
  .warnTxt {
    color: var(--graphite-100);
    font-weight: var(--p-gewicht-betont);
  }
  .err {
    color: var(--tinte);
    padding-left: 8px;
    border-left: 2px solid var(--sunrise-100);
  }
</style>
