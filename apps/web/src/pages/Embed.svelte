<script lang="ts">
  // /embed/* – eigenständige Landing-Demo ohne Login (GET /api/public/landing-demo, Fallback: lokale Demo-Szene).
  import { onMount } from 'svelte';
  import ReadOnlyScene from '../workspace/ReadOnlyScene.svelte';
  import Wordmark from '../components/ui/Wordmark.svelte';
  import Button from '../components/ui/Button.svelte';
  import Spinner from '../components/ui/Spinner.svelte';
  import { WorkspaceStore } from '../lib/workspace/store.svelte';
  import { miscApi } from '../lib/api/endpoints';
  import { squareBounds } from '../lib/util/geo';
  import { DEFAULT_MAP_CENTER } from '../lib/config';
  import { basicFloors } from '../lib/workspace/factory';
  import type { Evaluation, PlotraObject } from '../lib/types';
  import { t } from '../lib/i18n/index.svelte';

  let ws = $state<WorkspaceStore | null>(null);

  function demoObjects(): PlotraObject[] {
    const props = { isLocked: true, isVisible: true };
    const slab = (id: string, x: number, y: number, len: number, rot: number, floors: number): PlotraObject => ({
      id,
      type: 'building',
      footprint: { type: 'polyline', points: [{ x: -len / 2, y: 0 }, { x: len / 2, y: 0 }], width: 13, alignment: 'center' },
      detailing: { type: 'basic', floors: basicFloors(floors), niaToGfaRatio: 0.8 },
      transformation: { position: { x, y, z: 0 }, rotation: rot },
      properties: { ...props }
    });
    return [
      {
        id: 'zone',
        type: 'zone',
        footprint: { type: 'polygon', polygon: [{ x: -45, y: -35 }, { x: 45, y: -35 }, { x: 45, y: 35 }, { x: -45, y: 35 }] },
        transformation: { position: { x: 0, y: 0 }, rotation: 0 },
        properties: { ...props, type: 'generative-zone', name: t('Generative zone {n}', { n: 1 }) }
      },
      slab('b1', 0, 28.5, 90, 0, 7),
      slab('b2', 0, -28.5, 90, 0, 6),
      slab('b3', -38.5, 0, 44, 90, 5),
      slab('b4', 38.5, 0, 44, 90, 8),
      ...[-15, 0, 15].map((x, i) => ({ id: `t${i}`, type: 'tree', transformation: { position: { x, y: 0 }, rotation: 0 }, properties: { ...props } }) as PlotraObject)
    ];
  }

  onMount(async () => {
    const store = new WorkspaceStore('demo', 'demo');
    store.readOnly = true;
    let demo: any = null;
    try {
      demo = await miscApi.landingDemo();
    } catch {
      /* Fallback */
    }
    const project = demo?.project ?? { _id: 'demo', name: t('PLOTRA demo'), contextBounds: squareBounds(DEFAULT_MAP_CENTER, 400) };
    const ev: Evaluation = demo?.evaluation ?? {
      _id: 'demo',
      projectId: project._id,
      name: t('Demo scenario'),
      plotraObjects: demoObjects(),
      referencePoint: project.referencePoint ?? [
        (project.contextBounds[0] + project.contextBounds[2]) / 2,
        (project.contextBounds[1] + project.contextBounds[3]) / 2
      ]
    };
    store.project = project;
    store.applyEvaluation(ev);
    store.loading = false;
    ws = store;
  });
</script>

{#if !ws}
  <div class="center"><Spinner size={32} /></div>
{:else}
  <ReadOnlyScene {ws}>
    {#snippet header()}
      <header class="bar">
        <Wordmark href="" hell />
        <span class="hinweis">{t('Interactive demo')}</span>
        <span class="spacer"></span>
        <Button size="small" variant="primary" href="/signup" data-external>{t('Sign up for free')}</Button>
      </header>
    {/snippet}
  </ReadOnlyScene>
{/if}

<style>
  .center {
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .bar {
    height: 44px;
    display: flex;
    align-items: center;
    gap: 14px;
    padding: 0 12px 0 14px;
    background: var(--g-800);
    color: var(--g-text);
    border-bottom: 1px solid var(--g-linie);
    --focus-ring-color: var(--v-300);
  }
  .bar :global(img) {
    height: 18px;
    width: auto;
  }
  .hinweis {
    font-size: 12.5px;
    color: var(--g-text-2);
  }
  .spacer {
    flex: 1;
  }
</style>
