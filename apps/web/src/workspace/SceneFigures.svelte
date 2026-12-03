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

  // während der Generator-Suche: Kennzahlen der gerade gezeigten Anordnung (Nutzer 28.11.2026); BGF, GFZ, GRZ genau,
  // Wohnungen, NUF und Stellplätze geschätzt (≈) – echte Grundrisse rechnet PLOTRA erst für die gewählte
  const play = $derived(
    ws.genPlayback ??
      // eine fertig durchgerechnete Alternative steht als echter Entwurf in der Szene: dann gelten die echten Kennzahlen
      (ws.genPeek && !ws.genPeekReal && ws.genAlternatives
        ? { entry: ws.genPeek, siteArea: ws.genAlternatives.siteArea, niaRatio: ws.genAlternatives.niaRatio, unitsPerGfa: ws.genAlternatives.unitsPerGfa, spotsPerUnit: ws.genAlternatives.request.inputs.targetParkingRatio ?? 0 }
        : null)
  );
  const approx = (f: (v: number) => string) => (v: number) => `≈ ${f(v)}`;
  const tiles = $derived.by<Tile[]>(() => {
    if (play) {
      const e = play.entry;
      const site = Math.max(1, play.siteArea);
      const nia = e.gfa * play.niaRatio;
      const units = Math.round(e.gfa * play.unitsPerGfa);
      const floors = e.footprint > 0 ? e.gfa / e.footprint : 0;
      const all: Record<string, Tile> = {
        gfa: { key: 'gfa', value: e.gfa, label: t('GFA'), format: m2 },
        nia: { key: 'nia', value: nia, label: t('NIA'), format: approx(m2) },
        units: { key: 'units', value: units, label: t('Units'), format: approx(int) },
        parking: { key: 'parking', value: Math.round(units * play.spotsPerUnit), label: t('Parking spaces'), format: approx(int) },
        far: { key: 'far', value: e.gfa / site, label: t('FAR'), format: dec2 },
        scr: { key: 'scr', value: e.footprint / site, label: t('SCR'), format: dec2 },
        floors: { key: 'floors', value: floors, label: t('Average floors'), format: (v) => formatNumber(v, 1) },
        size: { key: 'size', value: units > 0 ? nia / units : 0, label: t('Average unit size'), format: approx(m2) },
        violations: { key: 'violations', value: Math.max(0, e.violations), label: t('Violations'), format: int }
      };
      const keys =
        ws.project?.effectiveMode === 'design'
          ? ['gfa', 'nia', 'units', 'parking']
          : ws.project?.effectiveMode === 'urban'
            ? ['far', 'scr', 'gfa', 'floors']
            : ws.project?.effectiveMode === 'review'
              ? ['violations', 'far', 'gfa', 'units']
              : ['units', 'gfa', 'nia', 'parking'];
      return keys.map((k) => all[k]);
    }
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
  const visible = $derived(ws.step === 'design' && (!!play || ws.stats.quantities.numberOfBuildings > 0));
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
    top: 52px;
    left: calc(var(--ws-left, 0px) + 14px);
    /* bis vor die Werkzeugschiene rechts (14 + 36 + 12 px); bei wenig Platz brechen die Kacheln um */
    max-width: calc(var(--ws-frei, 100%) - 76px);
    flex-wrap: wrap;
    z-index: 18;
    display: flex;
    gap: 1px;
    background: var(--fog);
    border: 1px solid var(--fog);
    border-radius: var(--r-kasten); /* schwebende Fläche wie Legende und Werkzeugleisten (02.12.2026) */
    overflow: hidden;
    pointer-events: none;
    animation: figures-in var(--p-dauer-wechsel) var(--p-kurve-aus);
  }
  /* eingeklapptes Panel: die Leiste zum Öffnen steht oben links, die Kacheln darunter */
  .scene-figures.shifted {
    top: 52px;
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
    font-size: var(--p-schrift-16);
    font-weight: var(--p-gewicht-betont);
    font-variant-numeric: tabular-nums;
    letter-spacing: -0.01em;
  }
  /* Beschriftung mindestens 11 px; Graphit 75 auf Weiß ≈ 5,9:1 */
  .tile span {
    color: var(--ink-60);
    font-size: var(--p-schrift-11);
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
      padding: 8px 8px;
    }
    .tile strong {
      font-size: var(--p-schrift-13);
    }
  }
  @media (max-width: 640px) {
    .scene-figures {
      display: none;
    }
  }
</style>
