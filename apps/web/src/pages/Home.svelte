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
  import TextInput from '../components/ui/TextInput.svelte';
  import Avatar from '../components/ui/Avatar.svelte';
  import Icon from '../components/ui/Icon.svelte';
  import { projectApi } from '../lib/api/endpoints';
  import { qk } from '../lib/query';
  import { user, planType, userSettings } from '../lib/stores/session';
  import ModePickerDialog from '../components/modes/ModePickerDialog.svelte';
  import { MODE_PRESETS, WORK_MODES, isWorkMode, modePreset, DEFAULT_MODE, type WorkMode } from '../lib/modes/presets';
  import { OVERVIEW_COLUMNS, referenceProfile, sortByColumn, type OverviewColumnId } from '../lib/modes/overviewColumns';
  import { persisted, notify } from '../lib/stores/ui';
  import { formatDate, isSanitizedName } from '../lib/util/math';
  import { staticPlotUrl } from '../lib/util/mapbox';
  import { navigate } from '../lib/router';
  import { tooltip } from '../lib/actions/tooltip';
  import type { Project } from '../lib/types';
  import { t, tServer } from '../lib/i18n/index.svelte';

  type Filter = 'all' | 'mine' | 'shared';
  type Sort = 'createdDate' | 'az' | 'numberOfEvaluations';

  const client = useQueryClient();
  // Eignung im Hintergrund (Dok. 61 Stufe 2): fertige Läufe melden sich per Socket ('projectFiguresUpdated'); ohne Socket alle 20 s nachsehen
  const projects = createQuery({
    queryKey: qk.projects,
    queryFn: projectApi.list,
    refetchInterval: (q) => (Array.isArray(q.state.data) && (q.state.data as Project[]).some((p) => p.figures?.suitabilityPending) ? 20_000 : false)
  });

  let filter = $state<Filter>('all');
  // Arbeitsmodus (Dok. 61 §4/§5.1): die Übersicht folgt dem Modus des Nutzers; Filter „Modus“ zeigt nur Projekte eines Modus
  const myMode = $derived<WorkMode>(isWorkMode($userSettings.mode) ? $userSettings.mode : isWorkMode($user?.suggestedMode) ? $user!.suggestedMode! : DEFAULT_MODE);
  const preset = $derived(modePreset(myMode));
  const columns = $derived(preset.columns.map((id) => OVERVIEW_COLUMNS[id]));
  const cardColumns = $derived(columns.slice(0, 3));
  let modeFilter = $state<'all' | WorkMode>('all');
  /** Sortierung nach Kennwertspalte (Klick auf den Spaltenkopf); null = Sortierung der Auswahl oben */
  let colSort = $state<OverviewColumnId | null>(null);
  let colAsc = $state(false);
  function sortBy(id: OverviewColumnId) {
    if (colSort === id) colAsc = !colAsc;
    else {
      colSort = id;
      colAsc = false;
    }
  }
  $effect(() => {
    // anderer Modus → andere Spalten: Spaltensortierung zurücksetzen, wenn die Spalte fehlt
    if (colSort && !preset.columns.includes(colSort)) colSort = null;
  });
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

  // Umbenennen direkt in der Übersicht: nur der Name geht an den Server
  let toRename = $state<Project | null>(null);
  let renameDraft = $state('');
  let renameError = $state<string | null>(null);
  let renameInput: HTMLInputElement | undefined = $state();
  function startRename(p: Project) {
    toRename = p;
    renameDraft = p.name ?? '';
    renameError = null;
    queueMicrotask(() => {
      renameInput?.focus();
      renameInput?.select();
    });
  }
  const ren = createMutation({
    mutationFn: ({ id, name }: { id: string; name: string }) => projectApi.update(id, { name }),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: qk.projects });
      notify.success(t('Project renamed'));
      toRename = null;
    },
    onError: (e: Error) => notify.error(tServer(e.message))
  });
  function saveRename(e: Event) {
    e.preventDefault();
    if (!toRename || $ren.isPending) return;
    const name = renameDraft.trim();
    if (!isSanitizedName(name)) return void (renameError = t('Names can be 1 to 100 characters without special characters.'));
    if (name === toRename.name) return void (toRename = null);
    $ren.mutate({ id: toRename._id, name });
  }

  const isMine = (p: Project) => !p.creator?.userId || p.creator.userId === $user?._id;

  const list = $derived.by(() => {
    let l: Project[] = Array.isArray($projects.data) ? [...$projects.data] : [];
    if (filter === 'mine') l = l.filter(isMine);
    if (filter === 'shared') l = l.filter((p) => !isMine(p));
    if (modeFilter !== 'all') l = l.filter((p) => (p.effectiveMode ?? DEFAULT_MODE) === modeFilter);
    const q = search.trim().toLowerCase();
    if (q) l = l.filter((p) => [p.name, p.city, p.district].some((s) => s?.toLowerCase().includes(q)));
    const dir = ascending ? 1 : -1;
    l.sort((a, b) => {
      if (sort === 'az') return dir * (a.name ?? '').localeCompare(b.name ?? '');
      if (sort === 'numberOfEvaluations') return dir * ((a.numberOfEvaluations ?? 0) - (b.numberOfEvaluations ?? 0));
      return dir * (new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime());
    });
    if (colSort) l = sortByColumn(l, OVERVIEW_COLUMNS[colSort], (p) => p.figures, colAsc);
    return l;
  });

  // Zahl = Wert (Geist Mono Variable), Wort in Geist: die übersetzte Zeile an der Zahl teilen
  const MARK = '\u0000';
  const totalParts = $derived(t('Total: {n} projects', { n: MARK }).split(MARK));

  // Eignung nur bei gleichem Profil vergleichbar: Bezug = häufigstes Profil der gezeigten Projekte
  const colCtx = $derived({ refProfile: referenceProfile(list.map((p) => p.figures)) });
  const modeLabel = (m: unknown) => modePreset(m).label();

  // Redesign 25.11.2026 (Briefing 83 §4): großer Block für das neueste Projekt über der Liste, mit drei Kennwerten des Modus
  const latest = $derived.by(() => {
    const all: Project[] = Array.isArray($projects.data) ? $projects.data : [];
    return all.reduce<Project | null>((a, p) => (!a || new Date(p.createdAt ?? 0) > new Date(a.createdAt ?? 0) ? p : a), null);
  });
  const showLatest = $derived(!!latest && filter === 'all' && modeFilter === 'all' && !search.trim() && $view === 'grid' && list.length > 1);

  const heading = $derived(filter === 'all' ? t('All projects') : filter === 'mine' ? t('Created by me') : t('Shared with me'));

  function newProject() {
    if (window.innerWidth < 768) mobileNotice = true;
    else navigate('/project/new');
  }
  // Vorschau: Server-Thumbnail, sonst Karte mit Grundstücksgrenze in Graphit (Baukörper kennt die Liste nicht)
  const plotGeometry = (p: Project) => (p.property as { geometry?: { type?: string; coordinates?: unknown } } | undefined)?.geometry;
  const thumb = (p: Project) => p.thumbnail || p.zoomedThumbnail || staticPlotUrl(plotGeometry(p), p.contextBounds, 320, 200);
  const canDelete = (p: Project) => isMine(p) || p.userPermissions?.includes('DELETE:PROJECT');
  const canRename = (p: Project) => isMine(p) || p.userPermissions?.includes('UPDATE:PROJECT');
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
            onchange={() => (colSort = null)}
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
            onclick={() => {
              ascending = !ascending;
              colSort = null;
            }}
          />
        </div>
        <div class="mode-filter">
          <Select
            bind:value={modeFilter}
            variant="quiet"
            ariaLabel={t('Filter by work mode')}
            options={[{ value: 'all', label: t('All modes') }, ...WORK_MODES.map((m) => ({ value: m, label: MODE_PRESETS[m].label() }))]}
          />
        </div>
        <p class="total">{totalParts[0]}<span class="wert">{list.length}</span>{totalParts[1]}</p>
        <!-- Ansicht als Segmentschiene: Schiene Frost, aktives Segment Graphit -->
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
      {:else if !list.length && filter === 'all' && modeFilter === 'all' && !search.trim()}
        <!-- leere Startseite: erster Schritt passend zum Modus (Dok. 61 §3.2) -->
        <div class="empty">
          <span class="empty-icon" aria-hidden="true"><Icon name={preset.icon} size={22} /></span>
          <h2>{preset.firstProject()}</h2>
          <p>{preset.subtitle()} · {t('Mode: {mode}', { mode: preset.label() })}</p>
          <Button variant="primary" icon="plus" onclick={newProject}>{t('New project')}</Button>
        </div>
      {:else if $view === 'grid'}
        {#if showLatest && latest}
          <section class="latest" aria-label={t('Latest project')}>
            <div class="latest-copy">
              <span class="latest-label"><span class="latest-dot" aria-hidden="true"></span>{t('Latest project')}</span>
              <h2>{latest.name}</h2>
              {#if latest.city || latest.district}<p>{[latest.city, latest.district].filter(Boolean).join(' · ')}</p>{/if}
              <dl class="latest-figures">
                {#each cardColumns as col (col.id)}
                  {@const c = col.cell(latest.figures, colCtx)}
                  <div title={c.title}><dd class:muted={c.muted}>{c.text}</dd><dt>{col.label()}</dt></div>
                {/each}
              </dl>
              <Button href="/project/{latest._id}" iconRight="arrow-right">{t('Continue working')}</Button>
            </div>
            <a class="latest-thumb" href="/project/{latest._id}" aria-label={t('Open project {name}', { name: latest.name ?? '' })}>
              {#if thumb(latest)}<img src={thumb(latest)} alt="" />{/if}
            </a>
          </section>
        {/if}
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
                  <!-- die ersten drei Kennwerte des Modus (gewählte bzw. zuletzt bearbeitete Variante) -->
                  {#if cardColumns.every((col) => { const c = col.cell(p.figures, colCtx); return c.muted || !c.text || c.text === '–'; })}
                    <!-- noch keine Werte: der nächste Schritt statt drei Striche (Briefing 83 §4) -->
                    <span class="next-step">{t('No design yet')}<Icon name="chevron-right" size={12} /></span>
                  {:else}
                    <dl class="figures">
                      {#each cardColumns as col (col.id)}
                        {@const c = col.cell(p.figures, colCtx)}
                        <div title={c.title}><dt>{col.label()}</dt><dd class:muted={c.muted}>{c.text}</dd></div>
                      {/each}
                    </dl>
                  {/if}
                </div>
              </a>
              {#if canRename(p) || canDelete(p)}
                <div class="deleteButtonWrapper">
                  {#if canRename(p)}<IconButton icon="pencil" label={t('Rename project {name}', { name: p.name ?? '' })} size="small" variant="secondary" onclick={() => startRename(p)} />{/if}
                  {#if canDelete(p)}<IconButton icon="trash" label={t('Delete project {name}', { name: p.name ?? '' })} size="small" variant="secondary" onclick={() => (toDelete = p)} />{/if}
                </div>
              {/if}
            </div>
          {/each}
        </div>
      {:else}
        <div class="table-wrap">
          <table class="projects">
            <thead>
              <tr>
                <th scope="col"><span class="visually-hidden">{t('Thumbnail')}</span></th>
                <th scope="col">{t('Name')}</th>
                {#each columns as col (col.id)}
                  <th scope="col" class="fig" aria-sort={colSort === col.id ? (colAsc ? 'ascending' : 'descending') : undefined}>
                    {#if col.pending}
                      <span use:tooltip={col.hint?.() ?? ''}>{col.label()}</span>
                    {:else}
                      <button class="th-sort" class:on={colSort === col.id} onclick={() => sortBy(col.id)} use:tooltip={col.hint?.() ?? t('Sort by {column}', { column: col.label() })}>
                        {col.label()}{#if colSort === col.id}<Icon name={colAsc ? 'chevron-up' : 'chevron-down'} size={12} />{/if}
                      </button>
                    {/if}
                  </th>
                {/each}
                <th scope="col">{t('Members')}</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {#each list as p (p._id)}
                <tr class="projectRow" onclick={() => navigate(`/project/${p._id}`)}>
                  <td class="t-thumb">{#if thumb(p)}<img src={thumb(p)} alt="" loading="lazy" />{/if}</td>
                  <td class="t-name">
                    <a href="/project/{p._id}" onclick={(e) => e.stopPropagation()}>{p.name}</a>
                    <br /><span class="muted">{[p.city, isMine(p) ? null : [p.creator?.firstName, p.creator?.lastName].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}{#if p.effectiveMode && p.effectiveMode !== myMode}<span class="mode-tag">{modeLabel(p.effectiveMode)}</span>{/if}</span>
                  </td>
                  {#each columns as col (col.id)}
                    {@const c = col.cell(p.figures, colCtx)}
                    <td class="fig" class:muted={c.muted} class:pending={col.pending} title={c.title}>
                      <span class="fig-v">{c.text}</span>{#if c.sub}<span class="fig-sub">{c.sub}</span>{/if}
                    </td>
                  {/each}
                  <td>
                    <span class="stack">
                      {#each (p.members ?? []).slice(0, 4) as m (m._id)}<Avatar name={m.firstName} email={m.email} size="1.5rem" />{/each}
                    </span>
                  </td>
                  <td class="t-actions">
                    {#if canRename(p)}
                      <IconButton
                        icon="pencil"
                        label={t('Rename project {name}', { name: p.name ?? '' })}
                        size="small"
                        onclick={(e) => {
                          e.stopPropagation();
                          startRename(p);
                        }}
                      />
                    {/if}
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
<ModePickerDialog />

<Modal open={!!toDelete} onclose={() => (toDelete = null)} title={t('Delete project')} width="28rem">
  <p>{t('This action cannot be undone. All data will be lost, and if there are more members in the project, they will lose access to it.')}</p>
  {#snippet footer()}
    <Button onclick={() => (toDelete = null)}>{t('Cancel')}</Button>
    <Button variant="danger" loading={$del.isPending} onclick={() => toDelete && $del.mutate(toDelete._id)}>{t('Delete project')}</Button>
  {/snippet}
</Modal>

<Modal open={!!toRename} onclose={() => (toRename = null)} title={t('Rename project')} width="26rem">
  <form id="rename-project" onsubmit={saveRename} novalidate>
    <TextInput label={t('Project name')} bind:value={renameDraft} bind:inputEl={renameInput} error={renameError} maxlength={100} />
  </form>
  {#snippet footer()}
    <Button onclick={() => (toRename = null)}>{t('Cancel')}</Button>
    <Button type="submit" form="rename-project" variant="primary" loading={$ren.isPending}>{t('Save')}</Button>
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
  /* aktiver Ort: Frost, Text Graphit */
  .home-menu-button.selected {
    background: var(--frost);
    color: var(--ink);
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
  /* Textlink: Graphit, Unterstreichung erst bei Hover, Pfeil rückt 2 px */
  .textlink {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 4px 10px;
    font-size: 13px;
    font-weight: 500;
    color: var(--ink);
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
    font-size: 40px;
    font-weight: 500;
    line-height: 1.06;
    letter-spacing: -0.03em;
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
    background: var(--ink);
    color: #fff;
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
    border-radius: var(--r-kasten);
    border: 1px solid var(--linie);
    background: #fff;
    overflow: hidden;
    transition:
      border-color 200ms var(--kurve),
      transform 240ms var(--kurve);
  }
  .card-sk {
    aspect-ratio: 14 / 12;
    border-radius: var(--r-panel);
  }
  .card.project:hover,
  .card.project:focus-within {
    border-color: var(--fog);
  }
  .card.project:hover {
    transform: translateY(-2px);
  }
  .thumb img {
    transition: transform 400ms var(--kurve);
  }
  .card.project:hover .thumb img {
    transform: scale(1.02);
  }
  /* neuestes Projekt: Text links, Lageplan rechts, eine Haarlinie */
  .latest {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 42%);
    min-height: 260px;
    margin: 8px 0 32px;
    border: 1px solid var(--linie);
    border-radius: var(--r-kasten);
    background: #fff;
    overflow: hidden;
    animation: latest-in 320ms var(--kurve);
  }
  .latest-copy {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 6px;
    padding: 28px 32px;
  }
  .latest-label {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    font-size: 12px;
    color: var(--ink-60);
  }
  .latest-dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--ink);
  }
  .latest h2 {
    margin-top: 10px;
    font-size: 26px;
    font-weight: 500;
    letter-spacing: -0.02em;
    color: var(--ink);
  }
  .latest-copy > p {
    font-size: 13px;
    color: var(--ink-60);
  }
  .latest-figures {
    display: flex;
    gap: 40px;
    margin: 22px 0 24px;
  }
  .latest-figures div {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .latest-figures dd {
    margin: 0;
    font: 400 22px/1.1 var(--font-family-mono);
    font-variant-numeric: tabular-nums;
    color: var(--ink);
  }
  .latest-figures dd.muted {
    color: var(--fog);
  }
  .latest-figures dt {
    font-size: 12px;
    color: var(--ink-60);
  }
  .latest-thumb {
    display: block;
    border-left: 1px solid var(--linie);
    background: var(--canvas);
    overflow: hidden;
  }
  .latest-thumb img {
    width: 100%;
    height: 100%;
    object-fit: cover;
    transition: transform 500ms var(--kurve);
  }
  .latest-thumb:hover img {
    transform: scale(1.03);
  }
  @keyframes latest-in {
    from {
      opacity: 0;
      transform: translateY(6px);
    }
  }
  @media (max-width: 760px) {
    .latest {
      grid-template-columns: 1fr;
    }
    .latest-thumb {
      display: none;
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .latest,
    .card,
    .thumb img,
    .latest-thumb img {
      animation: none;
      transition: none;
    }
    .card.project:hover {
      transform: none;
    }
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
    outline: 2px solid var(--ink);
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
  /* Datum mit Monatswort ist kein Messwert: Geist mit Tabellenziffern, damit die Metazeile eine Schrift hat */
  .datum {
    font-weight: 400;
    font-variant-numeric: tabular-nums;
  }
  .next-step {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    margin-top: 10px;
    padding-top: 10px;
    border-top: 1px solid var(--linie-2);
    font-size: 12.5px;
    color: var(--ink-60);
  }
  .card.project:hover .next-step {
    color: var(--ink);
  }
  .deleteButtonWrapper {
    position: absolute;
    top: 8px;
    right: 8px;
    z-index: var(--z-projectcard-delete-button);
    display: flex;
    gap: 6px;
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
  .t-actions {
    white-space: nowrap;
    text-align: right;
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
    min-width: 3.5rem;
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
  /* Kennwertspalten (Dok. 61 §5.1): Zahl in Tinte mit Tabellenziffern, Zusatz klein darunter, grau = nicht vergleichbar/fehlt */
  th.fig {
    white-space: nowrap;
  }
  /* sieben Kennwertspalten + Name + Mitglieder passen so bei 1440 px ohne waagerechtes Schieben */
  th.fig,
  .projectRow td.fig {
    padding-left: 7px;
    padding-right: 7px;
  }
  .th-sort {
    display: inline-flex;
    align-items: center;
    gap: 2px;
    font: inherit;
    color: inherit;
    padding: 0;
  }
  .th-sort:hover,
  .th-sort.on {
    color: var(--tinte);
  }
  .projectRow td.fig {
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .fig-v {
    display: block;
  }
  .fig-sub {
    display: block;
    font-size: 11.5px;
    color: var(--tinte-2);
    max-width: 11rem;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .projectRow td.fig.muted .fig-v {
    color: var(--tinte-2);
  }
  .projectRow td.fig.pending .fig-v {
    color: var(--tinte-3, var(--tinte-2));
    font-style: italic;
    font-size: 12px;
  }
  .t-name {
    min-width: 10rem;
  }
  .mode-tag {
    margin-left: 6px;
    padding: 0 5px;
    border: 1px solid var(--linie);
    border-radius: var(--r-marke);
    font-size: 11px;
  }
  .figures {
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 6px;
    margin: 8px 0 0;
    padding-top: 8px;
    border-top: 1px solid var(--linie-2);
  }
  .figures div {
    min-width: 0;
  }
  .figures dt {
    font-size: 11px;
    color: var(--tinte-2);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .figures dd {
    margin: 0;
    font-size: 13px;
    font-weight: 600;
    color: var(--tinte);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .figures dd.muted {
    color: var(--tinte-2);
    font-weight: 400;
  }
  .mode-filter {
    display: flex;
  }
  .empty {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 8px;
    padding: 48px 0;
    max-width: 30rem;
  }
  .empty-icon {
    display: grid;
    place-items: center;
    width: 44px;
    height: 44px;
    border-radius: var(--r-knopf);
    background: var(--v-50);
    color: var(--v-500);
  }
  .empty h2 {
    margin: 4px 0 0;
    font-size: 22px;
    font-weight: 600;
    letter-spacing: -0.02em;
    color: var(--tinte);
  }
  .empty p {
    margin: 0 0 8px;
    font-size: 13.5px;
    color: var(--tinte-2);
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
