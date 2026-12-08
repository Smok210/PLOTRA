<script lang="ts">
  // Verwaltung · Anfragen: Demo-Anfragen (Seite /book-demo) und Business-Anfragen (Tarife). Offene zuerst; mit Notiz als erledigt
  // markieren, bei Bedarf wieder öffnen. Jede Änderung steht im Protokoll.
  import Button from '../../components/ui/Button.svelte';
  import { adminApi, type AdminContactRequest, type AdminContactRequests } from '../../lib/api/admin';
  import { notify } from '../../lib/stores/ui';
  import { PLAN_LABEL, fmtAgo, fmtDateTime } from './adminTypes';

  let filter = $state<'new' | 'all'>('new');
  let data = $state<AdminContactRequests | null>(null);
  let error = $state('');
  let notes = $state<Record<string, string>>({});
  let busy = $state<string | null>(null);

  async function laden() {
    try {
      data = await adminApi.requests(filter === 'new' ? 'new' : undefined);
      error = '';
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
  $effect(() => {
    void filter;
    void laden();
  });

  async function setzen(r: AdminContactRequest, status: 'new' | 'done') {
    busy = r.id;
    try {
      const note = notes[r.id];
      await adminApi.updateRequest(r.id, { status, ...(note !== undefined && note !== (r.note ?? '') ? { note } : {}) });
      notify.success(status === 'done' ? 'Als erledigt markiert.' : 'Wieder geöffnet.');
      await laden();
    } catch (e) {
      notify.error(e instanceof Error ? e.message : String(e));
    } finally {
      busy = null;
    }
  }

  const ART = { demo: 'Demo', enterprise: 'Business-Tarif' } as const;
</script>

<div class="leiste">
  <span class="seg" role="group" aria-label="Filter">
    <button type="button" class:on={filter === 'new'} onclick={() => (filter = 'new')}>Offen{data ? ` (${data.open})` : ''}</button>
    <button type="button" class:on={filter === 'all'} onclick={() => (filter = 'all')}>Alle</button>
  </span>
  <span class="muted">Neue Anfragen gehen zusätzlich per Mail an die Kontaktadresse (MAIL_CONTACT).</span>
</div>

{#if error}<p class="err">{error}</p>{/if}

{#if data}
  {#if data.requests.length}
    <ul class="liste">
      {#each data.requests as r (r.id)}
        <li class:erledigt={r.status === 'done'}>
          <div class="kopf">
            <span class="art">{ART[r.kind] ?? r.kind}</span>
            <strong>{r.name ?? r.email}</strong>
            {#if r.company}<span class="firma">{r.company}</span>{/if}
            <span class="zeit" title={fmtDateTime(r.created)}>{fmtAgo(r.created)}</span>
          </div>
          <dl>
            <dt>E-Mail</dt>
            <dd>
              <a href="mailto:{r.email}?subject={encodeURIComponent(r.kind === 'demo' ? 'Ihre Demo-Anfrage bei PLOTRA' : 'Ihre Anfrage zum Business-Tarif')}">{r.email}</a>
              {#if r.userId}· <a href="/admin/users?u={r.userId}">Konto</a>{/if}
              {#if r.plan}<span class="muted">· {PLAN_LABEL[r.plan] ?? r.plan}</span>{/if}
            </dd>
            {#if r.phone}<dt>Telefon</dt><dd><a href="tel:{r.phone.replace(/[^\d+]/g, '')}">{r.phone}</a></dd>{/if}
            {#if r.preferred}<dt>Wunschtermin</dt><dd>{r.preferred}</dd>{/if}
            {#if r.message}<dt>Nachricht</dt><dd class="nachricht">{r.message}</dd>{/if}
            {#if r.status === 'done'}<dt>Erledigt</dt><dd>{fmtDateTime(r.handled)}{r.handledBy ? ` von ${r.handledBy}` : ''}</dd>{/if}
          </dl>
          <div class="aktion">
            <textarea
              aria-label="Interne Notiz zur Anfrage"
              rows="2"
              maxlength="2000"
              placeholder="Interne Notiz, z. B. Termin vereinbart am …"
              value={notes[r.id] ?? r.note ?? ''}
              oninput={(e) => (notes[r.id] = e.currentTarget.value)}
            ></textarea>
            {#if r.status === 'new'}
              <Button variant="primary" size="small" icon="check" loading={busy === r.id} onclick={() => setzen(r, 'done')}>Erledigt</Button>
            {:else}
              <Button variant="secondary" size="small" loading={busy === r.id} onclick={() => setzen(r, 'new')}>Wieder öffnen</Button>
            {/if}
          </div>
        </li>
      {/each}
    </ul>
  {:else}
    <p class="muted">{filter === 'new' ? 'Keine offenen Anfragen.' : 'Noch keine Anfragen.'}</p>
  {/if}
{:else if !error}<p class="muted">Lädt …</p>{/if}

<style>
  .leiste {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 12px;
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
  .liste {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 12px;
    max-width: 900px;
  }
  .liste li {
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: var(--white);
    padding: 12px 16px;
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  .liste li.erledigt {
    background: var(--frost-10);
  }
  .kopf {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 8px;
    font-size: var(--p-schrift-13);
    color: var(--tinte);
  }
  .art {
    font-size: var(--p-schrift-11);
    padding: 2px 6px;
    border-radius: var(--p-radius-bedien);
    background: var(--v-50);
    color: var(--tinte);
  }
  .firma {
    color: var(--tinte-2);
  }
  .zeit {
    margin-left: auto;
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
  }
  dl {
    display: grid;
    grid-template-columns: 110px 1fr;
    gap: 4px 12px;
    margin: 0;
    font-size: var(--p-schrift-13);
  }
  dt {
    color: var(--tinte-2);
  }
  dd {
    margin: 0;
    color: var(--tinte);
    overflow-wrap: anywhere;
  }
  dd a {
    color: var(--v-500);
  }
  .nachricht {
    white-space: pre-wrap;
    line-height: var(--p-zeile-text);
  }
  .aktion {
    display: flex;
    align-items: flex-end;
    gap: 8px;
  }
  textarea {
    flex: 1;
    min-width: 0;
    padding: 6px 10px;
    border: 1px solid var(--linie);
    border-radius: var(--p-radius-bedien);
    background: var(--white);
    color: var(--tinte);
    font: inherit;
    font-size: var(--p-schrift-13);
    resize: vertical;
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
  @media (max-width: 640px) {
    dl {
      grid-template-columns: 1fr;
    }
    .aktion {
      flex-direction: column;
      align-items: stretch;
    }
  }
</style>
