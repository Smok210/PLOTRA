<script lang="ts">
  // Verwaltung · Projekte: alle Projekte mit Eigentümer, Varianten und Mitgliedern; ?owner=<Nutzer> zeigt die Projekte eines
  // Nutzers (Link aus der Nutzeransicht). Klick auf eine Zeile öffnet rechts die Details (?p=<Projekt>): Varianten, Mitglieder,
  // Freigabelinks (beendbar), Dateien und Renderings.
  import AdminTable from './AdminTable.svelte';
  import Button from '../../components/ui/Button.svelte';
  import { adminApi, type AdminProjectDetail, type AdminProjectRow } from '../../lib/api/admin';
  import { navigate, query } from '../../lib/router';
  import { notify } from '../../lib/stores/ui';
  import { fmtBytes, fmtDate, fmtDateTime, fmtNum, type Column } from './adminTypes';

  const owner = $derived($query.get('owner'));
  const selectedId = $derived($query.get('p'));
  const fixed = $derived<Record<string, string>>(owner ? { owner } : {});
  const columns: Column<AdminProjectRow>[] = [
    { key: 'name', label: 'Projekt', sort: 'name', cell: (r) => r.name, sub: (r) => r.place || null, tone: (r) => (r.deleted ? 'muted' : null) },
    { key: 'owner', label: 'Eigentümer', sort: 'owner', cell: (r) => r.owner },
    { key: 'variants', label: 'Varianten', sort: 'variants', align: 'right', mono: true, cell: (r) => fmtNum(r.variants) },
    { key: 'members', label: 'Mitglieder', align: 'right', mono: true, cell: (r) => fmtNum(r.members) },
    { key: 'updated', label: 'Geändert', sort: 'updated', cell: (r) => fmtDate(r.updated), sub: (r) => (r.deleted ? `gelöscht ${fmtDate(r.deleted)}` : null) },
    { key: 'created', label: 'Angelegt', sort: 'created', cell: (r) => fmtDate(r.created) }
  ];
  const filters = [{ key: 'deleted', label: 'Ohne gelöschte', options: [{ value: 'all', label: 'Alle' }, { value: 'only', label: 'Nur gelöschte' }] }];

  const adresse = (p: string | null) => {
    const u = new URLSearchParams();
    if (owner) u.set('owner', owner);
    if (p) u.set('p', p);
    const s = u.toString();
    return `/admin/projects${s ? `?${s}` : ''}`;
  };
  let detail = $state<AdminProjectDetail | null>(null);
  $effect(() => {
    const id = selectedId;
    detail = null;
    if (!id) return;
    adminApi.project(id).then(
      (d) => selectedId === id && (detail = d),
      (e) => notify.error(e instanceof Error ? e.message : String(e))
    );
  });
  async function wiederherstellen() {
    if (!detail || !confirm(`„${detail.name}“ wiederherstellen? Es erscheint wieder in der Projektliste des Eigentümers. Beim Löschen beendete Freigabelinks bleiben beendet.`)) return;
    try {
      detail = await adminApi.restoreProject(detail.id);
      notify.success('Projekt wiederhergestellt');
    } catch (e) {
      notify.error(e instanceof Error ? e.message : String(e));
    }
  }
  async function beenden(shareId: string) {
    if (!detail || !confirm('Freigabelink beenden? Wer den Link hat, sieht das Projekt danach nicht mehr.')) return;
    try {
      detail = await adminApi.revokeShare(detail.id, shareId);
      notify.success('Freigabe beendet');
    } catch (e) {
      notify.error(e instanceof Error ? e.message : String(e));
    }
  }
  const MODE: Record<string, string> = { development: 'Projektentwicklung', design: 'Entwurf', urban: 'Städtebau', review: 'Prüfung' };
</script>

{#if owner}<p class="note">Projekte eines Nutzers · <a href="/admin/projects">alle zeigen</a> · <a href="/admin/users?u={owner}">zum Nutzer</a></p>{/if}
<div class="split" class:with={!!selectedId}>
  <div class="list">
    <AdminTable {columns} {filters} {fixed} load={adminApi.projects} placeholder="Projekt, Ort, Eigentümer oder ID" defaultSort="updated" selected={selectedId} onrow={(r) => navigate(adresse(r.id))} />
  </div>
  {#if selectedId}
    <aside class="detail" aria-label="Projekt">
      {#if detail}
        <header>
          <div>
            <h2>{detail.name}</h2>
            <p class="muted">
              {detail.place || 'ohne Ort'}{detail.mode ? ` · ${MODE[detail.mode] ?? detail.mode}` : ''} · angelegt {fmtDate(detail.created)}
              {#if detail.deleted} · <b>gelöscht {fmtDate(detail.deleted)}</b>{/if}
            </p>
          </div>
          <span class="kopfknoepfe">
            {#if detail.deleted}<Button variant="secondary" size="small" icon="undo" onclick={wiederherstellen}>Wiederherstellen</Button>{/if}
            <Button variant="ghost" size="small" icon="x" onclick={() => navigate(adresse(null))}>Schließen</Button>
          </span>
        </header>
        <dl>
          <dt>Eigentümer</dt><dd><a href="/admin/users?u={detail.ownerId}">{detail.owner}</a></dd>
          <dt>Umgebung</dt><dd>{detail.contextStatus === 'READY' ? 'geladen' : detail.contextStatus === 'FAILED' ? 'fehlgeschlagen' : 'lädt'}</dd>
          <dt>Dateien</dt><dd>{fmtNum(detail.files.n)} · {fmtBytes(detail.files.bytes)}</dd>
          <dt>Renderings</dt><dd>{fmtNum(detail.renders.n)} · ≈ {detail.renders.cost.toLocaleString('de-DE', { style: 'currency', currency: 'USD' })}</dd>
          <dt>Geändert</dt><dd>{fmtDateTime(detail.updated)}</dd>
          <dt>ID</dt><dd class="mono">{detail.id}</dd>
        </dl>

        <section>
          <h3>Varianten ({detail.variants.length})</h3>
          <ul class="rows">
            {#each detail.variants as v (v.id)}<li><span>{v.name}</span><span class="muted">{fmtDateTime(v.updated_at)}</span></li>{/each}
          </ul>
        </section>
        <section>
          <h3>Mitglieder ({detail.members.length})</h3>
          {#if detail.members.length}
            <ul class="rows">
              {#each detail.members as m (m.id)}<li><a href="/admin/users?u={m.id}">{m.email}</a><span class="muted">{m.role ?? ''}</span></li>{/each}
            </ul>
          {:else}<p class="muted">Keine weiteren Mitglieder.</p>{/if}
        </section>
        <section>
          <h3>Freigabelinks ({detail.shares.filter((s) => !s.revoked_at).length} aktiv)</h3>
          {#if detail.shares.length}
            <ul class="rows">
              {#each detail.shares as s (s.id)}
                <li>
                  <span>
                    {fmtDate(s.created_at)}{s.created_by ? ` · ${s.created_by}` : ''}
                    <span class="muted">{s.revoked_at ? `beendet ${fmtDate(s.revoked_at)}` : s.expires_at ? `bis ${fmtDate(s.expires_at)}` : 'unbefristet'}</span>
                  </span>
                  {#if !s.revoked_at}<Button variant="ghost" size="small" onclick={() => beenden(s.id)}>Beenden</Button>{/if}
                </li>
              {/each}
            </ul>
          {:else}<p class="muted">Nicht freigegeben.</p>{/if}
        </section>
        <p class="more"><a href="/admin/audit?target={detail.id}">Eingriffe zu diesem Projekt</a></p>
      {:else}<p class="muted">Lädt …</p>{/if}
    </aside>
  {/if}
</div>

<style>
  .kopfknoepfe {
    display: inline-flex;
    gap: 6px;
    flex-shrink: 0;
  }
  .note {
    margin: 0 0 12px;
    font-size: var(--p-schrift-13);
    color: var(--tinte-2);
  }
  a {
    color: var(--v-500);
  }
  .split {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 20px;
    align-items: start;
  }
  .split.with {
    grid-template-columns: minmax(0, 1fr) minmax(320px, 420px);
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
    margin-bottom: 12px;
  }
  h2 {
    margin: 0;
    font-size: var(--p-schrift-16);
    font-weight: var(--p-gewicht-betont);
  }
  h3 {
    margin: 0 0 8px;
    font-size: var(--p-schrift-13);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
  }
  section {
    padding: 12px 0;
    border-top: 1px solid var(--linie-2, var(--linie));
  }
  dl {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 4px 12px;
    margin: 0 0 12px;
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
  .mono {
    font-family: var(--font-family-mono);
    font-size: var(--p-schrift-12);
  }
  .rows {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
    font-size: var(--p-schrift-13);
  }
  .rows li {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 10px;
  }
  .muted {
    color: var(--tinte-2);
    font-size: var(--p-schrift-12);
    margin: 0;
  }
  .more {
    margin: 8px 0 0;
    font-size: var(--p-schrift-12);
  }
</style>
