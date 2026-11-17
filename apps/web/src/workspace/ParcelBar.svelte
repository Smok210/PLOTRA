<script lang="ts">
  // Parcel picker bar ("Select site boundary"): status, selection chip
  // "2 parcels · 2,212 m²", create the zone of the current type from the union, clear; hovered parcel info and the
  // data source attribution.
  import Icon from '../components/ui/Icon.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { ZONE_LABEL } from '../lib/workspace/factory';
  import { intlLocale, t, tServer } from '../lib/i18n/index.svelte';

  const ws = getWorkspace();
  const p = ws.parcels;
  const fmt = (n: number) => Math.round(n).toLocaleString(intlLocale());
</script>

{#if ws.parcelMode}
  <div class="parcel-bar" role="status" aria-live="polite">
    {#if p.status === 'loading'}
      <span class="msg"><span class="spinner"></span> {t('Loading parcels…')}</span>
    {:else if p.status === 'unsupported'}
      <span class="msg">{t("Parcels aren't available for this location yet (currently Saxony).")}</span>
      <button class="link" onclick={() => (ws.zoneSource = 'draw')}>{t('Draw zone instead')}</button>
    {:else if p.status === 'error'}
      <span class="msg">{t("Couldn't load parcels. {error}", { error: tServer(p.error) })}</span>
      <button class="link" onclick={() => (ws.zoneSource = 'draw')}>{t('Draw zone instead')}</button>
    {:else if p.selected.length}
      <span class="chip">
        <span class="swatch"></span>
        <b>{p.selected.length === 1 ? t('{n} parcel', { n: p.selected.length }) : t('{n} parcels', { n: p.selected.length })}</b>
        <span class="area">{fmt(p.area)} m²</span>
      </span>
      <button class="primary" onclick={() => ws.createZoneFromParcels()}>{t('Create {zone}', { zone: t(ZONE_LABEL[ws.zoneTool]) })}</button>
      <button class="icon" aria-label={t('Clear parcel selection')} onclick={() => p.clear()}><Icon name="x" size={14} /></button>
    {:else}
      <span class="msg">{t('Click a parcel to select it. Add adjoining parcels to combine them.')}</span>
    {/if}
    {#if p.status === 'ready'}
      <!-- fixed number of rows: the bar must not change height while the pointer moves onto its buttons -->
      <span class="hint" class:warn={p.restarted}>
        {p.restarted
          ? t('That parcel does not adjoin – started a new selection.')
          : p.selected.length
            ? t('Choose adjoining parcels. A disconnected parcel starts over.')
            : '\u00a0'}
      </span>
      <span class="hover-info" class:empty={!p.hovered}>
        {p.hovered ? [p.hovered.label, `${fmt(p.hovered.area)} m²`, p.hovered.landUse, p.hovered.location].filter(Boolean).join(' · ') : t('Hover a parcel for details')}
      </span>
      {#if p.attribution}<span class="attribution">{t('Parcels {source}', { source: p.attribution })}</span>{/if}
    {/if}
  </div>
{/if}

<style>
  .parcel-bar {
    position: absolute;
    left: 50%;
    bottom: 4.75rem;
    transform: translateX(-50%);
    z-index: 26;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 0.4rem 0.6rem;
    background: var(--white);
    color: var(--grey-700);
    font-size: var(--fs-sm);
    padding: 0.5rem 0.75rem;
    border-radius: var(--radius-lg);
    box-shadow: var(--shadow-md);
    width: max-content;
    max-width: min(44rem, calc(100% - 2rem));
  }
  .msg {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
  }
  .chip {
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
  }
  .swatch {
    width: 1rem;
    height: 1rem;
    border-radius: 3px;
    background: var(--ui-accent-soft);
    border: 1.5px solid var(--ui-accent);
  }
  .area {
    color: var(--grey-500);
  }
  .primary {
    background: var(--green-500);
    color: var(--white);
    border-radius: var(--radius-sm);
    padding: 0.3rem 0.7rem;
    font-weight: 600;
    font-size: var(--fs-xs);
  }
  .primary:hover {
    background: var(--green-600);
  }
  .icon {
    display: inline-flex;
    padding: 0.25rem;
    border-radius: var(--radius-sm);
    color: var(--grey-600);
  }
  .icon:hover {
    background: var(--grey-100);
  }
  .hint,
  .hover-info,
  .attribution {
    flex-basis: 100%;
    text-align: center;
    font-size: var(--fs-xs);
    color: var(--grey-500);
  }
  .hint.warn {
    color: var(--ui-warn);
  }
  .hover-info {
    color: var(--grey-700);
    min-height: 2.6em;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .hover-info.empty {
    color: var(--ui-text-3);
  }
  .chip,
  .primary,
  .icon {
    min-height: 1.9rem;
  }
  .attribution {
    font-size: 10px;
  }
  .link {
    font-size: var(--fs-xs);
    color: var(--ui-accent-ink);
    text-decoration: underline;
  }
  .spinner {
    width: 12px;
    height: 12px;
    border: 2px solid var(--grey-300);
    border-top-color: var(--grey-600);
    border-radius: 50%;
    animation: spin 0.8s linear infinite;
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
