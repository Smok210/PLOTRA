<script lang="ts">
  // Standort-Tool (Dok. 59): Planrand – Maßstabsleiste mit runder Länge (passt sich dem Zoom an), Nordpfeil, kleiner
  // Quellenvermerk mit Stand der OSM-Datei. SVG-Gruppe in Bildschirmkoordinaten (w × h), damit sie im Blattexport mitkommt.
  import { formatScale, niceScale } from '../../../lib/workspace/siteMapDraw';
  import { formatNumber } from '../../../lib/util/math';
  import { t } from '../../../lib/i18n/index.svelte';

  let {
    k,
    w,
    h,
    stand,
    scale = true,
    north = true,
    note = true
  }: { k: number; w: number; h: number; stand?: string; scale?: boolean; north?: boolean; note?: boolean } = $props();

  const sc = $derived(niceScale(k, 90, 130));
  const standText = $derived.by(() => {
    if (!stand) return '';
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(stand);
    return m ? `${m[3]}.${m[2]}.${m[1]}` : stand;
  });
</script>

<g class="furniture" aria-hidden="true">
  {#if north}
    <g transform="translate({w - 30} {h - 92})" class="north">
      <path d="M0 -14 6.5 6 0 1.5 -6.5 6z" />
      <text x="0" y="20" text-anchor="middle" class="scale-t">N</text>
    </g>
  {/if}
  {#if scale}
    <g transform="translate({w - 16 - sc.px} {h - 44})">
      <rect x="-6" y="-17" width={sc.px + 12} height="24" class="scale-bg" rx="4" />
      <path d="M0 0H{sc.px}M0 -4V0M{sc.px / 2} -2.5V0M{sc.px} -4V0" class="scale-l" />
      <text x="0" y="-7" class="scale-t">0</text>
      <text x={sc.px} y="-7" text-anchor="end" class="scale-t">{formatScale(sc.m, formatNumber)}</text>
    </g>
  {/if}
  {#if note}
    <text x={w - 16} y={h - 14} text-anchor="end" class="note-t">
      {t('© OpenStreetMap contributors')}{standText ? ` · ${t('As of {date}', { date: standText })}` : ''}
    </text>
  {/if}
</g>
