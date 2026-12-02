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
    gap: 4px 16px;
    justify-content: center;
    flex-wrap: wrap;
    font-size: var(--p-schrift-12);
    padding: 24px 0;
  }
  a {
    color: var(--tinte-2);
    text-decoration: none;
    text-underline-offset: 3px;
    transition: color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  @media (hover: hover) and (pointer: fine) {
  a:hover {
    color: var(--tinte);
    text-decoration: underline;
  }
}
  @media (prefers-reduced-motion: reduce) {
    a {
      transition: none;
    }
  }
</style>
