<script lang="ts">
  // Standort-Tool (Dok. 59): Schwarzplan als Grund aller Ansichten – Grün, Wasser, Straßen nach Klasse, Bahn, Gebäude
  // (hellgrau mit dunklerer Haarlinie), Bäume, das Grundstück als einzige violette Fläche. Liegt in Planmetern in einer
  // skalierten Gruppe (LocationMap), daher ein Pfad je Klasse und Haarlinien mit vector-effect: non-scaling-stroke.
  // Straßenbreiten in Metern, mit Mindestbreite in Pixeln, damit das Netz auch weit herausgezoomt trägt.
  import { STREET_MIN_PX, STREET_WIDTH, type BasePaths } from '../../../lib/workspace/siteMapDraw';

  let { paths, k, faded = false, buildings = true }: { paths: BasePaths; k: number; faded?: boolean; buildings?: boolean } = $props();

  const px = (m: number, min: number) => Math.max(min, m * k);
</script>

<g class="base" class:faded>
  <path d={paths.green} class="m-green" />
  {#each paths.waterLines as w (w.width)}
    <path d={w.d} class="m-water-l" stroke-width={px(w.width, 1)} vector-effect="non-scaling-stroke" />
  {/each}
  <path d={paths.water} class="m-water" vector-effect="non-scaling-stroke" />
  <!-- weiße Straßen wie in der Mapbox-Karte: erst alle Kanten (1 px breiter je Seite), dann die Flächen darüber, damit sich
       Kreuzungen ohne Kantenstrich verbinden -->
  {#each paths.streets as s (s.cls)}
    <path d={s.d} class="m-st-case" stroke-width={px(STREET_WIDTH[s.cls], STREET_MIN_PX[s.cls]) + 2} vector-effect="non-scaling-stroke" />
  {/each}
  {#each paths.streets as s (s.cls)}
    <path d={s.d} class="m-st m-st-{s.cls}" stroke-width={px(STREET_WIDTH[s.cls], STREET_MIN_PX[s.cls])} vector-effect="non-scaling-stroke" />
  {/each}
  {#if paths.bridges}
    <path d={paths.bridges} class="m-bridge" stroke-width={px(STREET_WIDTH.secondary + 4, 3)} vector-effect="non-scaling-stroke" />
    <path d={paths.bridges} class="m-st" stroke-width={px(STREET_WIDTH.secondary, 1.8)} vector-effect="non-scaling-stroke" />
  {/if}
  {#if paths.rail}
    <path d={paths.rail} class="m-rail" vector-effect="non-scaling-stroke" />
  {/if}
  {#if buildings}
    <path d={paths.buildings} class="m-b" vector-effect="non-scaling-stroke" />
  {/if}
  <path d={paths.trees} class="m-tree" />
  <path d={paths.plot} class="m-plot" />
</g>
