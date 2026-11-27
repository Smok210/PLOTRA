<script lang="ts">
  // Verwaltung · Protokoll: alle Eingriffe (wer, wann, was, an wem) – neueste zuerst, in Seiten zu 100.
  import Button from '../../components/ui/Button.svelte';
  import { adminApi, type AdminAuditRow } from '../../lib/api/admin';
  import { ACTION_LABEL, LICENSE_LABEL, PLAN_LABEL, STATUS_LABEL, fmtDateTime, fmtNum } from './adminTypes';

  let rows = $state<AdminAuditRow[]>([]);
  let done = $state(false);
  let loading = $state(false);
  async function more() {
    loading = true;
    const r = await adminApi.audit(100, rows.length).catch(() => ({ rows: [] }));
    rows = [...rows, ...r.rows];
    done = r.rows.length < 100;
    loading = false;
  }
  $effect(() => {
    void more();
  });
  /** Änderung lesbar: „Tarif Free → Studio, Credits gesetzt“ */
  function describe(a: AdminAuditRow): string {
    const d = a.detail as Record<string, any>;
    if (a.action === 'user.update') {
      const b = (d.before ?? {}) as Record<string, any>;
      const parts: string[] = [];
      if (d.plan) parts.push(`Tarif ${PLAN_LABEL[b.plan] ?? b.plan} → ${PLAN_LABEL[d.plan] ?? d.plan}`);
      if (d.status) parts.push(`Status ${STATUS_LABEL[b.status] ?? b.status} → ${STATUS_LABEL[d.status] ?? d.status}`);
      if (d.licenseStatus) parts.push(`Lizenz ${LICENSE_LABEL[d.licenseStatus] ?? d.licenseStatus}`);
      if (d.emailConfirmed !== undefined) parts.push(d.emailConfirmed ? 'E-Mail bestätigt' : 'E-Mail unbestätigt');
      if (d.resetCredits) parts.push('Credits des Tarifs gesetzt');
      return parts.join(', ');
    }
    if (a.action === 'user.credits') return `${d.applied > 0 ? '+' : ''}${fmtNum(d.applied)} (${d.pool === 'free' ? 'Gratis' : 'Lizenz'})${d.reason ? ` · ${d.reason}` : ''}`;
    if (a.action === 'flag.set') return d.enabled ? 'an' : 'aus';
    return '';
  }
</script>

<div class="wrap">
  <table>
    <thead><tr><th>Zeit</th><th>Verwalter</th><th>Aktion</th><th>Ziel</th><th>Änderung</th></tr></thead>
    <tbody>
      {#each rows as a (a.id)}
        <tr>
          <td class="nw">{fmtDateTime(a.created_at)}</td>
          <td>{a.admin ?? '–'}</td>
          <td>{ACTION_LABEL[a.action] ?? a.action}</td>
          <td>{#if a.target_type === 'user' && a.target_id}<a href="/admin/users?u={a.target_id}">{a.target_label ?? a.target_id}</a>{:else}{a.target_id ?? ''}{/if}</td>
          <td>{describe(a)}</td>
        </tr>
      {:else}
        <tr><td colspan="5" class="empty">{loading ? 'Lädt …' : 'Noch keine Eingriffe'}</td></tr>
      {/each}
    </tbody>
  </table>
</div>
{#if !done && rows.length}<div class="more"><Button variant="secondary" size="small" loading={loading} onclick={more}>Ältere laden</Button></div>{/if}

<style>
  .wrap {
    overflow-x: auto;
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: var(--white);
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }
  th {
    text-align: left;
    font-weight: 500;
    font-size: 12.5px;
    color: var(--tinte-2);
    padding: 8px 12px;
    border-bottom: 1px solid var(--linie);
  }
  td {
    padding: 8px 12px;
    border-bottom: 1px solid var(--linie-2, var(--linie));
    color: var(--tinte);
    vertical-align: top;
  }
  .nw {
    white-space: nowrap;
  }
  a {
    color: var(--v-500);
  }
  .empty {
    text-align: center;
    color: var(--tinte-2);
    padding: 24px;
  }
  .more {
    margin-top: 12px;
  }
</style>
