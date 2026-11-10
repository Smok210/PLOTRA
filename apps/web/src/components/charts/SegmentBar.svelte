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
  let { segments, label, unit = 'm²', legend = 'rows', height = 20 }: Props = $props();
  const pct = (s: number) => (s > 0 && s < 0.01 ? '<1' : formatNumber(s * 100, 0));
  const text = (s: Segment) => `${s.label}: ${formatNumber(s.value, 0)} ${unit} · ${pct(s.share)} %`;
</script>

<figure class="segbar" aria-label={label}>
  <div class="bar" style:height="{height}px" role="list">
    {#each segments as s (s.key)}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <span class="seg" class:rest={s.rest} role="listitem" tabindex="0" aria-label={text(s)} style:flex-grow={Math.max(s.share, 0.004)} style:background={s.color} use:tooltip={{ text: s.label, description: `${formatNumber(s.value, 0)} ${unit} · ${pct(s.share)} %` }}>
        {#if s.share >= 0.14 && height >= 18}<span class="in" class:dark={s.rest}>{pct(s.share)} %</span>{/if}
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
  .segbar {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 8px;
    font-size: var(--chart-fs, var(--ui-fs-1));
    color: var(--ui-text);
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
    border-radius: 4px;
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }
  .seg:focus-visible {
    outline: 2px solid var(--ui-select);
    outline-offset: 2px;
  }
  .in {
    color: #fff;
    font-size: 11px;
    font-weight: 600;
    white-space: nowrap;
  }
  .in.dark {
    color: var(--ui-text-2);
  }
  .legend {
    width: 100%;
    border-collapse: collapse;
  }
  .legend th {
    text-align: left;
    font-weight: 400;
    color: var(--ui-text-2);
    padding: 2px 0;
    white-space: nowrap;
  }
  .legend td {
    padding: 2px 0 2px 10px;
    text-align: right;
    white-space: nowrap;
    font-variant-numeric: tabular-nums;
  }
  .legend .share {
    width: 3.2em;
    color: var(--ui-text-2);
  }
  .unit {
    color: var(--ui-text-3);
  }
  .sw {
    display: inline-block;
    width: 10px;
    height: 10px;
    margin-right: 7px;
    border-radius: 3px;
    vertical-align: -1px;
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }
  /* eine Zeile: Einträge nebeneinander (Blätter) */
  .legend.inline tbody {
    display: flex;
    flex-wrap: wrap;
    gap: 2px 22px;
  }
  .legend.inline tr {
    display: inline-flex;
    align-items: baseline;
    gap: 6px;
  }
  .legend.inline td {
    padding: 0;
  }
  .legend.inline .share {
    width: auto;
  }
</style>
