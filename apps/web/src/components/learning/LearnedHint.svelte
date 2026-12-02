<script lang="ts">
  // Hinweis zur Grundrissberechnung: welche gelernten Präferenzen eingeflossen sind (Dok. 52 §3), z. B. „Gelernt (Büro): Bad +10 %“.
  // Ohne gelernte Präferenzen (Standard oder Lernen aus) zeigt der Baustein nichts.
  import { t } from '../../lib/i18n/index.svelte';
  import Icon from '../ui/Icon.svelte';
  import { learnedLabelKey, learnedPercent, type LearnedInfo } from '../../lib/api/learning';

  let { learned }: { learned: LearnedInfo | null | undefined } = $props();

  const groups = $derived.by(() => {
    if (!learned?.items?.length) return [];
    return (['office', 'global'] as const)
      .map((scope) => ({
        scope,
        text: learned.items
          .filter((i) => i.scope === scope)
          .map((i) => `${t(learnedLabelKey(i.key))} ${learnedPercent(i.factor)}`)
          .join(', ')
      }))
      .filter((g) => g.text);
  });
</script>

{#if groups.length}
  <p class="learned" title={t('Defaults adjusted from corrections of floor plans (version {v}). Can be switched off in the settings under Privacy.', { v: learned?.version ?? '' })}>
    <Icon name="plotra" size={13} />
    <span>
      {#each groups as g, i (g.scope)}
        {#if i}<span class="sep"> · </span>{/if}
        <span>{g.scope === 'office' ? t('Learned (office)') : t('Learned (all users)')}: {g.text}</span>
      {/each}
    </span>
  </p>
{/if}

<style>
  .learned {
    display: flex;
    gap: 0.35rem;
    align-items: flex-start;
    font-size: var(--fs-xs);
    color: var(--grey-500);
    margin: 0.25rem 0 0;
    line-height: var(--p-zeile-klein);
  }
  .learned :global(svg) {
    flex-shrink: 0;
    margin-top: 0.1rem;
    color: var(--green-600);
  }
  .sep {
    color: var(--grey-400);
  }
</style>
