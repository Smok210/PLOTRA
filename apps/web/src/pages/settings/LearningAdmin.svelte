<script lang="ts">
  // Lernen aus Korrekturen – Admin (Dok. 52 §3, §4.4 Nr. 6): Meldungen zum stillen Nachjustieren, Präferenzversionen je Ebene und
  // Rücknahme. Nur für Admins (E-Mail in ADMIN_EMAILS des Servers); andere sehen einen Hinweis.
  import { onMount } from 'svelte';
  import { t } from '../../lib/i18n/index.svelte';
  import Card from '../../components/ui/Card.svelte';
  import Button from '../../components/ui/Button.svelte';
  import Badge from '../../components/ui/Badge.svelte';
  import Spinner from '../../components/ui/Spinner.svelte';
  import { notify } from '../../lib/stores/ui';
  import { learningApi, type LearningNotice, type LearningScope, type LearningVersion } from '../../lib/api/learning';

  let loading = $state(true);
  let admin = $state(false);
  let notices = $state<LearningNotice[]>([]);
  let scopes = $state<LearningScope[]>([]);
  let versions = $state<LearningVersion[]>([]);
  /** Rücknahme wartet auf Bestätigung: Ebene, Schlüssel und Zielversion */
  let pending = $state<{ scope: 'global' | 'office'; key: string; to: number } | null>(null);
  let busy = $state(false);

  const groups = $derived(
    scopes.map((s) => ({ ...s, versions: versions.filter((v) => v.scope === s.scope && v.key === s.key).sort((a, b) => b.version - a.version) }))
  );
  const date = (iso: string) => new Date(iso).toLocaleString();
  const scopeLabel = (scope: 'global' | 'office', key: string) => (scope === 'global' ? t('Shared defaults (all users)') : t('Office {name}', { name: key.replace(/^office:|^user:/, '') }));

  async function load() {
    try {
      const st = await learningApi.status();
      admin = st.admin;
      if (!admin) return;
      const [n, v] = await Promise.all([learningApi.notices(), learningApi.versions()]);
      notices = n.notices;
      scopes = v.scopes;
      versions = v.versions;
    } catch (e) {
      notify.error((e as Error).message);
    } finally {
      loading = false;
    }
  }
  onMount(load);

  async function markRead(n: LearningNotice) {
    try {
      await learningApi.readNotice(n.id);
      notices = notices.map((x) => (x.id === n.id ? { ...x, readAt: new Date().toISOString() } : x));
    } catch (e) {
      notify.error((e as Error).message);
    }
  }

  async function rollback() {
    if (!pending || busy) return;
    busy = true;
    try {
      const r = await learningApi.rollback(pending.scope, pending.to, pending.scope === 'office' ? pending.key : undefined);
      notify.success(t('Rolled back – version {v} is now active', { v: r.version.version }));
      pending = null;
      await load();
    } catch (e) {
      notify.error((e as Error).message);
    } finally {
      busy = false;
    }
  }

  async function runNow() {
    busy = true;
    try {
      const r = await learningApi.run();
      notify.success(r.global || r.offices.length ? t('Evaluation finished – new versions were created') : t('Evaluation finished – nothing changed'));
      await load();
    } catch (e) {
      notify.error((e as Error).message);
    } finally {
      busy = false;
    }
  }
  /** wirksam ist die jüngste Version ohne laufendes bzw. verworfenes Gate */
  const activeId = (vs: { id: number; gate?: string }[]) => vs.find((v) => v.gate !== 'pending' && v.gate !== 'failed')?.id ?? null;
</script>

<h2 class="h">{t('Learning from corrections')}</h2>
{#if loading}
  <Spinner />
{:else if !admin}
  <p class="sub">{t('This page is only available to administrators.')}</p>
{:else}
  <p class="sub">{t('When several offices make the same correction, the defaults adjust themselves silently. Each adjustment is a version that can be rolled back; existing plans are never changed.')}</p>
  <div class="actions"><Button size="small" icon="refresh" disabled={busy} onclick={runNow}>{t('Evaluate now')}</Button></div>

  <div class="cards">
  <Card title={t('Notices')}>
    {#if !notices.length}
      <p class="muted">{t('No notices yet.')}</p>
    {:else}
      <ul class="list">
        {#each notices as n (n.id)}
          <li class:unread={!n.readAt}>
            <div class="row">
              <Badge tone={n.kind === 'global-adjust' ? 'green' : n.kind === 'gate-failed' ? 'dark' : 'grey'}>{n.kind === 'rollback' ? t('Rollback') : n.kind === 'gate-failed' ? t('Rejected by test run') : t('Adjusted')}</Badge>
              <span class="muted">{date(n.createdAt)} · {scopeLabel(n.scope, n.key)} · {t('Version {v}', { v: n.version })}</span>
              {#if !n.readAt}<Button size="small" variant="ghost" onclick={() => markRead(n)}>{t('Mark as read')}</Button>{/if}
            </div>
            <p lang="de">{n.summary_de}</p>
          </li>
        {/each}
      </ul>
    {/if}
  </Card>

  {#each groups as g (g.scope + g.key)}
    <Card title={scopeLabel(g.scope, g.key)}>
      <ul class="list">
        {#each g.versions as v (v.id)}
          <li>
            <div class="row">
              <strong>{t('Version {v}', { v: v.version })}</strong>
              {#if v.id === activeId(g.versions)}<Badge>{t('active')}</Badge>{/if}
              {#if v.gate === 'pending'}<Badge tone="blue">{t('Test run in progress')}</Badge>{:else if v.gate === 'passed'}<Badge tone="grey">{t('Test run passed')}</Badge>{:else if v.gate === 'failed'}<Badge tone="dark">{t('Rejected by test run')}</Badge>{/if}
              <span class="muted">{date(v.createdAt)} · {v.reason === 'rollback' ? t('rollback to version {v}', { v: v.basedOn ?? 0 }) : t('automatic')}</span>
            </div>
            <p lang="de">{v.summary_de}</p>
            {#if v.gateSummary}<p class="muted small" lang="de">{v.gateSummary}</p>{/if}
            {#if Object.keys(v.evidence).length}
              <p class="muted small">
                {#each Object.entries(v.evidence) as [k, e] (k)}
                  <span>{k}: {t('{offices} offices, {projects} projects, {signals} signals, {share} % agreement', { offices: e.offices, projects: e.projects, signals: e.signals, share: Math.round(e.agreement * 100) })}</span>
                {/each}
              </p>
            {/if}
            {#if v.id !== activeId(g.versions) && v.gate !== 'pending' && v.gate !== 'failed' && v.version < (g.versions.find((x) => x.id === activeId(g.versions))?.version ?? Infinity)}
              {#if pending && pending.scope === g.scope && pending.key === g.key && pending.to === v.version}
                <div class="row"><Button size="small" variant="primary" disabled={busy} onclick={rollback}>{t('Confirm rollback to version {v}', { v: v.version })}</Button><Button size="small" variant="ghost" onclick={() => (pending = null)}>{t('Cancel')}</Button></div>
              {:else}
                <Button size="small" variant="secondary" onclick={() => (pending = { scope: g.scope, key: g.key, to: v.version })}>{t('Roll back to this version')}</Button>
              {/if}
            {/if}
          </li>
        {/each}
        <li>
          {#if pending && pending.scope === g.scope && pending.key === g.key && pending.to === 0}
            <div class="row"><Button size="small" variant="primary" disabled={busy} onclick={rollback}>{t('Confirm reset to the standard')}</Button><Button size="small" variant="ghost" onclick={() => (pending = null)}>{t('Cancel')}</Button></div>
          {:else}
            <Button size="small" variant="secondary" onclick={() => (pending = { scope: g.scope, key: g.key, to: 0 })}>{t('Reset to the standard (no learned values)')}</Button>
          {/if}
        </li>
      </ul>
    </Card>
  {/each}
  </div>
{/if}

<style>
  .h {
    font-size: var(--fs-xl);
    margin-bottom: 0.5rem;
  }
  .sub {
    color: var(--grey-500);
    font-size: var(--fs-sm);
    max-width: 48rem;
  }
  .actions {
    margin: 1rem 0;
  }
  .list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.9rem;
  }
  .list li {
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
    font-size: var(--fs-sm);
  }
  .list li.unread p {
    font-weight: var(--p-gewicht-betont);
  }
  .list p {
    margin: 0;
  }
  .row {
    display: flex;
    gap: 0.5rem;
    align-items: center;
    flex-wrap: wrap;
  }
  .muted {
    color: var(--grey-500);
    font-size: var(--fs-xs);
  }
  .small span {
    display: block;
  }
  .cards {
    display: flex;
    flex-direction: column;
    gap: 1rem;
    max-width: 48rem;
  }
  .cards :global(.cardContainer) {
    padding: 1rem;
  }
</style>
