<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  interface Props {
    size?: number;
    label?: string;
  }
  let { size = 24, label }: Props = $props();
</script>

<span class="spin" style:--s="{size}px" role="status" aria-label={label ?? t('Loading')}></span>

<style>
  .spin {
    display: inline-block;
    width: var(--s);
    height: var(--s);
    border-radius: 50%;
    border: 3px solid var(--ui-line);
    border-top-color: var(--ui-accent);
    animation: spin 0.75s linear infinite;
  }
</style>
