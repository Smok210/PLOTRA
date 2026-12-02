<script lang="ts">
  // Rangfolge als waagerechte Balken: Bezeichnung links, Wert an der Balkenspitze, eine Farbe (eine Messgröße).
  // `mark` zeichnet je Zeile einen Vergleichsstrich (z. B. Ziel), `colors` färbt nach der Sache (z. B. Wohnungstyp).
  import type { Snippet } from 'svelte';
  import { tooltip } from '../../lib/actions/tooltip';
  import type { RankRow } from '../../lib/workspace/report';

  interface Props {
    rows: RankRow[];
    label: string;
    max?: number;
    /** width of the label column */
    labelWidth?: string;
    barHeight?: number;
    onpick?: (key: string) => void;
    lead?: Snippet<[RankRow]>;
  }
  let { rows, label, max, labelWidth = '4.6rem', barHeight = 10, onpick, lead }: Props = $props();
  const top = $derived(max ?? Math.max(1e-9, ...rows.map((r) => Math.max(r.value, r.mark ?? 0))));
  const w = (v: number) => `${Math.max(0, Math.min(100, (v / top) * 100))}%`;
  /** Anteil 0–1 für scaleX (02.12.2026: Balken animieren nur bei Wertänderung, per transform) */
  const anteil = (v: number) => Math.max(0, Math.min(1, v / top));
</script>

<ul class="rank" aria-label={label} style:--lw={labelWidth} style:--bh="{barHeight}px">
  {#each rows as r (r.key)}
    <li>
      <svelte:element
        this={onpick ? 'button' : 'div'}
        class="row"
        type={onpick ? 'button' : undefined}
        tabindex={onpick ? undefined : 0}
        role={onpick ? undefined : 'group'}
        aria-label="{r.label}: {r.text}{r.note ? ', ' + r.note : ''}"
        onclick={onpick ? () => onpick(r.key) : undefined}
        use:tooltip={{ text: r.label, description: r.detail ?? `${r.text}${r.note ? ' · ' + r.note : ''}` }}
      >
        <span class="lbl">{#if lead}{@render lead(r)}{/if}<span class="name">{r.label}</span></span>
        <span class="plot">
          <span class="lane">
            <span class="bar" style:--anteil={anteil(r.value)} style:background={r.color}></span>
            {#if r.mark !== undefined}<span class="mark" style:left={w(r.mark)}></span>{/if}
          </span>
          <span class="val">{r.text}{#if r.note}<span class="note">{r.note}</span>{/if}</span>
        </span>
      </svelte:element>
    </li>
  {/each}
</ul>

<style>
  /* Website-Sprache (18.11.2026): Balken Radius 2 in Flieder (#B8B8B8), gewählter Eintrag Violett;
     Werte Geist Mono Variable (--font-family-num). 02.12.2026: kein Wachsen beim Einhängen; ändert sich der Wert, gleitet
     der Balken per scaleX in 240 ms auf die neue Länge (Daten animieren nur bei Änderung). */
  .rank {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 2px;
    font-size: var(--chart-fs, var(--ui-fs-1));
    color: var(--tinte);
  }
  .row {
    display: grid;
    grid-template-columns: var(--lw) 1fr;
    align-items: center;
    gap: 8px;
    width: 100%;
    padding: 4px 0;
    border-radius: var(--r-knopf-s);
    text-align: left;
    color: inherit;
    font: inherit;
    transition: background-color var(--p-dauer-bedien) var(--p-kurve-aus);
  }
  button.row {
    cursor: pointer;
  }
  @media (hover: hover) and (pointer: fine) {
  button.row:hover {
    background: var(--hover);
  }
}
  @media (hover: hover) and (pointer: fine) {
  button.row:hover .bar {
    background: var(--v-500);
  }
}
  .row:focus-visible {
    outline: 2px solid var(--fokus);
    outline-offset: 2px;
  }
  .lbl {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    color: var(--tinte-2);
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .plot {
    display: grid;
    grid-template-columns: 1fr auto;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .lane {
    position: relative;
    height: var(--bh);
    border-left: 1px solid var(--linie-knopf);
  }
  .bar {
    position: absolute;
    left: 0;
    top: 0;
    bottom: 0;
    width: 100%;
    /* kleinster sichtbarer Balken wie vorher min-width 2px: höchstens 1 % der Spur */
    transform: scaleX(max(0.01, var(--anteil, 0)));
    transform-origin: 0 50%;
    border-radius: 0 var(--r-balken) var(--r-balken) 0;
    background: var(--p-balken-fuellung); /* Graphit 75, ≥ 3:1 gegen die Spur (02.12.2026) */
    transition:
      background-color var(--p-dauer-bedien) var(--p-kurve-aus),
      transform var(--p-dauer-wechsel) var(--p-kurve-aus);
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }
  .mark {
    position: absolute;
    top: -3px;
    bottom: -3px;
    width: 1.5px;
    margin-left: -0.75px;
    background: var(--tinte);
    box-shadow: 0 0 0 1.5px var(--white);
    print-color-adjust: exact;
    -webkit-print-color-adjust: exact;
  }
  .val {
    min-width: var(--vw, 4.2rem);
    text-align: right;
    white-space: nowrap;
    font-family: var(--font-family-num);
    font-weight: var(--p-gewicht-betont);
    font-variant-numeric: tabular-nums;
  }
  .note {
    margin-left: 4px;
    font-weight: var(--p-gewicht-normal);
    color: var(--tinte-2);
  }
  /* Präsentationsblätter: feste Druckfarbe Violett, keine Bewegung */
  :global(.report) .bar {
    background: var(--ui-accent);
    transition: none;
  }
  @media print {
    .bar {
      transition: none;
    }
  }
</style>
