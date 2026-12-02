<!-- Testhülle: BasementSheet mit einem Arbeitsbereich aus festen Objekten (BasementSheet.test.ts) -->
<script lang="ts">
  import { setWorkspace } from '../../lib/workspace/context';
  import BasementSheet from '../BasementSheet.svelte';
  let { ws }: { ws: Parameters<typeof setWorkspace>[0] } = $props();
  // svelte-ignore state_referenced_locally
  setWorkspace(ws);
</script>

<BasementSheet />
