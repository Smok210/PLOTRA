<script lang="ts">
  // Platzhalter für das Calendly-Inline-Widget (kein Drittanbieter-Script eingebunden).
  import AppTopbar from '../components/layout/AppTopbar.svelte';
  import Button from '../components/ui/Button.svelte';
  import { t } from '../lib/i18n/index.svelte';
</script>

<div class="page">
  <AppTopbar />
  <main class="wrap">
    <h1>{t('Book a demo')}</h1>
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
    width: min(52rem, 100% - 2 * clamp(20px, 4vw, 56px));
    margin: 0 auto;
    padding: clamp(40px, 6vw, 72px) 0;
  }
  h1 {
    font-size: 32px;
    font-weight: 600;
    line-height: 1.06;
    letter-spacing: -0.035em;
    color: var(--tinte);
    text-wrap: balance;
  }
  .sub {
    max-width: 34em;
    font-size: 15px;
    line-height: 1.55;
    color: var(--tinte-2);
    margin: 10px 0 28px;
  }
  .widget {
    position: relative;
    height: 32rem;
    border: 1px solid var(--linie);
    border-radius: var(--r-fenster);
    overflow: hidden;
  }
  .shimmer {
    position: absolute;
    inset: 0;
    border-radius: 0;
    opacity: 0.6;
  }
  .placeholder p {
    font-size: 14px;
    color: var(--tinte-2);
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
