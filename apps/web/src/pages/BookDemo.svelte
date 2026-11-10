<script lang="ts">
  // Platzhalter für das Calendly-Inline-Widget (kein Drittanbieter-Script eingebunden).
  import AppTopbar from '../components/layout/AppTopbar.svelte';
  import Button from '../components/ui/Button.svelte';
  import { t } from '../lib/i18n/index.svelte';
</script>

<div class="page">
  <AppTopbar />
  <main class="wrap">
    <h3>{t('Book a demo')}</h3>
    <p class="sub">{t('Get a personal walkthrough of PLOTRA with our team.')}</p>
    <div class="widget">
      <div class="skeleton-box shimmer"></div>
      <div class="placeholder">
        <p>{t('The scheduling widget is not embedded in this build.')}</p>
        <Button variant="primary" href="mailto:hello@example.com?subject=PLOTRA%20demo">{t('Request a demo by email')}</Button>
      </div>
    </div>
  </main>
</div>

<style>
  .wrap {
    max-width: 52rem;
    margin: 0 auto;
    padding: 3rem 16px;
  }
  .sub {
    color: var(--grey-400);
    margin: 0.5rem 0 1.5rem;
  }
  .widget {
    position: relative;
    height: 32rem;
    border-radius: var(--radius-lg);
    overflow: hidden;
  }
  .shimmer {
    position: absolute;
    inset: 0;
    border-radius: var(--radius-lg);
  }
  .placeholder {
    position: relative;
    height: 100%;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 1rem;
    text-align: center;
    padding: 1rem;
  }
</style>
