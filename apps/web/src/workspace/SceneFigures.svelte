<script lang="ts">
  // Kennwerte des Arbeitsmodus oben links in der Szene (Lovable-Entwurf 25.11.2026, „ModeTiles“): vier Zahlen je Modus,
  // nur in Baukörper und nur mit Gebäuden. Die Zahlen zählen beim Ändern auf den neuen Wert hoch
  // (Briefing 83 §2.6); bei reduzierter Bewegung springen sie direkt.
  import CountUp from '../components/ui/CountUp.svelte';
  import { getWorkspace } from '../lib/workspace/context';
  import { formatNumber } from '../lib/util/math';
  import { t } from '../lib/i18n/index.svelte';

  let { shifted = false }: { shifted?: boolean } = $props();
  const ws = getWorkspace();

  type Tile = { key: string; value: number; label: string; format: (v: number) => string };
  const m2 = (v: number) => `${formatNumber(v, 0)} m²`;
  const int = (v: number) => formatNumber(v, 0);
  const dec2 = (v: number) => formatNumber(v, 2);
  const pct = (v: number) => `${formatNumber(v, 0)} %`;

  const tiles = $derived.by<Tile[]>(() => {
    const s = ws.stats;
    const a = s.areas;
    const q = s.quantities;
    const r = s.ratios;
    switch (ws.project?.effectiveMode) {
      case 'design':
        return [
          { key: 'gfa', value: a.grossFloorArea, label: t('GFA'), format: m2 },
          { key: 'nia', value: a.netInternalArea, label: t('NIA'), format: m2 },
          { key: 'units', value: q.numberOfUnits, label: t('Units'), format: int },
          { key: 'parking', value: q.numberOfParkingSpots, label: t('Parking spaces'), format: int }
        ];
      case 'urban': {
        const open = a.siteArea ? ((a.openArea ?? 0) / a.siteArea) * 100 : 0;
        return [
          { key: 'far', value: r.floorAreaRatio ?? 0, label: t('FAR'), format: dec2 },
          { key: 'scr', value: r.siteCoverageRatio ?? 0, label: t('SCR'), format: dec2 },
          { key: 'open', value: open, label: t('Open space'), format: pct },
          { key: 'floors', value: q.averageFloors, label: t('Average floors'), format: (v) => formatNumber(v, 1) }
        ];
      }
      case 'review':
        return [
          { key: 'setbacks', value: ws.setbacks?.areas.length ?? 0, label: t('Setback areas'), format: int },
          { key: 'violations', value: ws.setbacks?.violations ?? 0, label: t('Violations'), format: int },
          { key: 'far', value: r.floorAreaRatio ?? 0, label: t('FAR'), format: dec2 },
          { key: 'gfa', value: a.grossFloorArea, label: t('GFA'), format: m2 }
        ];
      default:
        return [
          { key: 'units', value: q.numberOfUnits, label: t('Units'), format: int },
          { key: 'nia', value: a.netInternalArea, label: t('NIA'), format: m2 },
          { key: 'size', value: a.averageUnitSize, label: t('Average unit size'), format: m2 },
          { key: 'parking', value: q.numberOfParkingSpots, label: t('Parking spaces'), format: int }
        ];
    }
  });
  // nur in Baukörper: dort steht im Panel der Generator; in Auswerten stehen dieselben Zahlen im Panel (eine Funktion, ein Ort)
  const visible = $derived(ws.step === 'design' && ws.stats.quantities.numberOfBuildings > 0);
</script>

{#if visible}
  <div class="scene-figures" class:shifted role="group" aria-label={t('Key figures')}>
    {#each tiles as tile (tile.key)}
      <div class="tile">
        <strong><CountUp value={tile.value} format={tile.format} /></strong>
        <span>{tile.label}</span>
      </div>
    {/each}
  </div>
{/if}

<style>
  /* Lovable `.project-mode-tiles`: weiße Kacheln mit Nebel-Fugen, große Zahl in Geist, Beschriftung leise */
  .scene-figures {
    position: absolute;
    top: var(--ws-gap);
    left: calc(var(--ws-left, 0px) + var(--ws-gap));
    z-index: 18;
    display: flex;
    gap: 1px;
    background: var(--linie);
    border: 1px solid var(--linie);
    border-radius: var(--r-panel);
    overflow: hidden;
    box-shadow: var(--ui-float-shadow);
    pointer-events: none;
    animation: figures-in 240ms var(--kurve) both;
  }
  /* eingeklapptes Panel: die Leiste zum Öffnen steht oben links, die Kacheln darunter */
  .scene-figures.shifted {
    top: calc(var(--ws-gap) + 44px);
  }
  .tile {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 96px;
    padding: 8px 12px;
    background: var(--white);
  }
  .tile strong {
    color: var(--ink);
    font-size: 16px;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.01em;
  }
  .tile span {
    color: var(--ink-60);
    font-size: 10px;
  }
  @keyframes figures-in {
    from {
      opacity: 0;
      transform: translateY(-4px);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .scene-figures {
      animation: none;
    }
  }
  @media (max-width: 1100px) {
    .tile {
      min-width: 72px;
      padding: 6px 9px;
    }
    .tile strong {
      font-size: 13px;
    }
  }
  @media (max-width: 640px) {
    .scene-figures {
      display: none;
    }
  }
</style>
