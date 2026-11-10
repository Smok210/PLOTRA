<script lang="ts">
  // /project/:id/new erzeugt beim Laden eine leere Evaluation (createEvaluation) und leitet weiter.
  import { onMount } from 'svelte';
  import { useQueryClient } from '@tanstack/svelte-query';
  import Spinner from '../components/ui/Spinner.svelte';
  import { evaluationApi } from '../lib/api/endpoints';
  import { navigate } from '../lib/router';
  import { notify, openUpgrade } from '../lib/stores/ui';
  import { qk } from '../lib/query';
  import { ApiError, Status } from '../lib/api/http';
  import { t, tServer } from '../lib/i18n/index.svelte';

  let { params }: { params: Record<string, string> } = $props();
  const client = useQueryClient();

  onMount(async () => {
    try {
      const ev = await evaluationApi.create(params.projectId);
      await client.invalidateQueries({ queryKey: qk.evaluations(params.projectId) });
      navigate(`/project/${params.projectId}/scenario/${ev._id}`, { replace: true });
    } catch (e) {
      const err = e as ApiError;
      if (err.status === Status.RequiresPlanUpgrade) openUpgrade('credit_cap_free');
      else notify.error(tServer(err.message));
      history.length > 1 ? history.back() : navigate('/', { replace: true });
    }
  });
</script>

<div class="c"><Spinner size={32} label={t('Creating scenario')} /></div>

<style>
  .c {
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
  }
</style>
