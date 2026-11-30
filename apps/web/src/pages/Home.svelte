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
  import { OVERVIEW_COLUMNS, mixParts, mixText, referenceProfile, sortByColumn, type OverviewColumnId } from '../lib/modes/overviewColumns';
  import { recentProjects } from '../lib/stores/recentProjects';
  import { PAL } from '../lib/palette.gen';
  import { persisted, notify } from '../lib/stores/ui';
  import { formatDate, formatDateTime, isSanitizedName } from '../lib/util/math';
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

  // Eignung nur bei gleichem Profil vergleichbar: Bezug = häufigstes Profil der gezeigten Projekte
  const colCtx = $derived({ refProfile: referenceProfile(list.map((p) => p.figures)) });
  const modeLabel = (m: unknown) => modePreset(m).label();

  const all = $derived<Project[]>(Array.isArray($projects.data) ? ($projects.data as Project[]) : []);
  // Server legt ohne Namen „New project“ an: in der Oberfläche übersetzt zeigen
  const displayName = (p: Project) => (!p.name || p.name === 'New project' ? t('New project') : p.name);
  // gleich lautende Namen (mehrere Projekte auf demselben Flurstück): Zusatzzeile mit Anlagezeitpunkt zur Unterscheidung
  const nameCount = $derived.by(() => {
    const m = new Map<string, number>();
    for (const p of all) m.set(displayName(p), (m.get(displayName(p)) ?? 0) + 1);
    return m;
  });
  const distinction = (p: Project) => ((nameCount.get(displayName(p)) ?? 0) > 1 && p.createdAt ? t('Created {date}', { date: formatDateTime(p.createdAt) }) : null);

  // „Zuletzt geöffnet“ (in diesem Browser gemerkt, siehe recentProjects); ohne Eintrag das neueste Projekt
  const opened = $derived(
    (Array.isArray($recentProjects) ? $recentProjects : []).map((e) => all.find((p) => p._id === e.id)).filter((p): p is Project => !!p)
  );
  const newest = $derived(all.reduce<Project | null>((a, p) => (!a || new Date(p.createdAt ?? 0) > new Date(a.createdAt ?? 0) ? p : a), null));
  const latest = $derived(opened[0] ?? newest);
  const showLatest = $derived(!!latest && filter === 'all' && modeFilter === 'all' && !search.trim() && $view === 'grid');
  // das Projekt im großen Block steht nicht noch einmal als Kachel darunter
  const gridList = $derived(showLatest && latest ? list.filter((p) => p._id !== latest._id) : list);
  const recent = $derived(opened.slice(0, 3));
  // Lageplan im breiten Bildfeld des großen Blocks: im Seitenverhältnis des Felds zeichnen, sonst wird das Grundstück angeschnitten
  let thumbW = $state(0);
  let thumbH = $state(0);
  const thumbAspect = $derived(thumbW > 0 && thumbH > 0 ? thumbW / thumbH : 2.3);
  // Mitglieder-Spalte nur, wenn überhaupt ein Projekt mit anderen geteilt ist
  const anyShared = $derived(all.some((p) => (p.members?.length ?? 0) > 1 || !isMine(p)));

  /** Mix-Balken: Anteile je Zimmerzahl in den Wohnungsfarben */
  const mixColor = (rooms: number) => PAL[`apt${rooms}` as 'apt1'];
  const unitsByType = (p: Project) => {
    const by: Record<string, number> = {};
    for (const [i, k] of ['Studio', '1-bed', '2-bed', '3-bed', '4-bed'].entries()) {
      const part = mixParts(p.figures).find((x) => x.rooms === i + 1);
      if (part) by[k] = part.n;
    }
    return by;
  };

  function newProject() {
    if (window.innerWidth < 768) mobileNotice = true;
    else navigate('/project/new');
  }
  // Vorschau in einer Bildsprache (Nutzer 30.11.): Isometrie der geplanten Gebäude (vom Arbeitsbereich abgelegt), sonst der
  // Lageplan des Grundstücks auf Raster – kein Luftbild, keine Straßenkarte
  const plotGeometry = (p: Project) => (p.property as { geometry?: { type?: string; coordinates?: unknown } } | undefined)?.geometry;
  const canDelete = (p: Project) => isMine(p) || p.userPermissions?.includes('DELETE:PROJECT');
  const canRename = (p: Project) => isMine(p) || p.userPermissions?.includes('UPDATE:PROJECT');
</script>

<div class="workspace">
  <!-- Seitenleiste: Marke, Orte, zuletzt geöffnet, unten Konto. Filter stehen nur einmal – als Reiter über der Liste (Nutzer 30.11.) -->
  <aside class="rail" aria-label={t('Workspace')}>
    <div class="rail-brand"><Wordmark zeichen /><span>{t('Workspace')}</span></div>
    <nav class="rail-nav" aria-label={t('Workspace')}>
      <a class="rail-link is-active" href="/" aria-current="page"><Icon name="grid" size={16} /><span>{t('Projects')}</span></a>
      <a class="rail-link" href="/settings"><Icon name="settings" size={16} /><span>{t('Settings')}</span></a>
    </nav>
    {#if recent.length}
      <div class="rail-projects">
        <div class="rail-label"><span>{t('Recently opened')}</span><button class="rail-plus" aria-label={t('New project')} use:tooltip={t('New project')} onclick={newProject}><Icon name="plus" size={14} /></button></div>
        {#each recent as p (p._id)}
          {@const d = distinction(p)}
          <a class="rail-project" href="/project/{p._id}" title={d ? `${displayName(p)} · ${d}` : displayName(p)}>
            <span class="project-dot" aria-hidden="true"></span>
            <span class="rail-project-copy"><span class="ellipsis">{displayName(p)}</span>{#if d}<small class="ellipsis">{formatDate(p.createdAt)}</small>{/if}</span>
          </a>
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
      <h1>{t('Projects')}</h1>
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
          {@const d = distinction(latest)}
          <!-- zuletzt geöffnetes (sonst neuestes) Projekt: kompakt, Zahlen links, Isometrie rechts; steht unten nicht noch einmal -->
          <section class="latest" aria-label={opened.length ? t('Recently opened') : t('Latest project')}>
            <div class="latest-copy">
              <span class="latest-label"><span class="latest-dot" aria-hidden="true"></span>{opened.length ? t('Recently opened') : t('Latest project')}</span>
              <h2>{displayName(latest)}</h2>
              {#if d || latest.city || latest.district}<p>{d ?? [latest.city, latest.district].filter(Boolean).join(' · ')}</p>{/if}
              <dl class="latest-figures">
                {#each cardColumns as col (col.id)}
                  {@const c = col.cell(latest.figures, colCtx)}
                  <div title={col.id === 'unitsMix' ? mixText(unitsByType(latest)) || c.title : c.title}>
                    <dd class:muted={c.muted}>{c.text}{#if col.id === 'unitsMix' && mixParts(latest.figures).length}<span class="mix" aria-hidden="true">{#each mixParts(latest.figures) as m (m.rooms)}<i style="flex-grow:{m.n};background:{mixColor(m.rooms)}"></i>{/each}</span>{/if}</dd>
                    <dt>{col.id === 'unitsMix' ? t('Units') : col.label()}</dt>
                  </div>
                {/each}
              </dl>
              <Button href="/project/{latest._id}" size="small" iconRight="arrow-right">{t('Continue working')}</Button>
            </div>
            <a class="latest-thumb" bind:clientWidth={thumbW} bind:clientHeight={thumbH} href="/project/{latest._id}" aria-label={t('Open project {name}', { name: displayName(latest) })}>
              {#if latest.isoImage}<img src={latest.isoImage} alt="" />{:else}<PlotPlan geometry={plotGeometry(latest)} aspect={thumbAspect} />{/if}
            </a>
          </section>
        {/if}

        <div class="library-toolbar">
          <div class="filters" role="tablist" aria-label={t('Project filters')}>
            {#each [['all', t('All projects')], ['mine', t('Created by me')], ['shared', t('Shared with me')]] as [k, label], i (k)}
              <button role="tab" class:active={filter === k} aria-selected={filter === k} onclick={() => (filter = k as Filter)}>{label}{#if i === 0}<span class="mono">{all.length}</span>{/if}</button>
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
            {#each gridList as p (p._id)}
              {@const d = distinction(p)}
              <article class="card project">
                <a class="card-link" href="/project/{p._id}" aria-label={t('Open project {name}', { name: displayName(p) })}>
                  <div class="thumb">
                    {#if p.isoImage}<img src={p.isoImage} alt="" loading="lazy" />{:else}<PlotPlan geometry={plotGeometry(p)} />{/if}
                    {#if p.contextStatus === 'PENDING'}<div class="pendingOverlay">{t('Building project context…')}</div>{/if}
                  </div>
                  <div class="meta">
                    <span class="project-name">{displayName(p)}</span>
                    <!-- Zusatzzeile immer mit fester Höhe: Kacheln einer Reihe bleiben bündig -->
                    <span class="project-sub">{d ?? [p.city, p.district].filter(Boolean).join(' · ')}</span>
                    <!-- die ersten drei Kennwerte des Modus (gewählte bzw. zuletzt bearbeitete Variante) -->
                    {#if cardColumns.every((col) => { const c = col.cell(p.figures, colCtx); return c.muted || !c.text || c.text === '–'; })}
                      <span class="next-step">{t('No design yet')}<Icon name="chevron-right" size={12} /></span>
                    {:else}
                      <dl class="figures">
                        {#each cardColumns as col (col.id)}
                          {@const c = col.cell(p.figures, colCtx)}
                          <div title={col.id === 'unitsMix' ? mixText(unitsByType(p)) || c.title : c.title}>
                            <dt>{col.id === 'unitsMix' ? t('Units') : col.label()}</dt>
                            <dd class:muted={c.muted}>{c.text}{#if col.id === 'unitsMix' && mixParts(p.figures).length}<span class="mix" aria-hidden="true">{#each mixParts(p.figures) as m (m.rooms)}<i style="flex-grow:{m.n};background:{mixColor(m.rooms)}"></i>{/each}</span>{/if}</dd>
                          </div>
                        {/each}
                      </dl>
                    {/if}
                  </div>
                </a>
                <div class="card-footer">
                  <span class="mono">{t('Scenarios: {n}', { n: p.numberOfEvaluations ?? 0 })}</span>
                  <span class="mono datum">{formatDate(p.createdAt)}</span>
                  <span class="card-actions">
                    {#if canRename(p)}<IconButton icon="pencil" label={t('Rename project {name}', { name: displayName(p) })} size="small" onclick={() => startRename(p)} />{/if}
                    {#if canDelete(p)}<IconButton icon="trash" label={t('Delete project {name}', { name: displayName(p) })} size="small" onclick={() => (toDelete = p)} />{/if}
                  </span>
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
                  {#if anyShared}<th scope="col">{t('Members')}</th>{/if}
                  <th><span class="visually-hidden">{t('Actions')}</span></th>
                </tr>
              </thead>
              <tbody>
                {#each list as p (p._id)}
                  {@const d = distinction(p)}
                  {@const sub = [d ?? p.city, isMine(p) ? null : [p.creator?.firstName, p.creator?.lastName].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}
                  <tr class="projectRow" onclick={() => navigate(`/project/${p._id}`)}>
                    <td class="t-thumb">{#if p.isoImage}<img src={p.isoImage} alt="" loading="lazy" />{:else}<PlotPlan geometry={plotGeometry(p)} points={false} nord={false} />{/if}</td>
                    <td class="t-name">
                      <a href="/project/{p._id}" onclick={(e) => e.stopPropagation()}>{displayName(p)}</a>
                      {#if sub || (p.effectiveMode && p.effectiveMode !== myMode)}<span class="muted">{sub}{#if p.effectiveMode && p.effectiveMode !== myMode}<span class="mode-tag">{modeLabel(p.effectiveMode)}</span>{/if}</span>{/if}
                    </td>
                    {#each columns as col (col.id)}
                      {@const c = col.cell(p.figures, colCtx)}
                      <td class="fig" class:muted={c.muted} class:pending={col.pending} class:text-cell={!!c.tone} title={c.title}>
                        <span class="fig-v">{#if c.tone}<span class="tone {c.tone}" aria-hidden="true"></span>{/if}{c.text}</span>{#if c.sub}<span class="fig-sub">{c.sub}</span>{/if}
                      </td>
                    {/each}
                    {#if anyShared}
                      <td>
                        <span class="stack">
                          {#each (p.members ?? []).slice(0, 4) as m (m._id)}<Avatar name={m.firstName} email={m.email} size="1.5rem" />{/each}
                        </span>
                      </td>
                    {/if}
                    <td class="t-actions">
                      {#if canRename(p)}
                        <IconButton
                          icon="pencil"
                          label={t('Rename project {name}', { name: displayName(p) })}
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
                          label={t('Delete project {name}', { name: displayName(p) })}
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
      <footer class="page-footer"><span>PLOTRA</span><LegalFooter /></footer>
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
  /* Projektübersicht (Lovable-Mockup Stufe 3, bereinigt 30.11.): eckig, Haarlinien, eine Bildsprache, jede Angabe nur einmal.
     Seitenleiste Frost, Inhalt Canvas, Karten Weiß. Kleinste Schrift 11 px. */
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
    padding: 14px 10px;
    background: var(--frost);
    border-right: 1px solid var(--hairline);
    overflow-y: auto;
  }
  .rail-brand { display: flex; align-items: center; gap: 12px; padding: 0 6px 22px; font-size: 13px; font-weight: 500; }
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
  }
  .rail-link:hover { background: var(--paper); color: var(--ink); }
  .rail-link.is-active { background: var(--white); color: var(--ink); font-weight: 500; }
  .rail-projects { margin-top: 30px; }
  .rail-label { display: flex; align-items: center; justify-content: space-between; padding: 0 10px 8px; font-size: 12px; color: var(--ink-60); }
  .rail-plus { width: 22px; height: 22px; display: grid; place-items: center; border-radius: var(--r-knopf-s); color: var(--ink-60); }
  .rail-plus:hover { background: var(--paper); color: var(--ink); }
  .rail-project { display: flex; align-items: center; gap: 12px; min-height: 32px; padding: 5px 10px; border-radius: var(--r-knopf-s); color: var(--ink-60); text-decoration: none; font-size: 13px; }
  .rail-project:hover { background: var(--paper); color: var(--ink); }
  .rail-project-copy { display: flex; flex-direction: column; min-width: 0; }
  .rail-project-copy small { font: 11px var(--font-family-mono); color: var(--ink-60); }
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
  .list-topbar h1 { font-size: 15px; font-weight: 500; line-height: 1; margin: 0; letter-spacing: 0; }
  .mobile-filter { display: none; }
  .page-body { padding: 20px 24px 0; max-width: 1600px; width: 100%; flex: 1; display: flex; flex-direction: column; }

  /* zuletzt geöffnet: kompakt, kein Leerraum zwischen Zahlen und Knopf */
  .latest {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 46%;
    height: 268px;
    background: var(--white);
    border: 1px solid var(--hairline);
    margin-bottom: 32px;
    animation: latest-in 320ms var(--kurve) both;
  }
  .latest-copy { padding: 22px 24px; display: flex; flex-direction: column; align-items: flex-start; min-width: 0; }
  .latest-label { display: flex; align-items: center; gap: 7px; font-size: 12px; color: var(--ink-60); }
  .latest-dot { width: 5px; height: 5px; border-radius: 50%; background: var(--ink); }
  .latest h2 { font-size: 22px; font-weight: 500; line-height: 1.2; margin: 14px 0 0; letter-spacing: -0.01em; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .latest-copy > p { font-size: 12px; color: var(--ink-60); margin: 6px 0 0; }
  .latest-figures { display: flex; gap: 40px; margin: 22px 0 0; }
  .latest-figures div { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .latest-figures dd { margin: 0; font-size: 26px; font-weight: 400; line-height: 1; font-variant-numeric: tabular-nums; letter-spacing: -0.01em; }
  .latest-figures dd.muted { color: var(--fog); }
  .latest-figures dt { font-size: 11px; color: var(--ink-60); }
  .latest-copy :global(.btn) { margin-top: auto; }
  .latest-thumb { position: relative; display: block; border-left: 1px solid var(--hairline); background: var(--white); overflow: hidden; }
  .latest-thumb:focus-visible { outline: 2px solid var(--fokus); outline-offset: -2px; }
  /* Isometrie läuft zu den Rändern ins Weiß der Karte aus (Nutzer 26.11.) */
  /* Isometrie (4:3) ganz zeigen: volle Höhe, mittig, ihre Ränder laufen über die Maske ins Weiß der Karte */
  .latest-thumb img { height: 100%; width: auto; max-width: 100%; aspect-ratio: 4 / 3; margin: 0 auto; object-fit: cover; display: block; transition: transform 400ms var(--kurve); -webkit-mask-image: radial-gradient(ellipse 58% 60% at 50% 50%, #000 62%, transparent 100%); mask-image: radial-gradient(ellipse 58% 60% at 50% 50%, #000 62%, transparent 100%); }
  .latest-thumb:hover img { transform: scale(1.015); }
  :global([data-theme='dark']) .latest-thumb img { -webkit-mask-image: none; mask-image: none; }
  .latest-thumb :global(.plotplan) { position: absolute; inset: 0; }
  @keyframes latest-in { from { opacity: 0; transform: translateY(6px); } }

  /* Mix-Balken: Anteile je Zimmerzahl in den Wohnungsfarben, 1-px-Fugen */
  .mix { display: flex; gap: 1px; width: 100%; max-width: 120px; height: 4px; margin-top: 6px; }
  .mix i { display: block; min-width: 2px; height: 100%; }
  /* im großen Block unter der Zahl schwebend, damit die Beschriftungen auf einer Linie bleiben */
  .latest-figures dd { position: relative; }
  .latest-figures .mix { position: absolute; left: 0; top: calc(100% + 3px); width: 100%; max-width: 140px; margin: 0; }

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
  .meta { padding: 16px 16px 14px; display: flex; flex-direction: column; min-width: 0; }
  .project-name { font-size: 13px; font-weight: 500; line-height: 1.4; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .project-sub { min-height: 16px; margin-top: 2px; font-size: 11px; line-height: 16px; color: var(--ink-60); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .next-step { display: flex; align-items: center; gap: 2px; border-top: 1px solid var(--hairline); margin-top: 14px; padding-top: 12px; font-size: 12px; font-weight: 500; color: var(--ink); }
  /* Kennwerte: drei Spalten über einer Haarlinie, Werte in Mono */
  .figures { display: grid; grid-template-columns: 1fr 1.15fr 0.8fr; gap: 8px; border-top: 1px solid var(--hairline); margin: 14px 0 0; padding-top: 12px; }
  .figures div { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
  .figures dt { font-size: 11px; color: var(--ink-60); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .figures dd { margin: 0; font: 400 13px var(--font-family-mono); font-variant-numeric: tabular-nums; white-space: nowrap; color: var(--ink); }
  .figures dd.muted { color: var(--fog); }
  .card-footer { display: flex; align-items: center; gap: 8px; padding: 6px 8px 6px 16px; border-top: 1px solid var(--hairline); font-size: 11px; color: var(--ink-60); min-height: 40px; }
  .card-footer .datum { margin-left: auto; }
  /* Umbenennen/Löschen erst beim Überfahren oder per Tastatur (30 Symbole auf der Seite waren zu laut); Touch: immer */
  .card-actions { display: flex; gap: 2px; opacity: 0; transition: opacity 160ms var(--kurve); }
  .card:hover .card-actions, .card:focus-within .card-actions { opacity: 1; }
  @media (hover: none) { .card-actions { opacity: 1; } }
  .empty-card { min-height: 300px; align-items: center; justify-content: center; gap: 8px; border-style: dashed; border-color: var(--fog); background: transparent; color: var(--ink); }
  .empty-card:hover { background: var(--white); }
  .empty-card strong { font-size: 13px; font-weight: 500; }
  .empty-card > span:last-child { font-size: 12px; color: var(--ink-60); }
  .add-icon { width: 32px; height: 32px; display: grid; place-items: center; background: var(--frost); border-radius: var(--r-marke); }
  .none { color: var(--ink-60); font-size: 13px; padding: 24px 0; }
  .page-footer { margin-top: auto; display: flex; align-items: center; gap: 16px; padding: 30px 0 16px; color: var(--ink-60); font-size: 11px; flex-wrap: wrap; }
  .page-footer :global(footer), .page-footer :global(nav) { margin: 0 0 0 auto; padding: 0; }

  /* Tabelle in derselben Sprache wie die Kacheln: Kopf leise über einer Tintenlinie, Zeilen mit Haarlinie, Zahlen rechtsbündig */
  .table-wrap { overflow-x: auto; background: var(--white); border: 1px solid var(--hairline); }
  .projects { width: 100%; border-collapse: collapse; font-size: 13px; }
  th {
    text-align: left;
    font-weight: 400;
    color: var(--ink-60);
    font-size: 12px;
    padding: 12px 10px 10px;
    border-bottom: 1px solid var(--ink);
    white-space: nowrap;
  }
  .projectRow { cursor: pointer; }
  .projectRow td {
    padding: 10px;
    border-bottom: 1px solid var(--hairline);
    vertical-align: middle;
    color: var(--ink);
    transition: background-color 160ms var(--kurve);
  }
  .projectRow:last-child td { border-bottom: none; }
  .projectRow:hover td { background: var(--frost); }
  .projectRow a { color: var(--ink); font-weight: 500; text-decoration: none; }
  .t-name { min-width: 12rem; }
  .t-name .muted { display: block; margin-top: 2px; color: var(--ink-60); font-size: 11px; }
  .t-thumb { width: 72px; min-width: 72px; padding-right: 0 !important; }
  .t-thumb img, .t-thumb :global(.plotplan) { display: block; width: 64px; height: 44px; object-fit: cover; border: 1px solid var(--hairline); }
  .t-actions { white-space: nowrap; text-align: right; width: 1%; }
  .t-actions :global(button) { opacity: 0; transition: opacity 160ms var(--kurve); }
  .projectRow:hover .t-actions :global(button), .projectRow:focus-within .t-actions :global(button) { opacity: 1; }
  @media (hover: none) { .t-actions :global(button) { opacity: 1; } }
  th.fig, .projectRow td.fig { padding-left: 8px; padding-right: 8px; text-align: right; }
  th.fig { white-space: nowrap; }
  .projectRow td.fig.text-cell { text-align: left; }
  .th-sort { display: inline-flex; align-items: center; gap: 2px; font: inherit; color: inherit; padding: 0; }
  .th-sort:hover, .th-sort.on { color: var(--ink); }
  .projectRow td.fig { white-space: nowrap; font-family: var(--font-family-mono); font-size: 12px; font-variant-numeric: tabular-nums; }
  .fig-v { display: flex; align-items: center; justify-content: inherit; gap: 6px; }
  td.fig:not(.text-cell) .fig-v { justify-content: flex-end; }
  .fig-sub { display: block; margin-top: 2px; font-family: var(--font-family-sans); font-size: 11px; color: var(--ink-60); max-width: 12rem; margin-left: auto; overflow: hidden; text-overflow: ellipsis; }
  .projectRow td.fig.muted .fig-v { color: var(--fog); }
  .projectRow td.fig.pending .fig-v { color: var(--ink-60); font-style: italic; font-size: 12px; }
  /* Prüfergebnis: Punkt vor dem Wert */
  .tone { width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; }
  .tone.ok { background: var(--petrol-100); }
  .tone.warn { background: var(--error-color); }
  .mode-tag { margin-left: 6px; padding: 0 5px; border: 1px solid var(--hairline); border-radius: var(--r-marke); font-size: 11px; }
  .stack { display: inline-flex; }
  .stack :global(.itemCircle + .itemCircle) { margin-left: -6px; }
  .stack :global(.itemCircle) { box-shadow: 0 0 0 1px var(--white); }

  .empty { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 48px 0; max-width: 30rem; }
  .empty-icon { display: grid; place-items: center; width: 44px; height: 44px; border-radius: var(--r-knopf); background: var(--frost); color: var(--ink); }
  .empty h2 { margin: 4px 0 0; font-size: 22px; font-weight: 500; letter-spacing: -0.01em; color: var(--ink); }
  .empty p { margin: 0 0 8px; font-size: 13px; color: var(--ink-60); }

  @media (prefers-reduced-motion: reduce) {
    .latest { animation: none; }
    .latest-thumb img { transition: none; }
  }
  @media (max-width: 1200px) {
    .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  }
  @media (max-width: 900px) {
    .workspace { grid-template-columns: minmax(0, 1fr); }
    .rail { display: none; }
    .mobile-filter { display: block; margin-left: auto; }
    .latest { grid-template-columns: 1fr; height: auto; }
    .latest-thumb { display: none; }
    .latest-copy :global(.btn) { margin-top: 22px; }
    .search-wrap { width: auto; flex: 1; }
    .controls { width: 100%; }
    .filters { display: none; }
  }
  @media (max-width: 640px) {
    .grid { grid-template-columns: 1fr; }
    .page-body { padding: 16px 16px 0; }
    .list-topbar { padding: 0 16px; }
    .mode-filter, .view-toggle { display: none; }
    .latest-figures { gap: 24px; }
  }
</style>
