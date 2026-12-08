<script lang="ts">
  // Verwaltung · Newsletter: Abonnenten (Konten und Website, Double-Opt-in), Nachweis der Einwilligung, CSV der aktiven Abonnenten
  // mit persönlichem Abmeldelink für einen Newsletter-Dienst. Versendet wird aus der App nichts.
  import Button from '../../components/ui/Button.svelte';
  import { adminApi, type AdminNewsletter } from '../../lib/api/admin';
  import { notify } from '../../lib/stores/ui';
  import { PLAN_LABEL, fmtDateTime, fmtNum, saveFile } from './adminTypes';

  const STATUS = { active: 'Aktiv', pending: 'Unbestätigt', unsubscribed: 'Abgemeldet' } as const;
  const QUELLE: Record<string, string> = { signup: 'Registrierung', settings: 'Einstellungen', website: 'Website', altbestand: 'Bestand (Registrierung)' };

  let status = $state<'' | 'active' | 'pending' | 'unsubscribed'>('active');
  let q = $state('');
  let data = $state<AdminNewsletter | null>(null);
  let error = $state('');
  let exporting = $state(false);

  let lauf = 0;
  async function laden() {
    const nr = ++lauf;
    try {
      const r = await adminApi.newsletter({ status: status || undefined, q: q.trim() || undefined, limit: 200 });
      if (nr === lauf) {
        data = r;
        error = '';
      }
    } catch (e) {
      if (nr === lauf) error = e instanceof Error ? e.message : String(e);
    }
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => {
    void status;
    const text = q;
    clearTimeout(timer);
    timer = setTimeout(() => void laden(), text ? 300 : 0);
    return () => clearTimeout(timer);
  });

  async function exportCsv() {
    exporting = true;
    try {
      saveFile(`plotra-newsletter-${new Date().toISOString().slice(0, 10)}.csv`, await adminApi.newsletterCsv());
      notify.success('Export gespeichert (im Protokoll vermerkt).');
    } catch (e) {
      notify.error(e instanceof Error ? e.message : String(e));
    } finally {
      exporting = false;
    }
  }

  async function abmelden(id: string, email: string) {
    if (!confirm(`${email} vom Newsletter abmelden?`)) return;
    try {
      await adminApi.newsletterUnsubscribe(id);
      notify.success('Abgemeldet');
      await laden();
    } catch (e) {
      notify.error(e instanceof Error ? e.message : String(e));
    }
  }
</script>

{#if error}<p class="err">{error}</p>{/if}

{#if data}
  <div class="tiles">
    <div class="tile"><span class="l">Aktive Abonnenten</span><span class="v">{fmtNum(data.counts.active)}</span><span class="s">+{fmtNum(data.neu30)} in 30 Tagen bestätigt</span></div>
    <div class="tile"><span class="l">Unbestätigt</span><span class="v">{fmtNum(data.counts.pending)}</span><span class="s">warten auf Bestätigung, verfallen nach 30 Tagen</span></div>
    <div class="tile"><span class="l">Abgemeldet</span><span class="v">{fmtNum(data.counts.unsubscribed)}</span><span class="s">{fmtNum(data.ab30)} in den letzten 30 Tagen</span></div>
  </div>

  <section class="card hinweis">
    <div>
      <h2>Versand</h2>
      <p class="muted">
        Die App verschickt keinen Newsletter. Die CSV enthält alle aktiven Abonnenten mit Sprache und persönlichem Abmeldelink – für einen
        Newsletter-Dienst (z. B. Brevo, CleverReach) importieren und den Link aus der Spalte „Abmeldelink“ in jede Ausgabe setzen.
        Abmeldungen beim Dienst bitte hier nachtragen, Abmeldungen über den Link stehen automatisch hier.
      </p>
      {#if data.bySource.length}
        <p class="muted">Herkunft der Aktiven: {data.bySource.map((s) => `${QUELLE[s.source] ?? s.source} ${fmtNum(s.n)}`).join(' · ')}</p>
      {/if}
    </div>
    <Button variant="secondary" size="small" icon="download" loading={exporting} onclick={exportCsv}>CSV der Aktiven</Button>
  </section>

  <div class="leiste">
    <span class="seg" role="group" aria-label="Status">
      {#each [['active', 'Aktiv'], ['pending', 'Unbestätigt'], ['unsubscribed', 'Abgemeldet'], ['', 'Alle']] as [k, label] (k)}
        <button type="button" class:on={status === k} onclick={() => (status = k as typeof status)}>{label}</button>
      {/each}
    </span>
    <input type="search" bind:value={q} placeholder="E-Mail suchen" aria-label="Abonnenten nach E-Mail suchen" />
  </div>

  <section class="card">
    {#if data.rows.length}
      <table>
        <thead><tr><th>E-Mail</th><th>Status</th><th>Quelle</th><th>Sprache</th><th>Einwilligung</th><th>Bestätigt / abgemeldet</th><th></th></tr></thead>
        <tbody>
          {#each data.rows as r (r.id)}
            <tr>
              <td>
                {#if r.userId}<a href="/admin/users?u={r.userId}">{r.email}</a>{:else}{r.email}{/if}
                {#if r.plan}<span class="muted"> · {PLAN_LABEL[r.plan] ?? r.plan}</span>{/if}
              </td>
              <td><span class="tag {r.status}">{STATUS[r.status]}</span></td>
              <td>{QUELLE[r.source] ?? r.source}</td>
              <td>{r.lang.toUpperCase()}</td>
              <td>{fmtDateTime(r.consentAt)}</td>
              <td>{r.status === 'unsubscribed' ? fmtDateTime(r.unsubscribedAt) : fmtDateTime(r.confirmedAt)}</td>
              <td class="r">{#if r.status !== 'unsubscribed'}<button type="button" class="linkbtn" onclick={() => abmelden(r.id, r.email)}>abmelden</button>{/if}</td>
            </tr>
          {/each}
        </tbody>
      </table>
      {#if data.total > data.rows.length}<p class="muted klein">{fmtNum(data.rows.length)} von {fmtNum(data.total)} – Suche eingrenzen.</p>{/if}
    {:else}<p class="muted">Keine Einträge{q ? ' für diese Suche' : ''}.</p>{/if}
  </section>
{:else if !error}<p class="muted">Lädt …</p>{/if}

<style>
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
  .card {
    margin-bottom: 12px;
    overflow-x: auto;
  }
  .hinweis {
    display: flex;
    gap: 16px;
    align-items: flex-start;
    justify-content: space-between;
    flex-wrap: wrap;
  }
  .hinweis > div {
    flex: 1;
    min-width: 260px;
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
    margin: 0 0 8px;
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .leiste {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
    margin-bottom: 12px;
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
    white-space: nowrap;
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
  .tag {
    font-size: var(--p-schrift-11);
    padding: 2px 6px;
    border-radius: var(--p-radius-bedien);
    background: var(--frost-50);
    white-space: nowrap;
  }
  .tag.active {
    background: var(--v-50);
  }
  .tag.pending {
    background: var(--ui-warn-soft);
  }
  .linkbtn {
    all: unset;
    cursor: pointer;
    color: var(--v-500);
    text-decoration: underline;
  }
  .linkbtn:focus-visible {
    outline: 2px solid var(--focus-ring-color);
  }
  .muted {
    color: var(--tinte-2);
    font-size: var(--p-schrift-13);
    margin: 0 0 8px;
    line-height: var(--p-zeile-text);
  }
  .klein {
    font-size: var(--p-schrift-12);
    margin-top: 8px;
  }
  .err {
    color: var(--tinte);
    padding-left: 8px;
    border-left: 2px solid var(--sunrise-100);
  }
</style>
