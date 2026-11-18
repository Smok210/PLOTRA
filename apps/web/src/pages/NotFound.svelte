<script lang="ts">
  import Button from '../components/ui/Button.svelte';
  import Wordmark from '../components/ui/Wordmark.svelte';
  import { t } from '../lib/i18n/index.svelte';
</script>

<main class="nf">
  <Wordmark />
  <h1>{t('Page not found')}</h1>
  <p>{t("We couldn't find the page you were looking for.")}</p>
  <Button variant="primary" href="/">{t('Back to my projects')}</Button>
</main>

<style>
  .nf {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 20px;
    text-align: center;
    padding: 16px;
  }
  h1 {
    margin: 16px 0 0;
    max-width: 18ch;
    font-size: 32px;
    font-weight: 600;
    line-height: 1.06;
    letter-spacing: -0.035em;
    color: var(--tinte);
    text-wrap: balance;
  }
  p {
    margin: -8px 0 4px;
    max-width: 34em;
    color: var(--tinte-2);
    font-size: 15px;
    line-height: 1.55;
  }
</style>
