<script lang="ts">
  // Verwaltung · Protokoll: alle Eingriffe (wer, wann, was, an wem) – neueste zuerst, in Seiten zu 100.
  import Button from '../../components/ui/Button.svelte';
  import Select from '../../components/ui/Select.svelte';
  import { adminApi, type AdminAuditRow } from '../../lib/api/admin';
  import { navigate, query } from '../../lib/router';
  import { ACTION_LABEL, LEVEL_LABEL, LICENSE_LABEL, PLAN_LABEL, STATUS_LABEL, fmtDateTime, fmtNum, saveFile } from './adminTypes';
  import { notify } from '../../lib/stores/ui';

  // Filter in der Adresse (?action=user.&target=<ID>), damit Links aus Nutzer- und Projektansicht direkt dorthin führen
  const action = $derived($query.get('action') ?? '');
  const target = $derived($query.get('target') ?? '');
  let rows = $state<AdminAuditRow[]>([]);
  let done = $state(false);
  let loading = $state(false);
  let exporting = $state(false);
  async function exportCsv() {
    exporting = true;
    try {
      saveFile(`plotra-protokoll-${new Date().toISOString().slice(0, 10)}.csv`, await adminApi.auditCsv({ action: action || undefined, target: target || undefined }));
    } catch (e) {
      notify.error(e instanceof Error ? e.message : String(e));
    } finally {
      exporting = false;
    }
  }
  let seq = 0;
  async function more(reset = false) {
    const my = ++seq;
    loading = true;
    const r = await adminApi.audit(100, reset ? 0 : rows.length, { action: action || undefined, target: target || undefined }).catch(() => ({ rows: [] }));
    if (my !== seq) return;
    rows = reset ? r.rows : [...rows, ...r.rows];
    done = r.rows.length < 100;
    loading = false;
  }
  $effect(() => {
    void [action, target];
    void more(true);
  });
  function setFilter(a: string) {
    const u = new URLSearchParams();
    if (a) u.set('action', a);
    if (target) u.set('target', target);
    navigate(`/admin/audit${u.size ? `?${u}` : ''}`);
  }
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
    if (a.action.startsWith('notification.')) return `${d.level ? `${LEVEL_LABEL[d.level] ?? d.level}: ` : ''}${d.message ?? ''}`;
    if (a.action === 'system.backup') return `${d.file ?? ''}`;
    if (a.action === 'request.update') return `${d.status === 'done' ? 'erledigt' : 'offen'}${d.note ? ' · Notiz' : ''}`;
    if (a.action === 'user.export') return `${fmtNum(d.tables)} Tabellen`;
    if (a.action === 'system.mail-test') return d.ok ? 'zugestellt an den Mailserver' : d.configured ? 'fehlgeschlagen' : 'kein SMTP eingerichtet';
    if (a.action === 'newsletter.export') return `${fmtNum(d.rows)} Abonnenten`;
    if (a.action === 'newsletter.unsubscribe') return `${d.email ?? ''}`;
    if (a.action === 'errors.clear') return `${fmtNum(d.deleted)} Einträge`;
    if (a.action === 'user.note') return d.length ? `${fmtNum(d.length)} Zeichen` : 'gelöscht';
    return '';
  }
</script>

<div class="bar">
  <Select
    ariaLabel="Art der Eingriffe"
    value={action}
    options={[
      { value: '', label: 'Alle Eingriffe' },
      { value: 'user.', label: 'Nutzer' },
      { value: 'share.', label: 'Freigaben' },
      { value: 'project.', label: 'Projekte' },
      { value: 'notification.', label: 'Mitteilungen' },
      { value: 'request.', label: 'Anfragen' },
      { value: 'newsletter.', label: 'Newsletter' },
      { value: 'flag.', label: 'Funktionsschalter' },
      { value: 'system.', label: 'System' },
      { value: 'errors.', label: 'Serverfehler' }
    ]}
    onchange={(v) => setFilter(String(v ?? ''))}
  />
  {#if target}<span class="chip">Ziel {target} <a href="/admin/audit{action ? `?action=${action}` : ''}">Filter entfernen</a></span>{/if}
  <span class="csv"><Button variant="secondary" size="small" icon="download" loading={exporting} onclick={exportCsv}>CSV</Button></span>
</div>
<div class="wrap">
  <table>
    <thead><tr><th>Zeit</th><th>Verwalter</th><th>Aktion</th><th>Ziel</th><th>Änderung</th></tr></thead>
    <tbody>
      {#each rows as a (a.id)}
        <tr>
          <td class="nw">{fmtDateTime(a.created_at)}</td>
          <td>{a.admin ?? '–'}</td>
          <td>{ACTION_LABEL[a.action] ?? a.action}</td>
          <td>{#if a.target_type === 'user' && a.target_id}<a href="/admin/users?u={a.target_id}">{a.target_label ?? a.target_id}</a>{:else if a.target_type === 'project' && a.target_id}<a href="/admin/projects?p={a.target_id}">{a.target_label ?? a.target_id}</a>{:else}{a.target_label ?? a.target_id ?? ''}{/if}</td>
          <td>{describe(a)}</td>
        </tr>
      {:else}
        <tr><td colspan="5" class="empty">{loading ? 'Lädt …' : 'Noch keine Eingriffe'}</td></tr>
      {/each}
    </tbody>
  </table>
</div>
{#if !done && rows.length}<div class="more"><Button variant="secondary" size="small" loading={loading} onclick={() => more()}>Ältere laden</Button></div>{/if}

<style>
  .csv {
    margin-left: auto;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-wrap: wrap;
    margin-bottom: 12px;
  }
  .chip {
    font-size: var(--p-schrift-12);
    color: var(--tinte-2);
    background: var(--frost-50);
    padding: 4px 8px;
    border-radius: var(--p-radius-bedien);
  }
  .wrap {
    overflow-x: auto;
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: var(--white);
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-size: var(--p-schrift-13);
  }
  th {
    text-align: left;
    font-weight: var(--p-gewicht-betont);
    font-size: var(--p-schrift-12);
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
