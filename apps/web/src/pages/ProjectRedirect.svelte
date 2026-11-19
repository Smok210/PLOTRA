<script lang="ts">
  // /project/:id → zuletzt genutztes Szenario.
  import { onMount } from 'svelte';
  import Spinner from '../components/ui/Spinner.svelte';
  import { projectLoad } from '../lib/workspace/projectLoad.svelte';
  import { evaluationApi, projectApi } from '../lib/api/endpoints';
  import { navigate } from '../lib/router';
  import { storage, notify } from '../lib/stores/ui';
  import { t, tServer } from '../lib/i18n/index.svelte';

  let { params }: { params: Record<string, string> } = $props();

  onMount(async () => {
    const pid = params.projectId;
    const last = storage.get<Record<string, string>>('lastScenarioByProject', {})[pid];
    try {
      const evals = await evaluationApi.list(pid).catch(async () => {
        const p: any = await projectApi.get(pid);
        return (p?.evaluations ?? []) as { _id: string }[];
      });
      const target =
        (last && evals.find((e) => e._id === last)?._id) ||
        [...evals].sort((a: any, b: any) => new Date(b.updatedAt ?? 0).getTime() - new Date(a.updatedAt ?? 0).getTime())[0]?._id;
      if (target) navigate(`/project/${pid}/scenario/${target}`, { replace: true });
      else navigate(`/project/${pid}/new`, { replace: true });
    } catch (e) {
      notify.error((e as Error).message ? tServer((e as Error).message) : t('Project not found'));
      navigate('/', { replace: true });
    }
  });
</script>

<!-- das Ladebild (App.svelte) liegt darüber; der Kreisel ist nur der Rückfall -->
{#if !projectLoad.open}
  <div class="c"><Spinner size={32} label={t('Opening project')} /></div>
{/if}

<style>
  .c {
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
  }
</style>
