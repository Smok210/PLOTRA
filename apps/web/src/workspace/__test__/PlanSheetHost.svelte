<!-- Testhülle: PlanSheet mit einem Arbeitsbereich aus festen Objekten -->
<script lang="ts">
  import { setWorkspace } from '../../lib/workspace/context';
  import PlanSheet from '../PlanSheet.svelte';
  let { ws }: { ws: Parameters<typeof setWorkspace>[0] } = $props();
  // svelte-ignore state_referenced_locally
  setWorkspace(ws);
</script>

<PlanSheet />
