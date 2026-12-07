<script lang="ts">
  // Standort-Tool (Dok. 59), Ansicht „Erreichbarkeit“: Isochronen gestrichelt mit zarter Füllung (größte zuerst), ohne Splitter
  // (kleine Inseln und Löcher entfallen, leicht geglättet). Die Minuten an der Linie setzt und zeichnet LocationMap über den
  // Pins, damit kein Pin sie verdeckt. Gewähltes Ziel: sein Weg entlang des Netzes (routeFor: nächstes Ziel der Kategorie oder
  // eigener Weg ab Revision 2) und die Luftlinie gepunktet; die Beschriftung setzt LocationMap über die Pins.
  // Bildschirmebene, Koordinaten mit k skaliert.
  import type { MapPoi, Reach } from '../../../lib/workspace/siteMapTypes';
  import { GROUP_CLASS, cleanIsochrones, flatPath, routeFor, ringsPath } from '../../../lib/workspace/siteMapDraw';

  let {
    reach,
    k,
    selected = null
  }: { reach: Reach; k: number; selected?: MapPoi | null } = $props();

  const isos = $derived(
    [...cleanIsochrones(reach)].sort((a, b) => b.minutes - a.minutes).map((i) => ({ ...i, d: ringsPath(i.rings, k) }))
  );
  const route = $derived(selected ? routeFor(reach, selected) : undefined);
  const routeD = $derived(route ? flatPath(route.pts, false, k) : '');
</script>

<g class="reach">
  <!-- Stufen (07.12.2026): ein Petrol, Deckkraft und Kante nach außen zarter (innerste = Stufe 0), Farben in LocationMap -->
  {#each isos as iso, i (iso.minutes)}
    <path d={iso.d} class="iso-f stufe-{Math.min(2, isos.length - 1 - i)}" />
  {/each}
  {#each isos as iso, i (iso.minutes)}
    <path d={iso.d} class="iso stufe-{Math.min(2, isos.length - 1 - i)}" />
  {/each}
  {#if selected}
    <g class="{GROUP_CLASS[selected.group]} sel">
      <path d="M0 0L{selected.at[0] * k} {-selected.at[1] * k}" class="air sel" />
      {#if routeD}
        <path d={routeD} class="route-c sel" />
        <path d={routeD} class="route sel" />
      {/if}
    </g>
  {/if}
</g>
