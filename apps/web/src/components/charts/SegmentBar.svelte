<script lang="ts">
  // Anteile eines Ganzen: ein gestapelter Balken, Legende in Blockreihenfolge mit Wert und Anteil.
  // Der Rest (z. B. Freifläche) ist die neutrale Spur. Name, Wert und Anteil je Segment per Hover/Fokus.
  import { tooltip } from '../../lib/actions/tooltip';
  import { formatNumber } from '../../lib/util/math';
  import type { Segment } from '../../lib/workspace/report';

  interface Props {
    segments: Segment[];
    label: string;
    unit?: string;
    /** legend as rows (narrow panel) or in one line (sheet) */
    legend?: 'rows' | 'inline';
    height?: number;
  }
  let { segments, label, unit = 'm²', legend = 'rows', height = 12 }: Props = $props();
  const pct = (s: number) => (s > 0 && s < 0.01 ? '<1' : formatNumber(s * 100, 0));
  const text = (s: Segment) => `${s.label}: ${formatNumber(s.value, 0)} ${unit} · ${pct(s.share)} %`;
</script>

<figure class="segbar" aria-label={label}>
  <div class="bar" style:height="{height}px" role="list">
    {#each segments as s, i (s.key)}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <span class="seg" class:rest={s.rest} role="listitem" tabindex="0" aria-label={text(s)} style:flex-grow={Math.max(s.share, 0.004)} style:background={s.color} style:--i={i} use:tooltip={{ text: s.label, description: `${formatNumber(s.value, 0)} ${unit} · ${pct(s.share)} %` }}>
      </span>
    {/each}
  </div>
  <table class="legend {legend}">
    <tbody>
      {#each segments as s (s.key)}
        <tr>
          <th scope="row"><span class="sw" class:rest={s.rest} style:background={s.color}></span>{s.label}</th>
          <td class="num">{formatNumber(s.value, 0)} <span class="unit">{unit}</span></td>
          <td class="num share">{pct(s.share)} %</td>
        </tr>
      {/each}
    </tbody>
  </table>
</figure>

<style>
  /* Website-Sprache (18.11.2026): Balken wie `.wb-mix` (Segmente Radius 2, 2 px Fuge), Legende als Tabelle wie
     `.gr-mix__tabelle` (Zeilen 7 px zwischen Haarlinien, Farbfeld 9×9, Zahlen Geist Mono Variable rechts). Wächst einmal. */
  .segbar {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
    font-size: var(--chart-fs, var(--ui-fs-1));
    color: var(--tinte);
  }
  .bar {
    display: flex;
    gap: 2px;
  }
  .seg {
    flex-basis: 0;
    min-width: 3px;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    border-radius: var(--r-balken);
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }
  .seg:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  @media (prefers-reduced-motion: no-preference) {
    .seg {
      transform-origin: 0 50%;
      animation: seg-grow 700ms var(--p-kurve-aus) both;
      animation-delay: calc(140ms + var(--i) * 70ms);
    }
  }
  @keyframes seg-grow {
    from {
      transform: scaleX(0);
    }
  }
  .legend {
    width: 100%;
    border-collapse: collapse;
  }
  .legend th {
    text-align: left;
    font-weight: var(--p-gewicht-normal);
    color: var(--tinte-2);
    padding: 6px 0;
    white-space: nowrap;
    border-bottom: 1px solid var(--linie-2);
  }
  .legend td {
    padding: 6px 0 6px 10px;
    text-align: right;
    white-space: nowrap;
    font-family: var(--font-family-num);
    font-weight: var(--p-gewicht-betont);
    font-variant-numeric: tabular-nums;
    border-bottom: 1px solid var(--linie-2);
  }
  .legend tr:last-child th,
  .legend tr:last-child td {
    border-bottom: 0;
  }
  .legend .share {
    width: 3.4em;
    color: var(--tinte-2);
  }
  .unit {
    font-weight: var(--p-gewicht-normal);
    color: var(--tinte-2);
  }
  .sw {
    display: inline-block;
    width: 9px;
    height: 9px;
    margin-right: 8px;
    border-radius: var(--r-balken);
    vertical-align: 0;
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }
  /* eine Zeile: Einträge nebeneinander (Blätter) */
  .legend.inline tbody {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 20px;
  }
  .legend.inline tr {
    display: inline-flex;
    align-items: baseline;
    gap: 6px;
  }
  .legend.inline th,
  .legend.inline td {
    padding: 0;
    border-bottom: 0;
  }
  .legend.inline .share {
    width: auto;
  }
  :global(.report) .seg {
    animation: none;
  }
  @media print {
    .seg {
      animation: none;
    }
  }
</style>
