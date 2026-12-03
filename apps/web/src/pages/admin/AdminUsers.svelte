<script lang="ts">
  // Verwaltung · Nutzer: Liste (Suche, Tarif, Status) und rechts die Detailansicht des gewählten Nutzers – Tarif, Status,
  // Lizenz, E-Mail bestätigt, Credits gutschreiben/abziehen, überall abmelden; Projekte, Kassenbuch, Sitzungen, Protokoll.
  // Der gewählte Nutzer steht in der Adresse (?u=…), damit ein Link direkt dorthin führt.
  import AdminTable from './AdminTable.svelte';
  import Button from '../../components/ui/Button.svelte';
  import Select from '../../components/ui/Select.svelte';
  import Toggle from '../../components/ui/Toggle.svelte';
  import { adminApi, type AdminMeta, type AdminUserDetail, type AdminUserProjects, type AdminUserRow } from '../../lib/api/admin';
  import { navigate, query } from '../../lib/router';
  import { notify } from '../../lib/stores/ui';
  import { user as me } from '../../lib/stores/session';
  import { ACTION_LABEL, fmtAgo, fmtDate, fmtDateTime, fmtNum, geraet, LICENSE_LABEL, PLAN_LABEL, saveFile, STATUS_LABEL, type Column } from './adminTypes';
  import type { ListParams } from '../../lib/api/admin';

  let meta = $state<AdminMeta | null>(null);
  $effect(() => {
    adminApi.meta().then((m) => (meta = m), () => {});
  });

  const selectedId = $derived($query.get('u'));
  let detail = $state<AdminUserDetail | null>(null);
  let projects = $state<AdminUserProjects[]>([]);
  let reload = $state(0);
  let busy = $state(false);

  $effect(() => {
    const id = selectedId;
    detail = null;
    if (!id) return;
    adminApi.user(id).then(
      (r) => {
        if (selectedId !== id) return;
        set(r);
      },
      (e) => notify.error(e instanceof Error ? e.message : String(e))
    );
  });
  function set(r: { user: AdminUserDetail; projects: AdminUserProjects[] }) {
    detail = r.user;
    projects = r.projects;
    draft = { plan: r.user.plan, status: r.user.status, licenseStatus: r.user.licenseStatus, emailConfirmed: r.user.emailConfirmed, resetCredits: false };
  }
  const open = (row: AdminUserRow) => navigate(`/admin/users?u=${row.id}`);
  const close = () => navigate('/admin/users');

  let draft = $state({ plan: '', status: '', licenseStatus: '', emailConfirmed: false, resetCredits: false });
  const dirty = $derived(
    !!detail && (draft.plan !== detail.plan || draft.status !== detail.status || draft.licenseStatus !== detail.licenseStatus || draft.emailConfirmed !== detail.emailConfirmed || draft.resetCredits)
  );
  const isMe = $derived(!!detail && detail.email === $me?.email);

  async function run(fn: () => Promise<{ user: AdminUserDetail; projects: AdminUserProjects[] }>, ok: string) {
    busy = true;
    try {
      set(await fn());
      reload++;
      notify.success(ok);
    } catch (e) {
      notify.error(e instanceof Error ? e.message : String(e));
    } finally {
      busy = false;
    }
  }
  function save() {
    if (!detail) return;
    const d = detail;
    if (draft.status !== d.status && draft.status !== 'ACTIVE' && !confirm(`${d.email} sperren? Alle Sitzungen werden beendet.`)) return;
    const patch: Record<string, unknown> = {};
    if (draft.plan !== d.plan) patch.plan = draft.plan;
    if (draft.status !== d.status) patch.status = draft.status;
    if (draft.licenseStatus !== d.licenseStatus) patch.licenseStatus = draft.licenseStatus;
    if (draft.emailConfirmed !== d.emailConfirmed) patch.emailConfirmed = draft.emailConfirmed;
    if (draft.resetCredits) patch.resetCredits = true;
    void run(() => adminApi.updateUser(d.id, patch), 'Gespeichert');
  }

  let pool = $state<'license' | 'free'>('license');
  let amount = $state<number | null>(null);
  let reason = $state('');
  function credits(sign: 1 | -1) {
    if (!detail || !amount || amount <= 0) return notify.error('Anzahl größer als 0 eingeben');
    const d = detail;
    const a = Math.round(amount) * sign;
    void run(() => adminApi.adjustCredits(d.id, pool, a, reason.trim()), sign > 0 ? `${fmtNum(Math.abs(a))} Credits gutgeschrieben` : `${fmtNum(Math.abs(a))} Credits abgezogen`).then(() => {
      amount = null;
      reason = '';
    });
  }
  let note = $state('');
  $effect(() => {
    note = detail?.note?.note ?? '';
  });
  const noteDirty = $derived(!!detail && note.trim() !== (detail.note?.note ?? ''));
  function saveNote() {
    if (!detail) return;
    const d = detail;
    void run(() => adminApi.setNote(d.id, note), 'Notiz gespeichert');
  }
  function resetMail() {
    if (!detail || !confirm(`${detail.email} einen Code zum Zurücksetzen des Passworts schicken? (30 Minuten gültig)`)) return;
    const d = detail;
    void run(() => adminApi.resetMail(d.id), 'Mail verschickt');
  }
  let exporting = $state(false);
  async function exportCsv(p: ListParams) {
    exporting = true;
    try {
      saveFile(`plotra-nutzer-${new Date().toISOString().slice(0, 10)}.csv`, await adminApi.usersCsv(p));
    } catch (e) {
      notify.error(e instanceof Error ? e.message : String(e));
    } finally {
      exporting = false;
    }
  }
  function revokeSession(sid: string) {
    if (!detail || !confirm('Diese Sitzung beenden? Das Gerät muss sich neu anmelden.')) return;
    const d = detail;
    void run(() => adminApi.revokeSession(d.id, sid), 'Sitzung beendet');
  }
  async function exportUser() {
    if (!detail) return;
    const d = detail;
    exporting = true;
    try {
      const daten = await adminApi.exportUser(d.id);
      saveFile(`plotra-auskunft-${d.email.replace(/[^a-z0-9@._-]/gi, '_')}-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(daten, null, 2), 'application/json');
      notify.success('Datenexport gespeichert (im Protokoll vermerkt).');
    } catch (e) {
      notify.error(e instanceof Error ? e.message : String(e));
    } finally {
      exporting = false;
    }
  }
  function signOut() {
    if (!detail || !confirm(`${detail.email} auf allen Geräten abmelden?`)) return;
    const d = detail;
    void run(() => adminApi.signOut(d.id), 'Überall abgemeldet');
  }

  const columns: Column<AdminUserRow>[] = [
    { key: 'email', label: 'Nutzer', sort: 'email', cell: (r) => r.email, sub: (r) => [r.name, r.company].filter(Boolean).join(' · ') || null },
    { key: 'plan', label: 'Tarif', sort: 'plan', cell: (r) => PLAN_LABEL[r.plan] ?? r.plan, tone: (r) => (r.plan === 'FREE' ? 'muted' : 'ok') },
    { key: 'status', label: 'Status', sort: 'status', cell: (r) => STATUS_LABEL[r.status] ?? r.status, tone: (r) => (r.status === 'ACTIVE' ? null : 'bad') },
    { key: 'credits', label: 'Credits', align: 'right', mono: true, cell: (r) => fmtNum(r.plan === 'FREE' ? r.credits.free : r.credits.license), sub: (r) => (r.plan === 'FREE' ? 'Gratis' : r.credits.licenseMax >= r.credits.license && r.credits.licenseMax > 0 ? `von ${fmtNum(r.credits.licenseMax)}` : 'Lizenz') },
    { key: 'projects', label: 'Projekte', sort: 'projects', align: 'right', mono: true, cell: (r) => fmtNum(r.projects) },
    { key: 'lastSeen', label: 'Zuletzt aktiv', sort: 'lastSeen', cell: (r) => fmtAgo(r.lastSeen) },
    { key: 'created', label: 'Angemeldet seit', sort: 'created', cell: (r) => fmtDate(r.created) }
  ];
  const filters = $derived([
    { key: 'plan', label: 'Alle Tarife', options: (meta?.planTypes ?? Object.keys(PLAN_LABEL)).map((p) => ({ value: p, label: PLAN_LABEL[p] ?? p })) },
    { key: 'status', label: 'Alle Status', options: (meta?.statuses ?? Object.keys(STATUS_LABEL)).map((s) => ({ value: s, label: STATUS_LABEL[s] ?? s })) }
  ]);
  const planCredits = $derived(meta?.plans.find((p) => p.planType === draft.plan)?.credits ?? null);
</script>

<div class="split" class:with={!!selectedId}>
  <div class="list">
    <AdminTable {columns} {filters} load={adminApi.users} placeholder="E-Mail, Name, Firma oder ID" defaultSort="created" selected={selectedId} onrow={open} {reload} initial={Object.fromEntries(['plan', 'status'].flatMap((k) => ($query.get(k) ? [[k, $query.get(k)!]] : [])))}>
      {#snippet toolbar(p)}
        <Button variant="secondary" size="small" icon="download" loading={exporting} onclick={() => exportCsv(p)}>CSV</Button>
      {/snippet}
    </AdminTable>
  </div>
  {#if selectedId}
    <aside class="detail" aria-label="Nutzer">
      {#if detail}
        <header>
          <div>
            <h2>{detail.email}</h2>
            <p class="muted">{[detail.name, detail.company].filter(Boolean).join(' · ') || 'ohne Namen'} · seit {fmtDate(detail.created)} · {fmtNum(detail.logins)} Anmeldungen</p>
          </div>
          <Button variant="ghost" size="small" icon="x" onclick={close}>Schließen</Button>
        </header>

        <section>
          <h3>Konto</h3>
          <div class="form">
            <label><span>Tarif</span><Select ariaLabel="Tarif" value={draft.plan} options={(meta?.planTypes ?? [detail.plan]).map((p) => ({ value: p, label: PLAN_LABEL[p] ?? p }))} onchange={(v) => (draft.plan = String(v))} /></label>
            <label><span>Status</span><Select ariaLabel="Status" value={draft.status} options={(meta?.statuses ?? [detail.status]).map((s) => ({ value: s, label: STATUS_LABEL[s] ?? s, disabled: isMe && s !== 'ACTIVE' }))} onchange={(v) => (draft.status = String(v))} /></label>
            <label><span>Lizenz</span><Select ariaLabel="Lizenz" value={draft.licenseStatus} options={(meta?.licenseStatuses ?? [detail.licenseStatus]).map((s) => ({ value: s, label: LICENSE_LABEL[s] ?? s }))} onchange={(v) => (draft.licenseStatus = String(v))} /></label>
            <div class="tog"><span>E-Mail bestätigt</span><Toggle checked={draft.emailConfirmed} label="E-Mail bestätigt" hideLabel onchange={(v) => (draft.emailConfirmed = v)} /></div>
            {#if draft.plan !== 'FREE' && planCredits !== null}
              <div class="tog"><span>Credits auf das Kontingent des Tarifs setzen ({fmtNum(planCredits)})</span><Toggle checked={draft.resetCredits} label="Credits des Tarifs setzen" hideLabel onchange={(v) => (draft.resetCredits = v)} /></div>
            {/if}
          </div>
          <div class="actions">
            <Button variant="primary" size="small" disabled={!dirty || busy} loading={busy} onclick={save}>Speichern</Button>
            <Button variant="secondary" size="small" icon="logout" disabled={busy} onclick={signOut}>Überall abmelden</Button>
            <Button variant="secondary" size="small" icon="mail" disabled={busy} onclick={resetMail}>Passwort-Mail</Button>
            <Button variant="secondary" size="small" icon="download" loading={exporting} onclick={exportUser}>Datenexport</Button>
          </div>
        </section>

        <section>
          <h3>Interne Notiz</h3>
          <textarea class="note" aria-label="Interne Notiz zum Nutzer" rows="3" maxlength="4000" placeholder="Nur für Verwalter sichtbar, z. B. Absprachen, Rechnungsdetails, Rückrufe" bind:value={note}></textarea>
          <div class="actions">
            <Button variant="secondary" size="small" disabled={!noteDirty || busy} onclick={saveNote}>Notiz speichern</Button>
            {#if detail.note}<span class="muted">zuletzt {fmtDateTime(detail.note.updated_at)}{detail.note.updated_by ? ` · ${detail.note.updated_by}` : ''}</span>{/if}
          </div>
        </section>

        <section>
          <h3>Credits</h3>
          <div class="nums">
            <div><span class="muted">Gratis (Monat)</span><b>{fmtNum(detail.credits.free)}</b></div>
            <div><span class="muted">Lizenz</span><b>{fmtNum(detail.credits.license)}{#if detail.credits.licenseMax >= detail.credits.license && detail.credits.licenseMax > 0}<span class="of">&nbsp;/ {fmtNum(detail.credits.licenseMax)}</span>{/if}</b></div>
          </div>
          <div class="form row3">
            <Select value={pool} ariaLabel="Topf" options={[{ value: 'license', label: 'Lizenz' }, { value: 'free', label: 'Gratis' }]} onchange={(v) => (pool = v as 'license' | 'free')} />
            <input class="in" type="number" min="1" step="1" placeholder="Anzahl" bind:value={amount} aria-label="Anzahl" />
            <input class="in" type="text" maxlength="200" placeholder="Grund (z. B. Kulanz)" bind:value={reason} aria-label="Grund" />
          </div>
          <div class="actions">
            <Button variant="secondary" size="small" icon="plus" disabled={busy} onclick={() => credits(1)}>Gutschreiben</Button>
            <Button variant="secondary" size="small" icon="minus" disabled={busy} onclick={() => credits(-1)}>Abziehen</Button>
          </div>
          {#if detail.ledger.length}
            <table class="mini">
              <tbody>
                {#each detail.ledger.slice(0, 12) as l, i (i)}
                  <tr><td>{fmtDateTime(l.created_at)}</td><td>{l.reason}</td><td class="r mono" class:neg={l.amount < 0}>{l.amount > 0 ? '+' : ''}{fmtNum(l.amount)}</td></tr>
                {/each}
              </tbody>
            </table>
          {/if}
        </section>

        <section>
          <h3>Projekte ({fmtNum(projects.length)})</h3>
          {#if projects.length}
            <table class="mini">
              <tbody>
                {#each projects.slice(0, 20) as p (p.id)}
                  <tr class:del={!!p.deleted_at}>
                    <td>{p.name}{#if p.deleted_at} <span class="muted">(gelöscht)</span>{/if}</td>
                    <td>{p.city ?? ''}</td>
                    <td class="r">{p.variants} Var.</td>
                    <td class="r">{fmtDate(p.updated_at)}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
            <a class="more" href="/admin/projects?owner={detail.id}">Alle Projekte des Nutzers</a>
          {:else}<p class="muted">Keine Projekte.</p>{/if}
        </section>

        <section>
          <h3>Renderings ({fmtNum(detail.renders)}) · ≈ {detail.renderCost.toLocaleString('de-DE', { style: 'currency', currency: 'USD' })}</h3>
          {#if detail.recentRenders.length}
            <table class="mini">
              <tbody>
                {#each detail.recentRenders as r (r.id)}
                  <tr><td>{fmtDateTime(r.created_at)}</td><td>{r.output_size ?? ''}{r.free ? ' · gratis' : ''}</td><td class="r mono">{r.cost_usd.toLocaleString('de-DE', { style: 'currency', currency: 'USD' })}</td></tr>
                {/each}
              </tbody>
            </table>
          {:else}<p class="muted">Keine Renderings.</p>{/if}
          {#if detail.renders}<a class="more" href="/admin/renders?days=90&q={encodeURIComponent(detail.email)}">Alle Renderings mit Bildern ansehen</a>{/if}
        </section>

        <section>
          <h3>Sitzungen</h3>
          {#if detail.sessions.length}
            <table class="mini">
              <tbody>
                {#each detail.sessions as s (s.id)}
                  <tr>
                    <td>{fmtDateTime(s.last_used_at)}</td>
                    <td class="ua" title={s.user_agent ?? ''}>{geraet(s.user_agent)}{s.ip ? ` · ${s.ip}` : ''}</td>
                    <td>
                      {#if s.revoked_at}beendet{:else}<button type="button" class="linkbtn" disabled={busy} onclick={() => revokeSession(s.id)}>beenden</button>{/if}
                    </td>
                  </tr>
                {/each}
              </tbody>
            </table>
          {:else}<p class="muted">Keine Sitzungen.</p>{/if}
        </section>

        {#if detail.audit.length}
          <section>
            <h3>Eingriffe</h3>
            <ul class="log">
              {#each detail.audit as a, i (i)}
                <li><span class="muted">{fmtDateTime(a.created_at)}</span> {ACTION_LABEL[a.action] ?? a.action}</li>
              {/each}
            </ul>
          </section>
        {/if}
      {:else}<p class="muted">Lädt …</p>{/if}
    </aside>
  {/if}
</div>

<style>
  .linkbtn {
    all: unset;
    cursor: pointer;
    color: var(--v-500);
    text-decoration: underline;
    font-size: inherit;
  }
  .linkbtn:disabled {
    opacity: 0.5;
    cursor: default;
  }
  .linkbtn:focus-visible {
    outline: 2px solid var(--focus-ring-color);
  }
  .split {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 24px;
    align-items: start;
  }
  .split.with {
    grid-template-columns: minmax(0, 1fr) minmax(340px, 440px);
  }
  @media (max-width: 1200px) {
    .split.with {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  .detail {
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: var(--white);
    padding: 16px 16px;
    position: sticky;
    top: 16px;
    max-height: calc(100vh - 120px);
    overflow: auto;
  }
  header {
    display: flex;
    justify-content: space-between;
    gap: 12px;
    align-items: flex-start;
  }
  h2 {
    margin: 0;
    font-size: var(--p-schrift-16);
    font-weight: var(--p-gewicht-betont);
    word-break: break-all;
  }
  h3 {
    margin: 0 0 12px;
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  section {
    padding: 12px 0;
    border-top: 1px solid var(--linie-2, var(--linie));
  }
  header + section {
    margin-top: 12px;
  }
  .muted {
    color: var(--tinte-2);
    font-size: var(--p-schrift-12);
    margin: 2px 0 0;
  }
  .form {
    display: grid;
    gap: 8px;
  }
  .form label,
  .tog {
    display: grid;
    grid-template-columns: 110px 1fr;
    align-items: center;
    gap: 12px;
    font-size: var(--p-schrift-13);
    color: var(--tinte-2);
  }
  .tog {
    grid-template-columns: 1fr auto;
  }
  .row3 {
    grid-template-columns: 100px 90px 1fr;
    margin-top: 12px;
  }
  .note {
    width: 100%;
    box-sizing: border-box;
    padding: 8px;
    border: 1px solid var(--linie);
    border-radius: var(--r-knopf-s);
    background: var(--white);
    color: var(--tinte);
    font: inherit;
    font-size: var(--p-schrift-13);
    resize: vertical;
  }
  .in {
    min-width: 0;
    height: 32px;
    padding: 0 8px;
    border: 1px solid var(--linie);
    border-radius: var(--r-knopf-s);
    background: var(--white);
    color: var(--tinte);
    font-size: var(--p-schrift-13);
  }
  .actions {
    display: flex;
    gap: 8px;
    flex-wrap: wrap;
    margin-top: 12px;
  }
  .nums {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 8px;
  }
  .nums div {
    display: flex;
    flex-direction: column;
  }
  .of {
    color: var(--tinte-2);
  }
  .nums b {
    font: var(--p-gewicht-betont) var(--p-schrift-18) var(--font-family-mono);
  }
  .mini {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--p-schrift-12);
    margin-top: 12px;
  }
  .mini td {
    padding: 4px 4px;
    border-bottom: 1px solid var(--linie-2, var(--linie));
    color: var(--tinte);
  }
  .r {
    text-align: right;
  }
  .mono {
    font-family: var(--font-family-mono);
  }
  .neg {
    color: var(--tinte-2);
  }
  .del td {
    color: var(--tinte-2);
  }
  .ua {
    max-width: 180px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--tinte-2);
  }
  .more {
    display: inline-block;
    margin-top: 8px;
    font-size: var(--p-schrift-12);
    color: var(--v-500);
  }
  .log {
    list-style: none;
    margin: 0;
    padding: 0;
    font-size: var(--p-schrift-12);
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
</style>
