<script lang="ts">
  import { t } from '../../lib/i18n/index.svelte';
  // Rechtliche Links
</script>

<footer class="legal">
  <a href="/terms-and-conditions">{t('Terms & Conditions')}</a>
  <span aria-hidden="true">|</span>
  <a href="/privacy-policy">{t('Privacy Policy')}</a>
  <span aria-hidden="true">|</span>
  <a href="/cookies">{t('Cookies')}</a>
</footer>

<style>
  .legal {
    display: flex;
    gap: 0.5rem;
    justify-content: center;
    flex-wrap: wrap;
    font-size: var(--fs-2xs);
    color: var(--grey-400);
    padding: 1.5rem 0;
  }
  a {
    color: var(--grey-400);
  }
  a:hover {
    color: var(--grey-600);
  }
</style>
