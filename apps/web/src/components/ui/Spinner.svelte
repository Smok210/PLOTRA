<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  interface Props {
    size?: number;
    label?: string;
  }
  let { size = 24, label }: Props = $props();
</script>

<span class="spin" data-ladekreis style:--s="{size}px" role="status" aria-label={label ?? t('Loading')}></span>

<style>
  .spin {
    display: inline-block;
    width: var(--s);
    height: var(--s);
    border-radius: 50%;
    border: 1.5px solid var(--ui-line); /* Ladekreis zeichnet wie ein Icon: 1,5 px */
    border-top-color: var(--zustand);
    animation: spin 0.75s linear infinite;
  }
</style>
