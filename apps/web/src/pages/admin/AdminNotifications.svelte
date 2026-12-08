<script lang="ts">
  // Verwaltung · Mitteilungen: Banner oben in der App für alle angemeldeten Nutzer (Wartung, Störung, Neuigkeit). Optional mit
  // Beginn und Ende; Änderungen erscheinen sofort in allen offenen Sitzungen (Echtzeit-Ereignis onNotificationsChanged).
  import Button from '../../components/ui/Button.svelte';
  import Select from '../../components/ui/Select.svelte';
  import { adminApi, type AdminNotification, type NotificationAudience, type NotificationInput } from '../../lib/api/admin';
  import { notify } from '../../lib/stores/ui';
  import { LEVEL_LABEL, fmtDateTime } from './adminTypes';

  let list = $state<AdminNotification[] | null>(null);
  $effect(() => {
    adminApi.notifications().then((r) => (list = r.notifications), (e) => notify.error(e instanceof Error ? e.message : String(e)));
  });

  type Draft = { level: NotificationInput['level']; message: string; from: string; until: string; audience: NotificationAudience };
  const leer = (): Draft => ({ level: 'INFO', message: '', from: '', until: '', audience: 'all' });
  const ZIELGRUPPE: Record<NotificationAudience, string> = { all: 'Alle Nutzer', free: 'Nur Gratis', trial: 'Nur Studio-Test', paid: 'Nur zahlende Kunden' };
  let draft = $state<Draft>(leer());
  let editId = $state<string | null>(null);
  let busy = $state(false);
  let fehler = $state('');

  /** ISO → Wert für <input type="datetime-local"> in Ortszeit */
  const lokal = (iso: string | null) => {
    if (!iso) return '';
    const d = new Date(iso);
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  const iso = (v: string) => (v ? new Date(v).toISOString() : null);

  function bearbeiten(n: AdminNotification) {
    editId = n.id;
    draft = { level: n.level, message: n.message, from: lokal(n.activeFrom), until: lokal(n.activeUntil), audience: n.audience ?? 'all' };
    fehler = '';
  }
  function abbrechen() {
    editId = null;
    draft = leer();
    fehler = '';
  }
  async function speichern() {
    if (!draft.message.trim()) return (fehler = 'Text eingeben');
    if (draft.from && draft.until && iso(draft.until)! <= iso(draft.from)!) return (fehler = 'Das Ende muss nach dem Beginn liegen');
    busy = true;
    fehler = '';
    const body: NotificationInput = { level: draft.level, message: draft.message.trim(), activeFrom: iso(draft.from), activeUntil: iso(draft.until), audience: draft.audience };
    try {
      list = (editId ? await adminApi.updateNotification(editId, body) : await adminApi.createNotification(body)).notifications;
      notify.success(editId ? 'Mitteilung geändert' : 'Mitteilung veröffentlicht');
      abbrechen();
    } catch (e) {
      fehler = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
    }
  }
  async function beenden(n: AdminNotification) {
    try {
      list = (await adminApi.updateNotification(n.id, { activeUntil: new Date().toISOString() })).notifications;
    } catch (e) {
      notify.error(e instanceof Error ? e.message : String(e));
    }
  }
  async function loeschen(n: AdminNotification) {
    if (!confirm('Mitteilung löschen?')) return;
    try {
      list = (await adminApi.deleteNotification(n.id)).notifications;
      if (editId === n.id) abbrechen();
    } catch (e) {
      notify.error(e instanceof Error ? e.message : String(e));
    }
  }
  const STATE: Record<string, string> = { active: 'sichtbar', scheduled: 'geplant', ended: 'beendet' };
</script>

<section class="card form">
  <h2>{editId ? 'Mitteilung ändern' : 'Neue Mitteilung'}</h2>
  <div class="row">
    <label class="lvl"><span>Art</span>
      <Select ariaLabel="Art" value={draft.level} options={[{ value: 'INFO', label: 'Hinweis' }, { value: 'WARNING', label: 'Warnung' }, { value: 'ERROR', label: 'Störung' }]} onchange={(v) => (draft.level = v as Draft['level'])} />
    </label>
    <label class="lvl"><span>Für</span>
      <Select ariaLabel="Zielgruppe" value={draft.audience} options={(Object.keys(ZIELGRUPPE) as NotificationAudience[]).map((k) => ({ value: k, label: ZIELGRUPPE[k] }))} onchange={(v) => (draft.audience = v as NotificationAudience)} />
    </label>
    <label><span>Beginn (leer = sofort)</span><input class="in" type="datetime-local" bind:value={draft.from} /></label>
    <label><span>Ende (leer = bis gelöscht)</span><input class="in" type="datetime-local" bind:value={draft.until} /></label>
  </div>
  <label class="msg"><span>Text ({draft.message.length}/500)</span><textarea class="in" rows="2" maxlength="500" bind:value={draft.message} placeholder="z. B. Heute ab 22 Uhr kurze Wartung, die App ist dann etwa 10 Minuten nicht erreichbar."></textarea></label>
  {#if draft.message.trim()}
    <div class="preview {draft.level.toLowerCase()}" aria-label="Vorschau">{draft.message.trim()}</div>
  {/if}
  {#if fehler}<p class="err">{fehler}</p>{/if}
  <div class="actions">
    <Button variant="primary" size="small" loading={busy} onclick={speichern}>{editId ? 'Speichern' : 'Veröffentlichen'}</Button>
    {#if editId}<Button variant="ghost" size="small" onclick={abbrechen}>Abbrechen</Button>{/if}
  </div>
</section>

<section class="card">
  <h2>Mitteilungen</h2>
  {#if list === null}<p class="muted">Lädt …</p>
  {:else if !list.length}<p class="muted">Keine Mitteilungen. Nutzer sehen derzeit kein Banner.</p>
  {:else}
    <ul class="list">
      {#each list as n (n.id)}
        <li class:ended={n.state === 'ended'}>
          <div class="top">
            <span class="tag {n.level.toLowerCase()}">{LEVEL_LABEL[n.level] ?? n.level}</span>
            <span class="tag st-{n.state}">{STATE[n.state]}</span>
            {#if n.audience && n.audience !== 'all'}<span class="tag">{ZIELGRUPPE[n.audience]}</span>{/if}
            <span class="muted">
              {n.activeFrom ? `ab ${fmtDateTime(n.activeFrom)}` : `seit ${fmtDateTime(n.created)}`}{n.activeUntil ? ` bis ${fmtDateTime(n.activeUntil)}` : ''}
            </span>
          </div>
          <p class="text">{n.message}</p>
          <div class="acts">
            <Button variant="ghost" size="small" icon="pencil" onclick={() => bearbeiten(n)}>Ändern</Button>
            {#if n.state !== 'ended'}<Button variant="ghost" size="small" icon="stop" onclick={() => beenden(n)}>Jetzt beenden</Button>{/if}
            <Button variant="ghost" size="small" icon="trash" onclick={() => loeschen(n)}>Löschen</Button>
          </div>
        </li>
      {/each}
    </ul>
  {/if}
</section>

<style>
  .card {
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: var(--white);
    padding: 12px 16px;
    margin-bottom: 12px;
    max-width: 860px;
  }
  h2 {
    margin: 0 0 12px;
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  .row {
    display: grid;
    grid-template-columns: 160px 1fr 1fr;
    gap: 12px;
  }
  @media (max-width: 700px) {
    .row {
      grid-template-columns: 1fr;
    }
  }
  label {
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
    min-width: 0;
  }
  .msg {
    margin-top: 12px;
  }
  .in {
    min-height: 34px;
    padding: 6px 8px;
    border: 1px solid var(--linie);
    border-radius: var(--r-knopf-s);
    background: var(--white);
    color: var(--tinte);
    font: inherit;
    font-size: var(--p-schrift-13);
  }
  textarea.in {
    resize: vertical;
  }
  .preview {
    margin-top: 12px;
    padding: 12px 12px;
    text-align: center;
    font-size: var(--p-schrift-13);
    color: var(--tinte);
    background: var(--salbei, var(--frost-50));
    border-radius: var(--r-kasten);
  }
  .preview.warning {
    background: var(--sunrise-10, var(--frost-50));
  }
  .preview.error {
    background: var(--sunrise-25, var(--frost-100));
  }
  .actions,
  .acts {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    margin-top: 12px;
  }
  .acts {
    margin-top: 4px;
  }
  .list {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  .list li {
    padding: 12px 0;
    border-top: 1px solid var(--linie-2, var(--linie));
  }
  .list li:first-child {
    border-top: 0;
    padding-top: 0;
  }
  .list li.ended .text {
    color: var(--tinte-2);
  }
  .top {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }
  .text {
    margin: 8px 0 0;
    font-size: var(--p-schrift-13);
    color: var(--tinte);
  }
  .tag {
    display: inline-block;
    padding: 1px 6px;
    border-radius: var(--p-radius-bedien);
    font-size: var(--p-schrift-12);
    font-weight: var(--p-gewicht-betont);
    background: var(--frost-50);
    color: var(--tinte);
  }
  .tag.warning {
    background: var(--sunrise-10, var(--frost-50));
  }
  .tag.error {
    background: var(--sunrise-25, var(--frost-100));
  }
  .tag.st-active {
    background: var(--petrol-10);
  }
  .tag.st-ended {
    color: var(--tinte-2);
  }
  .muted {
    color: var(--tinte-2);
    font-size: var(--p-schrift-12);
    margin: 0;
  }
  .err {
    color: var(--tinte);
    padding-left: 8px;
    border-left: 2px solid var(--sunrise-100);
    font-size: var(--p-schrift-13);
    margin: 8px 0 0;
  }
</style>
