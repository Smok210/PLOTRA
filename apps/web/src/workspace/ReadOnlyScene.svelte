<script lang="ts">
  // Nur-Lese-Szene für geteilte Projekte und die Embed-Demo.
  import type { Snippet } from 'svelte';
  import Viewport from './Viewport.svelte';
  import PanelRail from './PanelRail.svelte';
  import ViewToolbar from './ViewToolbar.svelte';
  import StatisticsPanel from './panels/StatisticsPanel.svelte';
  import SiteObjectsPanel from './panels/SiteObjectsPanel.svelte';
  import SunShadowPanel from './panels/SunShadowPanel.svelte';
  import { setWorkspace } from '../lib/workspace/context';
  import type { WorkspaceStore } from '../lib/workspace/store.svelte';
  import type { ContextBuildingNormalized } from '../lib/types';
  import { t } from '../lib/i18n/index.svelte';

  let { ws, header }: { ws: WorkspaceStore; header?: Snippet } = $props();
  setWorkspace(ws);
  let tab = $state<'statistics' | 'objects' | 'sun' | null>('statistics');
  let ctx = $state.raw<ContextBuildingNormalized[]>([]);
  $effect(() => {
    if (tab !== 'sun') ws.sun.active = false;
  });
</script>

<div class="ro">
  {@render header?.()}
  <main class="viewport" aria-label={t('Shared scenario')}>
    <Viewport onContextLoaded={(b) => (ctx = b)} />
    <PanelRail
      side="right"
      tabs={[
        { key: 'statistics', icon: 'chart', label: t('Statistics') },
        { key: 'objects', icon: 'list', label: t('Site objects') },
        { key: 'sun', icon: 'sun', label: t('Sun & Shadow') }
      ]}
      active={tab}
      onselect={(k) => (tab = k)}
    >
      {#snippet children(k)}
        {#if k === 'statistics'}<StatisticsPanel />{:else if k === 'objects'}<SiteObjectsPanel />{:else}<SunShadowPanel contextBuildings={ctx} />{/if}
      {/snippet}
    </PanelRail>
    <ViewToolbar onShortcuts={() => undefined} />
  </main>
</div>

<style>
  .ro {
    height: 100vh;
    height: 100dvh;
    display: flex;
    flex-direction: column;
  }
  .viewport {
    position: relative;
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }
</style>
