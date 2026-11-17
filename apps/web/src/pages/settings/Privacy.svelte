<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  import Icon from '../../components/ui/Icon.svelte';
  const LINKS = [
    ['/privacy-policy', 'Privacy Policy', 'How we collect and process your data'],
    ['/terms-and-conditions', 'Terms & Conditions', 'The terms of using PLOTRA'],
    ['/cookies', 'Cookie Declaration', 'Which cookies we use and why']
  ];
</script>

<h2 class="h">{t('Privacy settings')}</h2>
<ul class="links">
  {#each LINKS as [href, title, desc] (href)}
    <li>
      <a class="link" {href}>
        <span class="text"><strong>{t(title)}</strong><span class="desc">{t(desc)}</span></span>
        <Icon name="chevron-right" size={16} />
      </a>
    </li>
  {/each}
</ul>

<style>
  .h {
    font-size: var(--fs-xl);
    margin-bottom: 2rem;
  }
  .links {
    list-style: none;
    padding: 0;
    margin: 0;
    max-width: 44rem;
    border-bottom: 1px solid var(--grey-200);
  }
  li {
    border-top: 1px solid var(--grey-200);
  }
  .link {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 0.875rem 0.5rem;
    color: var(--grey-700);
    text-decoration: none;
    font-size: var(--fs-sm);
    transition: background-color 120ms ease-out;
  }
  .link :global(svg) {
    color: var(--grey-400);
  }
  .text {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
  }
  strong {
    font-weight: 600;
  }
  .desc {
    font-size: var(--fs-xs);
    color: var(--grey-500);
  }
  .link:hover {
    background: var(--grey-50);
  }
  @media (prefers-reduced-motion: reduce) {
    .link {
      transition: none;
    }
  }
</style>
