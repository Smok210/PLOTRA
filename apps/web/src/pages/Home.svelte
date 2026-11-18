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
  import Icon from '../components/ui/Icon.svelte';
  import { projectApi } from '../lib/api/endpoints';
  import { qk } from '../lib/query';
  import { user, planType } from '../lib/stores/session';
  import { persisted, notify } from '../lib/stores/ui';
  import { formatDate } from '../lib/util/math';
  import { staticPlotUrl } from '../lib/util/mapbox';
  import { navigate } from '../lib/router';
  import { tooltip } from '../lib/actions/tooltip';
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

  // Zahl = Wert (DM Mono), Wort in DM Sans: die übersetzte Zeile an der Zahl teilen
  const MARK = '\u0000';
  const totalParts = $derived(t('Total: {n} projects', { n: MARK }).split(MARK));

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
      <button class="textlink" onclick={() => (inviteOpen = true)}>{t('Invite to PLOTRA')}<Icon name="arrow-up-right" size={14} /></button>
    </nav>

    <main class="main">
      <div class="kopf">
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
        <Button variant="primary" icon="plus" onclick={newProject}>{t('New project')}</Button>
      </div>
      <div class="werkzeuge">
        <div class="search-wrap"><SearchInput bind:value={search} label={t('Search projects')} stretch /></div>
        <div class="sort">
          <Select
            bind:value={sort}
            variant="quiet"
            ariaLabel={t('Sort projects by')}
            options={[
              { value: 'createdDate', label: t('Created at') },
              { value: 'az', label: 'A-Z' },
              { value: 'numberOfEvaluations', label: t('Scenarios') }
            ]}
          />
          <IconButton
            size="small"
            icon={ascending ? 'sort-asc' : 'sort-desc'}
            label={ascending ? t('Sort ascending') : t('Sort descending')}
            onclick={() => (ascending = !ascending)}
          />
        </div>
        <p class="total">{totalParts[0]}<span class="wert">{list.length}</span>{totalParts[1]}</p>
        <!-- Ansicht als Segmentschiene: Schiene #EAEFED, aktives Segment weiß mit violettem Ring -->
        <div class="view-toggle" role="group" aria-label={t('View')}>
          <button class="seg" class:active={$view === 'grid'} aria-pressed={$view === 'grid'} aria-label={t('Display as grid')} use:tooltip={t('Display as grid')} onclick={() => view.set('grid')}><Icon name="grid" size={16} /></button>
          <button class="seg" class:active={$view === 'table'} aria-pressed={$view === 'table'} aria-label={t('Display as table')} use:tooltip={t('Display as table')} onclick={() => view.set('table')}><Icon name="table" size={16} /></button>
        </div>
      </div>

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
                  <span class="created-at-text"><span class="datum">{formatDate(p.createdAt)}</span> · {t('Scenarios: {n}', { n: p.numberOfEvaluations ?? 0 })}</span>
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
                  <td class="datum">{formatDate(p.createdAt)}</td>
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
  /* Seitenleiste: keine Fläche, nur eine Haarlinie zur Liste */
  .home-menu {
    width: 15rem;
    flex-shrink: 0;
    border-right: 1px solid var(--linie);
    padding: 32px 16px 20px;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 16px;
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
    min-height: 34px;
    text-align: left;
    font-size: 14px;
    font-weight: 500;
    border-radius: var(--r-knopf-s);
    padding: 0 10px;
    color: var(--tinte-2);
    transition: background-color 160ms var(--kurve), color 160ms var(--kurve);
  }
  .home-menu-button:hover:not(.selected) {
    background: var(--hover);
    color: var(--tinte);
  }
  /* aktiver Ort: Fliederhauch, Text in Tinte 600 */
  .home-menu-button.selected {
    background: var(--v-50);
    color: var(--tinte);
    font-weight: 600;
  }
  .spacer {
    flex: 1;
  }
  .upgrade {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
    padding: 0 10px;
  }
  .upgrade p {
    font-size: 12.5px;
    color: var(--tinte-2);
    line-height: 1.45;
    margin: 0;
  }
  /* Textlink wie auf plotra.ai: Violett 600, Unterstreichung erst bei Hover, Pfeil rückt 3 px */
  .textlink {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 10px;
    font-size: 13px;
    font-weight: 600;
    color: var(--v-500);
    text-underline-offset: 3px;
  }
  .textlink:hover {
    text-decoration: underline;
  }
  .textlink :global(svg) {
    transition: transform 200ms var(--kurve);
  }
  .textlink:hover :global(svg) {
    transform: translate(2px, -2px);
  }
  .main {
    flex: 1;
    min-width: 0;
    padding: 32px clamp(20px, 3vw, 40px) 0;
    display: flex;
    flex-direction: column;
  }
  .kopf {
    display: flex;
    align-items: center;
    gap: 12px;
  }
  h1 {
    flex: 1;
    min-width: 0;
    font-size: 32px;
    font-weight: 600;
    line-height: 1.06;
    letter-spacing: -0.035em;
    color: var(--tinte);
    margin: 0;
  }
  .werkzeuge {
    display: flex;
    align-items: center;
    gap: 8px;
    margin: 24px 0 16px;
    padding-bottom: 16px;
    border-bottom: 1px solid var(--linie-2);
  }
  .search-wrap {
    width: 15rem;
    min-width: 0;
  }
  .search-wrap :global(.search) {
    height: 36px;
  }
  .sort {
    display: flex;
    gap: 2px;
    align-items: center;
  }
  .total {
    margin: 0 0 0 auto;
    padding-right: 8px;
    font-size: 12.5px;
    color: var(--tinte-2);
  }
  .total .wert {
    color: var(--tinte);
  }
  .view-toggle {
    display: flex;
    padding: 2px;
    border-radius: var(--r-knopf);
    background: var(--segment);
  }
  .seg {
    display: grid;
    place-items: center;
    width: 32px;
    height: 28px;
    border-radius: var(--r-reiter);
    color: var(--tinte-2);
    transition: background-color 160ms var(--kurve), color 160ms var(--kurve), box-shadow 160ms var(--kurve);
  }
  .seg:hover {
    color: var(--tinte);
  }
  .seg.active {
    background: #fff;
    color: var(--tinte);
    box-shadow: 0 0 0 1px var(--v-500);
  }
  .mobile-filter {
    display: none;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(15rem, 1fr));
    gap: 20px;
  }
  .card {
    position: relative;
    border-radius: var(--r-panel);
    border: 1px solid var(--linie);
    background: #fff;
    overflow: hidden;
    transition: border-color 160ms var(--kurve);
  }
  .card-sk {
    aspect-ratio: 14 / 12;
    border-radius: var(--r-panel);
  }
  .card.project:hover,
  .card.project:focus-within {
    border-color: var(--linie-knopf);
  }
  .card-link {
    display: flex;
    flex-direction: column;
    height: 100%;
    text-decoration: none;
    color: inherit;
  }
  .card-link:focus-visible {
    outline: none;
  }
  .card:has(.card-link:focus-visible) {
    outline: 2px solid var(--v-500);
    outline-offset: 2px;
  }
  .thumb {
    position: relative;
    aspect-ratio: 16 / 10;
    background: var(--flaeche);
    border-bottom: 1px solid var(--linie);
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
    background: rgb(255 255 255 / 0.75);
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 12.5px;
    color: var(--tinte-2);
  }
  .meta {
    padding: 12px 14px 14px;
    display: flex;
    flex-direction: column;
    gap: 3px;
    min-width: 0;
  }
  .project-name {
    font-weight: 600;
    color: var(--tinte);
    font-size: 14px;
    letter-spacing: -0.01em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .project-city {
    font-size: 12.5px;
    color: var(--tinte-2);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .created-at-text {
    font-size: 12.5px;
    color: var(--tinte-2);
    font-variant-numeric: tabular-nums;
  }
  /* Datum mit Monatswort ist kein Messwert: DM Sans mit Tabellenziffern, damit die Metazeile eine Schrift hat */
  .datum {
    font-weight: 400;
    font-variant-numeric: tabular-nums;
  }
  .deleteButtonWrapper {
    position: absolute;
    top: 8px;
    right: 8px;
    z-index: var(--z-projectcard-delete-button);
    opacity: 0;
    transition: opacity 160ms var(--kurve);
  }
  .card:hover .deleteButtonWrapper,
  .card:focus-within .deleteButtonWrapper {
    opacity: 1;
  }
  .table-wrap {
    overflow-x: auto;
  }
  /* Liste als Tabelle nach .s-vv: Kopf leise, Unterkante in Tinte, Zeilen mit leiser Haarlinie */
  .projects {
    width: 100%;
    border-collapse: collapse;
    font-size: 13.5px;
  }
  th {
    text-align: left;
    font-weight: 400;
    color: var(--tinte-2);
    font-size: 12.5px;
    padding: 0 10px 10px;
    border-bottom: 1px solid var(--tinte);
  }
  .projectRow td {
    padding: 9px 10px;
    border-bottom: 1px solid var(--linie-2);
    vertical-align: middle;
    color: var(--tinte);
    transition: background-color 160ms var(--kurve);
  }
  .projectRow td.datum {
    font-size: 12.5px;
    color: var(--tinte-2);
  }
  .projectRow {
    cursor: pointer;
  }
  .projectRow:hover td {
    background: var(--hover);
  }
  .projectRow a {
    color: var(--tinte);
    font-weight: 600;
    text-decoration: none;
  }
  .projectRow .muted {
    color: var(--tinte-2);
    font-size: 12.5px;
  }
  .t-thumb {
    width: 3.5rem;
  }
  .t-thumb img {
    display: block;
    width: 48px;
    height: 32px;
    object-fit: cover;
    border-radius: var(--r-marke);
    border: 1px solid var(--linie);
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
    .projectRow td,
    .seg,
    .textlink :global(svg) {
      transition: none;
    }
  }
  @media (max-width: 1100px) {
    .view-toggle {
      display: none;
    }
  }
  @media (max-width: 992px) {
    .home-menu {
      width: 13rem;
      padding: 28px 10px 16px;
    }
    .main {
      padding: 28px 24px 0;
    }
  }
  @media (max-width: 767px) {
    .home-menu {
      display: none;
    }
    .main {
      padding: 24px 16px 0;
    }
    .kopf {
      flex-wrap: wrap;
    }
    h1 {
      flex-basis: 100%;
      font-size: 26px;
    }
    .mobile-filter {
      display: block;
      flex: 1;
      min-width: 0;
    }
    .werkzeuge {
      flex-wrap: wrap;
    }
    .search-wrap {
      width: 100%;
    }
    .grid {
      grid-template-columns: 1fr;
    }
  }
</style>
