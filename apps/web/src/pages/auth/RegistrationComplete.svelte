<script lang="ts">
  import AuthLayout from './AuthLayout.svelte';
  import Button from '../../components/ui/Button.svelte';
  import { t } from '../../lib/i18n/index.svelte';
  import { query, safeRedirect } from '../../lib/router';
  // weiter zum Ziel von der Website (z. B. /project/new?adresse=…), sonst zu den Projekten (02.12.2026)
  const ziel = safeRedirect($query.get('redirect'));
</script>

<AuthLayout title={t("You're all set!")} subtitle={t('Your PLOTRA account is ready.')}>
  <div class="ring" aria-hidden="true">
    <svg viewBox="0 0 52 52"><circle cx="26" cy="26" r="24" /><path d="m15 27 7 7 15-15" /></svg>
  </div>
  <Button variant="primary" stretch href={ziel}>{t('Start using PLOTRA')}</Button>
</AuthLayout>

<style>
  .ring {
    display: flex;
    justify-content: flex-start;
    margin-bottom: 16px;
  }
  svg {
    width: 64px;
    height: 64px;
    fill: none;
    stroke: var(--tinte);
    /* 1,5 px auf dem Bildschirm wie die Icons (64 px Bild, 52er-Raster); Strich-Animation rechnet im Raster */
    stroke-width: 1.22;
    stroke-linecap: round;
    stroke-linejoin: round;
  }
  /* Statusring „erfüllt“ wie auf der Website: Bühnenkante auf Salbei */
  circle {
    fill: var(--salbei);
    stroke: var(--g-600);
    stroke-width: 1.22;
    stroke-dasharray: 160;
    animation: ring-pop var(--p-dauer-flaeche) var(--p-kurve-aus);
  }
  path {
    stroke-dasharray: 40;
    stroke-dashoffset: 0;
    animation: mark-draw var(--p-dauer-flaeche) 0.25s var(--p-kurve-aus) backwards;
  }
  @media (prefers-reduced-motion: reduce) {
    circle,
    path {
      animation: none;
    }
  }
  @keyframes ring-pop {
    from {
      stroke-dashoffset: 160;
    }
  }
  @keyframes mark-draw {
    from {
      stroke-dashoffset: 40;
    }
  }
</style>
