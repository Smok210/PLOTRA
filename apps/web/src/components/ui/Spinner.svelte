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
    border: 3px solid var(--green-100);
    border-top-color: var(--green-500);
    animation: spin 0.75s linear infinite;
  }
</style>
