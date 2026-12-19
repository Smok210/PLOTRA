<script lang="ts">
  import { createQuery, createMutation, useQueryClient } from '@tanstack/svelte-query';
  import ProfileMenu from '../components/layout/ProfileMenu.svelte';
  import Wordmark from '../components/ui/Wordmark.svelte';
  import Wortmarke from '../components/ui/Wortmarke.svelte';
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
  import Reiter from '../components/ui/Reiter.svelte';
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
  import { SvelteSet } from 'svelte/reactivity';

  type Filter = 'all' | 'mine' | 'shared';
  type Sort = 'opened' | 'createdDate' | 'az' | 'numberOfEvaluations';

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
  // Standard: zuletzt geöffnet zuerst (Nutzer 30.11.: ersetzt den großen Block über der Liste)
  let sort = $state<Sort>('opened');
  let ascending = $state(false);
  /** Öffnungszeitpunkt je Projekt (recentProjects, in diesem Browser) für die Sortierung „Zuletzt geöffnet“ */
  const openedAt = $derived(new Map((Array.isArray($recentProjects) ? $recentProjects : []).map((e) => [e.id, new Date(e.at).getTime()] as const)));
  const view = persisted<'grid' | 'table'>('homeView', 'grid');
  /** Seitenleiste eingeklappt: nur Symbole, Anzahl als Tinten-Marke (Brand Guidelines 19.12.2026, „ui-nav“) */
  const railZu = persisted<boolean>('homeRailCollapsed', false);
  const projectCount = $derived(Array.isArray($projects.data) ? ($projects.data as Project[]).length : undefined);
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
      if (sort === 'opened') {
        // nie geöffnete Projekte (in diesem Browser) nach dem Anlagedatum dahinter
        const oa = openedAt.get(a._id) ?? 0, ob = openedAt.get(b._id) ?? 0;
        if (oa !== ob) return dir * (oa - ob);
      }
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

  // „Zuletzt geöffnet“ (in diesem Browser gemerkt, siehe recentProjects): Seitenleiste und Sortierung
  const opened = $derived(
    (Array.isArray($recentProjects) ? $recentProjects : []).map((e) => all.find((p) => p._id === e.id)).filter((p): p is Project => !!p)
  );
  const recent = $derived(opened.slice(0, 3));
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
  // Vorschaubild lädt nicht (02.12.2026): Rückfall auf die Grundstücksskizze wie bei Karten ohne Isometrie
  const brokenIso = new SvelteSet<string>();
  const isoOk = (p: Project) => !!p.isoImage && !brokenIso.has(p._id);
  // „gesperrt“ (Eignung mit Ausschlussgrund) ist eine Aussage, kein Leerwert: Graphit mit Orange-Punkt statt Fog (02.12.2026)
  const isBlocked = (c: { text: string; muted?: boolean }) => !!c.muted && c.text === t('blocked');
  /** zuletzt geändert (Kennwerte des Servers), sonst angelegt – auf der Karte statt des doppelten Erstelldatums (02.12.2026) */
  const changedAt = (p: Project) => p.figures?.lastChanged ?? p.createdAt;
  const mineCount = $derived(all.filter(isMine).length);
  const canDelete = (p: Project) => isMine(p) || p.userPermissions?.includes('DELETE:PROJECT');
  const canRename = (p: Project) => isMine(p) || p.userPermissions?.includes('UPDATE:PROJECT');
</script>

<div class="workspace" class:rail-zu={$railZu}>
  <!-- Seitenleiste: Marke, Orte, zuletzt geöffnet, unten Konto. Filter stehen nur einmal – als Reiter über der Liste (Nutzer 30.11.) -->
  <aside class="rail" aria-label={t('Workspace')}>
    <div class="rail-brand">
      <Wordmark zeichen /><span class="rail-text">{t('Workspace')}</span>
      <button class="rail-fold" aria-label={$railZu ? t('Expand sidebar') : t('Collapse sidebar')} aria-expanded={!$railZu} use:tooltip={$railZu ? t('Expand sidebar') : t('Collapse sidebar')} onclick={() => railZu.update((v) => !v)}><Icon name={$railZu ? 'chevron-right' : 'chevron-left'} size={14} /></button>
    </div>
    <nav class="rail-nav" aria-label={t('Workspace')}>
      <a class="rail-link is-active" href="/" aria-current="page" use:tooltip={$railZu ? t('Projects') : ''}><span class="rail-ic"><Icon name="grid" size={16} />{#if $railZu && projectCount}<b class="rail-badge">{projectCount}</b>{/if}</span><span class="rail-text">{t('Projects')}</span>{#if projectCount !== undefined}<span class="rail-count">{projectCount}</span>{/if}</a>
      <a class="rail-link" href="/settings" use:tooltip={$railZu ? t('Settings') : ''}><span class="rail-ic"><Icon name="settings" size={16} /></span><span class="rail-text">{t('Settings')}</span></a>
    </nav>
    {#if recent.length && !$railZu}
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
          <p>{t('Ready to go beyond Plotra Free?')}</p>
          <Button size="small" href="/plans">{t('Upgrade')}</Button>
        </div>
      {/if}
      <button class="rail-small" onclick={() => (inviteOpen = true)}><Icon name="user-plus" size={15} />{t('Invite to Plotra')}</button>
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
        <div class="load-error" role="alert">
          <p class="field-error">{t('Could not load projects.')} {tServer(($projects.error as Error)?.message)}</p>
          <Button size="small" icon="refresh" loading={$projects.isFetching} onclick={() => $projects.refetch()}>{t('Try again')}</Button>
        </div>
      {:else if !list.length && filter === 'all' && modeFilter === 'all' && !search.trim()}
        <!-- leere Startseite: erster Schritt passend zum Modus (Dok. 61 §3.2) -->
        <div class="empty">
          <span class="empty-icon" aria-hidden="true"><Icon name={preset.icon} size={22} /></span>
          <h2>{preset.firstProject()}</h2>
          <p>{preset.subtitle()} · {t('Mode: {mode}', { mode: preset.label() })}</p>
          <Button variant="primary" icon="plus" onclick={newProject}>{t('New project')}</Button>
        </div>
      {:else}
        <div class="library-toolbar">
          <div class="filters">
            <Reiter
              bind:value={filter}
              ariaLabel={t('Project filters')}
              items={[
                { value: 'all', label: `${t('All projects')} (${all.length})` },
                { value: 'mine', label: `${t('Created by me')} (${mineCount})` },
                { value: 'shared', label: `${t('Shared with me')} (${all.length - mineCount})` }
              ]}
            />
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
                  { value: 'opened', label: t('Recently opened') },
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
              {@const d = distinction(p)}
              <article class="card project">
                <a class="card-link" href="/project/{p._id}" aria-label={t('Open project {name}', { name: displayName(p) })}>
                  <div class="thumb">
                    {#if isoOk(p)}<img src={p.isoImage} alt={t('{name} preview', { name: displayName(p) })} loading="lazy" onerror={() => brokenIso.add(p._id)} />{:else}<PlotPlan geometry={plotGeometry(p)} />{/if}
                    {#if p.contextStatus === 'PENDING'}<div class="pendingOverlay">{t('Building project context…')}</div>{/if}
                  </div>
                  <div class="meta">
                    <span class="project-name" title={displayName(p)}>{displayName(p)}</span>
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
                            <dt title={col.id === 'unitsMix' ? t('Units') : col.label()}>{col.id === 'unitsMix' ? t('Units') : col.label()}</dt>
                            <dd class:muted={c.muted && !isBlocked(c)} class:blocked={isBlocked(c)}>{#if isBlocked(c)}<span class="tone warn" aria-hidden="true"></span>{/if}{c.text}{#if col.id === 'unitsMix' && mixParts(p.figures).length}<span class="mix" aria-hidden="true">{#each mixParts(p.figures) as m (m.rooms)}<i style="flex-grow:{m.n};background:{mixColor(m.rooms)}"></i>{/each}</span>{/if}</dd>
                          </div>
                        {/each}
                      </dl>
                    {/if}
                  </div>
                </a>
                <div class="card-footer">
                  <!-- Variantenzahl erst ab zwei: bei allen gleich „1“ sagt sie nichts (Nutzer 30.11.) -->
                  {#if (p.numberOfEvaluations ?? 0) > 1}<span class="mono">{t('Scenarios: {n}', { n: p.numberOfEvaluations ?? 0 })}</span>{/if}
                  {#if changedAt(p)}<span class="mono datum">{t('Changed {date}', { date: formatDate(changedAt(p)) })}</span>{/if}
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
                  {#each columns as col, i (col.id)}
                    <th scope="col" class="fig" class:neben={i >= 3} aria-sort={colSort === col.id ? (colAsc ? 'ascending' : 'descending') : undefined}>
                      {#if col.pending}
                        <span use:tooltip={col.hint?.() ?? ''}>{col.label()}</span>
                      {:else}
                        <button class="th-sort" class:on={colSort === col.id} onclick={() => sortBy(col.id)} use:tooltip={col.hint?.() ?? t('Sort by {column}', { column: col.label() })}>
                          {col.label()}{#if colSort === col.id}<Icon name={colAsc ? 'chevron-up' : 'chevron-down'} size={12} />{/if}
                        </button>
                      {/if}
                    </th>
                  {/each}
                  {#if anyShared}<th scope="col" class="neben">{t('Members')}</th>{/if}
                  <th class="t-actions"><span class="visually-hidden">{t('Actions')}</span></th>
                </tr>
              </thead>
              <tbody>
                {#each list as p (p._id)}
                  {@const d = distinction(p)}
                  {@const sub = [d ?? p.city, isMine(p) ? null : [p.creator?.firstName, p.creator?.lastName].filter(Boolean).join(' ')].filter(Boolean).join(' · ')}
                  <tr class="projectRow" onclick={() => navigate(`/project/${p._id}`)}>
                    <td class="t-thumb">{#if isoOk(p)}<img src={p.isoImage} alt={t('{name} preview', { name: displayName(p) })} loading="lazy" onerror={() => brokenIso.add(p._id)} />{:else}<PlotPlan geometry={plotGeometry(p)} points={false} nord={false} />{/if}</td>
                    <td class="t-name">
                      <a href="/project/{p._id}" title={displayName(p)} onclick={(e) => e.stopPropagation()}>{displayName(p)}</a>
                      {#if sub || (p.effectiveMode && p.effectiveMode !== myMode)}<span class="muted">{sub}{#if p.effectiveMode && p.effectiveMode !== myMode}<span class="mode-tag">{modeLabel(p.effectiveMode)}</span>{/if}</span>{/if}
                    </td>
                    {#each columns as col, i (col.id)}
                      {@const c = col.cell(p.figures, colCtx)}
                      <td class="fig" class:neben={i >= 3} class:muted={c.muted && !isBlocked(c)} class:pending={col.pending} class:text-cell={!!c.tone} title={c.title}>
                        <span class="fig-v">{#if c.tone || isBlocked(c)}<span class="tone {c.tone ?? 'warn'}" aria-hidden="true"></span>{/if}{c.text}</span>{#if c.sub}<span class="fig-sub">{c.sub}</span>{/if}
                      </td>
                    {/each}
                    {#if anyShared}
                      <td class="neben">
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
      <footer class="page-footer"><Wortmarke hoehe={11} /><LegalFooter /></footer>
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
    font-size: var(--p-schrift-13);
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
    padding: var(--p-abstand-gruppe) var(--p-abstand-zeile); /* Abstände nach Ebenen 02.12.2026: Leiste 16/12, Zeilen innen 12, Kopf und Fuß 24 */
    background: var(--frost);
    border-right: 1px solid var(--hairline);
    overflow-y: auto;
  }
  .rail-brand { display: flex; align-items: center; gap: 12px; padding: 0 8px var(--p-abstand-block); font-size: var(--p-schrift-13); font-weight: var(--p-gewicht-betont); }
  .rail-copy { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .rail-copy strong { font-size: var(--p-schrift-12); font-weight: var(--p-gewicht-betont); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rail-copy small { font-size: var(--p-schrift-11); color: var(--ink-60); }
  .rail-nav { display: flex; flex-direction: column; gap: 4px; }
  /* Navigationszeilen 40 hoch: Symbol, Name, Anzahl rechts in Tabellenziffern; gewählt und Hover als ruhige Fläche
     (Brand Guidelines 19.12.2026, „ui-nav“) */
  .rail-link {
    display: flex;
    align-items: center;
    gap: 12px;
    height: var(--h-gross);
    padding: 0 var(--p-abstand-zeile);
    border-radius: var(--r-knopf-s);
    color: var(--ink-60);
    font-size: var(--p-schrift-13);
    text-decoration: none;
  }
  @media (hover: hover) and (pointer: fine) {
  .rail-link:hover { background: var(--paper); color: var(--ink); }
}
  .rail-ic { position: relative; display: grid; place-items: center; flex: none; }
  .rail-text { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rail-count { margin-left: auto; font-size: var(--p-schrift-12); font-variant-numeric: tabular-nums; color: var(--ink-60); font-weight: var(--p-gewicht-normal); }
  .rail-badge { position: absolute; top: -7px; right: -9px; min-width: 15px; height: 15px; padding: 0 4px; border-radius: calc(var(--p-radius-bedien) / 2); background: var(--ink); color: var(--white); font: var(--p-gewicht-betont) 10px / 15px var(--font-family-sans); font-variant-numeric: tabular-nums; text-align: center; }
  .rail-fold { margin-left: auto; width: 24px; height: 24px; display: grid; place-items: center; border-radius: var(--r-knopf-s); color: var(--ink-60); }
  @media (hover: hover) and (pointer: fine) {
    .rail-fold:hover { background: var(--paper); color: var(--ink); }
  }
  .rail-fold:focus-visible { outline: 2px solid var(--fokus); outline-offset: 2px; }
  /* eingeklappt: Symbolleiste 64 px */
  .workspace.rail-zu { grid-template-columns: 64px minmax(0, 1fr); }
  .rail-zu .rail { padding-left: 8px; padding-right: 8px; }
  .rail-zu .rail-brand { flex-direction: column; gap: 8px; padding-left: 0; padding-right: 0; }
  .rail-zu .rail-fold { margin-left: 0; }
  .rail-zu .rail-text, .rail-zu .rail-count, .rail-zu .upgrade, .rail-zu .rail-copy { display: none; }
  .rail-zu .rail-link, .rail-zu .rail-small { justify-content: center; padding: 0; }
  .rail-zu .rail-small { font-size: 0; gap: 0; }
  .rail-zu .rail-profile { justify-content: center; padding-left: 0; padding-right: 0; }
  /* gewählt in der Navigation: ruhige Fläche (Brand Guidelines 19.12.2026) */
  .rail-link.is-active { background: var(--wahl-zeile); color: var(--ink); font-weight: var(--p-gewicht-betont); }
  .rail-projects { margin-top: 32px; }
  .rail-label { display: flex; align-items: center; justify-content: space-between; padding: 0 12px 8px; font-size: var(--p-schrift-12); color: var(--ink-60); }
  .rail-plus { width: 24px; height: 24px; display: grid; place-items: center; border-radius: var(--r-knopf-s); color: var(--ink-60); }
  @media (hover: hover) and (pointer: fine) {
  .rail-plus:hover { background: var(--paper); color: var(--ink); }
}
  .rail-project { display: flex; align-items: center; gap: 12px; min-height: 32px; padding: 4px 12px; border-radius: var(--r-knopf-s); color: var(--ink-60); text-decoration: none; font-size: var(--p-schrift-13); }
  @media (hover: hover) and (pointer: fine) {
  .rail-project:hover { background: var(--paper); color: var(--ink); }
}
  .rail-project-copy { display: flex; flex-direction: column; min-width: 0; }
  .rail-project-copy small { font: var(--p-schrift-11) var(--font-family-mono); color: var(--ink-60); }
  .project-dot { width: 7px; height: 7px; border: 1px solid var(--fog); border-radius: 50%; flex-shrink: 0; }
  .rail-bottom { margin-top: auto; display: flex; flex-direction: column; gap: 2px; padding-top: 24px; }
  .upgrade { display: flex; flex-direction: column; align-items: flex-start; gap: 8px; padding: 0 12px 12px; }
  .upgrade p { margin: 0; font-size: var(--p-schrift-12); color: var(--ink-60); line-height: var(--p-zeile-klein); }
  .rail-small { display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 var(--p-abstand-zeile); border-radius: var(--r-knopf-s); color: var(--ink-60); font-size: var(--p-schrift-12); text-decoration: none; text-align: left; }
  @media (hover: hover) and (pointer: fine) {
  .rail-small:hover { background: var(--paper); color: var(--ink); }
}
  .rail-profile { display: flex; align-items: center; gap: 8px; border-top: 1px solid var(--hairline); margin-top: 12px; padding: 12px 4px 0; min-width: 0; }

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
  .list-topbar h1 { font-size: var(--p-schrift-15); font-weight: var(--p-gewicht-betont); line-height: 1; margin: 0; letter-spacing: 0; }
  .mobile-filter { display: none; }
  .page-body { padding: 24px 24px 0; max-width: 1600px; width: 100%; flex: 1; display: flex; flex-direction: column; }

  /* Mix-Balken: Anteile je Zimmerzahl in den Wohnungsfarben, 1-px-Fugen */
  .mix { display: flex; gap: 1px; width: 100%; max-width: 120px; height: 4px; margin-top: 8px; }
  .mix i { display: block; min-width: 2px; height: 100%; }

  /* Filterreiter + Werkzeuge */
  .library-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    padding-bottom: 12px;
    margin-bottom: 24px;
    border-bottom: 1px solid var(--hairline);
    flex-wrap: wrap;
  }
  .filters { display: flex; min-width: 0; }
  .controls { display: flex; align-items: center; gap: 8px; margin-left: auto; }
  .search-wrap { width: 200px; }
  /* Suche in der Leiste 32 wie Auswahl und Ansichtsschalter, Platzhalter lesbar (Graphit 75 statt 50, 02.12.2026) */
  .controls .search-wrap :global(.search) { height: var(--h-bedien); color: var(--p-farbe-text-2); }
  .search-wrap :global(input::placeholder) { color: var(--p-farbe-text-2); }
  .sort { display: flex; align-items: center; gap: 2px; }
  .mode-filter { display: flex; }
  /* Raster/Tabelle: Spur 32 wie SegmentedControl, gewählt Petrol gefüllt */
  .view-toggle { display: flex; box-sizing: border-box; height: var(--h-bedien); padding: 2px; gap: 0; border-radius: var(--r-knopf); background: var(--segment); }
  .seg { height: 100%; aspect-ratio: 1; display: grid; place-items: center; border-radius: var(--r-knopf); color: var(--ink-60); transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus), color var(--p-dauer-bedien) var(--p-kurve-aus), transform var(--p-dauer-druck) var(--p-kurve-aus); }
  .seg:active { transform: scale(0.97); }
  .seg:focus-visible { outline: 2px solid var(--fokus); outline-offset: 2px; }
  @media (hover: hover) and (pointer: fine) {
  .seg:hover { color: var(--ink); }
}
  .seg.active { background: var(--zustand); color: var(--auf-zustand); }

  /* Kacheln */
  .grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 24px; }
  /* Flächen 16 px wie alle Kästen (02.12.2026: fehlte, Karten waren eckig) */
  .card { position: relative; background: var(--white); border: 1px solid var(--hairline); border-radius: var(--r-kasten); min-width: 0; display: flex; flex-direction: column; transition: border-color var(--p-dauer-bedien) var(--p-kurve-aus); }
  @media (hover: hover) and (pointer: fine) {
  .card.project:hover { border-color: var(--fog); }
}
  .card-sk { height: 320px; border-radius: var(--r-kasten); }
  .card-link { display: block; color: inherit; text-decoration: none; flex: 1; }
  .card-link:focus-visible { outline: none; }
  .card:has(.card-link:focus-visible) { outline: 2px solid var(--fokus); outline-offset: 2px; }
  .thumb { position: relative; margin: 16px 16px 0; aspect-ratio: 4 / 3; overflow: hidden; background: var(--paper); border-radius: var(--r-knopf); }
  .thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .pendingOverlay { position: absolute; inset: 0; display: grid; place-items: center; background: color-mix(in srgb, var(--white) 80%, transparent); font-size: var(--p-schrift-12); color: var(--ink-60); }
  .meta { padding: 16px 16px 12px; display: flex; flex-direction: column; min-width: 0; }
  .project-name { font-size: var(--p-schrift-13); font-weight: var(--p-gewicht-betont); line-height: var(--p-zeile-klein); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .project-sub { min-height: 16px; margin-top: 2px; font-size: var(--p-schrift-11); line-height: 16px; color: var(--ink-60); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .next-step { display: flex; align-items: center; gap: 2px; border-top: 1px solid var(--hairline); margin-top: 12px; padding-top: 12px; font-size: var(--p-schrift-12); font-weight: var(--p-gewicht-betont); color: var(--ink); }
  /* Kennwerte: drei Spalten über einer Haarlinie, Werte in Mono */
  .figures { display: grid; grid-template-columns: 1fr 1.15fr 0.8fr; gap: 8px; border-top: 1px solid var(--hairline); margin: 12px 0 0; padding-top: 12px; }
  .figures div { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
  .figures dt { font-size: var(--p-schrift-11); color: var(--ink-60); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .figures dd { margin: 0; font: var(--p-gewicht-normal) var(--p-schrift-13) var(--font-family-mono); font-variant-numeric: tabular-nums; white-space: nowrap; color: var(--ink); }
  .figures dd.muted { color: var(--p-farbe-text-2); } /* Leerwerte lesbar ≥ 4,5:1 statt Fog (02.12.2026) */
  .figures dd.blocked { display: flex; align-items: center; gap: 8px; color: var(--p-farbe-text); }
  .card-footer { display: flex; align-items: center; gap: 8px; padding: 8px 8px 8px 16px; border-top: 1px solid var(--hairline); font-size: var(--p-schrift-11); color: var(--ink-60); min-height: 40px; }
  .card-footer .datum { margin-left: auto; }
  /* Umbenennen/Löschen erst beim Überfahren oder per Tastatur (30 Symbole auf der Seite waren zu laut); Touch: immer */
  .card-actions { display: flex; gap: 2px; opacity: 0; transition: opacity var(--p-dauer-bedien) var(--p-kurve-aus); }
  .card:focus-within .card-actions { opacity: 1; }
  @media (hover: hover) and (pointer: fine) {
  .card:hover .card-actions { opacity: 1; }
}
  @media (hover: none) { .card-actions { opacity: 1; } }
  /* Platz für das nächste Projekt (01.12.): ruhige weiße Karte mit Haarlinie wie die Projektkarten, ohne Verlauf (Nutzer) */
  .empty-card { min-height: 300px; align-items: center; justify-content: center; gap: 8px; background: var(--white); color: var(--ink); cursor: pointer; }
  @media (hover: hover) and (pointer: fine) {
  .empty-card:hover { border-color: var(--fog); }
}
  .empty-card strong { font-size: var(--p-schrift-13); font-weight: var(--p-gewicht-betont); }
  .empty-card > span:last-child { font-size: var(--p-schrift-12); color: var(--ink-60); }
  .add-icon { width: 32px; height: 32px; display: grid; place-items: center; background: var(--frost); border-radius: var(--r-marke); }
  .none { color: var(--ink-60); font-size: var(--p-schrift-13); padding: 24px 0; }
  .page-footer { margin-top: auto; display: flex; align-items: center; gap: 16px; padding: 32px 0 16px; color: var(--ink-60); font-size: var(--p-schrift-11); flex-wrap: wrap; }
  .page-footer :global(footer), .page-footer :global(nav) { margin: 0 0 0 auto; padding: 0; }

  /* Tabelle in derselben Sprache wie die Kacheln: Kopf leise über einer Tintenlinie, Zeilen mit Haarlinie, Zahlen rechtsbündig */
  .table-wrap { overflow-x: auto; background: var(--white); border: 1px solid var(--hairline); border-radius: var(--r-kasten); }
  .projects { width: 100%; border-collapse: collapse; font-size: var(--p-schrift-13); }
  th {
    text-align: left;
    font-weight: var(--p-gewicht-normal);
    color: var(--ink-60);
    font-size: var(--p-schrift-12);
    padding: 12px 12px 12px;
    border-bottom: 1px solid var(--ink);
    white-space: nowrap;
  }
  .projectRow { cursor: pointer; }
  .projectRow td {
    padding: 12px;
    border-bottom: 1px solid var(--hairline);
    vertical-align: middle;
    color: var(--ink);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .projectRow:last-child td { border-bottom: none; }
  @media (hover: hover) and (pointer: fine) {
  .projectRow:hover td { background: var(--frost); }
}
  .projectRow a { color: var(--ink); font-weight: var(--p-gewicht-betont); text-decoration: none; }
  .t-name { min-width: 12rem; }
  .t-name .muted { display: block; margin-top: 2px; color: var(--ink-60); font-size: var(--p-schrift-11); }
  .t-thumb { width: 72px; min-width: 72px; padding-right: 0 !important; }
  .t-thumb img, .t-thumb :global(.plotplan) { display: block; width: 64px; height: 44px; object-fit: cover; border: 1px solid var(--hairline); border-radius: var(--r-marke); }
  .t-actions { white-space: nowrap; text-align: right; width: 1%; }
  .t-actions :global(button) { opacity: 0; transition: opacity var(--p-dauer-bedien) var(--p-kurve-aus); }
  .projectRow:focus-within .t-actions :global(button) { opacity: 1; }
  @media (hover: hover) and (pointer: fine) {
  .projectRow:hover .t-actions :global(button) { opacity: 1; }
}
  @media (hover: none) { .t-actions :global(button) { opacity: 1; } }
  th.fig, .projectRow td.fig { padding-left: 8px; padding-right: 8px; text-align: right; }
  th.fig { white-space: nowrap; }
  .projectRow td.fig.text-cell { text-align: left; }
  .th-sort { display: inline-flex; align-items: center; gap: 2px; font: inherit; color: inherit; padding: 0; }
  .th-sort.on { color: var(--ink); }
  @media (hover: hover) and (pointer: fine) {
  .th-sort:hover { color: var(--ink); }
}
  .projectRow td.fig { white-space: nowrap; font-family: var(--font-family-mono); font-size: var(--p-schrift-12); font-variant-numeric: tabular-nums; }
  .fig-v { display: flex; align-items: center; justify-content: inherit; gap: 8px; }
  td.fig:not(.text-cell) .fig-v { justify-content: flex-end; }
  .fig-sub { display: block; margin-top: 2px; font-family: var(--font-family-sans); font-size: var(--p-schrift-11); color: var(--ink-60); max-width: 12rem; margin-left: auto; overflow: hidden; text-overflow: ellipsis; }
  .projectRow td.fig.muted .fig-v { color: var(--p-farbe-text-2); }
  .projectRow td.fig.pending .fig-v { color: var(--ink-60); font-style: italic; font-size: var(--p-schrift-12); }
  /* Prüfergebnis: Punkt vor dem Wert */
  .tone { width: 6px; height: 6px; border-radius: 50%; flex-shrink: 0; }
  .tone.ok { background: var(--petrol-100); }
  .tone.warn { background: var(--sunrise-100); }
  .mode-tag { margin-left: 4px; padding: 0 4px; border: 1px solid var(--hairline); border-radius: var(--r-marke); font-size: var(--p-schrift-11); }
  .stack { display: inline-flex; }
  .stack :global(.itemCircle + .itemCircle) { margin-left: -6px; }
  .stack :global(.itemCircle) { box-shadow: 0 0 0 1px var(--white); }

  /* leere Startseite (Marke „Farbfeld“ 01.12.): große Leerfläche als Farbfeld mit Korn und feinem Raster, Text unten links */
  .empty { position: relative; isolation: isolate; overflow: hidden; display: flex; flex-direction: column; align-items: flex-start; justify-content: flex-end; gap: 8px; min-height: min(64vh, 560px); padding: 48px; background: var(--horizon); }
  .empty::before { content: ''; position: absolute; inset: 0; z-index: -1; background: var(--raster); mask-image: linear-gradient(180deg, #000 0%, transparent 80%); pointer-events: none; }
  .empty-icon { display: grid; place-items: center; width: 44px; height: 44px; border-radius: var(--r-knopf); background: var(--white); color: var(--ink); }
  .empty h2 { margin: 8px 0 0; max-width: 30rem; font-size: var(--p-schrift-28); font-weight: var(--p-gewicht-betont); letter-spacing: -0.015em; line-height: var(--p-zeile-eng); color: var(--ink); text-wrap: balance; }
  .empty p { margin: 0 0 12px; max-width: 30rem; font-size: var(--p-schrift-15); color: var(--ink-60); }

  @media (max-width: 1200px) {
    .grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
    /* Tabelle (02.12.2026): unter 1200 px nur Name, die ersten drei Kennwerte und Aktionen – vorher lief sie bei 1024 px über */
    .projects .neben { display: none; }
  }
  /* Name und Aktionen bleiben beim seitlichen Scrollen stehen */
  .t-name { position: sticky; left: 0; z-index: 1; background: var(--white); }
  .projects th.t-actions, .projects td.t-actions { position: sticky; right: 0; z-index: 1; background: var(--white); }
  .load-error { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
  .load-error .field-error { margin: 0; }
  @media (max-width: 900px) {
    .workspace { grid-template-columns: minmax(0, 1fr); }
    .rail { display: none; }
    .mobile-filter { display: block; margin-left: auto; }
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
