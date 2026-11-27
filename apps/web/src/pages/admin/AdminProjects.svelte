<script lang="ts">
  // Verwaltung · Projekte: alle Projekte mit Eigentümer, Varianten und Mitgliedern; ?owner=<Nutzer> zeigt die Projekte eines
  // Nutzers (Link aus der Nutzeransicht). Klick auf eine Zeile führt zum Eigentümer.
  import AdminTable from './AdminTable.svelte';
  import { adminApi, type AdminProjectRow } from '../../lib/api/admin';
  import { navigate, query } from '../../lib/router';
  import { fmtDate, fmtNum, type Column } from './adminTypes';

  const owner = $derived($query.get('owner'));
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
</script>

{#if owner}<p class="note">Projekte eines Nutzers · <a href="/admin/projects">alle zeigen</a></p>{/if}
<AdminTable {columns} {filters} {fixed} load={adminApi.projects} placeholder="Projekt, Ort, Eigentümer oder ID" defaultSort="updated" onrow={(r) => navigate(`/admin/users?u=${r.ownerId}`)} />

<style>
  .note {
    margin: 0 0 12px;
    font-size: 13px;
    color: var(--tinte-2);
  }
  .note a {
    color: var(--v-500);
  }
</style>
