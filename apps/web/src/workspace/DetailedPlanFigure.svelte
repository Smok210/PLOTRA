<script lang="ts">
  // Grundrissblatt im Bericht (Nutzer 26.11.2026): der generierte Grundriss vereinfacht – Wände weiß mit Kontur, Türen und
  // Fenster, Räume in der Farbe ihrer Wohnung (Blau-Skala), ohne Möbel und Raumnamen; je Wohnung Zimmerzahl und Wohnfläche
  // im größten Raum, in den übrigen Räumen die Fläche, wo sie hineinpasst.
  // Gebäudelokale Meter, nach Norden ausgerichtet wie FloorPlanFigure (planOrientation.ts); eingepasst ohne Beschnitt.
  import { PAL } from '../lib/palette.gen';
  import DetailedPlanLayer from './DetailedPlanLayer.svelte';
  import { sheetAngle } from '../lib/workspace/planOrientation';
  import { rotationToRad } from '../lib/util/geo';
  import type { FpVariant } from '../lib/workspace/floorPlanDto';
  import type { Ring } from '../lib/workspace/floorPlan';
  import type { BuildingObject } from '../lib/types';
  import { t } from '../lib/i18n/index.svelte';

  interface Props {
    building: BuildingObject;
    items: { blockIndex: number; variant: FpVariant }[];
    /** Umriss des Geschosses (Ausrichtung) */
    ring?: Ring;
    order: string[];
    title?: string;
    /** Farben (Nutzer 17.12.2026): ohne, nach Wohnungsgröße (Vorgabe), nach Raumart */
    colors?: 'none' | 'units' | 'rooms';
    /** Möblierung zeigen */
    furniture?: boolean;
    /** Beschriftung: je Wohnung (Zimmer, Fläche), je Raum (Name, Fläche) oder keine (Schema) */
    labels?: 'units' | 'rooms' | 'none';
    /** Schema-Blatt: Nordpfeil und Maßstab kleiner */
    compact?: boolean;
    /** nur Außen-, Kern- und Wohnungstrennwände (Nutzer 18.12.2026) */
    schematic?: boolean;
  }
  let { building, items, ring, order, title, colors = 'units', furniture = false, labels = 'units', compact = false, schematic = false }: Props = $props();

  const ang = $derived(sheetAngle(ring ?? items[0]?.variant.outline.map((p) => [p.x, p.y] as [number, number]), building.transformation.rotation));
  const rot = (x: number, y: number): [number, number] => {
    const c = Math.cos(-ang), s = Math.sin(-ang);
    return [x * c - y * s, -(x * s + y * c)];
  };
  const box = $derived.by(() => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const { variant } of items)
      for (const p of variant.outline) {
        const [X, Y] = rot(p.x, p.y);
        minX = Math.min(minX, X); minY = Math.min(minY, Y); maxX = Math.max(maxX, X); maxY = Math.max(maxY, Y);
      }
    return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : { minX: 0, minY: 0, maxX: 10, maxY: 10 };
  });
  const w = $derived(box.maxX - box.minX);
  const pad = $derived(Math.max(w, box.maxY - box.minY) * 0.04 + 1.2);
  /** Maß von Nordpfeil und Maßstab: im Schema am Plan gemessen, damit sie bei kleinen Plänen nicht überwiegen */
  const k = $derived(compact ? Math.max(1, Math.max(w, box.maxY - box.minY) / 40) : 1);
  const vb = $derived(`${box.minX - pad} ${box.minY - pad} ${w + 2 * pad} ${box.maxY - box.minY + 2 * pad + 3.4 * k}`);
  // Schrift in Planmetern: so groß, dass Raumnamen auf dem Blatt lesbar bleiben
  const fs = $derived(Math.max(0.7, Math.min(1.25, w / 34)));
  /** Nordpfeil: Richtung von Norden auf dem Blatt */
  const north = $derived.by(() => {
    const r = -rotationToRad(building.transformation.rotation);
    const [X, Y] = rot(-Math.sin(r), Math.cos(r));
    return (Math.atan2(X, -Y) * 180) / Math.PI;
  });
  // Maßstabsbalken 5 / 10 m
  const bar = $derived(w > 120 ? 25 : w > 60 ? 20 : w > 40 ? 10 : 5);
  /** Maßstab in der skalierten Gruppe: Länge zurückrechnen, damit er im Plan stimmt */
  const bw = $derived(bar / k);
</script>

<svg class="fig" viewBox={vb} preserveAspectRatio="xMidYMid meet" role="img" aria-label={title ?? t('Floor plan')} font-family="Geist Variable, Geist, Helvetica, Arial, sans-serif">
  <defs>
    <pattern id="core-hatch" width="0.6" height="0.6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
      <rect width="0.6" height="0.6" fill={PAL.fog50} />
      <line x1="0" y1="0" x2="0" y2="0.6" stroke={PAL.graphite50} stroke-width="0.12" />
    </pattern>
  </defs>
  <DetailedPlanLayer {items} tf={rot} {fs} labels={labels !== 'none'} {furniture} {schematic} unitFill={colors === 'units'} roomColors={colors === 'rooms'} unitLabels={labels === 'units'} {order} selectedKey={null} onselect={() => {}} />
  <!-- Nordpfeil und Maßstab unten links -->
  <g transform="translate({box.minX} {box.maxY + pad + 1.6 * k}) scale({k})">
    <g transform="translate(1 0) rotate({north})">
      <path d="M0 -1.3L0.55 0.7L0 0.35L-0.55 0.7Z" fill={PAL.graphite100} />
    </g>
    <g transform="translate(3 0)">
      <rect x="0" y="-0.12" width={bw / 2} height="0.24" fill={PAL.graphite100} />
      <rect x={bw / 2} y="-0.12" width={bw / 2} height="0.24" fill="none" stroke={PAL.graphite100} stroke-width="0.06" />
      <text x="0" y="1.1" font-size="0.62" fill={PAL.graphite75}>0</text>
      <text x={bw} y="1.1" font-size="0.62" fill={PAL.graphite75} text-anchor="end">{bar} m</text>
    </g>
  </g>
</svg>

<style>
  .fig {
    display: block;
    width: 100%;
    height: 100%;
  }
  .fig :global(.unit) {
    cursor: default;
  }
</style>
