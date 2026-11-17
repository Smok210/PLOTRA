<script lang="ts">
  import { createQuery, createMutation, useQueryClient } from '@tanstack/svelte-query';
  import AppTopbar from '../components/layout/AppTopbar.svelte';
  import LegalFooter from '../components/layout/LegalFooter.svelte';
  import InviteToPlotraModal from '../components/layout/InviteToPlotraModal.svelte';
  import Button from '../components/ui/Button.svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import Icon from '../components/ui/Icon.svelte';
  import Select from '../components/ui/Select.svelte';
  import SearchInput from '../components/ui/SearchInput.svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Avatar from '../components/ui/Avatar.svelte';
  import { projectApi } from '../lib/api/endpoints';
  import { qk } from '../lib/query';
  import { user, planType } from '../lib/stores/session';
  import { persisted, notify } from '../lib/stores/ui';
  import { formatDate } from '../lib/util/math';
  import { boundsSizeMeters } from '../lib/util/geo';
  import { staticMapUrl } from '../lib/util/mapbox';
  import { navigate } from '../lib/router';
  import { APP_VERSION } from '../lib/config';
  import type { Project } from '../lib/types';
  import { t, tServer } from '../lib/i18n/index.svelte';

  type Filter = 'all' | 'mine' | 'shared';
  type Sort = 'createdDate' | 'az' | 'numberOfEvaluations';

  const client = useQueryClient();
  const projects = createQuery({ queryKey: qk.projects, queryFn: projectApi.list });

  let filter = $state<Filter>('all');
  let search = $state('');
  let sort = $state<Sort>('createdDate');
  let ascending = $state(false);
  const view = persisted<'grid' | 'table'>('homeView', 'grid');
  let inviteOpen = $state(false);
  let toDelete = $state<Project | null>(null);
  let mobileNotice = $state(false);

  const del = createMutation({
    mutationFn: (id: string) => projectApi.remove(id),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: qk.projects });
      notify.success(t('Project deleted'));
      toDelete = null;
    },
    onError: (e: Error) => notify.error(tServer(e.message))
  });

  const isMine = (p: Project) => !p.creator?.userId || p.creator.userId === $user?._id;

  const list = $derived.by(() => {
    let l: Project[] = Array.isArray($projects.data) ? [...$projects.data] : [];
    if (filter === 'mine') l = l.filter(isMine);
    if (filter === 'shared') l = l.filter((p) => !isMine(p));
    const q = search.trim().toLowerCase();
    if (q) l = l.filter((p) => [p.name, p.city, p.district].some((s) => s?.toLowerCase().includes(q)));
    const dir = ascending ? 1 : -1;
    l.sort((a, b) => {
      if (sort === 'az') return dir * (a.name ?? '').localeCompare(b.name ?? '');
      if (sort === 'numberOfEvaluations') return dir * ((a.numberOfEvaluations ?? 0) - (b.numberOfEvaluations ?? 0));
      return dir * (new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime());
    });
    return l;
  });

  const heading = $derived(filter === 'all' ? t('All projects') : filter === 'mine' ? t('Created by me') : t('Shared with me'));

  function newProject() {
    if (window.innerWidth < 768) mobileNotice = true;
    else navigate('/project/new');
  }
  function sizeLabel(p: Project) {
    if (!p.contextBounds) return '';
    const s = boundsSizeMeters(p.contextBounds);
    return `${Math.round(s.w)}m x ${Math.round(s.h)}m`;
  }
  const thumb = (p: Project) => p.thumbnail || p.zoomedThumbnail || staticMapUrl(p.contextBounds, 320, 180);
  const canDelete = (p: Project) => isMine(p) || p.userPermissions?.includes('DELETE:PROJECT');
</script>

<div class="page">
  <AppTopbar />
  <div class="layout">
    <nav class="home-menu" aria-label={t('Project filters')}>
      <ul>
        {#each [['all', t('All projects')], ['mine', t('Created by me')], ['shared', t('Shared with me')]] as [k, label] (k)}
          <li>
            <button class="home-menu-button" class:selected={filter === k} aria-current={filter === k ? 'page' : undefined} onclick={() => (filter = k as Filter)}
              >{label}</button
            >
          </li>
        {/each}
      </ul>
      <div class="spacer"></div>
      {#if $planType === 'FREE'}
        <div class="betaBox">
          <strong>{t('Ready to go beyond PLOTRA Free?')}</strong>
          <p>{t('Get a generous monthly credit allowance, unlimited projects and exports. Unleash the full potential of PLOTRA!')}</p>
          <Button stretch href="/plans">{t('Upgrade')}</Button>
        </div>
      {/if}
      <Button stretch iconRight="arrow-up-right" onclick={() => (inviteOpen = true)}>{t('Invite to PLOTRA')}</Button>
      <p class="powered">PLOTRA<br />v{APP_VERSION}</p>
    </nav>

    <main class="main">
      <div class="project-header-grid">
        <h4>{heading}</h4>
        <div class="mobile-filter">
          <Select
            bind:value={filter}
            size="small"
            ariaLabel={t('Filter projects')}
            options={[
              { value: 'all', label: t('All projects') },
              { value: 'mine', label: t('Created by me') },
              { value: 'shared', label: t('Shared with me') }
            ]}
          />
        </div>
        <div class="controls">
          <div class="search-wrap"><SearchInput bind:value={search} label={t('Search projects')} /></div>
          <div class="sort">
            <Select
              bind:value={sort}
              ariaLabel={t('Sort projects by')}
              options={[
                { value: 'createdDate', label: t('Created at') },
                { value: 'az', label: 'A-Z' },
                { value: 'numberOfEvaluations', label: t('Scenarios') }
              ]}
            />
            <IconButton
              shape="square"
              variant="secondary"
              icon={ascending ? 'sort-asc' : 'sort-desc'}
              label={ascending ? t('Sort ascending') : t('Sort descending')}
              onclick={() => (ascending = !ascending)}
            />
          </div>
        </div>
        <div class="view-toggle" role="group" aria-label={t('View')}>
          <IconButton shape="square" icon="grid" label={t('Display as grid')} selected={$view === 'grid'} pressed={$view === 'grid'} onclick={() => view.set('grid')} />
          <IconButton shape="square" icon="table" label={t('Display as table')} selected={$view === 'table'} pressed={$view === 'table'} onclick={() => view.set('table')} />
        </div>
      </div>

      <p class="total">{t('Total: {n} projects', { n: list.length })}</p>

      {#if $projects.isPending}
        <div class="grid">
          {#each Array.from({ length: 4 }) as _, i (i)}<div class="skeleton-box card-sk"></div>{/each}
        </div>
      {:else if $projects.isError}
        <p class="field-error">{t('Could not load projects.')} {tServer(($projects.error as Error)?.message)}</p>
      {:else if $view === 'grid'}
        <div class="grid">
          <button class="card new" onclick={newProject}>
            <Icon name="plus" size={20} /> {t('New project')}
          </button>
          {#each list as p (p._id)}
            <div class="card project">
              <a class="card-link" href="/project/{p._id}" aria-label={t('Open project {name}', { name: p.name ?? '' })}>
                <div class="thumb">
                  {#if thumb(p)}<img src={thumb(p)} alt="" loading="lazy" />{/if}
                  <div class="hover-info" aria-hidden="true">
                    {#if sizeLabel(p)}<span>{sizeLabel(p)}</span>{/if}
                    <span>{t('Scenarios: {n}', { n: p.numberOfEvaluations ?? 0 })}</span>
                  </div>
                  {#if p.contextStatus === 'PENDING'}<div class="pendingOverlay">{t('Building project context…')}</div>{/if}
                </div>
                <!-- Designsystem D: Datum als Kennung in Mono über dem Namen, darunter Varianten und Ort -->
                <div class="meta">
                  <span class="hk-kennung">{formatDate(p.createdAt)}</span>
                  <span class="project-name">{p.name}</span>
                  <span class="project-city">{t('Scenarios: {n}', { n: p.numberOfEvaluations ?? 0 })} · {p.city ?? t('Location not set')}{#if p.district} · {p.district}{/if}</span>
                </div>
              </a>
              {#if canDelete(p)}
                <div class="deleteButtonWrapper">
                  <IconButton icon="trash" label={t('Delete project {name}', { name: p.name ?? '' })} size="small" variant="secondary" onclick={() => (toDelete = p)} />
                </div>
              {/if}
            </div>
          {/each}
        </div>
      {:else}
        <div class="table-wrap">
          <table class="projects">
            <thead>
              <tr><th scope="col"><span class="visually-hidden">{t('Thumbnail')}</span></th><th scope="col">{t('Name')}</th><th scope="col">{t('Created')}</th><th scope="col">{t('Creator')}</th><th scope="col">{t('Members')}</th><th></th></tr>
            </thead>
            <tbody>
              <tr class="projectRow newrow">
                <td colspan="6"><button class="new-inline" onclick={newProject}><Icon name="plus" size={16} /> {t('New project')}</button></td>
              </tr>
              {#each list as p (p._id)}
                <tr class="projectRow" onclick={() => navigate(`/project/${p._id}`)}>
                  <td class="t-thumb">{#if thumb(p)}<img src={thumb(p)} alt="" loading="lazy" />{/if}</td>
                  <td><a href="/project/{p._id}" onclick={(e) => e.stopPropagation()}>{p.name}</a><br /><span class="muted">{p.city ?? ''}</span></td>
                  <td>{formatDate(p.createdAt)}</td>
                  <td>{[p.creator?.firstName, p.creator?.lastName].filter(Boolean).join(' ')}</td>
                  <td>
                    <span class="stack">
                      {#each (p.members ?? []).slice(0, 4) as m (m._id)}<Avatar name={m.firstName} email={m.email} size="1.5rem" />{/each}
                    </span>
                  </td>
                  <td>
                    {#if canDelete(p)}
                      <IconButton
                        icon="trash"
                        label={t('Delete project {name}', { name: p.name ?? '' })}
                        size="small"
                        onclick={(e) => {
                          e.stopPropagation();
                          toDelete = p;
                        }}
                      />
                    {/if}
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
      <LegalFooter />
    </main>
  </div>
</div>

<InviteToPlotraModal bind:open={inviteOpen} />

<Modal open={!!toDelete} onclose={() => (toDelete = null)} title={t('Delete project')} width="28rem">
  <p>{t('This action cannot be undone. All data will be lost, and if there are more members in the project, they will lose access to it.')}</p>
  {#snippet footer()}
    <Button onclick={() => (toDelete = null)}>{t('Cancel')}</Button>
    <Button variant="danger" loading={$del.isPending} onclick={() => toDelete && $del.mutate(toDelete._id)}>{t('Delete project')}</Button>
  {/snippet}
</Modal>

<Modal bind:open={mobileNotice} title={t("You're on your phone, right?")} width="24rem">
  <p>{t('Creating new projects is currently only supported on desktop devices. Please switch to a computer to create a new project.')}</p>
</Modal>

<style>
  .page {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
  }
  .layout {
    flex: 1;
    display: flex;
    min-height: 0;
  }
  .home-menu {
    width: max(20rem, 15%);
    max-width: 22rem;
    flex-shrink: 0;
    background: var(--green-50);
    padding: 3rem 2rem 1.5rem;
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-height: calc(100vh - var(--topbar-height));
    position: sticky;
    top: 0;
  }
  ul {
    list-style: none;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
  }
  .home-menu-button {
    width: 100%;
    text-align: left;
    font-size: var(--fs-sm);
    border-radius: var(--radius-sm);
    padding: 0.5rem 0.75rem;
    color: var(--grey-600);
  }
  .home-menu-button {
    display: flex;
    align-items: center;
    gap: 0.6rem;
  }
  .home-menu-button:hover {
    background: var(--green-150);
  }
  /* gewählter Filter: voller Grenzpunkt davor (wie die Themenwahl im Blog von plotra.ai) */
  .home-menu-button::before {
    content: '';
    box-sizing: border-box;
    flex: none;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    border: 2px solid var(--grey-400);
  }
  .home-menu-button.selected {
    color: var(--grey-700);
    font-weight: 600;
  }
  .home-menu-button.selected::before {
    border-color: var(--grey-700);
    background: var(--grey-700);
  }
  .spacer {
    flex: 1;
  }
  .betaBox {
    background: var(--grey-700);
    color: var(--white);
    border-radius: var(--ui-r);
    padding: 1.25rem;
    display: flex;
    flex-direction: column;
    gap: 0.6rem;
  }
  .betaBox p {
    font-size: var(--fs-xs);
    opacity: 0.85;
  }
  .powered {
    text-align: center;
    font-size: var(--fs-2xs);
    color: var(--grey-400);
    line-height: 1.4;
  }
  .main {
    flex: 1;
    min-width: 0;
    padding: 2.5rem 2.5rem 0;
  }
  .project-header-grid {
    display: flex;
    align-items: center;
    gap: 1rem;
    flex-wrap: wrap;
  }
  h4 {
    font-size: var(--fs-lg);
    font-weight: 500;
    margin-right: 0.5rem;
  }
  .controls {
    display: flex;
    gap: 0.75rem;
    flex: 1;
    min-width: 0;
    align-items: center;
  }
  .search-wrap {
    width: 14rem;
    min-width: 0;
  }
  .sort {
    display: flex;
    gap: 0.5rem;
    align-items: center;
  }
  .view-toggle {
    display: flex;
    gap: 0.25rem;
    margin-left: auto;
  }
  .mobile-filter {
    display: none;
  }
  .total {
    color: var(--grey-400);
    font-size: var(--fs-xs);
    margin: 1.25rem 0 0.75rem;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(13.75rem, 13.75rem));
    gap: 1.25rem;
  }
  .card {
    position: relative;
    height: 17.5rem;
    border-radius: var(--ui-r);
    border: 1px solid var(--grey-200);
    background: var(--white);
    overflow: hidden;
    transition: border-color var(--transition-control), box-shadow var(--transition-control);
  }
  .card-sk {
    height: 17.5rem;
  }
  .card.new {
    background: var(--white);
    color: #5b4ba3;
    border: 1.5px dashed #5b4ba3;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    font-weight: 500;
  }
  .card.new:hover {
    background: #f4f1fa;
  }
  .card.project:hover,
  .card.project:hover,
  .card.project:focus-within {
    border-color: var(--grey-500);
  }
  .card-link {
    display: flex;
    flex-direction: column;
    height: 100%;
    text-decoration: none;
    color: inherit;
  }
  .thumb {
    position: relative;
    height: 9.5rem;
    background: var(--grey-100);
    flex-shrink: 0;
  }
  .thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .hover-info {
    position: absolute;
    left: 0.5rem;
    bottom: 0.5rem;
    display: flex;
    gap: 0.35rem;
    opacity: 0;
    transition: opacity var(--transition-control);
  }
  .hover-info span {
    background: var(--grey-700);
    color: var(--white);
    font-size: var(--fs-2xs);
    padding: 2px 6px;
    border-radius: var(--ui-r-sm);
  }
  .card:hover .hover-info,
  .card:focus-within .hover-info {
    opacity: 1;
  }
  .pendingOverlay {
    position: absolute;
    inset: 0;
    background: #ffffffb3;
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: var(--fs-xs);
    color: var(--grey-600);
  }
  .meta {
    padding: 0.75rem 1rem;
    display: flex;
    flex-direction: column;
    gap: 0.1rem;
    min-width: 0;
    flex: 1;
  }
  .meta .hk-kennung {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    margin-bottom: 2px;
  }
  .project-name {
    font-weight: 600;
    color: var(--grey-700);
    font-size: var(--fs-sm);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .project-city {
    font-size: var(--fs-xs);
    color: var(--grey-500);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .deleteButtonWrapper {
    position: absolute;
    top: 0.5rem;
    right: 0.5rem;
    z-index: var(--z-projectcard-delete-button);
    opacity: 0;
    transition: opacity var(--transition-control);
  }
  .card:hover .deleteButtonWrapper,
  .card:focus-within .deleteButtonWrapper {
    opacity: 1;
  }
  .table-wrap {
    overflow-x: auto;
  }
  .projects {
    width: 100%;
    border-collapse: separate;
    border-spacing: 0 2px;
    font-size: var(--fs-sm);
  }
  th {
    text-align: left;
    font-weight: 500;
    color: var(--grey-400);
    font-size: var(--fs-xs);
    padding: 0.5rem;
  }
  .projectRow td {
    padding: 0.5rem;
    background: var(--grey-50);
    vertical-align: middle;
  }
  .projectRow td:first-child {
    border-radius: var(--ui-r-sm) 0 0 var(--ui-r-sm);
  }
  .projectRow td:last-child {
    border-radius: 0 var(--ui-r-sm) var(--ui-r-sm) 0;
  }
  .projectRow {
    cursor: pointer;
  }
  .projectRow:hover td {
    background: var(--green-50);
  }
  .projectRow a {
    color: var(--grey-700);
    font-weight: 600;
    text-decoration: none;
  }
  .t-thumb img {
    width: 64px;
    height: 40px;
    object-fit: cover;
    border-radius: 4px;
  }
  .new-inline {
    display: flex;
    gap: 0.4rem;
    align-items: center;
    color: var(--green-600);
    font-weight: 600;
  }
  .stack {
    display: inline-flex;
  }
  .stack :global(.itemCircle + .itemCircle) {
    margin-left: -6px;
  }

  @media (max-width: 1279px) {
    .view-toggle {
      display: none;
    }
  }
  @media (max-width: 992px) {
    .controls {
      flex-wrap: wrap;
    }
    .home-menu {
      width: 15rem;
      padding: 2rem 1rem 1rem;
    }
    .main {
      padding: 2rem 1.5rem 0;
    }
  }
  @media (max-width: 767px) {
    .home-menu {
      display: none;
    }
    .main {
      padding: 1.5rem 16px 0;
    }
    .mobile-filter {
      display: block;
      margin-left: auto;
    }
    .controls {
      flex-direction: column;
      align-items: stretch;
      flex-basis: 100%;
    }
    .search-wrap {
      width: 100%;
    }
    .sort :global(.dropdown) {
      flex: 1;
    }
    .grid {
      grid-template-columns: 1fr;
    }
  }
</style>
