<script lang="ts">
  import { t } from './lib/i18n/index.svelte';
  import { QueryClientProvider } from '@tanstack/svelte-query';
  import { onMount, untrack, type Component } from 'svelte';
  import { queryClient } from './lib/query';
  import { pathname, navigate, matchPath, safeRedirect } from './lib/router';
  import { routes, type RouteDef } from './routes';
  import { authStatus, bootstrap } from './lib/stores/session';
  import Toasts from './components/ui/Toasts.svelte';
  import UpgradeModal from './components/layout/UpgradeModal.svelte';
  import PageLoader from './components/ui/PageLoader.svelte';
  import NotificationBanners from './components/layout/NotificationBanners.svelte';
  import AgreementGate from './pages/auth/AgreementGate.svelte';
  import ProjectLoader from './workspace/ProjectLoader.svelte';
  import { projectLoad } from './lib/workspace/projectLoad.svelte';

  onMount(() => {
    void bootstrap();
  });

  interface Match {
    route: RouteDef;
    params: Record<string, string>;
  }

  const match = $derived.by<Match | null>(() => {
    for (const r of routes) {
      const p = matchPath(r.path, $pathname);
      if (p) return { route: r, params: p };
    }
    return null;
  });

  // Komponente immer zusammen mit dem Routen-Schlüssel halten, für den sie geladen wurde
  let loaded = $state.raw<{ key: string; comp: Component<any> } | null>(null);
  let loadingFor = '';

  // Guards + Redirects
  $effect(() => {
    const status = $authStatus;
    const m = match;
    if (status === 'loading') return;
    if (!m) {
      // unbekannte Pfade → "/"
      navigate(status === 'authenticated' ? '/' : '/login', { replace: true });
      return;
    }
    if (m.route.redirect) {
      navigate(m.route.redirect(m.params), { replace: true });
      return;
    }
    if (m.route.access === 'auth' && status !== 'authenticated') {
      if (status === 'anonymous') {
        const next = $pathname !== '/' ? `?redirect=${encodeURIComponent($pathname + location.search)}` : '';
        navigate(`/login${next}`, { replace: true });
      }
      return;
    }
    if (m.route.access === 'guest' && status === 'authenticated') {
      // nach dem Anmelden zur ursprünglich gewünschten Seite (?redirect=…), sonst Projekte
      navigate(safeRedirect(new URLSearchParams(location.search).get('redirect')), { replace: true });
      return;
    }
    if (m.route.title) document.title = `${t(m.route.title)} · PLOTRA`;
    const key = m.route.path;
    if (loaded?.key === key) loadingFor = key;
    else if (loadingFor !== key) {
      loadingFor = key;
      m.route.load().then((mod) => {
        if (loadingFor === key) loaded = { key, comp: mod.default };
      });
    }
  });

  // Ladebild beim Öffnen eines Projekts: beginnt mit der Route, also schon während der Arbeitsbereich nachgeladen wird
  $effect(() => {
    const m = match;
    const opens = $authStatus === 'authenticated' && !!m && (m.route.path === '/project/:projectId' || m.route.path.startsWith('/project/:projectId/scenario/'));
    const id = m?.params.projectId;
    untrack(() => (opens && id ? projectLoad.begin(id) : projectLoad.leave()));
  });

  const blockedByAuth = $derived(
    $authStatus === 'loading' ||
      (match?.route.access === 'auth' && $authStatus !== 'authenticated') ||
      (match?.route.access === 'guest' && $authStatus === 'authenticated')
  );
  const Page = $derived(loaded && match && loaded.key === match.route.path ? loaded.comp : null);
</script>

<QueryClientProvider client={queryClient}>
  <NotificationBanners />
  <!-- öffentliche Seiten (z. B. AGB, Datenschutz) bleiben lesbar, auch während die Zustimmung aussteht -->
  {#if ($authStatus === 'agreement' || $authStatus === 'onboarding') && match?.route.access !== 'public'}
    <AgreementGate />
  {:else if blockedByAuth || !Page}
    <!-- beim Start sofort, beim Nachladen einer Seite erst nach kurzer Wartezeit; unter dem Projekt-Ladebild unsichtbar -->
    <PageLoader delay={$authStatus !== 'loading'} />
  {:else}
    {#key match?.route.path + JSON.stringify(match?.params)}
      <Page params={match?.params ?? {}} />
    {/key}
  {/if}
  {#if projectLoad.open}
    <ProjectLoader />
  {/if}
  <UpgradeModal />
  <Toasts />
</QueryClientProvider>
