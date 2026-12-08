<script lang="ts">
  // Standort-Tool (Dok. 59): eigene Skizzen des Nutzers (Pfeil, Linie, Fläche, Text) über dem Plan, in den Tönen Violett,
  // Grün, Tinte. Nur Darstellung; Zeichnen und Verschieben macht die Skizzierebene über den Ausgang `overlay` von LocationMap.
  import type { Sketch } from '../../../lib/workspace/siteMapTypes';
  import { flatPath } from '../../../lib/workspace/siteMapDraw';

  let { sketches, k, uid, selected = null }: { sketches: Sketch[]; k: number; uid: string; selected?: string | null } = $props();
</script>

<g class="sketches">
  {#each sketches as s (s.id)}
    <g class="sk sk-{s.tone}" class:sel={selected === s.id} data-sketch={s.id}>
      {#if s.kind === 'text'}
        <text x={s.pts[0] * k} y={-s.pts[1] * k} class="t-lab b sk-text">{s.text ?? ''}</text>
      {:else if s.kind === 'area'}
        {#if selected === s.id}<path d={flatPath(s.pts, true, k)} class="sel-halo" />{/if}
        <path d={flatPath(s.pts, true, k)} class="sk-area" />
      {:else}
        {#if selected === s.id}<path d={flatPath(s.pts, false, k)} class="sel-halo" />{/if}
        <path
          d={flatPath(s.pts, false, k)}
          class={s.kind === 'arrow' ? 'sk-arrow' : 'sk-line'}
          marker-end={s.kind === 'arrow' ? `url(#${uid}-arr-${s.tone === 'accent' ? 'accent-s' : s.tone})` : undefined}
        />
      {/if}
    </g>
  {/each}
</g>
