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
<LearningSetting />

<style>
  .h {
    font-size: var(--p-schrift-32);
    line-height: var(--p-zeile-titel);
    letter-spacing: -0.035em;
    color: var(--tinte);
    margin-bottom: 2rem;
  }
  .links {
    list-style: none;
    padding: 0;
    margin: 0;
    max-width: 44rem;
    border-bottom: 1px solid var(--linie-2);
  }
  li {
    border-top: 1px solid var(--linie-2);
  }
  .link {
    display: flex;
    align-items: center;
    gap: 1rem;
    padding: 0.875rem 0.5rem;
    color: var(--tinte);
    text-decoration: none;
    font-size: var(--fs-sm);
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  .link :global(svg) {
    color: var(--ui-text-3);
  }
  .text {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 0.15rem;
  }
  strong {
    font-weight: var(--p-gewicht-betont);
  }
  .desc {
    font-size: var(--fs-xs);
    color: var(--tinte-2);
  }
  @media (hover: hover) and (pointer: fine) {
  .link:hover {
    background: var(--hover);
  }
}
  @media (prefers-reduced-motion: reduce) {
    .link {
      transition: none;
    }
  }
</style>
