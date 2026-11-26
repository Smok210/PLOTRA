<script lang="ts">
  import { createQuery, createMutation, useQueryClient } from '@tanstack/svelte-query';
  import ProfileMenu from '../components/layout/ProfileMenu.svelte';
  import Wordmark from '../components/ui/Wordmark.svelte';
  import CreditMeter from '../components/ui/CreditMeter.svelte';
  import PlotPlan from '../components/ui/PlotPlan.svelte';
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
  import { staticPlotUrl, staticMapUrl } from '../lib/util/mapbox';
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
  const showLatest = $derived(!!latest && filter === 'all' && modeFilter === 'all' && !search.trim() && $view === 'grid');
  // Seitenleiste „Zuletzt geöffnet“: die drei neuesten Projekte
  const recent = $derived(
    (Array.isArray($projects.data) ? [...($projects.data as Project[])] : [])
      .sort((a, b) => new Date(b.createdAt ?? 0).getTime() - new Date(a.createdAt ?? 0).getTime())
      .slice(0, 3)
  );


  function newProject() {
    if (window.innerWidth < 768) mobileNotice = true;
    else navigate('/project/new');
  }
  // Vorschau: Isometrie der geplanten Gebäude (vom Arbeitsbereich abgelegt), sonst Server-Thumbnail, sonst Karte mit Grundstücksgrenze in Graphit (Baukörper kennt die Liste nicht)
  const plotGeometry = (p: Project) => (p.property as { geometry?: { type?: string; coordinates?: unknown } } | undefined)?.geometry;
  const thumb = (p: Project) => p.thumbnail || p.zoomedThumbnail || staticPlotUrl(plotGeometry(p), p.contextBounds, 320, 200);
  const canDelete = (p: Project) => isMine(p) || p.userPermissions?.includes('DELETE:PROJECT');
  const canRename = (p: Project) => isMine(p) || p.userPermissions?.includes('UPDATE:PROJECT');
</script>

<div class="workspace">
  <!-- Seitenleiste des Arbeitsbereichs (Redesign Stufe 3, Lovable-Mockup): Marke, Arbeitsbereich, Orte, zuletzt geöffnet, unten Konto -->
  <aside class="rail" aria-label={t('Workspace')}>
    <div class="rail-brand"><Wordmark zeichen /><span>{t('Workspace')}</span></div>
    <div class="team">
      <span class="team-avatar" aria-hidden="true">{($user?.firstName ?? $user?.email ?? 'P').slice(0, 1).toUpperCase()}</span>
      <span class="rail-copy"><strong>{[$user?.firstName, $user?.lastName].filter(Boolean).join(' ') || $user?.email}</strong><small>{t('Personal workspace')}</small></span>
    </div>
    <nav class="rail-nav" aria-label={t('Project filters')}>
      {#each [['all', t('All projects')], ['mine', t('Created by me')], ['shared', t('Shared with me')]] as [k, label], i (k)}
        <button class="rail-link" class:is-active={filter === k} aria-current={filter === k ? 'page' : undefined} onclick={() => (filter = k as Filter)}>
          <Icon name={i === 0 ? 'grid' : i === 1 ? 'user' : 'users'} size={16} /><span>{label}</span>
          {#if i === 0}<span class="rail-count">{Array.isArray($projects.data) ? $projects.data.length : ''}</span>{/if}
        </button>
      {/each}
      <a class="rail-link" href="/settings"><Icon name="settings" size={16} /><span>{t('Settings')}</span></a>
    </nav>
    {#if recent.length}
      <div class="rail-projects">
        <div class="rail-label"><span>{t('Recently opened')}</span><button class="rail-plus" aria-label={t('New project')} use:tooltip={t('New project')} onclick={newProject}><Icon name="plus" size={14} /></button></div>
        {#each recent as p (p._id)}
          <a class="rail-project" href="/project/{p._id}"><span class="project-dot" aria-hidden="true"></span><span class="ellipsis">{p.name}</span></a>
        {/each}
      </div>
    {/if}
    <div class="rail-bottom">
      {#if $planType === 'FREE'}
        <div class="upgrade">
          <p>{t('Ready to go beyond PLOTRA Free?')}</p>
          <Button size="small" href="/plans">{t('Upgrade')}</Button>
        </div>
      {/if}
      <button class="rail-small" onclick={() => (inviteOpen = true)}><Icon name="user-plus" size={15} />{t('Invite to PLOTRA')}</button>
      <a class="rail-small" href="https://plotra.ai" target="_blank" rel="noopener"><Icon name="arrow-up-right" size={15} />{t('To website')}</a>
      <div class="rail-profile">
        <ProfileMenu oben />
        <span class="rail-copy"><strong>{[$user?.firstName, $user?.lastName].filter(Boolean).join(' ') || $user?.email}</strong><small><CreditMeter /></small></span>
      </div>
    </div>
  </aside>

  <main class="main">
    <header class="list-topbar">
      <div><h1>{t('Projects')}</h1><span class="mono">{t('{n} plots', { n: Array.isArray($projects.data) ? $projects.data.length : 0 })}</span></div>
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
      <Button variant="primary" icon="plus" size="small" onclick={newProject}>{t('New project')}</Button>
    </header>

    <div class="page-body">
      {#if $projects.isPending}
        <div class="grid">
          {#each Array.from({ length: 3 }) as _, i (i)}<div class="skeleton-box card-sk"></div>{/each}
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
      {:else}
        {#if showLatest && latest}
          <!-- „Zuletzt geöffnet“: große Zahlen links, Lageplan rechts -->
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
              <Button href="/project/{latest._id}" size="small" iconRight="arrow-right">{t('Continue working')}</Button>
            </div>
            <a class="latest-thumb" href="/project/{latest._id}" aria-label={t('Open project {name}', { name: latest.name ?? '' })}>
              {#if latest.isoImage || latest.thumbnail}<img src={latest.isoImage || latest.thumbnail} alt="" />{:else}<PlotPlan geometry={plotGeometry(latest)} map={staticMapUrl(latest.contextBounds, 640, 400)} />{/if}
              <!-- Ort steht schon links unter dem Projektnamen (Nutzer 26.11.): im Bild nur der Pfeil -->
              <span class="latest-caption"><Icon name="arrow-up-right" size={14} /></span>
            </a>
          </section>
        {/if}

        <div class="library-toolbar">
          <div class="filters" role="tablist" aria-label={t('Project filters')}>
            {#each [['all', t('All projects')], ['mine', t('Created by me')], ['shared', t('Shared with me')]] as [k, label], i (k)}
              <button role="tab" class:active={filter === k} aria-selected={filter === k} onclick={() => (filter = k as Filter)}>{label}{#if i === 0}<span class="mono">{Array.isArray($projects.data) ? $projects.data.length : ''}</span>{/if}</button>
            {/each}
          </div>
          <div class="controls">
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
            <div class="view-toggle" role="group" aria-label={t('View')}>
              <button class="seg" class:active={$view === 'grid'} aria-pressed={$view === 'grid'} aria-label={t('Display as grid')} use:tooltip={t('Display as grid')} onclick={() => view.set('grid')}><Icon name="grid" size={16} /></button>
              <button class="seg" class:active={$view === 'table'} aria-pressed={$view === 'table'} aria-label={t('Display as table')} use:tooltip={t('Display as table')} onclick={() => view.set('table')}><Icon name="table" size={16} /></button>
            </div>
          </div>
        </div>

        {#if $view === 'grid'}
          <div class="grid">
            {#each list as p (p._id)}
              <article class="card project">
                <a class="card-link" href="/project/{p._id}" aria-label={t('Open project {name}', { name: p.name ?? '' })}>
                  <div class="thumb">
                    {#if p.isoImage || p.thumbnail}<img src={p.isoImage || p.thumbnail} alt="" loading="lazy" />{:else}<PlotPlan geometry={plotGeometry(p)} map={staticMapUrl(p.contextBounds, 560, 420)} />{/if}
                    {#if p.contextStatus === 'PENDING'}<div class="pendingOverlay">{t('Building project context…')}</div>{/if}
                  </div>
                  <div class="meta">
                    <div class="title-row"><span class="project-name">{p.name}</span><Icon name="arrow-up-right" size={14} /></div>
                    {#if p.city || p.district}<span class="project-city"><Icon name="point" size={12} />{[p.city, p.district].filter(Boolean).join(' · ')}</span>{/if}
                    <!-- die ersten drei Kennwerte des Modus (gewählte bzw. zuletzt bearbeitete Variante) -->
                    {#if cardColumns.every((col) => { const c = col.cell(p.figures, colCtx); return c.muted || !c.text || c.text === '–'; })}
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
                <div class="card-footer">
                  <span class="mono">{t('Scenarios: {n}', { n: p.numberOfEvaluations ?? 0 })}</span>
                  <span class="mono datum">{formatDate(p.createdAt)}</span>
                  {#if canRename(p)}<IconButton icon="pencil" label={t('Rename project {name}', { name: p.name ?? '' })} size="small" onclick={() => startRename(p)} />{/if}
                  {#if canDelete(p)}<IconButton icon="trash" label={t('Delete project {name}', { name: p.name ?? '' })} size="small" onclick={() => (toDelete = p)} />{/if}
                </div>
              </article>
            {/each}
            {#if !search.trim() && filter === 'all'}
              <button class="card empty-card" onclick={newProject}><span class="add-icon"><Icon name="plus" size={16} /></span><strong>{t('The next plot')}</strong><span>{t('New project')}</span></button>
            {/if}
          </div>
          {#if !list.length}<p class="none">{t('No projects found.')}</p>{/if}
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
                    <td class="t-thumb">{#if p.isoImage || p.thumbnail}<img src={p.isoImage || p.thumbnail} alt="" loading="lazy" />{:else}<PlotPlan geometry={plotGeometry(p)} points={false} />{/if}</td>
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
      {/if}
      <footer class="page-footer"><span>PLOTRA</span><span class="mono">{totalParts[0]}{list.length}{totalParts[1]}</span><LegalFooter /></footer>
    </div>
  </main>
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
  /* Projektübersicht nach dem Lovable-Mockup (Stufe 3): eckig, Haarlinien, große Zahlen. Seitenleiste Frost, Inhalt Canvas, Karten Weiß. */
  .workspace {
    display: grid;
    grid-template-columns: 218px minmax(0, 1fr);
    min-height: 100vh;
    background: var(--canvas);
    color: var(--ink);
    font-size: 13px;
  }
  .mono { font-family: var(--font-family-mono); font-variant-numeric: tabular-nums; }
  .ellipsis { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }

  /* ---- Seitenleiste ---- */
  .rail {
    position: sticky;
    top: 0;
    height: 100vh;
    display: flex;
    flex-direction: column;
    padding: 14px 10px 14px;
    background: var(--frost);
    border-right: 1px solid var(--hairline);
    overflow-y: auto;
  }
  .rail-brand { display: flex; align-items: center; gap: 12px; padding: 0 6px 18px; font-size: 13px; font-weight: 500; }
  .team {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 10px 8px;
    border: 1px solid var(--hairline);
    background: var(--paper);
    margin-bottom: 22px;
    min-width: 0;
  }
  .team-avatar {
    width: 29px;
    height: 29px;
    flex-shrink: 0;
    display: grid;
    place-items: center;
    border: 1px solid var(--hairline);
    background: var(--white);
    border-radius: var(--r-knopf-s);
    font-weight: 500;
  }
  .rail-copy { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
  .rail-copy strong { font-size: 12px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rail-copy small { font-size: 11px; color: var(--ink-60); }
  .rail-nav { display: flex; flex-direction: column; gap: 2px; }
  .rail-link {
    display: flex;
    align-items: center;
    gap: 12px;
    height: 34px;
    padding: 0 10px;
    border-radius: var(--r-knopf-s);
    color: var(--ink-60);
    font-size: 13px;
    text-decoration: none;
    text-align: left;
    width: 100%;
  }
  .rail-link:hover { background: var(--paper); color: var(--ink); }
  .rail-link.is-active { background: var(--white); color: var(--ink); font-weight: 500; }
  .rail-count { margin-left: auto; font: 11px var(--font-family-mono); }
  .rail-projects { margin-top: 30px; }
  .rail-label { display: flex; align-items: center; justify-content: space-between; padding: 0 10px 8px; font-size: 12px; color: var(--ink-60); }
  .rail-plus { width: 22px; height: 22px; display: grid; place-items: center; border-radius: var(--r-knopf-s); color: var(--ink-60); }
  .rail-plus:hover { background: var(--paper); color: var(--ink); }
  .rail-project { display: flex; align-items: center; gap: 12px; height: 32px; padding: 0 10px; border-radius: var(--r-knopf-s); color: var(--ink-60); text-decoration: none; font-size: 13px; }
  .rail-project:hover { background: var(--paper); color: var(--ink); }
  .project-dot { width: 7px; height: 7px; border: 1px solid var(--fog); border-radius: 50%; flex-shrink: 0; }
  .rail-bottom { margin-top: auto; display: flex; flex-direction: column; gap: 2px; padding-top: 20px; }
  .upgrade { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 0 10px 12px; }
  .upgrade p { margin: 0; font-size: 12px; color: var(--ink-60); line-height: 1.4; }
  .rail-small { display: flex; align-items: center; gap: 10px; height: 32px; padding: 0 10px; border-radius: var(--r-knopf-s); color: var(--ink-60); font-size: 12px; text-decoration: none; text-align: left; }
  .rail-small:hover { background: var(--paper); color: var(--ink); }
  .rail-profile { display: flex; align-items: center; gap: 10px; border-top: 1px solid var(--hairline); margin-top: 10px; padding: 14px 4px 0; min-width: 0; }

  /* ---- Inhalt ---- */
  .main { min-width: 0; display: flex; flex-direction: column; }
  .list-topbar {
    position: sticky;
    top: 0;
    z-index: 5;
    height: 48px;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding: 0 24px;
    background: var(--white);
    border-bottom: 1px solid var(--hairline);
  }
  .list-topbar > div:first-child { display: flex; align-items: baseline; gap: 12px; }
  .list-topbar h1 { font-size: 15px; font-weight: 500; line-height: 1; margin: 0; letter-spacing: 0; }
  .list-topbar .mono { font-size: 11px; color: var(--ink-60); }
  .mobile-filter { display: none; }
  .page-body { padding: 20px 24px 0; max-width: 1600px; width: 100%; flex: 1; display: flex; flex-direction: column; }

  /* „Zuletzt geöffnet“ */
  .latest {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 47%;
    min-height: 236px;
    background: var(--white);
    border: 1px solid var(--hairline);
    margin-bottom: 32px;
    animation: latest-in 320ms var(--kurve) both;
  }
  .latest-copy { padding: 24px 20px; display: flex; flex-direction: column; align-items: flex-start; min-width: 0; }
  .latest-label { display: flex; align-items: center; gap: 7px; font-size: 12px; color: var(--ink-60); }
  .latest-dot { width: 5px; height: 5px; border-radius: 50%; background: var(--ink); }
  .latest h2 { font-size: 22px; font-weight: 500; line-height: 1.2; margin: 16px 0 0; letter-spacing: -0.01em; }
  .latest-copy > p { font-size: 12px; color: var(--ink-60); margin: 6px 0 0; }
  .latest-figures { display: flex; gap: 34px; margin: 24px 0; }
  .latest-figures div { display: flex; flex-direction: column; gap: 8px; }
  .latest-figures dd { margin: 0; font-size: 26px; font-weight: 400; line-height: 1; font-variant-numeric: tabular-nums; letter-spacing: -0.01em; }
  .latest-figures dd.muted { color: var(--fog); }
  .latest-figures dt { font-size: 11px; color: var(--ink-60); }
  .latest-copy :global(.btn) { margin-top: auto; }
  .latest-thumb { position: relative; display: block; border-left: 1px solid var(--hairline); background: var(--paper); overflow: hidden; }
  .latest-thumb { background: var(--white); }
  /* Isometrie läuft zu den Rändern ins Weiß der Karte aus (Nutzer 26.11.: sonst wirkte die Kartenfläche rechts offen) */
  .latest-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; -webkit-mask-image: radial-gradient(ellipse 62% 66% at 54% 52%, #000 58%, transparent 100%); mask-image: radial-gradient(ellipse 62% 66% at 54% 52%, #000 58%, transparent 100%); }
  /* im Dunkelmodus kein Auslauf: das helle Bild würde in einen grauen Hof auslaufen */
  :global([data-theme='dark']) .latest-thumb img { -webkit-mask-image: none; mask-image: none; }
  .latest-thumb :global(.plotplan) { position: absolute; inset: 0; }
  .latest-caption { position: absolute; left: 12px; right: 12px; bottom: 10px; display: flex; justify-content: flex-end; align-items: center; font-size: 10px; color: var(--ink-60); }
  @keyframes latest-in { from { opacity: 0; transform: translateY(6px); } }

  /* Filterreiter + Werkzeuge */
  .library-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding-bottom: 14px;
    margin-bottom: 20px;
    border-bottom: 1px solid var(--hairline);
    flex-wrap: wrap;
  }
  .filters { display: flex; gap: 20px; }
  .filters button { height: 32px; padding: 0; border-bottom: 1px solid transparent; color: var(--ink-60); font-size: 13px; display: flex; align-items: center; gap: 6px; }
  .filters button:hover { color: var(--ink); }
  .filters button.active { color: var(--ink); border-bottom-color: var(--zustand); font-weight: 500; }
  .filters .mono { font-size: 11px; font-weight: 400; }
  .controls { display: flex; align-items: center; gap: 8px; margin-left: auto; }
  .search-wrap { width: 200px; }
  .sort { display: flex; align-items: center; gap: 2px; }
  .mode-filter { display: flex; }
  .view-toggle { display: flex; gap: 2px; padding-left: 8px; border-left: 1px solid var(--hairline); }
  .seg { width: 30px; height: 30px; display: grid; place-items: center; border-radius: var(--r-knopf); color: var(--ink-60); }
  .seg:hover { background: var(--frost); color: var(--ink); }
  .seg.active { background: var(--zustand); color: var(--auf-zustand); }

  /* Kacheln */
  .grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px; }
  .card { position: relative; background: var(--white); border: 1px solid var(--hairline); min-width: 0; display: flex; flex-direction: column; transition: border-color 200ms var(--kurve); }
  .card.project:hover { border-color: var(--fog); }
  .card-sk { height: 320px; }
  .card-link { display: block; color: inherit; text-decoration: none; flex: 1; }
  .card-link:focus-visible { outline: none; }
  .card:has(.card-link:focus-visible) { outline: 2px solid var(--fokus); outline-offset: 2px; }
  .thumb { position: relative; margin: 16px 16px 0; aspect-ratio: 4 / 3; overflow: hidden; background: var(--paper); }
  .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .pendingOverlay { position: absolute; inset: 0; display: grid; place-items: center; background: color-mix(in srgb, var(--white) 80%, transparent); font-size: 12px; color: var(--ink-60); }
  .meta { padding: 16px 16px 12px; display: flex; flex-direction: column; min-width: 0; }
  .title-row { display: flex; justify-content: space-between; align-items: flex-start; gap: 8px; }
  .project-name { font-size: 13px; font-weight: 500; line-height: 1.4; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .title-row :global(svg) { flex-shrink: 0; color: var(--ink-60); }
  .project-city { display: flex; align-items: center; gap: 4px; margin-top: 6px; font-size: 11px; color: var(--ink-60); white-space: nowrap; overflow: hidden; }
  .next-step { display: flex; align-items: center; gap: 2px; border-top: 1px solid var(--hairline); margin-top: 16px; padding-top: 12px; font-size: 12px; font-weight: 500; color: var(--ink); }
  .card-footer { display: flex; align-items: center; gap: 8px; padding: 6px 8px 6px 16px; border-top: 1px solid var(--hairline); font-size: 10px; color: var(--ink-60); min-height: 40px; }
  .card-footer .datum { margin-left: auto; }
  .empty-card { min-height: 300px; align-items: center; justify-content: center; gap: 8px; border-style: dashed; border-color: var(--fog); background: transparent; color: var(--ink); }
  .empty-card:hover { background: var(--white); }
  .empty-card strong { font-size: 13px; font-weight: 500; }
  .empty-card > span:last-child { font-size: 12px; color: var(--ink-60); }
  .add-icon { width: 32px; height: 32px; display: grid; place-items: center; background: var(--frost); border-radius: var(--r-marke); }
  .none { color: var(--ink-60); font-size: 13px; padding: 24px 0; }
  .page-footer { margin-top: auto; display: flex; align-items: center; gap: 16px; padding: 30px 0 16px; color: var(--ink-60); font-size: 11px; flex-wrap: wrap; }
  .page-footer :global(footer), .page-footer :global(nav) { margin: 0 0 0 auto; padding: 0; }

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
    border-radius: var(--r-kasten);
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
    background: var(--frost-50);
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
    box-shadow: 0 0 0 1px var(--white);
  }

  /* Kennwerte der Kachel: drei Spalten über einer Haarlinie, Werte in Mono */
  .figures { display: grid; grid-template-columns: 1fr 1.15fr 0.8fr; gap: 7px; border-top: 1px solid var(--hairline); margin: 16px 0 0; padding-top: 12px; }
  .figures div { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
  .figures dt { font-size: 10px; color: var(--ink-60); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .figures dd { margin: 0; font: 400 12px var(--font-family-mono); font-variant-numeric: tabular-nums; white-space: nowrap; color: var(--ink); }
  .figures dd.muted { color: var(--fog); }
  .t-thumb :global(.plotplan) { width: 64px; height: 44px; }

  @media (prefers-reduced-motion: reduce) {
    .latest { animation: none; }
  }
  @media (max-width: 1200px) {
    .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  @media (max-width: 900px) {
    .workspace { grid-template-columns: minmax(0, 1fr); }
    .rail { display: none; }
    .mobile-filter { display: block; margin-left: auto; }
    .latest { grid-template-columns: 1fr; }
    .latest-thumb { display: none; }
    .search-wrap { width: auto; flex: 1; }
    .controls { width: 100%; }
    .filters { display: none; }
  }
  @media (max-width: 640px) {
    .grid { grid-template-columns: 1fr; }
    .page-body { padding: 16px 16px 0; }
    .list-topbar { padding: 0 16px; }
    .mode-filter, .view-toggle { display: none; }
  }
</style>
