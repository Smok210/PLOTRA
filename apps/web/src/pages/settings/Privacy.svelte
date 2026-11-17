<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  import LearningSetting from '../../components/learning/LearningSetting.svelte';
  const LINKS = [
    ['/privacy-policy', 'Privacy Policy', 'How we collect and process your data'],
    ['/terms-and-conditions', 'Terms & Conditions', 'The terms of using PLOTRA'],
    ['/cookies', 'Cookie Declaration', 'Which cookies we use and why']
  ];
</script>

<h2 class="h">{t('Privacy settings')}</h2>
<div class="links">
  {#each LINKS as [href, title, desc] (href)}
    <a class="link-card" {href}>
      <Icon name="file" size={20} />
      <span><strong>{t(title)}</strong><br /><span class="muted">{t(desc)}</span></span>
      <Icon name="chevron-right" size={16} />
    </a>
  {/each}
</div>
<LearningSetting />

<style>
  .h {
    font-size: var(--fs-xl);
    margin-bottom: 1.5rem;
  }
  .links {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    max-width: 36rem;
  }
  .link-card {
    display: flex;
    align-items: center;
    gap: 1rem;
    border: 2px solid var(--grey-200);
    border-radius: var(--radius-lg);
    padding: 1rem;
    color: var(--grey-700);
    text-decoration: none;
    font-size: var(--fs-sm);
  }
  .link-card > span {
    flex: 1;
  }
  .link-card:hover {
    background: var(--green-50);
    border-color: var(--green-300);
  }
  .muted {
    font-size: var(--fs-xs);
  }
</style>
