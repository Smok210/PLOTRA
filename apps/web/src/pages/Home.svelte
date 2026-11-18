<script lang="ts">
  import { createQuery, createMutation, useQueryClient } from '@tanstack/svelte-query';
  import AppTopbar from '../components/layout/AppTopbar.svelte';
  import LegalFooter from '../components/layout/LegalFooter.svelte';
  import InviteToPlotraModal from '../components/layout/InviteToPlotraModal.svelte';
  import Button from '../components/ui/Button.svelte';
  import IconButton from '../components/ui/IconButton.svelte';
  import Select from '../components/ui/Select.svelte';
  import SearchInput from '../components/ui/SearchInput.svelte';
  import Modal from '../components/ui/Modal.svelte';
  import Avatar from '../components/ui/Avatar.svelte';
  import { projectApi } from '../lib/api/endpoints';
  import { qk } from '../lib/query';
  import { user, planType } from '../lib/stores/session';
  import { persisted, notify } from '../lib/stores/ui';
  import { formatDate } from '../lib/util/math';
  import { staticPlotUrl } from '../lib/util/mapbox';
  import { navigate } from '../lib/router';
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
  // Vorschau: Server-Thumbnail, sonst Karte mit violetter Grundstücksgrenze (Baukörper kennt die Liste nicht)
  const plotGeometry = (p: Project) => (p.property as { geometry?: { type?: string; coordinates?: unknown } } | undefined)?.geometry;
  const thumb = (p: Project) => p.thumbnail || p.zoomedThumbnail || staticPlotUrl(plotGeometry(p), p.contextBounds, 320, 200);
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
        <div class="upgrade">
          <p>{t('Ready to go beyond PLOTRA Free?')}</p>
          <Button size="small" href="/plans">{t('Upgrade')}</Button>
        </div>
      {/if}
      <Button variant="ghost" size="small" iconRight="arrow-up-right" onclick={() => (inviteOpen = true)}>{t('Invite to PLOTRA')}</Button>
    </nav>

    <main class="main">
      <div class="project-header-grid">
        <h1>{heading}</h1>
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
        <Button variant="primary" icon="plus" onclick={newProject}>{t('New project')}</Button>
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
          {#each list as p (p._id)}
            <div class="card project">
              <a class="card-link" href="/project/{p._id}" aria-label={t('Open project {name}', { name: p.name ?? '' })}>
                <div class="thumb">
                  {#if thumb(p)}<img src={thumb(p)} alt="" loading="lazy" />{/if}
                  {#if p.contextStatus === 'PENDING'}<div class="pendingOverlay">{t('Building project context…')}</div>{/if}
                </div>
                <div class="meta">
                  <span class="project-name">{p.name}</span>
                  {#if p.city || p.district}<span class="project-city">{[p.city, p.district].filter(Boolean).join(' · ')}</span>{/if}
                  <span class="created-at-text">{formatDate(p.createdAt)} · {t('Scenarios: {n}', { n: p.numberOfEvaluations ?? 0 })}</span>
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
              {#each list as p (p._id)}
                <tr class="projectRow" onclick={() => navigate(`/project/${p._id}`)}>
                  <td class="t-thumb">{#if thumb(p)}<img src={thumb(p)} alt="" loading="lazy" />{/if}</td>
                  <td><a href="/project/{p._id}" onclick={(e) => e.stopPropagation()}>{p.name}</a>{#if p.city}<br /><span class="muted">{p.city}</span>{/if}</td>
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
  /* Filterleiste: keine Fläche, nur eine Haarlinie zur Liste */
  .home-menu {
    width: 15rem;
    flex-shrink: 0;
    border-right: 1px solid var(--grey-200);
    padding: 2.5rem 1.25rem 1.5rem;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 1rem;
    min-height: calc(100vh - var(--topbar-height));
    position: sticky;
    top: 0;
  }
  ul {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    align-self: stretch;
  }
  .home-menu-button {
    width: 100%;
    text-align: left;
    font-size: var(--fs-sm);
    border-radius: var(--ui-r-sm);
    padding: 0.45rem 0.75rem;
    color: var(--grey-500);
    transition: background-color 120ms ease-out, color 120ms ease-out;
  }
  .home-menu-button:hover:not(.selected) {
    background: var(--grey-50);
    color: var(--grey-700);
  }
  /* aktiver Ort = derselbe Baustein wie die gewählte Zeile im Objektbaum: Flieder-Fläche ohne Linie */
  .home-menu-button.selected {
    background: var(--blue-50);
    color: var(--blue-400);
    font-weight: 500;
  }
  .spacer {
    flex: 1;
  }
  .upgrade {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0.5rem;
    padding: 0 0.75rem;
  }
  .upgrade p {
    font-size: var(--fs-xs);
    color: var(--grey-600);
    line-height: 1.45;
    margin: 0;
  }
  .main {
    flex: 1;
    min-width: 0;
    padding: 2.5rem 2.5rem 0;
    display: flex;
    flex-direction: column;
  }
  .project-header-grid {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    flex-wrap: wrap;
  }
  h1 {
    font-size: var(--fs-xl);
    font-weight: 600;
    color: var(--grey-700);
    margin: 0 0.75rem 0 0;
    letter-spacing: -0.01em;
  }
  .controls {
    display: flex;
    gap: 0.5rem;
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
    gap: 2px;
    margin-left: auto;
  }
  .mobile-filter {
    display: none;
  }
  .total {
    color: var(--grey-500);
    font-size: var(--fs-xs);
    font-variant-numeric: tabular-nums;
    margin: 1.5rem 0 0.75rem;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(14rem, 1fr));
    gap: 1.25rem;
  }
  .card {
    position: relative;
    border-radius: var(--ui-r);
    border: 1px solid var(--grey-200);
    background: var(--white);
    overflow: hidden;
    transition: border-color 120ms ease-out;
  }
  .card-sk {
    aspect-ratio: 14 / 12;
  }
  .card.project:hover,
  .card.project:focus-within {
    border-color: var(--grey-400);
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
    aspect-ratio: 16 / 10;
    background: var(--grey-50);
    border-bottom: 1px solid var(--grey-200);
    flex-shrink: 0;
  }
  .thumb img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }
  .pendingOverlay {
    position: absolute;
    inset: 0;
    background: rgb(255 255 255 / 0.7);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: var(--fs-xs);
    color: var(--grey-600);
  }
  .meta {
    padding: 0.75rem 0.875rem 0.875rem;
    display: flex;
    flex-direction: column;
    gap: 0.2rem;
    min-width: 0;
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
  .created-at-text {
    font-size: var(--fs-xs);
    color: var(--grey-500);
    font-variant-numeric: tabular-nums;
  }
  .deleteButtonWrapper {
    position: absolute;
    top: 0.5rem;
    right: 0.5rem;
    z-index: var(--z-projectcard-delete-button);
    opacity: 0;
    transition: opacity 120ms ease-out;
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
    border-collapse: collapse;
    font-size: var(--fs-sm);
  }
  th {
    text-align: left;
    font-weight: 500;
    color: var(--grey-500);
    font-size: var(--fs-xs);
    padding: 0.5rem;
    border-bottom: 1px solid var(--grey-200);
  }
  .projectRow td {
    padding: 0.5rem;
    border-bottom: 1px solid var(--grey-200);
    vertical-align: middle;
    font-variant-numeric: tabular-nums;
    transition: background-color 120ms ease-out;
  }
  .projectRow {
    cursor: pointer;
  }
  .projectRow:hover td {
    background: var(--grey-50);
  }
  .projectRow a {
    color: var(--grey-700);
    font-weight: 600;
    text-decoration: none;
  }
  .projectRow .muted {
    color: var(--grey-500);
    font-size: var(--fs-xs);
  }
  .t-thumb {
    width: 3.5rem;
  }
  .t-thumb img {
    display: block;
    width: 48px;
    height: 32px;
    object-fit: cover;
    border-radius: var(--ui-r-sm);
    border: 1px solid var(--grey-200);
  }
  .stack {
    display: inline-flex;
  }
  .stack :global(.itemCircle + .itemCircle) {
    margin-left: -6px;
  }
  /* überlappende Initialen: weißer Spalt statt Rahmen */
  .stack :global(.itemCircle) {
    box-shadow: 0 0 0 1.5px var(--white);
  }
  .main > :global(:last-child) {
    margin-top: auto;
  }

  @media (prefers-reduced-motion: reduce) {
    .home-menu-button,
    .card,
    .deleteButtonWrapper,
    .projectRow td {
      transition: none;
    }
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
      width: 13rem;
      padding: 2rem 0.75rem 1rem;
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
