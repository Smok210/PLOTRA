<script lang="ts">
  import Button from '../components/ui/Button.svelte';
  import Wordmark from '../components/ui/Wordmark.svelte';
  import { t } from '../lib/i18n/index.svelte';
</script>

<main class="nf">
  <Wordmark />
  <h1>404</h1>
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
    gap: 1rem;
    text-align: center;
    padding: 16px;
  }
  h1 {
    font-size: var(--fs-display);
    color: var(--green-600);
  }
</style>
