<script lang="ts">
  import Icon from '../../components/ui/Icon.svelte';
  import type { Snippet } from 'svelte';
  import Badge from '../../components/ui/Badge.svelte';
  import { tooltip } from '../../lib/actions/tooltip';
  import { t } from '../../lib/i18n/index.svelte';
  interface Props {
    title: string;
    beta?: boolean;
    info?: string;
    actions?: Snippet;
  }
  let { title, beta = false, info, actions }: Props = $props();
</script>

<div class="header-wrapper">
  <div class="title-section">
    <h3 class="title-text">{title}</h3>
    {#if info}<button type="button" class="info" use:tooltip={{ text: title, description: info }} aria-label={t('About {title}: {info}', { title, info })}><Icon name="info" size={13} /></button>{/if}
    {#if beta}<Badge>Beta</Badge>{/if}
  </div>
  {@render actions?.()}
</div>

<style>
  .header-wrapper {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    margin-bottom: 0.9rem;
  }
  .title-section {
    display: flex;
    align-items: center;
    gap: 0.4rem;
    min-width: 0;
  }
  .title-text {
    font-size: var(--fs-sm);
    font-weight: 500;
    color: var(--grey-700);
    letter-spacing: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .info {
    color: var(--grey-400);
    font-size: var(--fs-xs);
    cursor: help;
  }
</style>
