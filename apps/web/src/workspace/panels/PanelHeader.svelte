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
    gap: 8px;
    margin-bottom: 12px;
  }
  .title-section {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .title-text {
    font-size: var(--fs-ui);
    font-weight: var(--p-gewicht-betont);
    color: var(--tinte);
    letter-spacing: -0.005em;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .info {
    display: inline-flex;
    color: var(--ui-text-3);
    cursor: help;
  }
</style>
