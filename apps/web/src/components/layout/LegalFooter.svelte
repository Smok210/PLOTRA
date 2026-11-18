<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  // Rechtliche Links
</script>

<footer class="legal">
  <a href="/terms-and-conditions">{t('Terms & Conditions')}</a>
  <a href="/privacy-policy">{t('Privacy Policy')}</a>
  <a href="/cookies">{t('Cookies')}</a>
</footer>

<style>
  .legal {
    display: flex;
    gap: 0.25rem 1.25rem;
    justify-content: center;
    flex-wrap: wrap;
    font-size: var(--ui-fs-1);
    padding: 1.5rem 0;
  }
  a {
    color: var(--grey-500);
    text-decoration: none;
    transition: color 120ms ease-out;
  }
  a:hover {
    color: var(--grey-700);
    text-decoration: underline;
    text-underline-offset: 2px;
  }
  @media (prefers-reduced-motion: reduce) {
    a {
      transition: none;
    }
  }
</style>
